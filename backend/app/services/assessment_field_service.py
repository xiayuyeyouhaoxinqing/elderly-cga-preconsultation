"""现场记录版本及受保护附件。"""

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import func, select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentFieldRevision, ProtectedFile
from app.schemas.assessment_workflow import FieldCapabilities, FieldPayload, FieldRecord
from app.schemas.tool_execution import EvidenceRef
from app.services import (
    assessment_path_service as paths, assessment_workflow_access as access, file_storage_service as files, standard_tools,
)
from app.services.staff_permissions import permissions_for_role
from app.services.tool_execution_service import execution_contract


def _validate_payload(tool_code, payload, *, complete):
    contract = next((item for item in execution_contract().tools if item.tool_code == tool_code), None)
    if contract is None:
        raise AppError(ErrorCode.ERR_COMMON_001, "未知的标准工具", 422)
    questions = {q.code: q for section in contract.sections for q in section.questions}
    sections = [section.model_dump(mode="python") for section in contract.sections]
    try:
        standard_tools.validate_template_values(
            sections, contract.conditions, payload.raw_values, require_complete=complete,
        )
        for record in payload.repeated_measurements:
            question = questions.get(record.question_code)
            if question is None or question.type not in {"integer", "decimal"}:
                raise ValueError("重复测量必须关联数值测量字段")
            values = {**payload.raw_values, record.question_code: record.value}
            standard_tools.validate_template_values(sections, contract.conditions, values, require_complete=False)
    except ValueError as exc:
        raise AppError(ErrorCode.ERR_COMMON_001, str(exc), 422) from exc


def _field_record(db, row, task, staff, *, latest=True):
    file_ids = [ref["id"] for ref in row.evidence_refs if ref["kind"] == "protected_file"]
    evidence_files = []
    if file_ids:
        records = db.scalars(select(ProtectedFile).where(ProtectedFile.id.in_(file_ids)))
        by_id = {record.id: record for record in records if access.is_field_file(record, task)}
        evidence_files = [access.file_dto(by_id[file_id]) for file_id in file_ids if file_id in by_id]
    permissions = permissions_for_role(staff.role_code)
    editable = latest and row.state in {"draft", "returned"} and "field:record" in permissions
    return FieldRecord(
        id=row.id, task_id=row.task_id, tool_code=row.tool_code, record_no=row.record_no,
        version_no=row.version_no, state=row.state, payload=row.payload, restrictions=row.restrictions,
        evidence_refs=row.evidence_refs, evidence_files=evidence_files, operator=row.operator,
        recorded_at=access.aware(row.recorded_at), content_hash=row.content_hash, decision_note=row.decision_note,
        capabilities=FieldCapabilities(
            can_edit=editable, can_submit=editable,
            can_confirm=latest and row.state == "submitted" and "scales:review" in permissions,
        ),
    )


def _get_revision(db, revision_id):
    row = db.get(AssessmentFieldRevision, revision_id)
    if row is None or row.deleted:
        raise AppError(ErrorCode.ERR_COMMON_001, "现场记录不存在", 404)
    return row


def _latest_record(db, task_id, record_no):
    table = AssessmentFieldRevision
    return db.scalar(
        select(table).where(table.task_id == task_id, table.record_no == record_no, table.deleted == 0)
        .order_by(table.version_no.desc()).limit(1)
    )


def current_records(db, task_id, tool_code=None):
    table = AssessmentFieldRevision
    query = select(func.max(table.id).label("id")).where(table.task_id == task_id, table.deleted == 0)
    if tool_code:
        query = query.where(table.tool_code == tool_code)
    latest = query.group_by(table.record_no).subquery()
    return db.scalars(select(table).join(latest, latest.c.id == table.id).order_by(table.id))


def list_records(db, task_ref, staff, tool_code=None):
    task = access.workflow_task(db, task_ref, staff)
    return [_field_record(db, row, task, staff) for row in current_records(db, task.id, tool_code)]


def history(db, revision_id, staff):
    record = _get_revision(db, revision_id)
    task = access.workflow_task(db, record.task_id, staff)
    table = AssessmentFieldRevision
    rows = list(db.scalars(
        select(table).where(table.task_id == task.id, table.record_no == record.record_no, table.deleted == 0)
        .order_by(table.version_no.desc())
    ))
    return [_field_record(db, row, task, staff, latest=index == 0) for index, row in enumerate(rows)]


def _write(db, task, staff, current, request, action, *, tool_code=None):
    record_no = current.record_no if current else None
    previous, keys = access.replay_request(
        db, AssessmentFieldRevision, task.id, staff, request.request_key,
        {"action": action, "record_no": record_no, "input": request.model_dump(mode="json")},
    )
    if previous is not None:
        latest = _latest_record(db, task.id, previous.record_no)
        return _field_record(db, previous, task, staff, latest=latest.id == previous.id)
    access.writable_task(task)
    version = current.version_no if current else 0
    access.check_version(request.expected_version_no, version)
    tool_code = current.tool_code if current else tool_code
    if tool_code not in access.bound_tools(db, task.id):
        raise AppError(ErrorCode.ERR_COMMON_001, "当前任务未绑定该工具", 422)
    if action in {"create", "update", "submit"}:
        path = paths.latest_path(db, task.id)
        if path and path.snapshot["tools"].get(tool_code, {}).get("applicability") == "not_applicable":
            raise AppError(ErrorCode.ERR_COMMON_003, "当前路径标记该工具不适用", 409)
        decision = path.snapshot["decisions"].get(tool_code) if path else None
        if decision and decision["approved"]:
            raise AppError(ErrorCode.ERR_COMMON_003, "该工具已按审核决定结束采集", 409)
    if current and current.state not in (
        {"submitted"} if action in {"confirm", "return"} else {"draft", "returned"}
    ):
        raise AppError(ErrorCode.ERR_COMMON_003, "现场记录状态不允许该操作", 409)
    note = None
    if action in {"create", "update"}:
        payload = request.payload
        restrictions = request.restrictions
        refs = request.evidence_refs
        state = "draft"
    else:
        payload = FieldPayload.model_validate(current.payload)
        restrictions = current.restrictions
        refs = [EvidenceRef.model_validate(ref) for ref in current.evidence_refs]
        state = {"submit": "submitted", "confirm": "confirmed", "return": "returned"}[action]
        note = getattr(request, "note", None)

    if action == "submit" and not (payload.raw_values or payload.repeated_measurements or restrictions):
        raise AppError(ErrorCode.ERR_COMMON_001, "提交须包含测量或未完成限制", 422)
    _validate_payload(tool_code, payload, complete=action == "submit" and not restrictions)
    access.validate_evidence(db, task, refs)
    content = {
        "payload": payload.model_dump(mode="json"),
        "restrictions": restrictions,
        "evidence_refs": [ref.model_dump(mode="json") for ref in refs],
    }
    content_hash = access.digest(content)
    if len(str(content)) > 128_000:
        raise AppError(ErrorCode.ERR_COMMON_001, "现场记录内容超过长度限制", 422)
    row = AssessmentFieldRevision(
        task_id=task.id, tool_code=tool_code, record_no=record_no or f"FR-{uuid4().hex}",
        version_no=version + 1, state=state, **content, content_hash=content_hash,
        operator=access.operator_for(staff).model_dump(mode="json"), recorded_at=datetime.now(UTC),
        decision_note=note, creator=staff.staff_no, **keys,
    )
    db.add(row)
    access.workflow_audit(db, staff, action, "assessment_field", row, version_no=row.version_no, state=state)
    db.commit()
    return _field_record(db, row, task, staff)


def create_record(db, task_ref, staff, request):
    task = access.workflow_task(db, task_ref, staff, permission="field:record", for_update=True)
    return _write(db, task, staff, None, request, "create", tool_code=request.tool_code)


def revise_record(db, revision_id, staff, request, action):
    record = _get_revision(db, revision_id)
    permission = "scales:review" if action in {"confirm", "return"} else "field:record"
    task = access.workflow_task(db, record.task_id, staff, permission=permission, for_update=True)
    current = _latest_record(db, task.id, record.record_no)
    return _write(db, task, staff, current, request, action)


def _validate_content_type(data, media_type):
    signatures = {"application/pdf": b"%PDF-", "image/jpeg": b"\xff\xd8\xff", "image/png": b"\x89PNG\r\n\x1a\n"}
    if media_type in signatures and not data.startswith(signatures[media_type]):
        raise AppError(ErrorCode.ERR_FILE_002, "文件内容与声明类型不符", 422)
    if media_type == "text/plain" and b"\x00" in data:
        raise AppError(ErrorCode.ERR_FILE_002, "文件内容与声明类型不符", 422)


def upload(db, task_ref, staff, request_key, data, filename, media_type):
    task = access.workflow_task(db, task_ref, staff, permission="field:record", for_update=True)
    filename = files.sanitize_filename(filename)
    media_type = (media_type or "").strip().lower()
    _, sha256 = files.validate_upload(data=data, media_type=media_type)
    _validate_content_type(data, media_type)
    previous, keys = access.replay_request(
        db, ProtectedFile, task.id, staff, request_key or uuid4().hex,
        {"category": "field_evidence", "filename": filename, "media_type": media_type, "sha256": sha256},
    )
    if previous is not None:
        if not access.is_field_file(previous, task):
            raise AppError(ErrorCode.ERR_FILE_004, "该附件已不可用", 403)
        return access.file_dto(previous)
    access.writable_task(task)
    row = files.save_bytes(
        db, data=data, filename=filename, media_type=media_type, category="field_evidence",
        task_id=task.id, patient_id=task.patient_id, uploader_type="staff", uploader_id=staff.id, access_scope="task",
    )
    try:
        row.request_key = keys["request_key"]
        row.request_hash = keys["request_hash"]
        access.workflow_audit(db, staff, "upload", "protected_file", row, category=row.category, task_id=task.id)
        db.flush()
    except Exception:
        files.discard_uncommitted_file(row)
        db.rollback()
        raise
    db.commit()
    return access.file_dto(row)


def download(db, file_no, staff):
    record = files.get_file(db, file_no)
    if record.category != "field_evidence" or record.task_id is None:
        raise AppError(ErrorCode.ERR_FILE_004, "无权访问该文件", 403)
    task = access.workflow_task(db, record.task_id, staff)
    if not access.is_field_file(record, task):
        raise AppError(ErrorCode.ERR_FILE_004, "无权访问该文件", 403)
    files.authorize_read(record, actor_role=staff.role_code, actor_id=staff.id, allowed_staff_ids={staff.id})
    data = files.read_bytes(record)
    access.workflow_audit(db, staff, "download", "protected_file", record, task_id=task.id)
    db.commit()
    return record.original_name, data
