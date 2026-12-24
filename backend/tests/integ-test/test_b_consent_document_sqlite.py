"""B5 文书发布与历史绑定回归，支持 SQLite 与独立 PostgreSQL 测试库。"""
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import BigInteger, create_engine, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api import consent_documents
from app.api.dependencies import require_config_reader, require_consent_writer
from app.configs.app_config import get_app_config
from app.errors.codes import ErrorCode
from app.errors.handlers import AppError, register_exception_handlers
from app.models import (
    CareTask,
    ConsentClause,
    ConsentDocument,
    ConsentDocumentVersion,
    ConsentRecord,
    OperationAuditLog,
    Patient,
    PatientEncounter,
    ProtectedFile,
)
from app.models.base import get_db
from app.schemas.assessment_consent import AssessmentConsentDecision
from app.schemas.consent_document import (
    ClauseInput,
    ConsentDocumentCreateRequest,
    ConsentPublishRequest,
    ConsentVersionCreateRequest,
    ConsentVersionUpdateRequest,
)
from app.schemas.patient import OUTPATIENT_ACTIVE
from app.services import assessment_consent_service, consent_document_service, file_storage_service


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
        ConsentDocument.__table__,
        ConsentDocumentVersion.__table__,
        ConsentClause.__table__,
        ConsentRecord.__table__,
        ProtectedFile.__table__,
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
    staff = SimpleNamespace(
        id=1, staff_no="SYN-CFG-001", staff_name="合成配置员", role_code="config_admin",
    )
    with Session(engine) as db:
        yield db, engine, tmp_path, staff


def _clause(code="c1", title="合成条款一"):
    return ClauseInput(
        clause_code=code, clause_title=title, original_content="合成原文：仅用于工程流程验证。",
        patient_content="合成通俗说明。", confirmation_required=True, teachback_required=False, sort_no=1,
    )


def _outpatient_task(db, suffix, now):
    patient = Patient(patient_no=f"SYN-P-{suffix}", patient_name="合成患者")
    db.add(patient)
    db.flush()
    encounter = PatientEncounter(
        patient_id=patient.id, encounter_no=f"SYN-E-{suffix}",
        admission_time=now, encounter_status=OUTPATIENT_ACTIVE,
    )
    db.add(encounter)
    db.flush()
    task = CareTask(
        task_no=f"SYN-T-{suffix}", patient_id=patient.id, encounter_id=encounter.id,
        task_type="assessment", task_name="合成门诊评估", task_source="manual", task_status="pending",
    )
    db.add(task)
    db.flush()
    return patient, encounter, task


def test_consent_document_draft_publish_and_binding_pins_version(env, monkeypatch):
    db, _, tmp_path, staff = env
    doctor = SimpleNamespace(id=2, staff_no="SYN-DOC-1", staff_name="合成医生", role_code="doctor")
    source = file_storage_service.save_bytes(
        db, data=b"%PDF-1.4 synthetic consent", filename="合成知情同意书.pdf",
        media_type="application/pdf", category="consent_document_source",
        uploader_type="staff", uploader_id=staff.id, access_scope="config", root=tmp_path,
    )
    db.commit()

    with pytest.raises(AppError) as exc:
        consent_document_service.create_document(
            db, doctor, ConsentDocumentCreateRequest(consent_code="SYN-C1", consent_name="合成文书"),
        )
    assert exc.value.http_status == 403

    doc = consent_document_service.create_document(
        db, staff,
        ConsentDocumentCreateRequest(consent_code="SYN-OUTPATIENT-CONSENT", consent_name="合成测试文书，临床待配置"),
    )
    assert doc.status == "active" and doc.versions == []

    v1 = consent_document_service.create_version(db, staff, doc.id, ConsentVersionCreateRequest(
        version_code="v1", full_text="第一版合成全文", clinical_status="pending_clinical",
        source_file_id=source.id, clauses=[_clause()],
    ))
    assert v1.publish_status == "draft" and v1.clinical_status == "pending_clinical"
    assert v1.source_file is not None and v1.source_file.file_no == source.file_no
    assert len(v1.clauses) == 1 and len(v1.content_hash) == 64

    with pytest.raises(AppError) as exc:
        consent_document_service.create_version(db, staff, doc.id, ConsentVersionCreateRequest(
            version_code="v1", full_text="重复编码", clauses=[],
        ))
    assert exc.value.code == ErrorCode.ERR_COMMON_003

    v2 = consent_document_service.create_version(db, staff, doc.id, ConsentVersionCreateRequest(
        version_code="v2", full_text="第二版合成全文", clauses=[_clause("c1"), _clause("c2", "合成条款二")],
    ))
    updated_v2 = consent_document_service.update_version(
        db, staff, doc.id, v2.id,
        ConsentVersionUpdateRequest(
            full_text="第二版合成全文（修订）", clinical_status="confirmed",
            clauses=[_clause("c1"), _clause("c2", "合成条款二修订")],
        ),
    )
    assert updated_v2.clinical_status == "confirmed" and len(updated_v2.clauses) == 2
    assert updated_v2.content_hash != v2.content_hash

    now = datetime.now(UTC)
    monkeypatch.setattr(get_app_config().security, "outpatient_consent_document_code", doc.consent_code)
    published_v1 = consent_document_service.publish_version(
        db, staff, doc.id, v1.id,
        ConsentPublishRequest(clinical_status="pending_clinical", note="合成测试文书，临床待配置", effective_time=now),
    )
    assert published_v1.publish_status == "published"
    patient1, encounter1, task1 = _outpatient_task(db, "001", now)
    assessment_consent_service.bind_outpatient_consent(db, task1, now=now)
    db.commit()
    record1 = db.scalar(select(ConsentRecord).where(ConsentRecord.task_id == task1.id))
    assert record1 is not None and record1.consent_version_id == v1.id

    published_v2 = consent_document_service.publish_version(
        db, staff, doc.id, v2.id,
        ConsentPublishRequest(clinical_status="confirmed", note="合成升级版本", effective_time=now),
    )
    assert published_v2.publish_status == "published"
    model_v1 = db.get(ConsentDocumentVersion, v1.id)
    db.refresh(model_v1)
    assert model_v1.publish_status == "retired" and model_v1.expire_time is not None
    patient2, encounter2, task2 = _outpatient_task(db, "002", now)
    assessment_consent_service.bind_outpatient_consent(db, task2, now=now)
    db.commit()
    record2 = db.scalar(select(ConsentRecord).where(ConsentRecord.task_id == task2.id))
    assert record2.consent_version_id == v2.id
    db.refresh(record1)
    assert record1.consent_version_id == v1.id

    old_decision = assessment_consent_service.patient_assessment_consent(
        db, task1.task_no, patient1, encounter1,
        AssessmentConsentDecision(record_id=record1.id, version="v1", decision="agree"),
    )
    new_decision = assessment_consent_service.patient_assessment_consent(
        db, task2.task_no, patient2, encounter2,
        AssessmentConsentDecision(record_id=record2.id, version="v2", decision="decline"),
    )
    assert (old_decision.version, old_decision.status) == ("v1", "agreed")
    assert (new_decision.version, new_decision.status) == ("v2", "declined")
    assessment_consent_service.require_assessment_consent(db, task1.task_no, patient1, encounter1)
    with pytest.raises(AppError) as exc:
        assessment_consent_service.require_assessment_consent(db, task2.task_no, patient2, encounter2)
    assert exc.value.http_status == 403

    with pytest.raises(AppError) as exc:
        consent_document_service.update_version(
            db, staff, doc.id, v1.id, ConsentVersionUpdateRequest(full_text="不可修改"),
        )
    assert exc.value.code == ErrorCode.ERR_COMMON_003

    publishes = [
        row for row in db.scalars(select(OperationAuditLog).where(
            OperationAuditLog.target_type == "consent_document_version",
            OperationAuditLog.operation_type == "publish",
        ))
    ]
    assert len(publishes) == 2
    assert "合成测试文书，临床待配置" in publishes[0].diff_summary


def test_consent_document_http_contract(env):
    db, engine, tmp_path, staff = env

    def get_session():
        with Session(engine) as session:
            yield session

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(consent_documents.router)
    app.dependency_overrides[get_db] = get_session
    app.dependency_overrides[require_config_reader] = lambda: staff
    app.dependency_overrides[require_consent_writer] = lambda: staff
    with TestClient(app) as client:
        created = client.post("/api/consent-documents", json={
            "consent_code": "SYN-HTTP-1", "consent_name": "合成 HTTP 文书",
        })
        assert created.status_code == 200, created.text
        document_id = created.json()["data"]["id"]
        draft = client.post(f"/api/consent-documents/{document_id}/versions", json={
            "version_code": "v1", "full_text": "合成 HTTP 全文", "clinical_status": "pending_clinical",
            "clauses": [{
                "clause_code": "c1", "clause_title": "合成条款", "original_content": "合成原文",
                "sort_no": 1,
            }],
        })
        assert draft.status_code == 200, draft.text
        version_id = draft.json()["data"]["id"]
        assert draft.json()["data"]["publish_status"] == "draft"
        published = client.post(
            f"/api/consent-documents/{document_id}/versions/{version_id}/publish",
            json={"clinical_status": "pending_clinical", "note": "合成测试文书，临床待配置"},
        )
        assert published.status_code == 200, published.text
        assert published.json()["data"]["publish_status"] == "published"
        listing = client.get("/api/consent-documents")
        assert listing.status_code == 200
        items = listing.json()["data"]
        assert len(items) == 1 and items[0]["versions"][0]["version_code"] == "v1"
        assert items[0]["versions"][0]["source_file"] is None
