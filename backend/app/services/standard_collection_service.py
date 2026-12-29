"""标准工具责任职工采集；追加提交并绑定原量表版本。"""
import hashlib
import json
from datetime import UTC, datetime
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import (AssessmentAnswer, AssessmentAnswerOption, AssessmentQuestion,
                        AssessmentSubmission, AssessmentScore, Patient, PatientEncounter)
from app.services import standard_tools
from app.services.standard_collection_policy import collection_spec
from app.services.staff_permissions import require_permission


class StandardCollectionRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_version_hash: str = Field(pattern=r'^[0-9a-f]{64}$')
    expected_submission_id: int | None = Field(default=None, gt=0)
    answers: dict = Field(max_length=200)
    clinical_note: str = Field(default='', max_length=2000)
    ai_candidate_ids: dict[str, int] = Field(default_factory=dict, max_length=200)
    ai_candidate_hashes: dict[str, str] = Field(default_factory=dict, max_length=200)


def raw_values(db, answers):
    if not answers: return {}
    codes = dict(db.execute(select(AssessmentQuestion.id, AssessmentQuestion.question_code)
                          .where(AssessmentQuestion.id.in_([a.question_id for a in answers]))).all())
    options = {}
    for key, value in db.execute(select(AssessmentAnswerOption.assessment_answer_id, AssessmentAnswerOption.option_code_snapshot)
            .where(AssessmentAnswerOption.assessment_answer_id.in_([a.id for a in answers]),
                   AssessmentAnswerOption.deleted == 0, AssessmentAnswerOption.selected_flag.is_(True))
            .order_by(AssessmentAnswerOption.id)):
        options.setdefault(key, []).append(value)
    result = {}
    for a in answers:
        if a.answer_type == 'single_choice': value = options.get(a.id, [None])[0]
        elif a.answer_type == 'multiple_choice': value = options.get(a.id, [])
        elif a.answer_type == 'number': value = float(a.answer_number) if a.answer_number is not None else None
        elif a.answer_type == 'boolean': value = a.answer_boolean
        else: value = a.answer_text
        if value is not None: result[codes[a.question_id]] = value
    return result


def _latest(db, instance_id):
    from app.services import questionnaire_service as qs
    return qs._latest_submissions(db, [instance_id]).get(instance_id)


def list_tools(db, task_ref, staff):
    from app.services import questionnaire_service as qs
    require_permission(staff, 'care:access')
    task = qs._resolve_task(db, task_ref)
    qs._assert_task_access(task, staff_id=staff.id)
    qs._assert_traditional_task(task)
    rows = []
    for instance, scale, version in qs._load_instance_rows(db, task.id):
        spec = collection_spec(version.scale_snapshot)
        if not spec: continue
        code = spec['code']
        submission = _latest(db, instance.id)
        answers = list(db.scalars(select(AssessmentAnswer).where(AssessmentAnswer.submission_id == submission.id,
                      AssessmentAnswer.deleted == 0))) if submission else []
        score = db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id == submission.id)) if submission else None
        rows.append(dict(instance_id=instance.id, name=scale.scale_name, tool=code, version_hash=version.content_hash,
            version_code=version.version_code, source=version.scale_snapshot['source'],
            collector=spec['collector'], conditions=spec['conditions'],
            sections=version.scale_snapshot['sections'], answers=raw_values(db, answers),
            latest_submission_id=submission.id if submission else None,
            total_score=float(submission.total_score) if submission and submission.total_score is not None else None,
            result_summary=submission.result_summary if submission else None,
            clinical_note=(score.calculation_detail or {}).get('clinical_note','') if score else '',
            submitted_at=submission.submitted_at.isoformat() if submission and submission.submitted_at else None))
    return rows


def collect(db, task_ref, instance_id, req, staff):
    from app.services import questionnaire_service as qs, assessment_consent_service, assessment_path_service
    require_permission(staff, 'care:access')
    task = qs._resolve_task(db, task_ref)
    qs._lock_patient_encounter(db, task.encounter_id)
    task = qs._resolve_task(db, task_ref, for_update=True)
    qs._assert_task_access(task, staff_id=staff.id)
    qs._assert_traditional_task(task)
    if task.task_status in {'completed','cancelled'}: raise AppError(ErrorCode.ERR_COMMON_003,'任务已结束，不可追加采集',409)
    assessment_consent_service.require_assessment_consent(db, task_ref, db.get(Patient,task.patient_id), db.get(PatientEncounter,task.encounter_id))
    row = next((r for r in qs._load_instance_rows(db, task.id) if r[0].id == instance_id), None)
    if row is None: raise AppError(ErrorCode.ERR_COMMON_001,'工具不属于当前任务',404)
    instance, scale, version = row
    spec = collection_spec(version.scale_snapshot)
    if not spec: raise AppError(ErrorCode.ERR_COMMON_001,'此入口仅用于已登记的标准采集工具',422)
    code = spec['code']
    if req.expected_version_hash != version.content_hash: raise AppError(ErrorCode.ERR_COMMON_003,'量表版本已变化',409)
    payload = {'answers': req.answers, 'note': req.clinical_note}
    if req.ai_candidate_ids:
        payload['ai_candidate_ids'] = req.ai_candidate_ids
    if req.ai_candidate_hashes:
        payload['ai_candidate_hashes'] = req.ai_candidate_hashes
    fingerprint=hashlib.sha256(json.dumps(payload,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    latest = _latest(db, instance.id)
    if req.expected_submission_id != (latest.id if latest else None):
        previous_score = db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id==latest.id)) if latest else None
        detail=(previous_score.calculation_detail or {}) if previous_score else {}
        if latest and latest.submitter_id==staff.id and detail.get('input_hash')==fingerprint:
            return next(r for r in list_tools(db,task_ref,staff) if r['instance_id']==instance_id)
        raise AppError(ErrorCode.ERR_COMMON_003,'采集记录已变化，请重新读取后核对',409)
    # 相同内容的旧请求在上方重放；只有新提交需要核对当前路径。
    assessment_path_service.assert_collection_allowed(db, task.id, f'cga_{code}')
    if spec['calculator_id']:
        try:
            standard_tools.calculate(code, req.answers)
        except ValueError as exc: raise AppError(ErrorCode.ERR_COMMON_001,str(exc),422) from exc
        active_questions = standard_tools.active_questions(code, req.answers)
    else:
        active_questions = [q for section in spec['template']['sections'] for q in section['questions']]
        known = {q['code'] for q in active_questions}
        if set(req.answers) - known or any(q['required'] and q['code'] not in req.answers for q in active_questions):
            raise AppError(ErrorCode.ERR_COMMON_001, '请完成本工具全部必填项，不得提交未知字段', 422)
    from app.services.outpatient_ai_service import reviewed_evidence
    evidence = reviewed_evidence(db, task, instance, version, req.ai_candidate_ids, req.answers, req.ai_candidate_hashes)
    if task.assigned_nurse_id is None: task.assigned_nurse_id=staff.id
    submission=AssessmentSubmission(submission_no='SUB-'+uuid4().hex[:16].upper(),assessment_instance_id=instance.id,
        submission_type='nurse_independent',submitter_type='nurse',submitter_id=staff.id,submission_status='submitted',
        submitted_at=datetime.now(UTC),total_question_count=len(active_questions),
        answered_question_count=len(req.answers),creator=staff.staff_no,updator=staff.staff_no)
    db.add(submission); db.flush()
    questions=qs._load_question_rows(db,[row])
    options=qs._load_options(db,[r[3].id for r in questions])
    for _,_,_,question,_ in questions:
        if question.question_code not in req.answers: continue
        option_map={o.option_code:o for o in options.get(question.id,[])}
        parsed=qs._parse_value(question,req.answers[question.question_code],option_map)
        if parsed is None and question.required:
            raise AppError(ErrorCode.ERR_COMMON_001, f'请填写“{question.question_name}”', 422)
        answer = qs._upsert_answer(db,submission=submission,question=question,parsed=parsed,option_map=option_map,
                                   actor=staff.staff_no,value_source='nurse')
        if candidate := evidence.get(question.question_code):
            answer.source_message_ids = list(candidate.source_message_ids)
            answer.extraction_confidence = candidate.extraction_confidence
    db.flush()
    answer_ids=list(db.scalars(select(AssessmentAnswer.id).where(AssessmentAnswer.submission_id==submission.id)))
    qs._save_score(db,submission=submission,instance=instance,version=version,scale=scale,answer_ids=answer_ids,creator=staff.staff_no)
    db.flush()
    score=db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id==submission.id))
    score.calculation_detail={**(score.calculation_detail or {}),'input_hash':fingerprint,
                              **({'calculator':spec['calculator_id']} if spec['calculator_id'] else {'collection_policy':spec['policy_id']}),
                              'clinical_note':req.clinical_note,
                              'staff_no':staff.staff_no,'staff_name':staff.staff_name}
    if evidence:
        from app.services.assessment_workflow_access import workflow_audit
        score.calculation_detail = {**score.calculation_detail, 'ai_candidate_ids': req.ai_candidate_ids,
                                    'ai_candidate_hashes': req.ai_candidate_hashes}
        workflow_audit(db, staff, "confirm", "outpatient_ai_submission", submission,
                       instance_id=instance.id, candidate_ids=req.ai_candidate_ids)
    if req.clinical_note:
        submission.result_summary = (submission.result_summary or '') + '；医务人员补充判断：'+req.clinical_note
        score.interpretation=submission.result_summary
    instance.instance_status='submitted'; instance.assessor_type='nurse'; instance.assessor_id=staff.id
    instance.assessed_at=datetime.now(UTC)
    instances=qs._load_instance_rows(db,task.id)
    latest_all=qs._latest_submissions(db,[r[0].id for r in instances])
    task.task_status='pending_review' if all(r[0].id in latest_all and latest_all[r[0].id].submission_status
                                           in qs._FINAL_SUBMISSION_STATUSES for r in instances) else 'in_progress'
    db.commit()
    return next(r for r in list_tools(db,task_ref,staff) if r['instance_id']==instance_id)
