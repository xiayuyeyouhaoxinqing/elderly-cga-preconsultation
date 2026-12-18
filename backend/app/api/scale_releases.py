"""配置管理员上传、医生审核的独立入口。"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import require_config_reader, require_config_writer
from app.models.base import get_db
from app.models.staff_account import StaffAccount
from app.schemas.response import ApiResponse, ok
from app.schemas.scale_release import ScaleReleaseDto, ReleaseCommand
from app.services import scale_release_service as service

router = APIRouter(prefix='/api/scale-releases', tags=['scale-releases'])
Db = Annotated[Session, Depends(get_db)]
Reader = Annotated[StaffAccount, Depends(require_config_reader)]
Writer = Annotated[StaffAccount, Depends(require_config_writer)]


@router.get('', response_model=ApiResponse[list[ScaleReleaseDto]])
def list_versions(db: Db, _: Reader, before_id: Annotated[int | None, Query(gt=0)] = None,
                  limit: Annotated[int, Query(ge=1, le=100)] = 50):
    return ok(service.list_releases(db, before_id=before_id, limit=limit))


@router.post('', response_model=ApiResponse[ScaleReleaseDto], summary='上传结构化JSON为固定草稿')
async def upload_version(request: Request, db: Db, staff: Writer):
    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
        raise service._error('请上传UTF-8结构化JSON', 415)
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > service.MAX_UPLOAD_BYTES: raise service._error('量表JSON不能超过1MiB', 413)
    data = service.parse_upload(bytes(raw))
    return ok(await run_in_threadpool(service.upload_scale, db, staff, data))


@router.get('/{version_id}', response_model=ApiResponse[ScaleReleaseDto])
def get_version(version_id: int, db: Db, _: Reader):
    return ok(service.get_release(db, version_id))


@router.post('/{version_id}/{action}', response_model=ApiResponse[ScaleReleaseDto])
def change_status(version_id: int, action: Literal['submit', 'return', 'publish'],
                  body: ReleaseCommand, db: Db, staff: Reader):
    return ok(service.transition_release(db, staff, version_id, action, body))
