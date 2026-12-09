"""真实 PostgreSQL、Redis 下的预问诊自述、历史和权限验证。"""

import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.configs.app_config import get_app_config
from app.main import create_app
from app.models import base
from app.models.patient_assistance import PatientAssistanceAuthorization
from app.models.patient_portal import ConsentDocument, ConsentDocumentVersion, ConsentRecord
from app.models.patient_task import CareTask, Patient, PatientEncounter
from app.models.preconsultation import PreconsultationRevision
from app.models.staff_account import StaffAccount
from app.schemas.patient import OUTPATIENT_ACTIVE
from app.utils.password import hash_password
from app.utils.patient_identity import encrypt_id_card


@pytest.mark.skipif(os.getenv("TEST_WEEK2_LIVE_SERVICES") != "1", reason="需显式配置隔离 PostgreSQL 和 Redis")
def test_preconsultation_history_sources_permissions_and_concurrency():
    config = get_app_config()
    assert config.database.host == config.redis.host == "127.0.0.1"
    assert config.database.db.startswith("cga_week2_test")
    assert config.redis.port != 6379
    suffix = uuid4().hex[:12]
    identity = "990000" + str(uuid4().int)[-12:]
    phone = "199" + str(uuid4().int)[-8:]
    password = "synthetic-preconsultation"
    now = datetime.now(UTC)
    app = create_app()
    with TestClient(app, base_url="https://testserver") as staff, closing(
        TestClient(app, base_url="https://testserver")
    ) as patient:
        with base.SessionLocal() as db:
            person = Patient(
                patient_no=f"PC-{suffix}", patient_name="合成预问诊患者", phone=phone,
                id_card_ciphertext=encrypt_id_card(identity, config.security.patient_identity_secret),
            )
            nurse = StaffAccount(staff_no=f"PC{suffix.upper()}", staff_name="责任测试职工", password_hash=hash_password(password))
            other = StaffAccount(staff_no=f"OTHER{suffix.upper()}", staff_name="非责任职工", password_hash=hash_password(password))
            document = ConsentDocument(consent_code=f"PC-{suffix}", consent_name="测试文书", consent_type="outpatient_assessment")
            db.add_all([person, nurse, other, document])
            db.flush()
            visit = PatientEncounter(patient_id=person.id, encounter_no=f"PC-{suffix}",
                                     encounter_status=OUTPATIENT_ACTIVE, admission_time=now)
            version = ConsentDocumentVersion(consent_document_id=document.id, version_code="v1", full_text="测试同意原文")
            db.add_all([visit, version])
            db.flush()
            task = CareTask(
                task_no=f"PC-{suffix}", patient_id=person.id, encounter_id=visit.id, task_type="assessment",
                task_name="测试任务", task_source="manual", collection_mode="traditional_form",
                task_status="pending", assigned_nurse_id=nurse.id,
            )
            db.add(task)
            db.flush()
            record = ConsentRecord(
                task_id=task.id, patient_id=person.id, encounter_id=visit.id,
                consent_document_id=document.id, consent_version_id=version.id, started_at=now,
            )
            db.add(record)
            db.commit()
            patient_id, encounter_id, task_id, record_id = person.id, visit.id, task.id, record.id
            nurse_no, other_no = nurse.staff_no, other.staff_no
        path = f"/api/tasks/{task_id}/preconsultation"
        assert patient.get(path).status_code == 401
        assert patient.post("/api/patients/login", json={
            "id_card_no": identity, "phone": phone, "encounter_kind": "outpatient",
        }).status_code == 200
        assert patient.get(path).status_code == 403
        assert patient.put(f"/api/tasks/{task_id}/assessment-consent", json={
            "record_id": record_id, "version": "v1", "decision": "agree",
        }).status_code == 200
        assert patient.get(path).json()["data"]["revision"] == 0

        def command(revision, action="draft", content=None, sources=None):
            return {
                "expected_revision": revision, "request_id": uuid4().hex,
                "action": action, "content": content or {}, "sources": sources or {},
            }

        initial = command(0, content={"chief_complaint": "原始主诉"})
        assert patient.put(path, json=initial).status_code == 200
        assert patient.put(path, json=initial).json()["data"]["revision"] == 1
        assert patient.put(path, json={**initial, "content": {"chief_complaint": "不同内容"}}).status_code == 409
        assert patient.put(path, json=command(0)).status_code == 409
        assert patient.put(path, json=command(1, content={"unknown": "禁止字段"})).status_code == 422
        assert patient.put(path, json=command(1, content={"medications": "协助用药"}, sources={"medications": "assistance"})).status_code == 403
        with base.SessionLocal() as db:
            authorization = PatientAssistanceAuthorization(
                patient_id=patient_id, encounter_id=encounter_id, consent_record_id=record_id,
                helper_name="合成协助人", helper_relation="子女", assist_scope=["history"],
                authorized_at=now, recorded_by=f"patient:{patient_id}",
            )
            db.add(authorization)
            db.commit()
            authorization_id = authorization.id
        assert patient.put(path, json=command(1, content={"medications": "无此授权"}, sources={"medications": "assistance"})).status_code == 403
        assisted = patient.put(path, json=command(1, content={"current_illness": "协助补充的经过"}, sources={"current_illness": "assistance"}))
        assert assisted.status_code == 200, assisted.text
        assert assisted.json()["data"]["sources"]["current_illness"]["authorization_id"] == authorization_id

        # 两个页面基于同一版本同时保存，一次成功另一次冲突。
        commands = [command(2, content={"care_support": value}) for value in ["先保存", "后保存"]]
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda payload: patient.put(path, json=payload), commands))
        assert sorted(response.status_code for response in responses) == [200, 409]
        duplicate = command(3, content={"allergies": "不清楚，待核对"})
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: patient.put(path, json=duplicate), range(2)))
        assert [response.status_code for response in responses] == [200, 200]
        assert {response.json()["data"]["revision"] for response in responses} == {4}
        submitted = patient.put(path, json=command(4, "submit"))
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["data"]["status"] == "submitted"
        assert patient.put(path, json=command(5)).status_code == 409
        assert patient.post(f"{path}/review", json={
            "expected_revision": 5, "request_id": uuid4().hex, "action": "confirm",
        }).status_code == 401
        assert staff.post("/api/auth/staff/login", json={"staff_no": other_no, "password": password}).status_code == 200
        assert staff.get(path).status_code == 403
        assert staff.post("/api/auth/staff/login", json={"staff_no": nurse_no, "password": password}).status_code == 200
        review = {"expected_revision": 5, "request_id": uuid4().hex, "action": "return", "note": "请补充发生时间"}
        assert staff.post(f"{path}/review", json={**review, "note": " "}).status_code == 422
        assert staff.post(f"{path}/review", json=review).status_code == 200
        assert patient.get(path).json()["data"]["note"] == "请补充发生时间"
        with base.SessionLocal() as db:
            db.get(PatientAssistanceAuthorization, authorization_id).status = "revoked"
            db.commit()
        assert patient.put(path, json=command(6, content={"medical_history": "授权已撤销"}, sources={"medical_history": "assistance"})).status_code == 403
        assert patient.put(path, json=command(6, content={"chief_complaint": "补充后的主诉"})).status_code == 200
        assert patient.get(path).json()["data"]["note"] == review["note"]
        assert patient.put(path, json=command(7, "submit")).status_code == 200
        assert staff.post(f"{path}/review", json={**review, "request_id": uuid4().hex, "action": "confirm"}).status_code == 409
        confirmed = staff.post(f"{path}/review", json={
            "expected_revision": 8, "request_id": uuid4().hex, "action": "confirm", "note": "已逐项核对患者陈述",
        })
        assert confirmed.status_code == 200, confirmed.text
        snapshot = patient.get(path).json()["data"]
        assert snapshot["status"] == "confirmed"
        assert len(snapshot["history"]) == 9
        assert snapshot["history"][-1]["content"]["chief_complaint"] == "原始主诉"
        assert snapshot["sources"]["current_illness"]["helper_name"] == "合成协助人"
        assert "medications" not in snapshot["content"]
        with base.SessionLocal() as db:
            rows = db.scalars(select(PreconsultationRevision).where(PreconsultationRevision.task_id == task_id)).all()
            assert len(rows) == 9
        assert staff.post(f"/api/patients/outpatient-encounters/{encounter_id}/close").status_code == 200
        assert patient.get(path).status_code == 401
        assert staff.get(path).status_code == 200
        assert staff.post(f"/api/patients/{patient_id}/outpatient-encounters", json={"department_name": "测试科室"}).status_code == 200
        assert patient.post("/api/patients/login", json={
            "id_card_no": identity, "phone": phone, "encounter_kind": "outpatient",
        }).status_code == 200
        assert patient.get(path).status_code == 403
