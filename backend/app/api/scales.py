"""量表路由
作用：提供已发布量表查询接口。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.dependencies import require_scale_reader
from app.models.base import get_db
from app.models.staff_account import StaffAccount
from app.schemas.response import ApiResponse, ok
from app.schemas.scale import AssessmentScaleDto, ScalePreviewDto
from app.services import scale_service

router = APIRouter(prefix="/api/scales", tags=["scales"])


@router.get(
    "",
    response_model=ApiResponse[list[AssessmentScaleDto]],
    summary="查询已发布量表列表",
)
def list_published_scales(
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[StaffAccount, Depends(require_scale_reader)],
    keyword: Annotated[str | None, Query(max_length=50)] = None,
) -> dict:
    """查询已发布量表列表
    作用：返回当前生效且已发布的量表版本，含非衍生题目计数。
    Args:
        - db: 数据库会话
    Return:
        - 已发布量表列表
    """
    return ok(scale_service.list_published_scales(db, keyword=keyword))


@router.get("/{scale_id}/preview", response_model=ApiResponse[ScalePreviewDto], summary="预览当前已发布量表版本")
def preview_published_scale(
    scale_id: int,
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[StaffAccount, Depends(require_scale_reader)],
    version_code: Annotated[str, Query(min_length=1, max_length=64)],
) -> dict:
    """仅职工可读；版本已失效时拒绝预览，避免悄悄切换内容。"""
    return ok(scale_service.preview_published_scale(db, scale_id, version_code))
