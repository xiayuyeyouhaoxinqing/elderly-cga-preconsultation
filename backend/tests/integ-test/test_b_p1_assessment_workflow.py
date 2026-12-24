"""P1 在真实 PostgreSQL 上验证路径、现场版本、并发和对象权限。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
import json
from threading import Barrier
from typing import Annotated

from fastapi import Depends, FastAPI, Header, Request
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.assessment_workflow import router
from app.api.dependencies import require_staff
from app.configs.app_config import get_app_config
from app.errors.handlers import register_exception_handlers
from app.models import (
    AssessmentFieldRevision, AssessmentInstance, AssessmentPathRevision, AssessmentReportRevision,
    AssessmentScale, AssessmentScaleVersion, AssessmentScore, AssessmentSubmission,
    CareTask, Patient, PatientEncounter, ProtectedFile, StaffAccount, get_db,
)


@pytest.fixture
def workflow(b_p0_postgres_engine, monkeypatch, tmp_path):
    if b_p0_postgres_engine is None:
        pytest.skip("设置 TEST_B_P0_POSTGRES=1 使用独立 PostgreSQL")
    engine = b_p0_postgres_engine
    monkeypatch.setattr(get_app_config().files, "root_dir", str(tmp_path))
    root = Path(__file__).resolve().parents[3] / "frontend/public/scale-templates/wst888"
    now = datetime.now(UTC)
    with Session(engine) as db:
        nurse, outside, doctor = [
            StaffAccount(
                staff_no=code, staff_name=f"合成{code}", password_hash="test",
                role_code=role, account_status="启用",
            ) for code, role in [("N", "nurse"), ("O", "nurse"), ("D", "doctor")]
        ]
        patient = Patient(patient_no="SYN-P1", patient_name="合成患者")
        db.add_all([nurse, outside, doctor, patient])
        db.flush()
        encounter = PatientEncounter(
            patient_id=patient.id, encounter_no="SYN-E1", encounter_status="在院", admission_time=now,
        )
        db.add(encounter)
        db.flush()
        task, other_task = [
            CareTask(
                task_no=number, patient_id=patient.id, encounter_id=encounter.id, task_type="assessment",
                task_name="合成 P1 任务", task_source="manual", task_status="pending",
                assigned_nurse_id=owner.id,
            ) for number, owner in [("SYN-T1", nurse), ("SYN-T2", outside)]
        ]
        db.add_all([task, other_task])
        db.flush()
        db.add(AssessmentReportRevision(
            task_id=task.id, version_no=1, state="pending_review", report_snapshot={},
            created_by_staff_id=nurse.id, reviewer_staff_id=doctor.id, content_hash="0" * 64,
        ))
        for code in ("b03", "b06", "b07", "b13", "b14", "b15", "b18", "b19"):
            template = json.loads((root / f"{code}.json").read_text(encoding="utf-8"))
            scale = AssessmentScale(
                scale_code=code, scale_name=template["name"], scale_type="老年综合评估", status="启用",
            )
            db.add(scale)
            db.flush()
            version = AssessmentScaleVersion(
                scale_id=scale.id, version_code="v1", version_name="合成绑定",
                publish_status="published", scale_snapshot=template, content_hash="1" * 64,
            )
            db.add(version)
            db.flush()
            instance = AssessmentInstance(
                instance_no=code, task_id=task.id, patient_id=patient.id, encounter_id=encounter.id,
                scale_id=scale.id, scale_version_id=version.id, assessment_scene="合成 P1",
                instance_status="not_started", patient_name_snapshot=patient.patient_name, form_snapshot={},
            )
            db.add(instance)
            db.flush()
            if code == "b07":
                db.add(AssessmentInstance(
                    instance_no="other-b07", task_id=other_task.id, patient_id=patient.id, encounter_id=encounter.id,
                    scale_id=scale.id, scale_version_id=version.id, assessment_scene="合成隔离测试",
                    instance_status="not_started", patient_name_snapshot=patient.patient_name, form_snapshot={},
                ))
            if code == "b13":
                submission = AssessmentSubmission(
                    submission_no="SYN-ZERO", assessment_instance_id=instance.id,
                    submission_type="patient_self", submitter_type="patient", submitter_id=patient.id,
                    submission_status="submitted", total_score=0, result_summary="合成有效 0 分", submitted_at=now,
                )
                db.add(submission)
                db.flush()
                db.add(AssessmentScore(
                    submission_id=submission.id, score_code="total", score_name="总分", score_type="total", score_value=0,
                    calculation_detail={"calculator": template["standard_tool"]},
                ))
        ids = {"task": task.id, "other": other_task.id, "N": nurse.id, "O": outside.id, "D": doctor.id}
        db.commit()

    def session():
        with Session(engine) as db:
            yield db

    def staff_context(
        request: Request, db: Annotated[Session, Depends(get_db)], actor: Annotated[str | None, Header()] = None,
    ):
        return db.get(StaffAccount, ids[actor]) if actor else require_staff(request, db)

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(router)
    app.dependency_overrides[get_db] = session
    app.dependency_overrides[require_staff] = staff_context
    with TestClient(app) as client:
        yield client, engine, ids


def _screening(request_key, version=0, hearing="cga_b07"):
    return {
        "request_key": request_key, "expected_version_no": version,
        "answers": {
            "mobility_difficulty": False, "insomnia_bother": True,
            "chronic_pain": True, "pain_self_report_possible": False,
        },
        "hearing_choice": {"tool_code": hearing, "reason_text": "合成：按要求人工选定"},
        "nutrition_choice": {"tool_code": "cga_b18", "reason_text": "合成：选定营养筛查工具"},
    }


def _body(response):
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_initial_screening_switches_alternatives_and_preserves_zero(workflow):
    client, engine, ids = workflow
    progress = f"/api/tasks/{ids['task']}/progress"
    screening = f"/api/tasks/{ids['task']}/screening"
    nurse = {"actor": "N"}
    assert client.get(progress).status_code == 401
    assert client.get(progress, headers={"actor": "O"}).status_code == 403
    assert _body(client.get(progress, headers=nurse))["version_no"] == 0
    saved = _body(client.put(screening, headers=nurse, json=_screening("screen-1")))
    assert saved["screening_completed"] is True and saved["version_no"] == 1
    assert saved["progress_stage"] == "pending_onsite"
    tools = {item["tool_code"]: item for item in saved["tools"]}
    assert tools["cga_b03"]["collection_result"] is None
    assert tools["cga_b03"]["disposition"]["reason_code"] == "screening_negative"
    assert tools["cga_b06"]["disposition"]["alternative_tool_code"] == "cga_b07"
    assert tools["cga_b14"]["disposition"]["alternative_tool_code"] == "cga_b15"
    assert tools["cga_b19"]["disposition"]["alternative_tool_code"] == "cga_b18"
    assert tools["cga_b13"]["collection_result"]["total_score"] == 0
    assert tools["cga_b13"]["collection_state"] == "pending_review"

    replay = _body(client.put(screening, headers=nurse, json=_screening("screen-1")))
    assert replay["version_no"] == 1
    assert client.put(screening, headers=nurse, json=_screening("screen-1", hearing="cga_b06")).status_code == 409
    changed = _body(client.put(screening, headers=nurse, json=_screening("screen-2", 1, "cga_b06")))
    tools = {item["tool_code"]: item for item in changed["tools"]}
    assert tools["cga_b07"]["disposition"]["alternative_tool_code"] == "cga_b06"
    assert tools["cga_b06"]["disposition"] is None
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(AssessmentPathRevision)) == 2


def test_postgres_screening_requests_serialize(workflow):
    client, engine, ids = workflow
    endpoint = f"/api/tasks/{ids['task']}/screening"
    ready = Barrier(2, timeout=5)

    def save(key):
        ready.wait()
        return client.put(endpoint, headers={"actor": "N"}, json=_screening(key)).status_code

    with ThreadPoolExecutor(max_workers=2) as workers:
        first = workers.submit(save, "parallel-a")
        second = workers.submit(save, "parallel-b")
        assert sorted([first.result(timeout=12), second.result(timeout=12)]) == [200, 409]
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(AssessmentPathRevision)) == 1


def test_field_versions_attachment_and_disposition_review(workflow):
    client, engine, ids = workflow
    nurse, doctor, outside = {"actor": "N"}, {"actor": "D"}, {"actor": "O"}
    task = ids["task"]
    screening = _body(client.put(f"/api/tasks/{task}/screening", headers=nurse, json=_screening("screen")))
    upload = {"task_id": str(task), "category": "field_evidence"}
    pdf = {"file": ("合成现场资料.pdf", b"%PDF-1.7 synthetic", "application/pdf")}
    assert client.post("/api/files", data=upload, files=pdf, headers=outside).status_code == 403
    assert client.post(
        "/api/files", data=upload, headers=nurse, files={"file": ("wrong.pdf", b"not a PDF", "application/pdf")},
    ).status_code == 422
    file = _body(client.post("/api/files", data=upload, files=pdf, headers={**nurse, "Idempotency-Key": "file-1"}))
    repeated = _body(
        client.post("/api/files", data=upload, files=pdf, headers={**nurse, "Idempotency-Key": "file-1"})
    )
    assert repeated["id"] == file["id"]
    download = f"/api/files/{file['file_no']}/download"
    assert client.get(download).status_code == 401
    assert client.get(download, headers=outside).status_code == 403
    assert client.get(download, headers=nurse).content == pdf["file"][1]

    data = {
        "request_key": "field-create", "expected_version_no": 0, "tool_code": "cga_b07",
        "payload": {
            "raw_values": {"left_words": "甲 乙 丙 丁", "left": 3, "right_words": "春 夏 秋 冬", "right": 4,
                           "observation": "合成测量"},
            "repeated_measurements": [{"question_code": "left", "value": 4}],
        },
        "evidence_refs": [{"kind": "protected_file", "id": file["id"]}],
    }
    assert client.post(
        f"/api/tasks/{ids['other']}/field-records", headers=outside, json=data,
    ).status_code == 403
    collection = f"/api/tasks/{task}/field-records"
    draft = _body(client.post(collection, headers=nurse, json=data))
    assert draft["state"] == "draft" and draft["version_no"] == 1
    assert _body(client.post(collection, headers=nurse, json=data))["id"] == draft["id"]
    route = f"/api/field-records/{draft['id']}"
    submitted = _body(client.post(
        route + "/submit", headers=nurse, json={"request_key": "submit", "expected_version_no": 1},
    ))
    assert submitted["state"] == "submitted" and submitted["content_hash"] == draft["content_hash"]
    returned = _body(client.post(
        route + "/decision/return", headers=doctor,
        json={"request_key": "return", "expected_version_no": 2, "note": "合成：补录限制"},
    ))
    assert returned["state"] == "returned" and returned["capabilities"]["can_edit"] is False
    correction = {key: value for key, value in data.items() if key != "tool_code"}
    correction.update(request_key="correct", expected_version_no=3, restrictions=["合成补充限制"])
    edited = _body(client.put(route, headers=nurse, json=correction))
    assert edited["state"] == "draft" and edited["version_no"] == 4
    assert edited["content_hash"] != draft["content_hash"]
    assert client.put(
        route, headers=nurse, json={**correction, "request_key": "stale-correction"},
    ).status_code == 409
    resubmitted = _body(client.post(
        route + "/submit", headers=nurse, json={"request_key": "resubmit", "expected_version_no": 4},
    ))
    assert resubmitted["state"] == "submitted" and resubmitted["version_no"] == 5
    decision = {"request_key": "confirm", "expected_version_no": 5, "note": "合成核验"}
    assert client.post(route + "/decision/confirm", headers=nurse, json=decision).status_code == 403
    confirmed = _body(client.post(route + "/decision/confirm", headers=doctor, json=decision))
    assert confirmed["state"] == "confirmed" and confirmed["operator"]["staff_no"] == "D"
    versions = _body(client.get(route + "/history", headers=nurse))
    assert [item["state"] for item in versions] == ["confirmed", "submitted", "draft", "returned", "submitted", "draft"]
    assert not versions[-1]["capabilities"]["can_edit"]

    disposition_route = f"/api/tasks/{task}/tools/cga_b07/disposition"
    disposition = {
        "request_key": "cannot-complete", "expected_version_no": 1, "disposition": "cannot_complete",
        "reason_code": "equipment_unavailable", "reason_text": "合成：现场设备未就绪",
        "evidence_refs": [{"kind": "field_record", "id": confirmed["id"]}],
    }
    bad = {**disposition, "reason_text": "  "}
    assert client.put(disposition_route, headers=nurse, json=bad).status_code == 422
    recorded = _body(client.put(disposition_route, headers=nurse, json=disposition))
    assert recorded["version_no"] == 2
    reviewed = _body(client.put(
        disposition_route, headers=doctor, json={**disposition, "request_key": "review", "expected_version_no": 2},
    ))
    tool = next(item for item in reviewed["tools"] if item["tool_code"] == "cga_b07")
    assert tool["collection_result"] is None and tool["collection_state"] == "pending_onsite"
    assert tool["disposition"]["operator"]["staff_no"] == "D"
    assert reviewed["path_version"] == screening["path_version"]
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(AssessmentFieldRevision)) == 6
        assert db.scalar(select(func.count()).select_from(ProtectedFile)) == 1
