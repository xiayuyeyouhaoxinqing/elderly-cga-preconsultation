"""机构知情同意文书配置、版本与发布接口。"""
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.dependencies import require_config_reader, require_consent_writer
from app.models.base import get_db
from app.models.staff_account import StaffAccount
from app.schemas.consent_document import (
    ConsentDocumentCreateRequest,
    ConsentDocumentDto,
    ConsentPublishRequest,
    ConsentVersionCreateRequest,
    ConsentVersionDto,
    ConsentVersionUpdateRequest,
)
from app.schemas.response import ApiResponse, ok
from app.services import consent_document_service

router = APIRouter(prefix="/api/consent-documents", tags=["consent-documents"])
Db = Annotated[Session, Depends(get_db)]
Reader = Annotated[StaffAccount, Depends(require_config_reader)]
Writer = Annotated[StaffAccount, Depends(require_consent_writer)]


@router.get("", response_model=ApiResponse[list[ConsentDocumentDto]], summary="查询知情同意文书配置")
def list_consent_documents(db: Db, _: Reader) -> dict:
    return ok(consent_document_service.list_documents(db))


@router.post("", response_model=ApiResponse[ConsentDocumentDto], summary="创建知情同意文书主档")
def create_consent_document(body: ConsentDocumentCreateRequest, db: Db, staff: Writer) -> dict:
    return ok(consent_document_service.create_document(db, staff, body))


@router.get("/{document_id}", response_model=ApiResponse[ConsentDocumentDto], summary="查看文书及版本")
def get_consent_document(document_id: int, db: Db, _: Reader) -> dict:
    return ok(consent_document_service.get_document(db, document_id))


@router.post(
    "/{document_id}/versions",
    response_model=ApiResponse[ConsentVersionDto],
    summary="新建知情同意文书草稿版本",
)
def create_consent_version(
    document_id: int, body: ConsentVersionCreateRequest, db: Db, staff: Writer,
) -> dict:
    return ok(consent_document_service.create_version(db, staff, document_id, body))


@router.put(
    "/{document_id}/versions/{version_id}",
    response_model=ApiResponse[ConsentVersionDto],
    summary="修改知情同意文书草稿版本",
)
def update_consent_version(
    document_id: int, version_id: int, body: ConsentVersionUpdateRequest, db: Db, staff: Writer,
) -> dict:
    return ok(consent_document_service.update_version(db, staff, document_id, version_id, body))


@router.post(
    "/{document_id}/versions/{version_id}/publish",
    response_model=ApiResponse[ConsentVersionDto],
    summary="发布知情同意文书版本",
)
def publish_consent_version(
    document_id: int, version_id: int, body: ConsentPublishRequest, db: Db, staff: Writer,
) -> dict:
    return ok(consent_document_service.publish_version(db, staff, document_id, version_id, body))
