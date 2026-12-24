"""B 方公共底座流程验证，支持 SQLite 与独立 PostgreSQL 测试库。"""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Barrier

import pytest
from sqlalchemy import BigInteger, create_engine, event, select, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import (
    AssessmentReportRevision,
    CareTask,
    OperationAuditLog,
    Patient,
    PatientEncounter,
    ProtectedFile,
    ReportExportJob,
    StaffAccount,
)
from app.services import (
    audit_service,
    export_job_service,
    file_storage_service,
)


@compiles(JSONB, "sqlite")
def _sqlite_json(*_args, **_kwargs):
    return "JSON"


@compiles(BigInteger, "sqlite")
def _sqlite_integer(*_args, **_kwargs):
    return "INTEGER"


def _tables():
    return [
        Patient.__table__,
        PatientEncounter.__table__,
        CareTask.__table__,
        StaffAccount.__table__,
        AssessmentReportRevision.__table__,
        ProtectedFile.__table__,
        ReportExportJob.__table__,
        OperationAuditLog.__table__,
    ]


@pytest.fixture
def env(tmp_path, b_p0_postgres_engine):
    engine = b_p0_postgres_engine
    if engine is None:
        engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool,
        )
        for table in _tables():
            table.create(engine)
    now = datetime.now(UTC)
    with Session(engine) as db:
        patient = Patient(patient_no="SYN-P-001", patient_name="合成患者甲")
        db.add(patient)
        db.flush()
        encounter = PatientEncounter(
            encounter_no="SYN-E-001", patient_id=patient.id,
            admission_time=now, encounter_status="在院",
        )
        db.add(encounter)
        db.flush()
        nurse = StaffAccount(
            staff_no="SYN-NUR-001", staff_name="合成护士乙", role_code="nurse",
            password_hash="x", account_status="启用",
        )
        doctor = StaffAccount(
            staff_no="SYN-DOC-001", staff_name="合成医生丙", role_code="doctor",
            password_hash="x", account_status="启用",
        )
        other_nurse = StaffAccount(
            staff_no="SYN-NUR-002", staff_name="合成护士丁", role_code="nurse",
            password_hash="x", account_status="启用",
        )
        db.add_all([nurse, doctor, other_nurse])
        db.flush()
        task1 = CareTask(
            task_no="SYN-T-001", patient_id=patient.id, encounter_id=encounter.id,
            task_type="assessment", task_name="合成评估任务一", task_source="manual",
            task_status="completed", assigned_nurse_id=nurse.id,
        )
        task2 = CareTask(
            task_no="SYN-T-002", patient_id=patient.id, encounter_id=encounter.id,
            task_type="assessment", task_name="合成评估任务二", task_source="manual",
            task_status="completed", assigned_nurse_id=other_nurse.id,
        )
        db.add_all([task1, task2])
        db.flush()
        rev1 = AssessmentReportRevision(
            task_id=task1.id, version_no=1, report_snapshot={"report": {}},
            content_hash="a" * 64, created_by_staff_id=nurse.id,
            reviewer_staff_id=doctor.id, state="signed",
            signed_staff_no=doctor.staff_no, signed_staff_name=doctor.staff_name,
        )
        rev2 = AssessmentReportRevision(
            task_id=task1.id, version_no=2, report_snapshot={"report": {}},
            content_hash="b" * 64, created_by_staff_id=nurse.id, state="draft",
        )
        rev3 = AssessmentReportRevision(
            task_id=task2.id, version_no=1, report_snapshot={"report": {}},
            content_hash="c" * 64, created_by_staff_id=other_nurse.id,
            reviewer_staff_id=doctor.id, state="signed",
        )
        rev4 = AssessmentReportRevision(
            task_id=task2.id, version_no=2, report_snapshot={"report": {}},
            content_hash="d" * 64, created_by_staff_id=other_nurse.id,
            reviewer_staff_id=doctor.id, state="signed",
        )
        db.add_all([rev1, rev2, rev3, rev4])
        db.commit()
        ids = {
            "patient": patient.id, "encounter": encounter.id, "task1": task1.id, "task2": task2.id,
            "nurse": nurse, "doctor": doctor, "other_nurse": other_nurse,
            "rev1": rev1.id, "rev2": rev2.id, "rev3": rev3.id, "rev4": rev4.id,
        }
        yield db, tmp_path, ids


def _job_count(db):
    return len(db.scalars(select(ReportExportJob)).all())


def test_protected_file_save_open_and_scope_denied(env):
    db, tmp_path, ids = env
    record = file_storage_service.save_bytes(
        db, data=b"%PDF-1.4 synthetic evidence", filename="../../报告 v1.pdf",
        media_type="application/pdf", category="field_evidence",
        task_id=ids["task1"], patient_id=ids["patient"],
        uploader_type="staff", uploader_id=ids["nurse"].id,
        access_scope="task", root=tmp_path,
    )
    db.commit()
    assert record.original_name == "报告 v1.pdf"
    assert len(record.sha256) == 64 and record.byte_size > 0
    assert (tmp_path / record.storage_key).is_file()

    _, content = file_storage_service.open_protected_file(
        db, record.file_no, actor_role="nurse", actor_id=ids["nurse"].id,
        allowed_staff_ids={ids["nurse"].id}, root=tmp_path,
    )
    assert content.startswith(b"%PDF-1.4")
    _, patient_content = file_storage_service.open_protected_file(
        db, record.file_no, actor_role="patient", patient_id=ids["patient"], root=tmp_path,
    )
    assert patient_content == content
    for kwargs in (
        {"actor_role": "patient", "patient_id": 99999},
        {"actor_role": "nurse", "actor_id": ids["other_nurse"].id,
         "allowed_staff_ids": {ids["nurse"].id}},
        {"actor_role": "anonymous"},
    ):
        with pytest.raises(AppError) as exc:
            file_storage_service.open_protected_file(db, record.file_no, root=tmp_path, **kwargs)
        assert exc.value.code == ErrorCode.ERR_FILE_004

    with pytest.raises(AppError) as exc:
        file_storage_service.get_file(db, "PF-NOT-EXIST")
    assert exc.value.code == ErrorCode.ERR_FILE_001


def test_protected_file_rejects_invalid_scope_and_writes_nothing(env):
    db, tmp_path, ids = env
    before = len(db.scalars(select(ProtectedFile)).all())
    with pytest.raises(AppError):
        file_storage_service.save_bytes(
            db, data=b"x", filename="a.pdf", media_type="application/pdf",
            category="field_evidence", task_id=None, patient_id=None,
            uploader_type="staff", access_scope="task", root=tmp_path,
        )
    with pytest.raises(AppError) as exc:
        file_storage_service.save_bytes(
            db, data=b"x" * 20, filename="a.pdf", media_type="application/pdf",
            category="field_evidence", task_id=ids["task1"], patient_id=ids["patient"],
            uploader_type="staff", access_scope="task", root=tmp_path, max_bytes=10,
        )
    assert exc.value.code == ErrorCode.ERR_FILE_003
    assert len(db.scalars(select(ProtectedFile)).all()) == before
    assert not any(tmp_path.rglob("*.*"))


def test_export_job_idempotent_and_permissions(env):
    db, tmp_path, ids = env
    nurse, doctor, other = ids["nurse"], ids["doctor"], ids["other_nurse"]
    job = export_job_service.create_export_job(db, revision_id=ids["rev1"], staff=nurse)
    again = export_job_service.create_export_job(db, revision_id=ids["rev1"], staff=nurse)
    assert job.id == again.id and job.state == "pending" and job.attempt_count == 0
    assert _job_count(db) == 1
    assert job.idempotency_key == f"report:{ids['rev1']}:pdf:{'a' * 64}"

    audits = audit_service.list_audit_logs(db, target_type="export_job", target_id=job.id)
    assert len(audits) == 1 and audits[0].operation_type == "export"
    assert audits[0].operator_id == nurse.id and audits[0].result_status == "success"

    with pytest.raises(AppError) as exc:
        export_job_service.create_export_job(db, revision_id=ids["rev2"], staff=nurse)
    assert exc.value.code == ErrorCode.ERR_EXPORT_002

    with pytest.raises(AppError) as exc:
        export_job_service.create_export_job(db, revision_id=ids["rev1"], staff=other)
    assert exc.value.http_status == 403
    assert _job_count(db) == 1

    assert export_job_service.get_export_job(db, job.id, staff=doctor).id == job.id
    with pytest.raises(AppError):
        export_job_service.get_export_job(db, job.id, staff=other)


def test_export_job_claim_complete_and_retry_exhaustion(env):
    db, tmp_path, ids = env
    nurse_b, doctor = ids["other_nurse"], ids["doctor"]
    job = export_job_service.create_export_job(db, revision_id=ids["rev3"], staff=nurse_b)
    claimed = export_job_service.claim_export_job(db, job.id)
    assert claimed.state == "running" and claimed.attempt_count == 1
    assert claimed.started_at is not None
    with pytest.raises(AppError) as exc:
        export_job_service.claim_export_job(db, job.id)
    assert exc.value.code == ErrorCode.ERR_EXPORT_003

    with pytest.raises(AppError) as exc:
        export_job_service.complete_export_job(db, job.id, file_id=99999)
    assert exc.value.code == ErrorCode.ERR_FILE_001

    pdf = file_storage_service.save_bytes(
        db, data=b"%PDF-1.4 synthetic export", filename="CGA-SYN-T-002-v1.pdf",
        media_type="application/pdf", category="report_export",
        task_id=ids["task2"], patient_id=ids["patient"],
        uploader_type="system", access_scope="task", root=tmp_path,
    )
    done = export_job_service.complete_export_job(db, job.id, file_id=pdf.id)
    assert done.state == "succeeded" and done.file_id == pdf.id and done.finished_at is not None
    assert not export_job_service.can_retry(done)
    with pytest.raises(AppError) as exc:
        export_job_service.retry_export_job(db, job.id, staff=nurse_b)
    assert exc.value.code == ErrorCode.ERR_EXPORT_003

    # 失败 → 重试复用同一行 → 次数用尽拒绝
    job2 = export_job_service.create_export_job(db, revision_id=ids["rev4"], staff=nurse_b)
    export_job_service.claim_export_job(db, job2.id)
    failed = export_job_service.fail_export_job(
        db, job2.id, error_code="ERR_EXPORT_003", error_message="合成 PDF 渲染失败",
    )
    assert failed.state == "failed" and failed.attempt_count == 1
    assert export_job_service.can_retry(failed)
    retried = export_job_service.retry_export_job(db, job2.id, staff=nurse_b, now=datetime.now(UTC))
    assert retried.id == job2.id and retried.state == "pending" and retried.attempt_count == 1
    assert retried.error_code is None and retried.started_at is None
    claim2 = export_job_service.claim_export_job(db, job2.id)
    assert claim2.attempt_count == 2
    export_job_service.fail_export_job(db, job2.id, error_code="ERR_EXPORT_003")
    claim2 = db.get(ReportExportJob, job2.id)
    claim2.max_attempts = 2
    db.commit()
    with pytest.raises(AppError) as exc:
        export_job_service.retry_export_job(db, job2.id, staff=nurse_b)
    assert exc.value.code == ErrorCode.ERR_EXPORT_004
    assert _job_count(db) == 2

    retry_audits = [
        row for row in audit_service.list_audit_logs(db, target_type="export_job", target_id=job2.id)
        if row.operation_type == "retry"
    ]
    assert len(retry_audits) == 1 and retry_audits[0].operator_role == "nurse"
    failed_audits = audit_service.list_audit_logs(
        db, target_type="export_job", result_status="failure",
    )
    assert len(failed_audits) == 2


def test_postgres_concurrent_creation_reuses_job_and_audit(env):
    db, _, ids = env
    engine = db.get_bind()
    if engine.dialect.name != "postgresql":
        pytest.skip("需要 PostgreSQL 验证并发唯一约束")
    nurse_id = ids["nurse"].id
    revision_id = ids["rev1"]
    before_insert = Barrier(2, timeout=5)

    def synchronize_inserts(_conn, _cursor, statement, _params, _context, _executemany):
        if statement.startswith("INSERT INTO export_job "):
            before_insert.wait()

    def create_job():
        with Session(engine) as session:
            session.execute(text("SET LOCAL lock_timeout = '4s'"))
            nurse = session.get(StaffAccount, nurse_id)
            return export_job_service.create_export_job(
                session, revision_id=revision_id, staff=nurse,
            ).id

    event.listen(engine, "before_cursor_execute", synchronize_inserts)
    try:
        with ThreadPoolExecutor(max_workers=2) as workers:
            first = workers.submit(create_job)
            second = workers.submit(create_job)
            assert first.result(timeout=10) == second.result(timeout=10)
    finally:
        event.remove(engine, "before_cursor_execute", synchronize_inserts)

    assert _job_count(db) == 1
    audits = db.scalars(
        select(OperationAuditLog).where(
            OperationAuditLog.target_type == "export_job",
            OperationAuditLog.after_data.contains({"report_revision_id": revision_id}),
        )
    ).all()
    assert len(audits) == 1
    assert audits[0].after_data["state"] == "pending"


def test_postgres_claim_skips_locked_job(env):
    db, _, ids = env
    engine = db.get_bind()
    if engine.dialect.name != "postgresql":
        pytest.skip("需要 PostgreSQL 验证 SKIP LOCKED")
    first_id = export_job_service.create_export_job(
        db, revision_id=ids["rev1"], staff=ids["nurse"],
    ).id
    second_id = export_job_service.create_export_job(
        db, revision_id=ids["rev3"], staff=ids["other_nurse"],
    ).id

    with Session(engine) as locker, Session(engine) as worker:
        locker.execute(select(ReportExportJob).where(ReportExportJob.id == first_id).with_for_update())
        worker.execute(text("SET LOCAL lock_timeout = '3s'"))
        claimed = export_job_service.claim_next_pending_job(worker)
        assert claimed.id == second_id
        assert claimed.attempt_count == 1
        locker.rollback()

        claimed = export_job_service.claim_next_pending_job(worker)
        assert claimed.id == first_id
        assert claimed.attempt_count == 1
        assert export_job_service.claim_next_pending_job(worker) is None


def test_audit_query_filters_and_cursor(env):
    db, _, _ = env
    for index in range(3):
        audit_service.record_audit(
            db, operation_type="update", target_type="intervention_plan", target_id=1,
            target_no="SYN-PLAN-1", operator_role="nurse", operator_name="合成护士乙",
            after_data={"version_no": index + 1},
        )
    db.commit()
    rows = audit_service.list_audit_logs(
        db, target_type="intervention_plan", operator_role="nurse", limit=2,
    )
    assert [row.id for row in rows] == sorted([row.id for row in rows], reverse=True)
    assert len(rows) == 2
    older = audit_service.list_audit_logs(
        db, target_type="intervention_plan", cursor=rows[-1].id, limit=2,
    )
    assert len(older) == 1 and older[0].id < rows[-1].id
    assert older[0].after_data == {"version_no": 1}

    from types import SimpleNamespace
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api import audit
    from app.api.dependencies import require_audit_reader
    from app.errors.handlers import register_exception_handlers
    from app.models.base import get_db

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(audit.router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[require_audit_reader] = lambda: SimpleNamespace(id=1, role_code="config_admin")
    with TestClient(app) as client:
        response = client.get("/api/audit-logs?target_type=intervention_plan&limit=2")
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == "OK"
    assert len(body["data"]["items"]) == 2
    assert body["data"]["next_cursor"] == body["data"]["items"][-1]["id"]

