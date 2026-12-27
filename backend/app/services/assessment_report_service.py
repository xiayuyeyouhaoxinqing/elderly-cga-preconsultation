"""门诊评估报告服务。

作用：把传统问卷的答案、来源标记与不可代答项目汇总成一份只读报告，供护士复核后
打印归档。报告不写库、不新增迁移，全部由既有提交与答案推导。
"""

from __future__ import annotations

from datetime import UTC, date, datetime

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models.assessment_execution import AssessmentInstance
from app.models.assessment_template import AssessmentScale, AssessmentScaleVersion
from app.models.patient_task import CareTask, Patient, PatientEncounter
from app.schemas.assessment_report import (
    AssessmentReportDto,
    ReportAssistanceDto,
    ReportCautionDto,
    ReportItemDto,
    ReportPatientDto,
    ReportScaleDto,
    ReportSectionDto,
    ReportSourceStatDto,
    ReportWorkflowFindingDto,
)
from app.schemas.questionnaire import (
    QuestionnaireAnswerDto,
    QuestionnaireDto,
    QuestionnaireQuestionDto,
    QuestionnaireScoreDto,
)
from app.services import assessment_field_service, assessment_path_service, assistance_authorization_service, questionnaire_service
from app.services.assist_scope_policy import allowed_scopes, evaluate
from app.services.report_aggregation import report_sources

REPORT_TITLE = "门诊综合评估报告"

# 答案来源到报告标签的统一映射；未列出的来源按“其他来源”统计，不猜测归属。
SOURCE_LABELS: dict[str, str] = {
    "patient_input": "本人作答",
    "assistance_input": "协助人代答",
    "nurse": "护士确认",
    "ai_extracted": "AI 抽取",
    "ai_extraction": "AI 抽取",
}

_SOURCE_BUCKETS: dict[str, str] = {
    "patient_input": "self",
    "assistance_input": "assistance",
    "nurse": "nurse",
    "ai_extracted": "ai",
    "ai_extraction": "ai",
}


def _load_task(db: Session, task_ref: str, staff_id: int) -> CareTask:
    """加载任务并校验责任护士归属，与复核服务口径保持一致。"""
    conditions = [CareTask.task_no == task_ref]
    if task_ref.isdigit():
        conditions.append(CareTask.id == int(task_ref))
    task = db.scalar(select(CareTask).where(or_(*conditions), CareTask.deleted == 0))
    if task is None:
        raise AppError(ErrorCode.ERR_TASK_003)
    if task.assigned_nurse_id is not None and task.assigned_nurse_id != staff_id:
        raise AppError(ErrorCode.ERR_COMMON_002, "当前任务不属于登录医护人员", 403)
    return task


def _age(birthday: date | None, today: date) -> int | None:
    """按出生日期推算年龄，缺失时返回空。"""
    if birthday is None:
        return None
    return today.year - birthday.year - ((today.month, today.day) < (birthday.month, birthday.day))


def _patient_dto(db: Session, task: CareTask) -> ReportPatientDto:
    """抬头取评估实例快照，缺失时回落到患者主档。"""
    instance = db.scalar(
        select(AssessmentInstance)
        .where(
            AssessmentInstance.task_id == task.id,
            AssessmentInstance.deleted == 0,
        )
        .order_by(AssessmentInstance.id)
        .limit(1)
    )
    patient = db.get(Patient, task.patient_id)
    encounter = db.get(PatientEncounter, task.encounter_id)
    dto = ReportPatientDto(
        patient_name=(instance.patient_name_snapshot if instance else None)
        or (patient.patient_name if patient else None),
        sex=(instance.sex_snapshot if instance else None) or (patient.sex if patient else None),
        age=(instance.age_snapshot if instance else None)
        or _age(patient.birthday if patient else None, date.today()),
        department_name=instance.department_name_snapshot if instance else None,
        bed_no=instance.bed_no_snapshot if instance else None,
        inpatient_no=instance.inpatient_no_snapshot if instance else None,
        encounter_no=encounter.encounter_no if encounter else None,
    )
    return dto


def _assistance_dto(db: Session, task_ref: str, staff_id: int) -> ReportAssistanceDto:
    """复用授权服务读取最近一次授权，并把它翻译成中文范围标签。"""
    authorization = assistance_authorization_service.get_authorization(
        db, task_ref, staff_id=staff_id
    )
    labels = {item.code: item.label for item in authorization.scope_options}
    return ReportAssistanceDto(
        status=authorization.status,
        helper_name=authorization.helper_name,
        helper_relation=authorization.helper_relation,
        scope=list(authorization.scope),
        scope_labels=[labels.get(code, code) for code in authorization.scope],
        authorized_at=authorization.authorized_at,
        revoked_at=authorization.revoked_at,
    )


def _stat(rows: list[str | None]) -> ReportSourceStatDto:
    """统计一组答案的来源分布；占比分母只含患者端来源。"""
    stat = ReportSourceStatDto()
    for value_source in rows:
        if not value_source:
            stat.unanswered_count += 1
            continue
        bucket = _SOURCE_BUCKETS.get(value_source)
        if bucket == "self":
            stat.self_count += 1
        elif bucket == "assistance":
            stat.assistance_count += 1
        elif bucket == "nurse":
            stat.nurse_count += 1
        elif bucket == "ai":
            stat.ai_count += 1
        else:
            stat.other_count += 1
    patient_side = stat.self_count + stat.assistance_count
    if patient_side:
        stat.assistance_ratio = round(stat.assistance_count / patient_side, 4)
    return stat


def _group_questions(
    questions: list[QuestionnaireQuestionDto],
) -> dict[int, list[QuestionnaireQuestionDto]]:
    """按量表分组，保持问卷原有题目顺序。"""
    grouped: dict[int, list[QuestionnaireQuestionDto]] = {}
    for question in questions:
        grouped.setdefault(question.scale_id, []).append(question)
    return grouped


def _sections(
    questions: list[QuestionnaireQuestionDto],
    answers: dict[int, QuestionnaireAnswerDto],
) -> tuple[list[ReportSectionDto], list[str | None]]:
    """按小节拼装逐题结果，同时返回该量表的来源序列用于统计。"""
    sections: list[ReportSectionDto] = []
    sources: list[str | None] = []
    index: dict[str | None, ReportSectionDto] = {}
    for question in questions:
        answer = answers.get(question.id)
        value_source = answer.value_source if answer else None
        sources.append(value_source)
        section = index.get(question.section_name)
        if section is None:
            section = ReportSectionDto(section_name=question.section_name)
            index[question.section_name] = section
            sections.append(section)
        section.items.append(
            ReportItemDto(
                question_code=question.question_code,
                question_text=question.question_text,
                display_value=answer.display_value if answer else None,
                unit=question.unit,
                value_source=value_source,
                value_source_label=SOURCE_LABELS.get(value_source or "", "未标注来源"),
                assist_allowed=question.assist_allowed,
                abnormal_flag=False,
            )
        )
    return sections, sources


def _scales(
    snapshot: QuestionnaireDto,
    scale_codes: dict[int, str],
    *,
    score_map: dict[int, QuestionnaireScoreDto],
    versions: dict[int, AssessmentScaleVersion],
) -> tuple[list[ReportScaleDto], list[str | None], list[ReportCautionDto]]:
    """拼装全部分表结果、来源序列与不可代答清单。"""
    answers = {answer.question_id: answer for answer in snapshot.answers}
    grouped = _group_questions(snapshot.questions)
    scales: list[ReportScaleDto] = []
    all_sources: list[str | None] = []
    cautions: list[ReportCautionDto] = []
    for scale_id, questions in grouped.items():
        sections, sources = _sections(questions, answers)
        all_sources.extend(sources)
        score = score_map.get(scale_id)
        scale_name = questions[0].scale_name
        version = versions.get(questions[0].scale_version_id)
        version_source = None
        if version is not None:
            reference = version.scale_snapshot.get("source") or version.scale_snapshot.get("source_file")
            if isinstance(reference, str):
                version_source = reference
        scale_code = scale_codes.get(scale_id, "")
        for question in questions:
            # 只有“本身就不可代答”的题目进入附录；授权范围未覆盖不算不可代答。
            if allowed_scopes(scale_code, question.question_code):
                continue
            answer = answers.get(question.id)
            cautions.append(
                ReportCautionDto(
                    scale_name=scale_name,
                    question_text=question.question_text,
                    reason=evaluate(
                        scale_code=scale_code,
                        question_code=question.question_code,
                        granted_scope=[],
                    ).reason,
                    answered=answer is not None,
                    display_value=answer.display_value if answer else None,
                )
            )
        scales.append(
            ReportScaleDto(
                scale_id=scale_id,
                scale_name=scale_name,
                scale_version_id=questions[0].scale_version_id,
                version_code=version.version_code if version else None,
                version_source=version_source,
                version_hash=version.content_hash if version else None,
                total_score=score.total_score if score else None,
                risk_level=score.risk_level if score else None,
                result_summary=score.result_summary if score else None,
                answered_count=sum(1 for question in questions if question.id in answers),
                total_count=len(questions),
                source_stat=_stat(sources),
                sections=sections,
            )
        )
    return scales, all_sources, cautions


def build_report(
    db: Session,
    task_ref: str,
    *,
    staff_id: int,
    now: datetime | None = None,
) -> AssessmentReportDto:
    """生成门诊综合评估报告；只读，不改变任务、提交与答案状态。"""
    task = _load_task(db, task_ref, staff_id)
    if task.collection_mode != "traditional_form":
        raise AppError(
            ErrorCode.ERR_COMMON_001,
            "当前任务不是传统问卷评估，暂不支持生成评估报告",
            409,
        )
    snapshot = questionnaire_service.get_questionnaire(db, task_ref, staff_id=staff_id)
    patient_dto = _patient_dto(db, task)
    scale_codes = {
        scale_id: scale_code
        for scale_id, scale_code in db.execute(
            select(AssessmentScale.id, AssessmentScale.scale_code).where(
                AssessmentScale.deleted == 0
            )
        ).all()
    }
    score_map = {score.scale_id: score for score in snapshot.scores}
    version_ids = {question.scale_version_id for question in snapshot.questions}
    versions = {
        version.id: version
        for version in db.scalars(select(AssessmentScaleVersion).where(AssessmentScaleVersion.id.in_(version_ids)))
    }
    scales, all_sources, cautions = _scales(snapshot, scale_codes, score_map=score_map, versions=versions)
    dispositions = {"not_applicable": "不适用", "refused": "拒绝", "cannot_complete": "不能完成"}
    workflow_findings = [
        ReportWorkflowFindingDto(
            tool_code=decision.tool_code, source="disposition", reference_id=row.id, version_no=row.version_no,
            status=dispositions[decision.disposition] + ("" if approved else "（待复核）"),
            notes=[decision.reason_text],
        )
        for row, decision, approved in assessment_path_service.report_dispositions(db, task.id)
    ]
    workflow_findings.extend(
        ReportWorkflowFindingDto(
            tool_code=row.tool_code, source="field_record", reference_id=row.id, version_no=row.version_no,
            status="现场限制（已核验）" if row.state == "confirmed" else "现场限制（待核验）",
            notes=row.restrictions,
        )
        for row in assessment_field_service.current_records(db, task.id)
        if row.state in {"submitted", "confirmed"} and row.restrictions
    )
    return AssessmentReportDto(
        task_id=task.id,
        task_no=task.task_no,
        report_title=REPORT_TITLE,
        status=snapshot.status,
        collection_mode=snapshot.collection_mode,
        patient=patient_dto,
        submitted_at=snapshot.submitted_at,
        submitter_type=snapshot.submitter_type,
        assistance=_assistance_dto(db, task_ref, staff_id),
        scales=scales,
        overall_stat=_stat(all_sources),
        cautions=cautions,
        workflow_findings=workflow_findings,
        **report_sources(db, task),
        generated_at=now or datetime.now(UTC),
    )
