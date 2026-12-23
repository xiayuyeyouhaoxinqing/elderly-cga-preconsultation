"""评估任务路由
作用：提供任务创建与详情查询接口。
"""

from __future__ import annotations

from app.services import standard_collection_service

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.dependencies import (
    require_assessment_patient,
    require_patient,
    require_staff,
    require_staff_or_assessment_patient,
)
from app.models.base import get_db
from app.models.patient_task import Patient, PatientEncounter
from app.models.staff_account import StaffAccount
from app.schemas.assessment_consent import AssessmentConsentDecision, AssessmentConsentDto
from app.schemas.assessment_report import AssessmentReportDto
from app.schemas.assessment_review import AssessmentReviewRequest
from app.schemas.assistance_authorization import (
    AssistanceAuthorizationDto,
    AssistanceAuthorizationRequest,
    AssistanceAuthorizationRevokeRequest,
)
from app.schemas.education_understanding import (
    EducationUnderstandingDto,
    EducationUnderstandingReviewRequest,
)
from app.schemas.interaction_tools import (
    EducationAcknowledgeRequest,
    HandoffRequest,
    HandoffResolveRequest,
)
from app.schemas.nursing_plan import (
    NursingPlanDto,
    NursingPlanGenerateRequest,
    NursingPlanUpdateRequest,
)
from app.schemas.preconsultation import (
    PreconsultationDto,
    PreconsultationReview,
    PreconsultationWrite,
)
from app.schemas.questionnaire import (
    QuestionnaireAnswersRequest,
    QuestionnaireDto,
)
from app.schemas.response import ApiResponse, ok
from app.schemas.task import BackendTaskDto, CreateTaskRequest, CreateTaskResponse
from app.services import (
    assessment_consent_service,
    assessment_report_service,
    assistance_authorization_service,
    education_understanding_service,
    preconsultation_service,
    questionnaire_service,
    task_service,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/{task_ref}/preconsultation", response_model=ApiResponse[PreconsultationDto])
def get_preconsultation(
    task_ref: str, db: DbSession,
    access: Annotated[StaffAccount | tuple[Patient, PatientEncounter], Depends(require_staff_or_assessment_patient)],
) -> dict:
    return ok(preconsultation_service.get_preconsultation(db, task_ref, access))


@router.put("/{task_ref}/preconsultation", response_model=ApiResponse[PreconsultationDto])
def save_preconsultation(
    task_ref: str, req: PreconsultationWrite, db: DbSession,
    access: Annotated[tuple[Patient, PatientEncounter], Depends(require_assessment_patient)],
) -> dict:
    return ok(preconsultation_service.write_preconsultation(db, task_ref, req, access))


@router.post("/{task_ref}/preconsultation/review", response_model=ApiResponse[PreconsultationDto])
def review_preconsultation(
    task_ref: str, req: PreconsultationReview, db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    return ok(preconsultation_service.write_preconsultation(db, task_ref, req, staff))


@router.post("", response_model=ApiResponse[CreateTaskResponse], summary="创建评估任务")
def create_task(
    req: CreateTaskRequest,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """创建评估任务
    Args:
        - req: 创建任务请求
        - db: 数据库会话
    Return:
        - CreateTaskResponse: 任务创建响应（裸载荷）
    """
    authenticated_request = req.model_copy(
        update={"assigned_nurse_id": staff.id},
    )
    return ok(task_service.create_task(db, authenticated_request))


@router.get(
    "",
    response_model=ApiResponse[list[BackendTaskDto]],
    summary="查询当前医护负责的全部任务",
)
def list_staff_tasks(
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """返回当前登录医护负责的历史与进行中任务。"""
    return ok(task_service.list_staff_tasks(db, staff_id=staff.id))


@router.get(
    "/{task_ref}",
    response_model=ApiResponse[BackendTaskDto],
    summary="获取任务详情",
)
def get_task(
    task_ref: str,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """获取任务详情
    Args:
        - task_ref: 任务主键或任务编号
        - db: 数据库会话
    Return:
        - BackendTaskDto: 任务详情（裸载荷）
    """
    return ok(task_service.get_task(db, task_ref, staff_id=staff.id))


AssessmentPatient = Annotated[tuple[Patient, PatientEncounter], Depends(require_assessment_patient)]


@router.get("/{task_ref}/assessment-consent", response_model=ApiResponse[AssessmentConsentDto])
def get_assessment_consent(task_ref: str, db: DbSession, context: AssessmentPatient) -> dict:
    """读取本次门诊任务绑定的知情同意原文。"""
    return ok(assessment_consent_service.patient_assessment_consent(db, task_ref, *context))


@router.put("/{task_ref}/assessment-consent", response_model=ApiResponse[AssessmentConsentDto])
def decide_assessment_consent(
    task_ref: str, req: AssessmentConsentDecision, db: DbSession, context: AssessmentPatient,
) -> dict:
    """保存已核验患者对当前文书版本的明确决定。"""
    return ok(assessment_consent_service.patient_assessment_consent(
        db, task_ref, *context, decision=req,
    ))


@router.get(
    "/{task_ref}/assistance-authorization",
    response_model=ApiResponse[AssistanceAuthorizationDto],
    summary="读取门诊评估协助授权",
)
def get_assistance_authorization(
    task_ref: str,
    db: DbSession,
    access: Annotated[
        StaffAccount | tuple[Patient, PatientEncounter],
        Depends(require_staff_or_assessment_patient),
    ],
) -> dict:
    """患者读取本人授权，职工读取本人负责任务的授权状态。"""
    if isinstance(access, tuple):
        patient, encounter = access
        return ok(assistance_authorization_service.get_authorization(
            db, task_ref, patient_id=patient.id, encounter_id=encounter.id,
        ))
    return ok(assistance_authorization_service.get_authorization(
        db, task_ref, staff_id=access.id,
    ))


@router.put(
    "/{task_ref}/assistance-authorization",
    response_model=ApiResponse[AssistanceAuthorizationDto],
    summary="患者授权或更换协助人",
)
def authorize_assistance(
    task_ref: str,
    req: AssistanceAuthorizationRequest,
    db: DbSession,
    context: AssessmentPatient,
) -> dict:
    """在本人已同意门诊评估后登记协助人及可协助范围。"""
    patient, encounter = context
    return ok(assistance_authorization_service.authorize_assistance(
        db,
        task_ref,
        req,
        patient_id=patient.id,
        encounter_id=encounter.id,
        encounter_status=encounter.encounter_status,
    ))


@router.post(
    "/{task_ref}/assistance-authorization/revoke",
    response_model=ApiResponse[AssistanceAuthorizationDto],
    summary="撤销门诊评估协助授权",
)
def revoke_assistance(
    task_ref: str,
    req: AssistanceAuthorizationRevokeRequest,
    db: DbSession,
    access: Annotated[
        StaffAccount | tuple[Patient, PatientEncounter],
        Depends(require_staff_or_assessment_patient),
    ],
) -> dict:
    """患者本人或责任职工撤销当前生效授权，保留撤销原因。"""
    if isinstance(access, tuple):
        patient, encounter = access
        return ok(assistance_authorization_service.revoke_assistance(
            db, task_ref, req, patient_id=patient.id, encounter_id=encounter.id,
        ))
    return ok(assistance_authorization_service.revoke_assistance(
        db, task_ref, req, staff_id=access.id,
    ))


@router.get('/{task_ref}/standard-tools', summary='读取责任职工标准工具采集')
def list_standard_tools(task_ref: str, db: DbSession, staff: Annotated[StaffAccount, Depends(require_staff)]) -> dict:
    return ok(standard_collection_service.list_tools(db, task_ref, staff))


@router.post('/{task_ref}/standard-tools/{instance_id}', summary='追加责任职工标准工具采集')
def collect_standard_tool(task_ref: str, instance_id: int, req: standard_collection_service.StandardCollectionRequest,
                          db: DbSession, staff: Annotated[StaffAccount, Depends(require_staff)]) -> dict:
    return ok(standard_collection_service.collect(db, task_ref, instance_id, req, staff))


@router.get(
    "/{task_ref}/questionnaire",
    response_model=ApiResponse[QuestionnaireDto],
    summary="查询传统问卷",
)
def get_questionnaire(
    task_ref: str,
    db: DbSession,
    access: Annotated[
        StaffAccount | tuple[Patient, PatientEncounter],
        Depends(require_staff_or_assessment_patient),
    ],
) -> dict:
    """查询当前任务绑定的传统问卷及患者最新提交。"""
    if isinstance(access, tuple):
        patient, encounter = access
        assessment_consent_service.require_assessment_consent(db, task_ref, patient, encounter)
        return ok(
            questionnaire_service.get_questionnaire(
                db,
                task_ref,
                patient_id=patient.id,
                encounter_id=encounter.id,
            )
        )
    return ok(
        questionnaire_service.get_questionnaire(
            db,
            task_ref,
            staff_id=access.id,
        )
    )


@router.put(
    "/{task_ref}/questionnaire/draft",
    response_model=ApiResponse[QuestionnaireDto],
    summary="保存传统问卷草稿",
)
def save_questionnaire_draft(
    task_ref: str,
    req: QuestionnaireAnswersRequest,
    db: DbSession,
    patient_context: Annotated[
        tuple[Patient, PatientEncounter],
        Depends(require_assessment_patient),
    ],
) -> dict:
    """保存患者传统问卷草稿，支持刷新和断点续答。"""
    patient, encounter = patient_context
    assessment_consent_service.require_assessment_consent(db, task_ref, patient, encounter)
    return ok(
        questionnaire_service.save_draft(
            db,
            task_ref,
            req,
            patient_id=patient.id,
            encounter_id=encounter.id,
            encounter_status=encounter.encounter_status,
        )
    )


@router.post(
    "/{task_ref}/questionnaire/submit",
    response_model=ApiResponse[QuestionnaireDto],
    summary="提交传统问卷",
)
def submit_questionnaire(
    task_ref: str,
    req: QuestionnaireAnswersRequest,
    db: DbSession,
    patient_context: Annotated[
        tuple[Patient, PatientEncounter],
        Depends(require_assessment_patient),
    ],
) -> dict:
    """校验所有必填题并正式提交患者传统问卷。"""
    patient, encounter = patient_context
    assessment_consent_service.require_assessment_consent(db, task_ref, patient, encounter)
    return ok(
        questionnaire_service.submit_questionnaire(
            db,
            task_ref,
            req,
            patient_id=patient.id,
            encounter_id=encounter.id,
            encounter_status=encounter.encounter_status,
        )
    )


@router.get(
    "/{task_ref}/assessment-report",
    response_model=ApiResponse[AssessmentReportDto],
    summary="生成门诊评估报告",
)
def get_assessment_report(
    task_ref: str,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """汇总问卷答案、逐题来源与不可代答项，供护士打印归档。"""
    return ok(
        assessment_report_service.build_report(db, task_ref, staff_id=staff.id)
    )


@router.post(
    "/{task_ref}/preparation/retry",
    response_model=ApiResponse[BackendTaskDto],
    summary="重试 AI 首问准备",
)
def retry_task_preparation(
    task_ref: str,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """重试准备失败的 AI 任务，不重复创建任务记录。"""
    return ok(
        task_service.retry_task_preparation(
            db,
            task_ref,
            staff_id=staff.id,
        )
    )


@router.post(
    "/{task_ref}/handoff",
    response_model=ApiResponse[dict],
    summary="患者主动呼叫医护人员",
)
def request_handoff(
    task_ref: str,
    req: HandoffRequest,
    db: DbSession,
    patient_context: Annotated[
        tuple[Patient, PatientEncounter],
        Depends(require_patient),
    ],
) -> dict:
    """保存人工介入状态并推送责任护士全局提醒。"""
    from app.services import tool_interaction_service

    patient, _ = patient_context
    return ok(
        tool_interaction_service.request_handoff(
            db,
            task_ref,
            req,
            patient_id=patient.id,
        )
    )


@router.post(
    "/{task_ref}/handoff/resolve",
    response_model=ApiResponse[dict],
    summary="医护人员处理人工介入请求",
)
def resolve_handoff(
    task_ref: str,
    req: HandoffResolveRequest,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """解除人工介入状态，并向患者端发布处理完成事件。"""
    from app.services import tool_interaction_service

    return ok(
        tool_interaction_service.resolve_handoff(
            db,
            task_ref,
            req,
            staff_id=staff.id,
            staff_no=staff.staff_no,
            staff_name=staff.staff_name,
        )
    )


@router.post(
    "/{task_ref}/education/acknowledge",
    response_model=ApiResponse[dict],
    summary="患者确认已阅读医学宣教",
)
def acknowledge_education(
    task_ref: str,
    req: EducationAcknowledgeRequest,
    db: DbSession,
    patient_context: Annotated[
        tuple[Patient, PatientEncounter],
        Depends(require_patient),
    ],
) -> dict:
    """保存患者阅读宣教材料的结果，并向医护端推送状态事件。"""
    from app.services import tool_interaction_service

    patient, _ = patient_context
    return ok(
        tool_interaction_service.acknowledge_education(
            db,
            task_ref,
            req,
            patient_id=patient.id,
        )
    )


@router.get(
    "/{task_ref}/education-understanding",
    response_model=ApiResponse[EducationUnderstandingDto],
    summary="查询分级宣教掌握度看板",
)
def get_education_understanding(
    task_ref: str,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """汇总任务下宣教材料的分级、患者确认与护士复核掌握度。"""
    return ok(
        education_understanding_service.build_understanding(
            db, task_ref, staff_id=staff.id
        )
    )


@router.post(
    "/{task_ref}/education-understanding/{material_id}/review",
    response_model=ApiResponse[EducationUnderstandingDto],
    summary="记录宣教掌握度复核",
)
def review_education_understanding(
    task_ref: str,
    material_id: str,
    req: EducationUnderstandingReviewRequest,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """追加一条护士复核事件，并返回刷新后的掌握度看板。"""
    return ok(
        education_understanding_service.record_review(
            db,
            task_ref,
            material_id,
            req,
            staff=staff,
        )
    )


@router.get(
    "/{task_ref}/nursing-plan",
    response_model=ApiResponse[NursingPlanDto | None],
    summary="查询患者画像与护理计划",
)
def get_nursing_plan(
    task_ref: str,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """查询任务最近一次患者画像和护理计划。"""
    from app.services import nursing_plan_service

    return ok(
        nursing_plan_service.get_nursing_plan(
            db,
            task_ref,
            staff_id=staff.id,
        )
    )


@router.post(
    "/{task_ref}/review",
    response_model=ApiResponse[dict],
    summary="保存护士评估复核结果",
)
def submit_assessment_review(
    task_ref: str,
    req: AssessmentReviewRequest,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """保存护士独立结果、最终结果和差异原因。"""
    from app.services import assessment_review_service

    return ok(
        assessment_review_service.submit_assessment_review(
            db,
            task_ref,
            req,
            staff_id=staff.id,
        )
    )


@router.post(
    "/{task_ref}/nursing-plan/generate",
    response_model=ApiResponse[NursingPlanDto],
    summary="生成或重新生成护理计划草案",
)
async def generate_nursing_plan(
    task_ref: str,
    req: NursingPlanGenerateRequest,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """使用真实模型生成患者画像和护理计划 AI 草案。"""
    from app.services import nursing_plan_service

    return ok(
        await nursing_plan_service.generate_nursing_plan(
            db,
            task_ref,
            staff_id=staff.id,
            force=req.force,
        )
    )


@router.put(
    "/{task_ref}/nursing-plan",
    response_model=ApiResponse[NursingPlanDto],
    summary="编辑护理计划草案",
)
def update_nursing_plan(
    task_ref: str,
    req: NursingPlanUpdateRequest,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """保存护士对护理计划摘要和明细的编辑与处置。"""
    from app.services import nursing_plan_service

    return ok(
        nursing_plan_service.update_nursing_plan(
            db,
            task_ref,
            req,
            staff_id=staff.id,
            operator=staff.staff_no,
        )
    )


@router.post(
    "/{task_ref}/nursing-plan/confirm",
    response_model=ApiResponse[NursingPlanDto],
    summary="确认护理计划",
)
def confirm_nursing_plan(
    task_ref: str,
    db: DbSession,
    staff: Annotated[StaffAccount, Depends(require_staff)],
) -> dict:
    """由责任护士确认最终护理指导方案。"""
    from app.services import nursing_plan_service

    return ok(
        nursing_plan_service.confirm_nursing_plan(
            db,
            task_ref,
            staff_id=staff.id,
            operator=staff.staff_no,
        )
    )
