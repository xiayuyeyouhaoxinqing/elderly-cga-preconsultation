"""固定工具元数据与实际提交回放；不重算历史、不推断适用性或报告签署。"""
import hashlib
import json
from functools import lru_cache
from pathlib import Path

from pydantic import ValidationError
from sqlalchemy import select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentAnswer, AssessmentReview, AssessmentScore, AssessmentSubmission
from app.schemas.scale_release import ScaleUpload
from app.schemas.tool_execution import ALTERNATIVES, REASONS, DispositionDecision, ExecutionContract, ToolContract, ToolResult
from app.services import questionnaire_service as qs, standard_tools
from app.services.standard_collection_service import raw_values
from app.services.staff_permissions import require_permission

PREREQUISITES = {
    'b03': '7.2.2：步行400m或登上10阶楼梯有困难时进一步评估',
    'b04': '7.2.3：B.4与B.5均用于视力筛查，不是互选工具',
    'b05': '7.2.3：B.4与B.5均用于视力筛查，不是互选工具',
    'b06': '7.2.4：B.6或B.7听力筛查', 'b07': '7.2.4：B.6或B.7听力筛查',
    'b08': '7.3.1：阳性后的WS/T 484附录C C.1不在本21项目录，须另行确认',
    'b11': '7.5.3：漏尿或憋不住尿时进一步评估',
    'b12': '7.5.4：受便秘困扰时进一步评估',
    'b13': '7.5.5：受失眠困扰时进一步评估；6分边界存在原文重叠',
    'b14': '7.5.6：持续超过3个月疼痛；可自评时选B.14',
    'b15': '7.5.6：持续超过3个月疼痛；无法自评时由专业人员选B.15',
    'b16': '7.5.7：长期卧床或皮肤异常时；19–23分不外推风险等级',
    'b17': '7.5.9：GB/T 42195附录A A.5.8吞咽筛查阳性后；外部条目内容待确认',
    'b18': '7.5.10：B.18或B.19；B.18初筛全否不触发终筛，按原文每周复查',
    'b19': '7.5.10：B.18或B.19；原表未定义12–14分判定，不自行补全',
    'b20': '7.5.10：营养风险或营养不良风险筛查阳性后进一步评估',
}

@lru_cache(maxsize=1)
def _templates():
    legacy = json.loads((Path(__file__).resolve().parents[1] / 'standards/wst888_legacy_v1.json').read_text(encoding='utf8'))
    return {**legacy, **{k: v['template'] for k, v in standard_tools.catalog().items()}}

def _clinical_shape(data):
    normalized = ScaleUpload.model_validate(data).model_dump(mode='json')
    return {k: normalized.get(k) for k in ('format', 'standard_tool', 'source', 'sections', 'rules')}

def identify_standard(snapshot):
    try:
        candidate = _clinical_shape(snapshot)
        for code, template in _templates().items():
            if candidate == _clinical_shape(template):
                return code
    except (ValidationError, ValueError, TypeError, AttributeError):
        pass
    return None

def execution_contract():
    tools = []
    for code, template in sorted(_templates().items()):
        spec = standard_tools.catalog().get(code)
        onsite = code in {'b03', 'b07', 'b08', 'b15', 'b16', 'b17', 'b18', 'b19', 'b20', 'b21'}
        tools.append(ToolContract(
            tool_code='cga_' + code, name=template['name'], source=template['source'], format=template['format'],
            calculator_id=template.get('standard_tool'), requires_onsite=onsite,
            recommended_collector='staff' if onsite else 'patient_or_staff',
            collector_enforced=bool(spec and spec['collector'] == 'staff'),
            alternatives=ALTERNATIVES.get('cga_' + code, []),
            prerequisite=PREREQUISITES.get(code, '标准本条未指定前置阳性条件；由评估路径决定'),
            conditions=spec['conditions'] if spec else {}, sections=template['sections']))
    payload = dict(contract_version='cga.tool-execution.v1', tools=[t.model_dump(mode='json') for t in tools],
        reasons=REASONS, disposition_schema=DispositionDecision.model_json_schema(), limitations=[
            '本契约描述采集和计算结构，不代表临床批准；不自动决定患者适用性。',
            'B.16为既有v1版本，专业人员采集要求尚未由患者写入口强制实施。',
            '处置模型仅校验结构；证据存在性、对象权限、实际操作员和追加记录由B7/B8写入口核验。',
            'disposition=null表示此接口尚未关联处置存储，不能据此当作适用或完成。',
            'result_kind只描述所选提交的规则结果，不是任务进度、人工复核或医生签署状态。'])
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return ExecutionContract(content_hash=digest, **payload)

def result_kind(code, submitted, total, summary, detail):
    if not submitted:
        return 'not_collected'
    if not code:
        return 'unrecognized'
    if (code == 'b13' and total == 6) or (code == 'b16' and total is not None and total > 18) or (code == 'b19' and total is not None and total > 11):
        return 'requires_clinical_review'
    if code == 'b12' and not detail.get('clinical_note'):
        return 'manual_judgment_pending'
    values = detail.get('raw_values', {})
    if code == 'b18' and total is None and all(values.get(k) is False for k in ('low_bmi', 'weight_loss', 'reduced_intake', 'severe_disease')):
        return 'not_triggered'
    return 'score' if total is not None else 'qualitative'

def _result(db, task, row, submission):
    instance, scale, version = row
    snapshot = version.scale_snapshot or {}
    code = identify_standard(snapshot)
    answers = list(db.scalars(select(AssessmentAnswer).where(AssessmentAnswer.submission_id == submission.id,
        AssessmentAnswer.deleted == 0).order_by(AssessmentAnswer.id))) if submission else []
    options = qs._answer_options(db, [a.id for a in answers])
    questions = {r[3].id: r[3] for r in qs._load_question_rows(db, [row])}
    scores = list(db.scalars(select(AssessmentScore).where(AssessmentScore.submission_id == submission.id,
        AssessmentScore.deleted == 0).order_by(AssessmentScore.id))) if submission else []
    detail = next(((s.calculation_detail or {}) for s in scores if (s.calculation_detail or {}).get('calculator')), {})
    values = raw_values(db, answers)
    for answer in answers:
        if answer.answer_date is not None:
            values[questions[answer.question_id].question_code] = answer.answer_date.isoformat()
    option_values = {o.id: o.option_value for group in qs._load_options(db, list(questions)).values() for o in group}
    total = float(submission.total_score) if submission and submission.total_score is not None else None
    finalized = bool(submission and submission.submission_status in qs._FINAL_SUBMISSION_STATUSES)
    review = db.scalar(select(AssessmentReview).where(AssessmentReview.assessment_instance_id == instance.id,
        AssessmentReview.deleted == 0)
        .order_by(AssessmentReview.id.desc())) if submission else None
    kind = result_kind(code, finalized, total, submission.result_summary if submission else None,
                       {**detail, 'raw_values': values})
    if submission and not finalized:
        kind = 'draft'
    elif finalized and snapshot.get('standard_tool') and detail.get('calculator') != snapshot['standard_tool']:
        kind = 'unverified_computation'
    return ToolResult(task_id=task.id, instance_id=instance.id, scale_code=scale.scale_code,
        standard_tool_code='cga_' + code if code else None, version_id=version.id, version_code=version.version_code,
        version_hash=version.content_hash, source=snapshot.get('source'), calculator_id=detail.get('calculator'),
        submission_id=submission.id if submission else None, submission_status=submission.submission_status if submission else None,
        submission_type=submission.submission_type if submission else None,
        submitter_type=submission.submitter_type if submission else None, submitter_id=submission.submitter_id if submission else None,
        operator_snapshot={'staff_no': detail['staff_no'], 'staff_name': detail.get('staff_name')} if detail.get('staff_no') else None,
        submitted_at=submission.submitted_at if submission else None, raw_values=values,
        answers=[dict(answer_id=a.id, recorded_at=a.create_time.isoformat(), updated_at=a.update_time.isoformat(),
            source_message_ids=a.source_message_ids, **qs._answer_dto(questions[a.question_id], a, options.get(a.id, []), option_values).model_dump(mode='json')) for a in answers],
        total_score=total, result_summary=submission.result_summary if submission else None,
        risk_level=submission.risk_level if submission else None,
        result_kind=kind,
        clinical_note=detail.get('clinical_note'), latest_review=dict(id=review.id, status=review.review_status,
            reviewer_id=review.reviewer_id, applies_to_selected_submission=submission.id in {review.ai_submission_id, review.nurse_submission_id, review.final_submission_id},
            ai_submission_id=review.ai_submission_id, nurse_submission_id=review.nurse_submission_id, final_submission_id=review.final_submission_id, reviewed_at=review.reviewed_at.isoformat() if review.reviewed_at else None) if review else None)

def read_results(db, task_ref, staff, instance_id=None, submission_id=None):
    require_permission(staff, 'care:access')
    task = qs._resolve_task(db, task_ref)
    qs._assert_task_access(task, staff_id=staff.id)
    rows = qs._load_instance_rows(db, task.id)
    if instance_id is not None:
        rows = [r for r in rows if r[0].id == instance_id]
        if not rows:
            raise AppError(ErrorCode.ERR_COMMON_001, '工具不属于当前任务', 404)
    latest = qs._latest_submissions(db, [r[0].id for r in rows])
    if submission_id is not None:
        submission = db.scalar(select(AssessmentSubmission).where(AssessmentSubmission.id == submission_id,
            AssessmentSubmission.assessment_instance_id == instance_id, AssessmentSubmission.deleted == 0))
        if submission is None:
            raise AppError(ErrorCode.ERR_COMMON_001, '提交不属于当前工具', 404)
        latest[instance_id] = submission
    return [_result(db, task, row, latest.get(row[0].id)) for row in rows]
