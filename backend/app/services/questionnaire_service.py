"""传统问卷评估服务。
作用：加载任务量表快照、保存患者草稿、校验正式提交并生成规则计分结果。
"""

from __future__ import annotations

from app.services import standard_tools
from app.services.standard_collection_policy import staff_only, LEGACY_B16_POLICY

import logging
import re
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models.assessment_execution import (
    AssessmentAnswer,
    AssessmentAnswerOption,
    AssessmentInstance,
    AssessmentReview,
    AssessmentScore,
    AssessmentSubmission,
)
from app.models.assessment_template import (
    AssessmentOption,
    AssessmentQuestion,
    AssessmentRule,
    AssessmentScale,
    AssessmentScaleVersion,
    AssessmentSection,
)
from app.models.patient_assistance import PatientAssistanceAuthorization
from app.models.patient_task import CareTask, PatientEncounter
from app.schemas.patient import OUTPATIENT_ACTIVE
from app.schemas.questionnaire import (
    QuestionnaireAnswerDto,
    QuestionnaireAnswersRequest,
    QuestionnaireAssistanceDto,
    QuestionnaireDto,
    QuestionnaireOptionDto,
    QuestionnaireQuestionDto,
    QuestionnaireScoreDto,
)
from app.services import assistance_authorization_service
from app.services.assessment_progress_service import valid_assessment_answer_condition
from app.services.assist_scope_policy import evaluate as evaluate_assist_scope

_EMPTY_SUBMISSION_STATUSES = {"draft", "in_progress"}
_FINAL_SUBMISSION_STATUSES = {"submitted", "completed", "confirmed"}
_ASSISTED_SOURCE = "assistance"
_SELF_SOURCE = "self"
logger = logging.getLogger(__name__)


def _resolve_task(db: Session, task_ref: str, *, for_update: bool = False) -> CareTask:
    """按任务主键或业务编号加载任务。"""
    conditions = [CareTask.task_no == task_ref]
    if task_ref.isdigit():
        conditions.append(CareTask.id == int(task_ref))
    query = select(CareTask).where(or_(*conditions), CareTask.deleted == 0)
    task = db.scalar(query.with_for_update().execution_options(populate_existing=True) if for_update else query)
    if task is None:
        raise AppError(ErrorCode.ERR_TASK_003)
    return task


def _assert_task_access(
    task: CareTask,
    *,
    patient_id: int | None = None,
    encounter_id: int | None = None,
    staff_id: int | None = None,
) -> None:
    """校验患者或责任护士对任务的访问边界。"""
    if patient_id is not None and (
        task.patient_id != patient_id or task.encounter_id != encounter_id
    ):
        raise AppError(ErrorCode.ERR_COMMON_002, "当前患者无权访问该问卷", 403)
    if staff_id is not None and (
        task.assigned_nurse_id is not None
        and task.assigned_nurse_id != staff_id
    ):
        raise AppError(ErrorCode.ERR_COMMON_002, "当前任务不属于登录医护人员", 403)


def _assert_traditional_task(task: CareTask) -> None:
    """保证问卷接口不会误操作 AI 对话任务。"""
    if task.collection_mode != "traditional_form":
        raise AppError(
            ErrorCode.ERR_COMMON_003,
            "当前任务不是传统问卷评估任务",
            http_status=409,
        )
    if task.task_status == "cancelled":
        raise AppError(ErrorCode.ERR_COMMON_003, "当前任务已取消", http_status=409)


def _assert_request_task_id(task: CareTask, request_task_id: str) -> None:
    """防止请求体任务编号与路径任务不一致。"""
    if request_task_id not in {str(task.id), task.task_no}:
        raise AppError(ErrorCode.ERR_COMMON_001, "请求任务编号与路径不一致")


def _lock_patient_encounter(db: Session, encounter_id: int) -> None:
    """在写入事务内重新校验就诊，防止已结束门诊的在途保存。"""
    status = db.scalar(
        select(PatientEncounter.encounter_status)
        .where(PatientEncounter.id == encounter_id, PatientEncounter.deleted == 0)
        .with_for_update()
    )
    if status not in {"在院", OUTPATIENT_ACTIVE}:
        raise AppError(ErrorCode.ERR_PATIENT_009, "本次就诊已结束，请重新核验", 401)


def _load_instance_rows(
    db: Session,
    task_id: int,
) -> list[tuple[AssessmentInstance, AssessmentScale, AssessmentScaleVersion]]:
    """加载任务中的量表实例及其版本。"""
    rows = list(
        db.execute(
            select(AssessmentInstance, AssessmentScale, AssessmentScaleVersion)
            .join(AssessmentScale, AssessmentScale.id == AssessmentInstance.scale_id)
            .join(
                AssessmentScaleVersion,
                AssessmentScaleVersion.id == AssessmentInstance.scale_version_id,
            )
            .where(
                AssessmentInstance.task_id == task_id,
                AssessmentInstance.deleted == 0,
            )
            .order_by(AssessmentInstance.id.asc())
        ).all()
    )
    if not rows:
        raise AppError(ErrorCode.ERR_COMMON_001, "当前任务没有可填写的量表")
    return rows


def _load_question_rows(
    db: Session,
    instance_rows: list[tuple[AssessmentInstance, AssessmentScale, AssessmentScaleVersion]],
) -> list[tuple[AssessmentInstance, AssessmentScale, AssessmentScaleVersion, AssessmentQuestion, AssessmentSection | None]]:
    """加载题目和分组，题目顺序严格按量表版本定义。"""
    version_ids = [version.id for _, _, version in instance_rows]
    instance_by_version = {
        version.id: (instance, scale, version)
        for instance, scale, version in instance_rows
    }
    rows = list(
        db.execute(
            select(AssessmentQuestion, AssessmentSection)
            .outerjoin(
                AssessmentSection,
                AssessmentSection.id == AssessmentQuestion.section_id,
            )
            .where(
                AssessmentQuestion.scale_version_id.in_(version_ids),
                AssessmentQuestion.deleted == 0,
            )
            .order_by(
                AssessmentQuestion.scale_version_id.asc(),
                AssessmentQuestion.sort_no.asc(),
                AssessmentQuestion.id.asc(),
            )
        ).all()
    )
    return [
        (*instance_by_version[question.scale_version_id], question, section)
        for question, section in rows
    ]


def _load_options(
    db: Session,
    question_ids: list[int],
) -> dict[int, list[AssessmentOption]]:
    """批量读取题目选项。"""
    if not question_ids:
        return {}
    options = db.scalars(
        select(AssessmentOption)
        .where(
            AssessmentOption.question_id.in_(question_ids),
            AssessmentOption.deleted == 0,
        )
        .order_by(AssessmentOption.question_id.asc(), AssessmentOption.sort_no.asc())
    ).all()
    result: dict[int, list[AssessmentOption]] = {}
    for option in options:
        result.setdefault(option.question_id, []).append(option)
    return result


def _latest_submissions(
    db: Session,
    instance_ids: list[int],
) -> dict[int, AssessmentSubmission]:
    """读取每个量表实例最新的患者提交。"""
    if not instance_ids:
        return {}
    submissions = db.scalars(
        select(AssessmentSubmission).join(AssessmentInstance, AssessmentInstance.id == AssessmentSubmission.assessment_instance_id)
        .join(AssessmentScaleVersion, AssessmentScaleVersion.id == AssessmentInstance.scale_version_id)
        .where(
            AssessmentSubmission.assessment_instance_id.in_(instance_ids),
            (AssessmentSubmission.submission_type == "patient_self") |
            ((AssessmentSubmission.submission_type == "nurse_independent") &
             (((AssessmentScaleVersion.scale_snapshot['format'].astext == 'cga.scale.v2') &
               AssessmentSubmission.id.in_(select(AssessmentScore.submission_id).where(
                   AssessmentScore.deleted == 0, AssessmentScore.calculation_detail['calculator'].astext.is_not(None)))) |
              ((AssessmentScaleVersion.scale_snapshot['format'].astext == 'cga.scale.v1') &
               AssessmentSubmission.id.in_(select(AssessmentScore.submission_id).where(
                   AssessmentScore.deleted == 0, AssessmentScore.calculation_detail['collection_policy'].astext == LEGACY_B16_POLICY))))),
            AssessmentSubmission.deleted == 0,
        )
        .order_by(AssessmentSubmission.id.asc())
    ).all()
    latest: dict[int, AssessmentSubmission] = {}
    for submission in submissions:
        latest[submission.assessment_instance_id] = submission
    return latest


def _latest_answers(
    db: Session,
    submission_ids: list[int],
) -> dict[int, AssessmentAnswer]:
    """读取当前患者提交中的题目答案。"""
    if not submission_ids:
        return {}
    answers = db.scalars(
        select(AssessmentAnswer)
        .where(
            AssessmentAnswer.submission_id.in_(submission_ids),
            AssessmentAnswer.deleted == 0,
        )
        .order_by(AssessmentAnswer.id.asc())
    ).all()
    return {answer.question_id: answer for answer in answers}


def _answer_options(
    db: Session,
    answer_ids: list[int],
) -> dict[int, list[AssessmentAnswerOption]]:
    """读取答案选项快照。"""
    if not answer_ids:
        return {}
    rows = db.scalars(
        select(AssessmentAnswerOption)
        .where(
            AssessmentAnswerOption.assessment_answer_id.in_(answer_ids),
            AssessmentAnswerOption.selected_flag.is_(True),
            AssessmentAnswerOption.deleted == 0,
        )
        .order_by(AssessmentAnswerOption.id.asc())
    ).all()
    result: dict[int, list[AssessmentAnswerOption]] = {}
    for row in rows:
        result.setdefault(row.assessment_answer_id, []).append(row)
    return result


def _to_float(value: Decimal | float | None) -> float | None:
    """将 Decimal 等数据库数值转为 JSON 可序列化浮点数。"""
    return float(value) if value is not None else None


def _display_value(
    answer: AssessmentAnswer | None,
    options: list[AssessmentAnswerOption],
) -> str | None:
    """构造用户可见答案。"""
    if answer is None:
        return None
    if options:
        return "、".join(option.option_label_snapshot for option in options)
    if answer.answer_text is not None:
        return answer.answer_text
    if answer.answer_number is not None:
        return str(answer.answer_number)
    if answer.answer_boolean is not None:
        return "是" if answer.answer_boolean else "否"
    if answer.answer_date is not None:
        return answer.answer_date.isoformat()
    return None


def _answer_dto(
    question: AssessmentQuestion,
    answer: AssessmentAnswer | None,
    options: list[AssessmentAnswerOption],
    option_values: dict[int, str],
) -> QuestionnaireAnswerDto:
    """将数据库答案转换为患者/医护端 DTO。"""
    return QuestionnaireAnswerDto(
        question_id=question.id,
        question_code=question.question_code,
        answer_type=question.question_type,
        answer_text=answer.answer_text if answer else None,
        answer_number=_to_float(answer.answer_number) if answer else None,
        answer_boolean=answer.answer_boolean if answer else None,
        answer_date=answer.answer_date.isoformat()
        if answer and answer.answer_date
        else None,
        selected_options=[option.option_code_snapshot for option in options],
        selected_option_labels=[option.option_label_snapshot for option in options],
        selected_option_values=[
            option_values.get(option.option_id, option.option_label_snapshot)
            for option in options
        ],
        display_value=_display_value(answer, options),
        clinical_score=_to_float(answer.clinical_score) if answer else None,
        value_source=answer.value_source if answer else None,
    )


def _question_dto(
    instance: AssessmentInstance,
    scale: AssessmentScale,
    version: AssessmentScaleVersion,
    question: AssessmentQuestion,
    section: AssessmentSection | None,
    options: dict[int, list[AssessmentOption]],
    granted_scope: list[str] | None = None,
    collection_block_reason: str | None = None,
) -> QuestionnaireQuestionDto:
    """将量表题目转换为问卷页面所需 DTO。"""
    assist_verdict = evaluate_assist_scope(
        scale_code=scale.scale_code,
        question_code=question.question_code,
        granted_scope=granted_scope or [],
    )
    return QuestionnaireQuestionDto(
        id=question.id,
        scale_id=scale.id,
        scale_name=scale.scale_name,
        scale_version_id=version.id,
        section_id=section.id if section else None,
        section_name=section.section_name if section else None,
        question_code=question.question_code,
        question_text=question.patient_text or question.question_name,
        question_type=question.question_type,
        value_type=question.value_type,
        required=question.required,
        scored=question.scored,
        derived=question.derived,
        unit=question.unit,
        value_precision=question.value_precision,
        allow_other=question.allow_other,
        validation_rule=question.validation_rule,
        sort_no=question.sort_no,
        options=[
            QuestionnaireOptionDto(
                id=option.id,
                option_code=option.option_code,
                option_label=option.option_label,
                option_value=option.option_value,
                clinical_score=_to_float(option.clinical_score),
                requires_follow_up=option.requires_follow_up,
                extra_input_type=option.extra_input_type,
                extra_input_unit=option.extra_input_unit,
            )
            for option in options.get(question.id, [])
        ],
        assist_allowed=assist_verdict.allowed,
        staff_only=staff_only(version.scale_snapshot),
        collection_blocked=collection_block_reason is not None,
        collection_block_reason=collection_block_reason,
    )


def _status(
    task: CareTask,
    submissions: dict[int, AssessmentSubmission],
    *,
    returned: bool = False,
    has_standard_tools: bool = False,
) -> str:
    """根据任务和患者提交状态生成问卷状态。"""
    if task.task_status == "completed":
        return "confirmed"
    if task.task_status == "pending_review":
        return "submitted"
    if task.task_status == "in_progress":
        if has_standard_tools and not returned:
            return 'in_progress'
        if returned or any(
            submission.submission_status in _FINAL_SUBMISSION_STATUSES
            for submission in submissions.values()
        ):
            return "returned"
        if any(
            submission.submission_status in _EMPTY_SUBMISSION_STATUSES
            and submission.answered_question_count > 0
            for submission in submissions.values()
        ):
            return "in_progress"
    return "not_started"


def _score_expression_matches(expression: str, total_score: Decimal) -> bool:
    """安全支持量表中常见的 total_score 比较表达式。"""
    clauses = re.split(r"\s+and\s+", expression.strip(), flags=re.IGNORECASE)
    for clause in clauses:
        match = re.fullmatch(
            r"\s*total_score\s*(>=|<=|==|>|<)\s*(-?\d+(?:\.\d+)?)\s*",
            clause,
        )
        if not match:
            return False
        threshold = Decimal(match.group(2))
        operator = match.group(1)
        if operator == ">=" and not total_score >= threshold:
            return False
        if operator == "<=" and not total_score <= threshold:
            return False
        if operator == "==" and total_score != threshold:
            return False
        if operator == ">" and not total_score > threshold:
            return False
        if operator == "<" and not total_score < threshold:
            return False
    return True


def _save_score(
    db: Session,
    *,
    submission: AssessmentSubmission,
    instance: AssessmentInstance,
    version: AssessmentScaleVersion,
    scale: AssessmentScale,
    answer_ids: list[int],
    creator: str,
) -> QuestionnaireScoreDto:
    """按选项临床分值汇总提交结果并保存规则解释。"""
    answers = db.scalars(
        select(AssessmentAnswer).where(
            AssessmentAnswer.id.in_(answer_ids),
            AssessmentAnswer.deleted == 0,
        )
    ).all()
    total = sum((answer.clinical_score or Decimal(0)) for answer in answers)
    rules = db.scalars(
        select(AssessmentRule)
        .where(
            AssessmentRule.scale_version_id == version.id,
            AssessmentRule.deleted == 0,
            AssessmentRule.status.in_(("启用", "active", "enabled")),
        )
        .order_by(AssessmentRule.priority.asc(), AssessmentRule.id.asc())
    ).all()
    result_summary: str | None = None
    risk_level: str | None = None
    for rule in rules:
        expression = (rule.condition_expression or {}).get("expression")
        if isinstance(expression, str) and _score_expression_matches(expression, total):
            payload = rule.result_payload or {}
            result_summary = str(payload.get("result") or payload.get("summary") or "") or None
            raw_risk = payload.get("risk_level")
            risk_level = str(raw_risk) if raw_risk is not None else None
            break

    standard_code = standard_tools.tool_code(version.scale_snapshot)
    if standard_code:
        from app.services.standard_collection_service import raw_values
        try:
            total, result_summary = standard_tools.calculate(standard_code, raw_values(db, answers))
        except ValueError as exc:
            raise AppError(ErrorCode.ERR_COMMON_001, str(exc), 422) from exc
        risk_level = None

    submission.total_score = total
    submission.risk_level = risk_level
    submission.result_summary = result_summary
    db.execute(
        delete(AssessmentScore).where(
            AssessmentScore.submission_id == submission.id
        )
    )
    db.add(
        AssessmentScore(
            submission_id=submission.id,
            score_code="standard_result" if standard_code and total is None else "total_score",
            score_name="判定结果" if standard_code and total is None else "总分",
            score_type="qualitative" if standard_code and total is None else "total",
            score_value=total,
            risk_level=risk_level,
            interpretation=result_summary,
            calculation_detail={
                "scale_id": scale.id,
                "scale_version_id": version.id,
                "answer_ids": answer_ids,
                **({'calculator':version.scale_snapshot['standard_tool']} if standard_code else {}),
            },
            creator=creator,
            updator=creator,
        )
    )
    return QuestionnaireScoreDto(
        scale_id=scale.id,
        scale_name=scale.scale_name,
        total_score=float(total) if total is not None else None,
        risk_level=risk_level,
        result_summary=result_summary,
    )


def _collection_blocks(db, task, instance_rows):
    from app.services.assessment_path_service import collection_restrictions
    from app.services.standard_tool_identity import identify_standard
    restrictions = collection_restrictions(db, task.id)
    if not restrictions:
        return {}
    return {
        instance.id: restrictions[f'cga_{code}']
        for instance, _, version in instance_rows
        if (code := identify_standard(version.scale_snapshot or {})) and f'cga_{code}' in restrictions
    }


def _build_dto(db: Session, task: CareTask) -> QuestionnaireDto:
    """构建传统问卷完整 DTO。"""
    _assert_traditional_task(task)
    instance_rows = _load_instance_rows(db, task.id)
    collection_blocks = _collection_blocks(db, task, instance_rows)
    question_rows = _load_question_rows(db, instance_rows)
    options = _load_options(db, [row[3].id for row in question_rows])
    option_values = {
        option.id: option.option_value
        for question_options in options.values()
        for option in question_options
    }
    submissions = _latest_submissions(db, [row[0].id for row in instance_rows])
    answers = _latest_answers(db, [submission.id for submission in submissions.values()])
    # 条件未触发的条目不进入当前报告，也不伪装成漏答。
    from app.services.standard_collection_service import raw_values
    active_codes = {}
    for instance, _, version in instance_rows:
        code = standard_tools.tool_code(version.scale_snapshot)
        if code:
            rows = [a for a in answers.values() if a.submission_id == getattr(submissions.get(instance.id), 'id', None)]
            active_codes[version.id] = {q['code'] for q in standard_tools.active_questions(code, raw_values(db, rows))}
    question_rows = [r for r in question_rows if r[2].id not in active_codes or r[3].question_code in active_codes[r[2].id]]
    answer_options = _answer_options(db, list(answers.values()) and [answer.id for answer in answers.values()] or [])
    assist_status, helper_name, assist_scope = (
        assistance_authorization_service.authorization_summary(db, task.encounter_id)
    )
    granted_scope = assist_scope if assist_status == "active" else []

    questions_dto = [
        _question_dto(instance, scale, version, question, section, options, granted_scope,
                      collection_block_reason=collection_blocks.get(instance.id))
        for instance, scale, version, question, section in question_rows
    ]
    answers_dto = [
        _answer_dto(
            question,
            answers.get(question.id),
            answer_options.get(answers[question.id].id, [])
            if question.id in answers
            else [],
            option_values,
        )
        for _, _, _, question, _ in question_rows
        if question.id in answers
    ]
    latest_return = None
    if task.task_status == "in_progress":
        latest_return = db.scalar(
            select(AssessmentReview)
            .join(AssessmentInstance, AssessmentInstance.id == AssessmentReview.assessment_instance_id)
            .where(
                AssessmentInstance.task_id == task.id,
                AssessmentInstance.deleted == 0,
                AssessmentReview.review_status == "returned",
                AssessmentReview.deleted == 0,
            )
            .order_by(AssessmentReview.id.desc())
            .limit(1)
        )
    status = _status(task, submissions, returned=latest_return is not None, has_standard_tools=bool(active_codes) or any(staff_only(r[2].scale_snapshot) for r in instance_rows))
    scores: list[QuestionnaireScoreDto] = []
    for instance, scale, version in instance_rows:
        submission = submissions.get(instance.id)
        if (submission is None or submission.submission_status not in _FINAL_SUBMISSION_STATUSES
                or (submission.total_score is None and not submission.result_summary)):
            continue
        scores.append(
            QuestionnaireScoreDto(
                scale_id=scale.id,
                scale_name=scale.scale_name,
                total_score=_to_float(submission.total_score),
                risk_level=submission.risk_level,
                result_summary=submission.result_summary,
            )
        )
    latest_submission = max(submissions.values(), key=lambda item: item.id, default=None)
    # 问卷快照面向整份任务：任一量表使用代答即标记为协助提交。
    submitter_type = (
        "patient_assisted"
        if any(item.submitter_type == "patient_assisted" for item in submissions.values())
        else (latest_submission.submitter_type if latest_submission else None)
    )
    return QuestionnaireDto(
        task_id=task.id,
        task_no=task.task_no,
        collection_mode="traditional_form",
        status=status,
        questions=questions_dto,
        answers=answers_dto,
        scores=scores,
        submission_id=latest_submission.id if latest_submission else None,
        return_reason=latest_return.return_reason if latest_return else None,
        submitted_at=latest_submission.submitted_at if latest_submission else None,
        updated_at=latest_submission.update_time if latest_submission else task.update_time,
        submitter_type=submitter_type,
        assistance=QuestionnaireAssistanceDto(
            status=assist_status,
            helper_name=helper_name,
            scope=assist_scope,
        ),
    )


def get_questionnaire(
    db: Session,
    task_ref: str,
    *,
    patient_id: int | None = None,
    encounter_id: int | None = None,
    staff_id: int | None = None,
) -> QuestionnaireDto:
    """查询传统问卷题目和当前提交。"""
    task = _resolve_task(db, task_ref)
    _assert_task_access(
        task,
        patient_id=patient_id,
        encounter_id=encounter_id,
        staff_id=staff_id,
    )
    return _build_dto(db, task)


def _question_maps(
    question_rows: list[
        tuple[
            AssessmentInstance,
            AssessmentScale,
            AssessmentScaleVersion,
            AssessmentQuestion,
            AssessmentSection | None,
        ]
    ],
) -> tuple[dict[str, tuple[AssessmentInstance, AssessmentQuestion]], dict[int, tuple[AssessmentInstance, AssessmentQuestion]]]:
    """构造题目编码和 ID 到实例/题目的索引。"""
    by_code: dict[str, tuple[AssessmentInstance, AssessmentQuestion]] = {}
    by_id: dict[int, tuple[AssessmentInstance, AssessmentQuestion]] = {}
    duplicates: set[str] = set()
    for instance, _, _, question, _ in question_rows:
        if question.question_code in by_code: duplicates.add(question.question_code)
        by_code[question.question_code] = (instance, question)
        by_id[question.id] = (instance, question)
    for code in duplicates: by_code.pop(code)
    return by_code, by_id


def _decimal_value(value: Any, question: AssessmentQuestion) -> Decimal:
    """解析数字答案并执行精度/范围校验。"""
    try:
        number = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise AppError(
            ErrorCode.ERR_COMMON_001,
            f"题目“{question.question_name}”需要填写有效数字",
        ) from exc
    rule = question.validation_rule or {}
    min_value = rule.get("min", rule.get("minimum"))
    max_value = rule.get("max", rule.get("maximum"))
    if min_value is not None and number < Decimal(str(min_value)):
        raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”数值过小")
    if max_value is not None and number > Decimal(str(max_value)):
        raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”数值过大")
    precision = question.value_precision
    if precision is not None and number.as_tuple().exponent < -int(precision):
        raise AppError(
            ErrorCode.ERR_COMMON_001,
            f"题目“{question.question_name}”最多保留 {precision} 位小数",
        )
    return number


def _parse_value(
    question: AssessmentQuestion,
    raw_value: Any,
    option_map: dict[str, AssessmentOption],
) -> dict[str, Any] | None:
    """按量表题型归一化患者答案。"""
    if raw_value is None or raw_value == "" or raw_value == []:
        return None
    question_type = question.question_type
    if question_type in {"single_choice", "grouped_choice"}:
        if not isinstance(raw_value, str) or raw_value not in option_map:
            raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”选项无效")
        option = option_map[raw_value]
        return {
            "answer_type": "single_choice",
            "selected_options": [option],
            "clinical_score": option.clinical_score,
        }
    if question_type == "multiple_choice":
        if not isinstance(raw_value, list) or not all(
            isinstance(item, str) and item in option_map for item in raw_value
        ) or len(set(raw_value)) != len(raw_value):
            raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”选项无效")
        selected = [option_map[item] for item in raw_value]
        return {
            "answer_type": "multiple_choice",
            "selected_options": selected,
            "clinical_score": sum(
                (option.clinical_score or Decimal(0)) for option in selected
            ) if any(option.clinical_score is not None for option in selected) else None,
        }
    if question_type == "number":
        return {
            "answer_type": "number",
            "answer_number": _decimal_value(raw_value, question),
        }
    if question_type == "boolean":
        if isinstance(raw_value, bool):
            value = raw_value
        elif isinstance(raw_value, str) and raw_value in {"true", "是", "1"}:
            value = True
        elif isinstance(raw_value, str) and raw_value in {"false", "否", "0"}:
            value = False
        elif isinstance(raw_value, int) and raw_value in {0, 1}:
            value = bool(raw_value)
        else:
            raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”需要选择是或否")
        return {"answer_type": "boolean", "answer_boolean": value}
    if question_type == "date":
        try:
            parsed = date.fromisoformat(str(raw_value))
        except ValueError as exc:
            raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”日期格式无效") from exc
        return {"answer_type": "date", "answer_date": parsed}
    if not isinstance(raw_value, str):
        raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”需要填写文本")
    rule = question.validation_rule or {}
    max_length = rule.get("max_length", rule.get("maxLength"))
    if max_length is not None and len(raw_value) > int(max_length):
        raise AppError(ErrorCode.ERR_COMMON_001, f"题目“{question.question_name}”内容过长")
    return {"answer_type": "text", "answer_text": raw_value}


def _upsert_answer(
    db: Session,
    *,
    submission: AssessmentSubmission,
    question: AssessmentQuestion,
    parsed: dict[str, Any] | None,
    option_map: dict[str, AssessmentOption],
    actor: str,
    value_source: str = "patient_input",
) -> AssessmentAnswer | None:
    """将归一化答案写入一条提交。"""
    answer = db.scalar(
        select(AssessmentAnswer).where(
            AssessmentAnswer.submission_id == submission.id,
            AssessmentAnswer.question_id == question.id,
            AssessmentAnswer.deleted == 0,
        )
    )
    if parsed is None:
        if answer is not None:
            # 先显式删除选项快照，避免数据库未启用级联时遗留孤儿快照。
            db.execute(
                delete(AssessmentAnswerOption).where(
                    AssessmentAnswerOption.assessment_answer_id == answer.id
                )
            )
            db.delete(answer)
        return
    if answer is None:
        answer = AssessmentAnswer(
            submission_id=submission.id,
            question_id=question.id,
            answer_type=parsed["answer_type"],
            value_source=value_source,
            creator=actor,
        )
        db.add(answer)
        db.flush()
    answer.answer_type = parsed["answer_type"]
    answer.answer_text = parsed.get("answer_text")
    answer.answer_number = parsed.get("answer_number")
    answer.answer_boolean = parsed.get("answer_boolean")
    answer.answer_date = parsed.get("answer_date")
    answer.clinical_score = parsed.get("clinical_score")
    answer.value_source = value_source
    answer.extraction_confidence = None
    answer.source_message_ids = None
    answer.updator = actor
    db.execute(
        delete(AssessmentAnswerOption).where(
            AssessmentAnswerOption.assessment_answer_id == answer.id
        )
    )
    for option in parsed.get("selected_options", []):
        db.add(
            AssessmentAnswerOption(
                assessment_answer_id=answer.id,
                option_id=option.id,
                option_code_snapshot=option.option_code,
                option_label_snapshot=option.option_label,
                clinical_score=option.clinical_score,
                selected_flag=True,
                creator=actor,
                updator=actor,
            )
        )
    return answer


def _submission_for_instance(
    db: Session,
    *,
    instance: AssessmentInstance,
    task: CareTask,
    total_questions: int,
    actor: str,
) -> AssessmentSubmission:
    """获取可编辑患者提交，退回任务创建新的提交版本。"""
    # 锁住实例行，避免患者重复点击或并发重试在“尚无提交”时创建两条草稿。
    db.execute(
        select(AssessmentInstance.id)
        .where(AssessmentInstance.id == instance.id)
        .with_for_update()
    )
    latest = db.scalar(
        select(AssessmentSubmission)
        .where(
            AssessmentSubmission.assessment_instance_id == instance.id,
            AssessmentSubmission.submission_type == "patient_self",
            AssessmentSubmission.deleted == 0,
        )
        .order_by(AssessmentSubmission.id.desc())
        .with_for_update()
    )
    if latest is not None and latest.submission_status in _EMPTY_SUBMISSION_STATUSES:
        return latest
    submission = AssessmentSubmission(
        submission_no=f"SUB-{uuid.uuid4().hex[:16].upper()}",
        assessment_instance_id=instance.id,
        submission_type="patient_self",
        submitter_type="patient",
        submitter_id=task.patient_id,
        submission_status="in_progress",
        total_question_count=total_questions,
        answered_question_count=0,
        creator=actor,
        updator=actor,
    )
    db.add(submission)
    db.flush()
    if latest is not None and latest.submission_status in _FINAL_SUBMISSION_STATUSES:
        submission.submitter_type = latest.submitter_type
        submission.assistance_authorization_id = latest.assistance_authorization_id
        _copy_patient_answers(db, latest.id, submission.id, actor=actor)
    return submission


def _require_assistance_authorization(
    db: Session,
    task: CareTask,
    encounter_status: str | None,
) -> PatientAssistanceAuthorization:
    """代答前必须存在本次就诊的生效授权，且门诊未结束。"""
    if encounter_status is not None and encounter_status != OUTPATIENT_ACTIVE:
        raise AppError(
            ErrorCode.ERR_PATIENT_009,
            "本次门诊评估已结束，不能再登记代答答案",
            401,
        )
    record = db.scalar(
        select(PatientAssistanceAuthorization)
        .where(
            PatientAssistanceAuthorization.encounter_id == task.encounter_id,
            PatientAssistanceAuthorization.status == "active",
            PatientAssistanceAuthorization.deleted == 0,
        )
        .order_by(PatientAssistanceAuthorization.id.desc())
        .limit(1)
    )
    if record is None:
        raise AppError(
            ErrorCode.ERR_COMMON_002,
            "本次就诊没有生效中的协助授权，只能由本人作答",
            403,
        )
    return record


def _resolve_answer_sources(
    db: Session,
    task: CareTask,
    request: QuestionnaireAnswersRequest,
    question_rows: list[
        tuple[
            AssessmentInstance,
            AssessmentScale,
            AssessmentScaleVersion,
            AssessmentQuestion,
            AssessmentSection | None,
        ]
    ],
    by_code: dict[str, tuple[AssessmentInstance, AssessmentQuestion]],
    by_id: dict[int, tuple[AssessmentInstance, AssessmentQuestion]],
    encounter_status: str | None,
) -> tuple[set[int], PatientAssistanceAuthorization | None]:
    """解析逐题来源，并对代答答案做授权与范围校验。"""
    unknown = [key for key in request.answer_sources if key not in request.answers]
    if unknown:
        raise AppError(
            ErrorCode.ERR_COMMON_001,
            "来源标记与答案不一致: " + ",".join(unknown),
            422,
        )
    assist_question_ids: set[int] = set()
    for raw_key, source in request.answer_sources.items():
        resolved = by_code.get(raw_key)
        if resolved is None and raw_key.isdigit():
            resolved = by_id.get(int(raw_key))
        if resolved is None:
            raise AppError(ErrorCode.ERR_COMMON_001, f"题目不存在: {raw_key}")
        if source == _ASSISTED_SOURCE:
            assist_question_ids.add(resolved[1].id)

    if not assist_question_ids:
        return assist_question_ids, None

    authorization = _require_assistance_authorization(db, task, encounter_status)
    granted_scope = list(authorization.assist_scope or [])
    violations: list[str] = []
    for _, scale, _, question, _ in question_rows:
        if question.id not in assist_question_ids:
            continue
        verdict = evaluate_assist_scope(
            scale_code=scale.scale_code,
            question_code=question.question_code,
            granted_scope=granted_scope,
        )
        if not verdict.allowed:
            violations.append(f"“{question.question_name}”{verdict.reason}")
    if violations:
        raise AppError(
            ErrorCode.ERR_COMMON_001,
            "以下题目不能由协助人代答：" + "；".join(violations),
            422,
        )
    return assist_question_ids, authorization


def _copy_patient_answers(db: Session, source_id: int, target_id: int, *, actor: str) -> None:
    """复制原提交的结构化答案，补录草稿各自拥有独立的答案和选项记录。"""
    originals = _latest_answers(db, [source_id])
    options = _answer_options(db, [answer.id for answer in originals.values()])
    copied = {}
    for original in originals.values():
        answer = AssessmentAnswer(
            submission_id=target_id, question_id=original.question_id,
            answer_type=original.answer_type, answer_text=original.answer_text,
            answer_number=original.answer_number, answer_boolean=original.answer_boolean,
            answer_date=original.answer_date, answer_time=original.answer_time,
            answer_datetime=original.answer_datetime, answer_unit=original.answer_unit,
            clinical_score=original.clinical_score, value_source=original.value_source,
            source_message_ids=original.source_message_ids,
            extraction_confidence=original.extraction_confidence,
            abnormal_flag=original.abnormal_flag, risk_tags=original.risk_tags,
            creator=actor, updator=actor,
        )
        db.add(answer)
        copied[original.id] = answer
    db.flush()
    for original_id, answer in copied.items():
        for option in options.get(original_id, []):
            db.add(AssessmentAnswerOption(
                assessment_answer_id=answer.id, option_id=option.option_id,
                option_code_snapshot=option.option_code_snapshot,
                option_label_snapshot=option.option_label_snapshot,
                clinical_score=option.clinical_score,
                extra_text=option.extra_text, extra_number=option.extra_number,
                extra_unit=option.extra_unit, selected_flag=option.selected_flag,
                creator=actor, updator=actor,
            ))
    db.flush()


def _reject_professional_answers(request, question_rows):
    by_code, by_id = _question_maps(question_rows)
    professional = {r[3].id for r in question_rows
        if staff_only(r[2].scale_snapshot)}
    for key in request.answers:
        resolved = by_code.get(key) or (by_id.get(int(key)) if key.isdigit() else None)
        if resolved and resolved[1].id in professional:
            raise AppError(ErrorCode.ERR_COMMON_002, '专业现场工具仅允许责任职工采集', 403)


def _save_answers(
    db: Session,
    task: CareTask,
    request: QuestionnaireAnswersRequest,
    *,
    actor: str,
    encounter_status: str | None = None,
) -> tuple[list[tuple[AssessmentInstance, AssessmentScale, AssessmentScaleVersion, AssessmentSubmission]], list[int]]:
    """保存草稿答案并返回提交实例与缺失题目。"""
    instance_rows = _load_instance_rows(db, task.id)
    question_rows = _load_question_rows(db, instance_rows)
    by_code, by_id = _question_maps(question_rows)
    _reject_professional_answers(request, question_rows)
    collection_blocks = _collection_blocks(db, task, instance_rows)
    # 先拒绝整份过期请求，不能悄悄丢弃被排除工具的答案或删除历史值。
    for key in request.answers.keys() | request.answer_sources.keys():
        resolved = by_code.get(key) or (by_id.get(int(key)) if key.isdigit() else None)
        if resolved and resolved[0].id in collection_blocks:
            raise AppError(ErrorCode.ERR_COMMON_003, collection_blocks[resolved[0].id], 409)
    instance_rows = [r for r in instance_rows
        if not staff_only(r[2].scale_snapshot) and r[0].id not in collection_blocks]
    if not instance_rows:
        message = ('当前没有可由患者填写的题目，请联系医院职工确认后续安排'
                   if collection_blocks else '本任务需由责任职工现场采集')
        raise AppError(ErrorCode.ERR_COMMON_003, message, 409)
    allowed_versions = {r[2].id for r in instance_rows}
    question_rows = [r for r in question_rows if r[2].id in allowed_versions]
    assist_question_ids, authorization = _resolve_answer_sources(
        db,
        task,
        request,
        question_rows,
        by_code,
        by_id,
        encounter_status,
    )
    options = _load_options(db, [row[3].id for row in question_rows])
    submissions_by_instance: dict[int, AssessmentSubmission] = {}
    for instance, _, version in instance_rows:
        total_questions = sum(
            int(question.required and not question.derived)
            for _, _, row_version, question, _ in question_rows
            if row_version.id == version.id
        )
        submissions_by_instance[instance.id] = _submission_for_instance(
            db,
            instance=instance,
            task=task,
            total_questions=total_questions,
            actor=actor,
        )

    for raw_key, raw_value in request.answers.items():
        resolved = by_code.get(raw_key)
        if resolved is None and raw_key.isdigit():
            resolved = by_id.get(int(raw_key))
        if resolved is None:
            raise AppError(ErrorCode.ERR_COMMON_001, f"题目不存在: {raw_key}")
        instance, question = resolved
        if question.derived:
            raise AppError(
                ErrorCode.ERR_COMMON_001,
                f"题目“{question.question_name}”由系统计算，不能手工填写",
            )
        option_map = {
            option.option_code: option for option in options.get(question.id, [])
        }
        parsed = _parse_value(question, raw_value, option_map)
        _upsert_answer(
            db,
            submission=submissions_by_instance[instance.id],
            question=question,
            parsed=parsed,
            option_map=option_map,
            actor=actor,
            value_source=(
                "assistance_input"
                if question.id in assist_question_ids
                else "patient_input"
            ),
        )

    if assist_question_ids:
        instance_by_question = {
            question.id: instance for instance, _, _, question, _ in question_rows
        }
        for question_id in assist_question_ids:
            submission = submissions_by_instance[instance_by_question[question_id].id]
            submission.submitter_type = "patient_assisted"
            submission.assistance_authorization_id = authorization.id if authorization else None
            submission.updator = actor



    db.flush()
    missing: list[int] = []
    for instance, _, version in instance_rows:
        submission = submissions_by_instance[instance.id]
        required_ids = [
            question.id
            for _, _, row_version, question, _ in question_rows
            if row_version.id == version.id and question.required and not question.derived
        ]
        answered_ids = set(
            db.scalars(
                select(AssessmentAnswer.question_id).where(
                    AssessmentAnswer.submission_id == submission.id,
                    AssessmentAnswer.deleted == 0,
                    valid_assessment_answer_condition(),
                )
            ).all()
        )
        missing.extend(question_id for question_id in required_ids if question_id not in answered_ids)
        submission.total_question_count = len(required_ids)
        submission.answered_question_count = len(answered_ids.intersection(required_ids))
        submission.updator = actor

    return [
        (instance, scale, version, submissions_by_instance[instance.id])
        for instance, scale, version in instance_rows
    ], missing


def save_draft(
    db: Session,
    task_ref: str,
    request: QuestionnaireAnswersRequest,
    *,
    patient_id: int,
    encounter_id: int,
    encounter_status: str | None = None,
) -> QuestionnaireDto:
    """保存患者问卷草稿。"""
    # 与预问诊写入统一采用就诊、任务的加锁顺序。
    _lock_patient_encounter(db, encounter_id)
    task = _resolve_task(db, task_ref, for_update=True)
    _assert_task_access(task, patient_id=patient_id, encounter_id=encounter_id)
    _assert_traditional_task(task)
    _assert_request_task_id(task, request.task_id)
    if task.task_status in {"pending_review", "completed"}:
        _reject_professional_answers(request, _load_question_rows(db, _load_instance_rows(db, task.id)))
        raise AppError(ErrorCode.ERR_COMMON_003, "问卷已提交，当前不可修改", http_status=409)
    try:
        _save_answers(
            db,
            task,
            request,
            actor=f"patient:{patient_id}",
            encounter_status=encounter_status,
        )
        now = datetime.now(UTC)
        if task.started_at is None:
            task.started_at = now
        task.task_status = "in_progress"
        task.updator = f"patient:{patient_id}"
        db.commit()
    except Exception:
        db.rollback()
        raise
    return _build_dto(db, task)


def submit_questionnaire(
    db: Session,
    task_ref: str,
    request: QuestionnaireAnswersRequest,
    *,
    patient_id: int,
    encounter_id: int,
    encounter_status: str | None = None,
) -> QuestionnaireDto:
    """校验并正式提交患者传统问卷。"""
    # 与预问诊写入统一采用就诊、任务的加锁顺序。
    _lock_patient_encounter(db, encounter_id)
    task = _resolve_task(db, task_ref, for_update=True)
    _assert_task_access(task, patient_id=patient_id, encounter_id=encounter_id)
    _assert_traditional_task(task)
    _assert_request_task_id(task, request.task_id)
    if task.task_status in {"pending_review", "completed"}:
        _reject_professional_answers(request, _load_question_rows(db, _load_instance_rows(db, task.id)))
        return _build_dto(db, task)
    try:
        submissions, missing = _save_answers(
            db,
            task,
            request,
            actor=f"patient:{patient_id}",
            encounter_status=encounter_status,
        )
        if missing:
            db.rollback()
            raise AppError(
                ErrorCode.ERR_COMMON_001,
                "请完成全部必填题后再提交，未完成题目: "
                + ",".join(str(item) for item in missing),
            )
        now = datetime.now(UTC)
        for instance, scale, version, submission in submissions:
            answer_ids = list(
                db.scalars(
                    select(AssessmentAnswer.id).where(
                        AssessmentAnswer.submission_id == submission.id,
                        AssessmentAnswer.deleted == 0,
                    )
                ).all()
            )
            _save_score(
                db,
                submission=submission,
                instance=instance,
                version=version,
                scale=scale,
                answer_ids=answer_ids,
                creator=f"patient:{patient_id}",
            )
            submission.submission_status = "submitted"
            submission.submitted_at = now
            submission.updator = f"patient:{patient_id}"
            instance.instance_status = "pending_nurse_review"
            instance.assessed_at = now
            instance.updator = "questionnaire"
        all_instances = _load_instance_rows(db, task.id)
        latest = _latest_submissions(db, [row[0].id for row in all_instances])
        finished = all(row[0].id in latest and latest[row[0].id].submission_status in _FINAL_SUBMISSION_STATUSES for row in all_instances)
        task.task_status = "pending_review" if finished else "in_progress"
        task.completed_at = now if finished else None
        task.updator = f"patient:{patient_id}"
        db.commit()
    except Exception:
        db.rollback()
        raise

    try:
        from app.celery_app.tasks import nursing_plan_worker

        nursing_plan_worker.delay(task.id, False)
    except Exception:
        # 问卷提交已落库，护理计划异步派发失败不影响患者提交结果。
        logger.exception("传统问卷护理计划任务派发失败: task=%s", task.id)
    return _build_dto(db, task)
