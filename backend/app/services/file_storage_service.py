"""受保护文件存储服务。

负责大小/类型/空文件校验、文件名净化、内容摘要、受控目录写入与读取授权。
文件本体保存在 backend/storage/protected（可配置），不进入公开静态目录。
"""
from __future__ import annotations

from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from typing import Iterable
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.configs.app_config import get_app_config
from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models.attachment import ProtectedFile

ALLOWED_CATEGORIES = frozenset({
    "field_evidence",
    "report_export",
    "consent_document_source",
    "other",
})
ALLOWED_SCOPES = frozenset({"task", "patient", "config"})
ALLOWED_UPLOADER_TYPES = frozenset({"staff", "patient", "system"})
CLINICAL_ROLES = frozenset({"nurse", "assessor", "doctor"})


def storage_root(root: str | Path | None = None) -> Path:
    """解析受保护文件根目录；相对配置以 backend 目录为基准。"""
    if root is not None:
        return Path(root).resolve()
    configured = get_app_config().files.root_dir
    backend_root = Path(__file__).resolve().parents[2]
    if configured:
        candidate = Path(configured)
        if not candidate.is_absolute():
            candidate = backend_root / candidate
        return candidate.resolve()
    return (backend_root / "storage" / "protected").resolve()


def _limits(
    max_bytes: int | None,
    allowed_media_types: Iterable[str] | None,
) -> tuple[int, frozenset[str]]:
    config = get_app_config().files
    limit = int(max_bytes if max_bytes is not None else config.max_bytes)
    allowed = frozenset(
        str(item).strip().lower()
        for item in (allowed_media_types if allowed_media_types is not None else config.allowed_media_types)
    )
    return limit, allowed


def sanitize_filename(filename: str | None) -> str:
    """仅保留展示用文件名，去掉路径分隔符、控制字符与首尾点号。"""
    raw = str(filename or "").replace("\\", "/")
    name = raw.rsplit("/", 1)[-1]
    cleaned = "".join(ch for ch in name if ch.isprintable() and ch not in "\x00").strip().strip(".")
    return cleaned[:255] or "file"


def validate_upload(
    *,
    data: bytes,
    media_type: str,
    max_bytes: int | None = None,
    allowed_media_types: Iterable[str] | None = None,
) -> tuple[int, str]:
    """校验上传内容并返回 (字节数, 摘要)。内容为空、超限或类型不符直接拒绝。"""
    if not data:
        raise AppError(ErrorCode.ERR_COMMON_001, "文件内容为空", 422)
    limit, allowed = _limits(max_bytes, allowed_media_types)
    if len(data) > limit:
        raise AppError(ErrorCode.ERR_FILE_003, "文件超过大小上限", 413)
    normalized = str(media_type or "").strip().lower()
    if normalized not in allowed:
        raise AppError(ErrorCode.ERR_FILE_002, "文件类型不在允许范围", 422)
    return len(data), sha256(data).hexdigest()


def _safe_path(root: Path, storage_key: str) -> Path:
    base = root.resolve()
    target = (base / storage_key).resolve()
    if target != base and base not in target.parents:
        raise AppError(ErrorCode.ERR_COMMON_001, "非法存储路径", 422)
    return target


def write_storage(data: bytes, storage_key: str, *, root: str | Path | None = None) -> Path:
    """原子写入文件并返回落盘路径；失败清理临时文件。"""
    base = storage_root(root)
    path = _safe_path(base, storage_key)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = path.with_name(f"{path.name}.tmp-{uuid4().hex}")
    try:
        temp_path.write_bytes(data)
        temp_path.replace(path)
    except Exception:
        temp_path.unlink(missing_ok=True)
        raise
    return path


def _storage_key(category: str) -> str:
    if category not in ALLOWED_CATEGORIES:
        raise AppError(ErrorCode.ERR_COMMON_001, "文件分类无效", 422)
    return f"{category}/{uuid4().hex}"


def _file_no(now: datetime) -> str:
    return f"PF-{now:%Y%m%d}-{uuid4().hex[:16].upper()}"


def _validate_scope(
    access_scope: str,
    task_id: int | None,
    patient_id: int | None,
) -> None:
    if access_scope not in ALLOWED_SCOPES:
        raise AppError(ErrorCode.ERR_COMMON_001, "文件访问范围无效", 422)
    if access_scope == "task" and (task_id is None or patient_id is None):
        raise AppError(ErrorCode.ERR_COMMON_001, "任务范围文件必须关联任务与患者", 422)
    if access_scope == "patient" and patient_id is None:
        raise AppError(ErrorCode.ERR_COMMON_001, "患者范围文件必须关联患者", 422)
    if access_scope == "config" and (task_id is not None or patient_id is not None):
        raise AppError(ErrorCode.ERR_COMMON_001, "配置范围文件不能关联任务或患者", 422)


def save_bytes(
    db: Session,
    *,
    data: bytes,
    filename: str,
    media_type: str,
    category: str,
    uploader_type: str,
    uploader_id: int | None = None,
    task_id: int | None = None,
    patient_id: int | None = None,
    access_scope: str | None = None,
    root: str | Path | None = None,
    max_bytes: int | None = None,
    allowed_media_types: Iterable[str] | None = None,
    now: datetime | None = None,
) -> ProtectedFile:
    """校验并保存受保护文件，返回元数据；不提交事务，由调用方 commit。"""
    if category not in ALLOWED_CATEGORIES:
        raise AppError(ErrorCode.ERR_COMMON_001, "文件分类无效", 422)
    if uploader_type not in ALLOWED_UPLOADER_TYPES:
        raise AppError(ErrorCode.ERR_COMMON_001, "上传者类型无效", 422)
    scope = access_scope or ("task" if task_id is not None else "patient" if patient_id is not None else "config")
    _validate_scope(scope, task_id, patient_id)
    size, digest = validate_upload(
        data=data,
        media_type=media_type,
        max_bytes=max_bytes,
        allowed_media_types=allowed_media_types,
    )
    timestamp = now or datetime.now(UTC)
    key = _storage_key(category)
    write_storage(data, key, root=root)
    record = ProtectedFile(
        file_no=_file_no(timestamp),
        storage_key=key,
        original_name=sanitize_filename(filename),
        media_type=str(media_type).strip().lower(),
        byte_size=size,
        sha256=digest,
        category=category,
        task_id=task_id,
        patient_id=patient_id,
        uploader_type=uploader_type,
        uploader_id=uploader_id,
        access_scope=scope,
    )
    try:
        db.add(record)
        db.flush()
    except Exception:
        _safe_path(storage_root(root), key).unlink(missing_ok=True)
        raise
    return record


def get_file(db: Session, file_no: str) -> ProtectedFile:
    record = db.scalar(
        select(ProtectedFile).where(ProtectedFile.file_no == file_no, ProtectedFile.deleted == 0)
    )
    if record is None:
        raise AppError(ErrorCode.ERR_FILE_001, "文件不存在或不可读", 404)
    return record


def authorize_read(
    record: ProtectedFile,
    *,
    actor_role: str,
    actor_id: int | None = None,
    allowed_staff_ids: set[int] | frozenset[int] | None = None,
    patient_id: int | None = None,
) -> None:
    """对象级读取授权；匿名、跨任务/跨患者或能力不足一律拒绝（fail-closed）。"""
    if actor_role == "patient":
        if (
            record.access_scope in {"task", "patient"}
            and patient_id is not None
            and record.patient_id == patient_id
        ):
            return
        raise AppError(ErrorCode.ERR_FILE_004, "无权访问该文件", 403)
    if record.access_scope == "config":
        if actor_role in {"config_admin", "doctor"}:
            return
        raise AppError(ErrorCode.ERR_FILE_004, "无权访问该文件", 403)
    if actor_role in CLINICAL_ROLES:
        if allowed_staff_ids is not None and actor_id is not None and actor_id in allowed_staff_ids:
            return
        raise AppError(ErrorCode.ERR_FILE_004, "无权访问该文件", 403)
    raise AppError(ErrorCode.ERR_FILE_004, "无权访问该文件", 403)


def read_bytes(record: ProtectedFile, *, root: str | Path | None = None) -> bytes:
    base = storage_root(root)
    path = _safe_path(base, record.storage_key)
    if not path.is_file():
        raise AppError(ErrorCode.ERR_FILE_001, "文件不存在或不可读", 404)
    try:
        # 按上传时的长度限读，不能把被替换的大文件全量载入内存。
        with path.open("rb") as source:
            data = source.read(record.byte_size + 1)
    except OSError as exc:
        raise AppError(ErrorCode.ERR_FILE_001, "文件不存在或不可读", 404) from exc
    if len(data) != record.byte_size or sha256(data).hexdigest() != record.sha256:
        raise AppError(ErrorCode.ERR_FILE_001, "文件内容与上传记录不一致，请重新上传", 409)
    return data


def discard_uncommitted_file(record: ProtectedFile, *, root: str | Path | None = None) -> None:
    """清理由调用方确认还未提交的文件。"""
    _safe_path(storage_root(root), record.storage_key).unlink(missing_ok=True)


def open_protected_file(
    db: Session,
    file_no: str,
    *,
    actor_role: str,
    actor_id: int | None = None,
    allowed_staff_ids: set[int] | frozenset[int] | None = None,
    patient_id: int | None = None,
    root: str | Path | None = None,
) -> tuple[ProtectedFile, bytes]:
    """按编号读取受保护文件：先鉴权后读盘；匿名/跨范围拒绝。"""
    record = get_file(db, file_no)
    authorize_read(
        record,
        actor_role=actor_role,
        actor_id=actor_id,
        allowed_staff_ids=allowed_staff_ids,
        patient_id=patient_id,
    )
    return record, read_bytes(record, root=root)
