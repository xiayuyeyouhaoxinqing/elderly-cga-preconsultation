"""机构知情同意文书配置与版本服务。

复用既有 consent_document / consent_document_version / consent_clause；发布新版本时
旧已发布版本标记 retired 并结束生效窗，历史任务与原 consent_record 保留原版本。
"""
from __future__ import annotations

from datetime import UTC, datetime
from hashlib import sha256
import json

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import (
    ConsentClause,
    ConsentDocument,
    ConsentDocumentVersion,
    ProtectedFile,
    StaffAccount,
)
from app.schemas.consent_document import (
    ClauseInput,
    ConsentClauseDto,
    ConsentDocumentCreateRequest,
    ConsentDocumentDto,
    ConsentPublishRequest,
    ConsentVersionCreateRequest,
    ConsentVersionDto,
    ConsentVersionUpdateRequest,
)
from app.schemas.protected_file import ProtectedFileDto
from app.services.audit_service import record_audit
from app.services.staff_permissions import require_permission

CLINICAL_STATUSES = frozenset({"pending_clinical", "confirmed"})


def _actor(staff: StaffAccount) -> tuple[int, str, str]:
    name = getattr(staff, "staff_name", None) or getattr(staff, "staff_no", "") or ""
    return int(staff.id), name[:128], (getattr(staff, "role_code", "") or "")[:64]


def content_hash(full_text: str, clauses: list[ClauseInput] | list[ConsentClause]) -> str:
    payload = {
        "full_text": full_text,
        "clauses": [
            {
                "clause_code": c.clause_code,
                "clause_title": c.clause_title,
                "original_content": c.original_content,
                "patient_content": c.patient_content,
                "confirmation_required": bool(c.confirmation_required),
                "teachback_required": bool(c.teachback_required),
                "sort_no": int(c.sort_no),
            }
            for c in clauses
        ],
    }
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256(encoded.encode("utf-8")).hexdigest()


def _validate_clauses(clauses: list[ClauseInput]) -> None:
    codes = [item.clause_code for item in clauses]
    if len(set(codes)) != len(codes):
        raise AppError(ErrorCode.ERR_COMMON_001, "条款编码重复", 422)


def _validate_window(effective_time: datetime | None, expire_time: datetime | None) -> None:
    if effective_time is not None and expire_time is not None and expire_time <= effective_time:
        raise AppError(ErrorCode.ERR_COMMON_001, "失效时间必须晚于生效时间", 422)


def _require_clinical_status(value: str) -> str:
    if value not in CLINICAL_STATUSES:
        raise AppError(ErrorCode.ERR_COMMON_001, "临床确认状态无效", 422)
    return value


def _document(db: Session, document_id: int, *, lock: bool = False) -> ConsentDocument:
    stmt = select(ConsentDocument).where(
        ConsentDocument.id == document_id, ConsentDocument.deleted == 0,
    )
    if lock:
        stmt = stmt.with_for_update()
    document = db.scalar(stmt)
    if document is None:
        raise AppError(ErrorCode.ERR_COMMON_002, "知情同意文书不存在", 404)
    return document


def _version(db: Session, document_id: int, version_id: int, *, lock: bool = False) -> ConsentDocumentVersion:
    stmt = select(ConsentDocumentVersion).where(
        ConsentDocumentVersion.id == version_id,
        ConsentDocumentVersion.consent_document_id == document_id,
        ConsentDocumentVersion.deleted == 0,
    )
    if lock:
        stmt = stmt.with_for_update()
    version = db.scalar(stmt)
    if version is None:
        raise AppError(ErrorCode.ERR_COMMON_002, "知情同意文书版本不存在", 404)
    return version


def _clauses(db: Session, version_id: int) -> list[ConsentClause]:
    return list(db.scalars(
        select(ConsentClause).where(
            ConsentClause.consent_version_id == version_id, ConsentClause.deleted == 0,
        ).order_by(ConsentClause.sort_no, ConsentClause.id)
    ))


def _source_file(db: Session, file_id: int | None) -> ProtectedFile | None:
    if file_id is None:
        return None
    file_row = db.get(ProtectedFile, file_id)
    if (
        file_row is None or file_row.deleted
        or file_row.category != "consent_document_source"
        or file_row.access_scope != "config"
    ):
        raise AppError(ErrorCode.ERR_COMMON_001, "文书源文件不存在或分类/范围不符", 422)
    return file_row


def _clause_dto(clause: ConsentClause) -> ConsentClauseDto:
    return ConsentClauseDto(
        id=clause.id, clause_code=clause.clause_code, clause_title=clause.clause_title,
        original_content=clause.original_content, patient_content=clause.patient_content,
        confirmation_required=bool(clause.confirmation_required),
        teachback_required=bool(clause.teachback_required), sort_no=clause.sort_no,
    )


def _file_dto(row: ProtectedFile | None) -> ProtectedFileDto | None:
    if row is None:
        return None
    return ProtectedFileDto(
        id=row.id, file_no=row.file_no, original_name=row.original_name,
        media_type=row.media_type, byte_size=row.byte_size, sha256=row.sha256,
        category=row.category, created_at=row.create_time,
    )


def _version_dto(db: Session, version: ConsentDocumentVersion) -> ConsentVersionDto:
    file_row = db.get(ProtectedFile, version.source_file_id) if version.source_file_id else None
    return ConsentVersionDto(
        id=version.id, version_code=version.version_code, publish_status=version.publish_status,
        clinical_status=version.clinical_status or "pending_clinical",
        effective_time=version.effective_time, expire_time=version.expire_time,
        full_text=version.full_text, content_hash=version.content_hash,
        clauses=[_clause_dto(item) for item in _clauses(db, version.id)],
        source_file=_file_dto(file_row),
        created_at=version.create_time, updated_at=version.update_time,
    )


def _document_dto(db: Session, document: ConsentDocument) -> ConsentDocumentDto:
    versions = list(db.scalars(
        select(ConsentDocumentVersion).where(
            ConsentDocumentVersion.consent_document_id == document.id,
            ConsentDocumentVersion.deleted == 0,
        ).order_by(ConsentDocumentVersion.id.desc())
    ))
    return ConsentDocumentDto(
        id=document.id, consent_code=document.consent_code, consent_name=document.consent_name,
        consent_type=document.consent_type, status=document.status,
        versions=[_version_dto(db, version) for version in versions],
        created_at=document.create_time, updated_at=document.update_time,
    )


def list_documents(db: Session) -> list[ConsentDocumentDto]:
    docs = db.scalars(
        select(ConsentDocument).where(ConsentDocument.deleted == 0).order_by(ConsentDocument.id.desc())
    )
    return [_document_dto(db, doc) for doc in docs]


def get_document(db: Session, document_id: int) -> ConsentDocumentDto:
    return _document_dto(db, _document(db, document_id))


def create_document(db: Session, staff: StaffAccount, request: ConsentDocumentCreateRequest) -> ConsentDocumentDto:
    require_permission(staff, "consent:write")
    if db.scalar(select(ConsentDocument.id).where(ConsentDocument.consent_code == request.consent_code)):
        raise AppError(ErrorCode.ERR_COMMON_003, "文书编码已存在", 409)
    operator_id, operator_name, operator_role = _actor(staff)
    document = ConsentDocument(
        consent_code=request.consent_code, consent_name=request.consent_name,
        consent_type=request.consent_type, status="active",
        creator=operator_name[:64] or operator_role, updator=operator_name[:64] or operator_role,
    )
    db.add(document)
    db.flush()
    record_audit(
        db, operation_type="create", target_type="consent_document",
        target_id=document.id, target_no=document.consent_code,
        operator_id=operator_id, operator_name=operator_name, operator_role=operator_role,
        after_data={"consent_code": document.consent_code, "consent_name": document.consent_name,
                    "consent_type": document.consent_type},
        diff_summary="创建知情同意文书配置",
    )
    db.commit()
    db.refresh(document)
    return _document_dto(db, document)


def create_version(
    db: Session, staff: StaffAccount, document_id: int, request: ConsentVersionCreateRequest,
) -> ConsentVersionDto:
    require_permission(staff, "consent:write")
    _require_clinical_status(request.clinical_status)
    _validate_clauses(request.clauses)
    _validate_window(request.effective_time, request.expire_time)
    document = _document(db, document_id)
    existing = db.scalar(
        select(ConsentDocumentVersion.id).where(
            ConsentDocumentVersion.consent_document_id == document.id,
            ConsentDocumentVersion.version_code == request.version_code,
        )
    )
    if existing:
        raise AppError(ErrorCode.ERR_COMMON_003, "文书版本编码已存在", 409)
    file_row = _source_file(db, request.source_file_id)
    operator_id, operator_name, operator_role = _actor(staff)
    version = ConsentDocumentVersion(
        consent_document_id=document.id, version_code=request.version_code,
        publish_status="draft", effective_time=request.effective_time, expire_time=request.expire_time,
        full_text=request.full_text, content_hash=content_hash(request.full_text, request.clauses),
        source_file_id=file_row.id if file_row else None,
        clinical_status=request.clinical_status,
        creator=operator_name[:64] or operator_role, updator=operator_name[:64] or operator_role,
    )
    db.add(version)
    db.flush()
    for clause in request.clauses:
        db.add(ConsentClause(
            consent_version_id=version.id, clause_code=clause.clause_code,
            clause_title=clause.clause_title, original_content=clause.original_content,
            patient_content=clause.patient_content,
            confirmation_required=clause.confirmation_required,
            teachback_required=clause.teachback_required, sort_no=clause.sort_no,
        ))
    record_audit(
        db, operation_type="create", target_type="consent_document_version", target_id=version.id,
        target_no=f"{document.consent_code}:{version.version_code}",
        operator_id=operator_id, operator_name=operator_name, operator_role=operator_role,
        after_data={"consent_document_id": document.id, "version_code": version.version_code,
                    "publish_status": "draft", "clinical_status": version.clinical_status,
                    "content_hash": version.content_hash, "source_file_id": version.source_file_id},
        diff_summary="新增知情同意文书草稿版本",
    )
    db.commit()
    db.refresh(version)
    return _version_dto(db, version)


def update_version(
    db: Session, staff: StaffAccount, document_id: int, version_id: int,
    request: ConsentVersionUpdateRequest,
) -> ConsentVersionDto:
    require_permission(staff, "consent:write")
    _validate_clauses(request.clauses or [])
    _validate_window(request.effective_time, request.expire_time)
    document = _document(db, document_id)
    version = _version(db, document_id, version_id, lock=True)
    if version.publish_status != "draft":
        raise AppError(ErrorCode.ERR_COMMON_003, "仅草稿版本可以修改", 409)
    before = {
        "full_text_hash": sha256(version.full_text.encode("utf-8")).hexdigest(),
        "clinical_status": version.clinical_status, "content_hash": version.content_hash,
        "source_file_id": version.source_file_id,
    }
    fields = request.model_fields_set
    if request.clinical_status is not None:
        _require_clinical_status(request.clinical_status)
        version.clinical_status = request.clinical_status
    if "source_file_id" in fields:
        file_row = _source_file(db, request.source_file_id)
        version.source_file_id = file_row.id if file_row else None
    if "effective_time" in fields:
        version.effective_time = request.effective_time
    if "expire_time" in fields:
        version.expire_time = request.expire_time
    _validate_window(version.effective_time, version.expire_time)
    version.full_text = request.full_text
    if request.clauses is not None:
        db.execute(delete(ConsentClause).where(ConsentClause.consent_version_id == version.id))
        db.flush()
        for clause in request.clauses:
            db.add(ConsentClause(
                consent_version_id=version.id, clause_code=clause.clause_code,
                clause_title=clause.clause_title, original_content=clause.original_content,
                patient_content=clause.patient_content,
                confirmation_required=clause.confirmation_required,
                teachback_required=clause.teachback_required, sort_no=clause.sort_no,
            ))
        db.flush()
    current_clauses = list(db.scalars(
        select(ConsentClause).where(ConsentClause.consent_version_id == version.id)
    )) if request.clauses is None else []
    version.content_hash = content_hash(
        version.full_text,
        current_clauses if request.clauses is None else request.clauses,
    )
    operator_id, operator_name, operator_role = _actor(staff)
    version.updator = operator_name[:64] or operator_role
    record_audit(
        db, operation_type="update", target_type="consent_document_version", target_id=version.id,
        target_no=f"{document.consent_code}:{version.version_code}",
        operator_id=operator_id, operator_name=operator_name, operator_role=operator_role,
        before_data=before,
        after_data={"full_text_hash": sha256(version.full_text.encode("utf-8")).hexdigest(),
                    "clinical_status": version.clinical_status, "content_hash": version.content_hash,
                    "source_file_id": version.source_file_id},
        diff_summary="修改知情同意文书草稿版本",
    )
    db.commit()
    db.refresh(version)
    return _version_dto(db, version)


def publish_version(
    db: Session, staff: StaffAccount, document_id: int, version_id: int,
    request: ConsentPublishRequest,
) -> ConsentVersionDto:
    require_permission(staff, "consent:write")
    clinical_status = _require_clinical_status(request.clinical_status)
    document = _document(db, document_id, lock=True)
    version = _version(db, document_id, version_id, lock=True)
    if version.publish_status != "draft":
        raise AppError(ErrorCode.ERR_COMMON_003, "仅草稿版本可以发布", 409)
    if not version.full_text.strip():
        raise AppError(ErrorCode.ERR_COMMON_001, "文书全文为空，不能发布", 422)
    now = datetime.now(UTC)
    effective_time = request.effective_time or version.effective_time or now
    _validate_window(effective_time, version.expire_time)
    previous = list(db.scalars(
        select(ConsentDocumentVersion).where(
            ConsentDocumentVersion.consent_document_id == document.id,
            ConsentDocumentVersion.publish_status == "published",
            ConsentDocumentVersion.id != version.id,
            ConsentDocumentVersion.deleted == 0,
        ).with_for_update()
    ))
    retired_ids: list[int] = []
    for old in previous:
        old.publish_status = "retired"
        old.expire_time = now if old.expire_time is None or old.expire_time > now else old.expire_time
        old.updator = (_actor(staff)[1] or _actor(staff)[2])[:64]
        retired_ids.append(old.id)
    version.publish_status = "published"
    version.clinical_status = clinical_status
    version.effective_time = effective_time
    operator_id, operator_name, operator_role = _actor(staff)
    version.updator = operator_name[:64] or operator_role
    record_audit(
        db, operation_type="publish", target_type="consent_document_version",
        target_id=version.id, target_no=f"{document.consent_code}:{version.version_code}",
        operator_id=operator_id, operator_name=operator_name, operator_role=operator_role,
        before_data={"publish_status": "draft"},
        after_data={"publish_status": "published", "clinical_status": clinical_status,
                    "effective_time": effective_time.isoformat(), "retired_version_ids": retired_ids},
        diff_summary=f"发布知情同意文书版本：{request.note}" if request.note else "发布知情同意文书版本",
    )
    db.commit()
    db.refresh(version)
    return _version_dto(db, version)
