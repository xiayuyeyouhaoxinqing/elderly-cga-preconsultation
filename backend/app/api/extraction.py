"""字段抽取路由
作用：提供抽取字段查询接口。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.dependencies import require_staff_or_patient
from app.models.base import get_db
from app.models.patient_task import Patient, PatientEncounter
from app.models.staff_account import StaffAccount
from app.schemas.extraction import ExtractedFieldsResponse, ManualFieldUpdateRequest
from app.schemas.response import ApiResponse, ok
from app.services import extraction_service
from app.services.outpatient_ai_service import SESSION_TYPE, verify_dialog_access

router = APIRouter(prefix="/api/extraction", tags=["extraction"])


@router.get(
    "/{session_no}/fields",
    response_model=ApiResponse[ExtractedFieldsResponse],
    summary="查询会话抽取字段",
)
def get_extracted_fields(
    session_no: str,
    db: Annotated[Session, Depends(get_db)],
    actor: Annotated[
        StaffAccount | tuple[Patient, PatientEncounter],
        Depends(require_staff_or_patient),
    ],
) -> dict:
    """查询会话抽取字段
    作用：返回指定会话的 AI 抽取结果（字段列表）。
    Args:
        - session_no: 会话编号
        - db: 数据库会话
    Return:
        - 抽取字段响应（含 session_id 与 fields 列表）
    """
    patient_id = actor[0].id if isinstance(actor, tuple) else None
    verify_dialog_access(db, session_no, actor)
    return ok(
        extraction_service.get_extracted_fields(
            db,
            session_no,
            patient_id=patient_id,
        )
    )


@router.put(
    "/{session_no}/fields/{question_id}",
    response_model=ApiResponse[ExtractedFieldsResponse],
    summary="医护人工填写抽取字段",
)
def update_manual_field(
    session_no: str,
    question_id: int,
    req: ManualFieldUpdateRequest,
    db: Annotated[Session, Depends(get_db)],
    staff: Annotated[StaffAccount, Depends(require_staff_or_patient)],
) -> dict:
    """保存人工字段；该操作只更新结构化结果，不中断患者对话。"""
    if req.question_id != question_id:
        from app.errors.codes import ErrorCode
        from app.errors.handlers import AppError

        raise AppError(ErrorCode.ERR_COMMON_001, "字段编号不匹配")
    if not isinstance(staff, StaffAccount):
        from app.errors.codes import ErrorCode
        from app.errors.handlers import AppError

        raise AppError(ErrorCode.ERR_COMMON_001, "仅医护可以人工填写字段")
    if verify_dialog_access(db, session_no, staff).interaction_type == SESSION_TYPE:
        from app.errors.codes import ErrorCode
        from app.errors.handlers import AppError

        raise AppError(ErrorCode.ERR_COMMON_003, "门诊 AI 候选需要通过标准工具采集入口核对", 409)
    return ok(
        extraction_service.update_manual_field(
            db,
            session_no,
            req,
            staff_id=staff.id,
        )
    )
