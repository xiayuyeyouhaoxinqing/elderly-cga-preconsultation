"""P1 在真实 PostgreSQL 上验证路径、现场版本、并发和对象权限。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
import asyncio
import json
from io import BytesIO
import os
from pathlib import Path
import socket
import subprocess
from threading import Barrier, Thread
from time import monotonic, sleep
from typing import Annotated
from zipfile import ZipFile

from fastapi import Depends, FastAPI, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
import uvicorn
from pypdf import PdfReader
from medagent.agents.service_agent.extraction_agent.validator import ExtractedAnswer, ExtractionResult

from app.errors.handlers import register_exception_handlers
from app.api import assessment_activity, assessment_followup, auth, dialog, outpatient_ai, patients
from app.api import report_archives, report_versions, tasks, tool_execution
from app.api.assessment_workflow import router
from app.api.dependencies import require_assessment_patient, require_staff
from app.configs.app_config import get_app_config
from app.models import (
    AssessmentAnswer, AssessmentAnswerOption, AssessmentFieldRevision, AssessmentInstance,
    AssessmentOption, AssessmentPathRevision, AssessmentQuestion, AssessmentReportRevision,
    AssessmentScale, AssessmentScaleVersion, AssessmentScore, AssessmentSubmission,
    CareTask, InterventionPlanVersion, OperationAuditLog, Patient, PatientEncounter, PreconsultationRevision,
    ProtectedFile, StaffAccount, get_db,
)
from app.models import base as model_base
from app.models.interaction import InteractionEvent, InteractionMessage, InteractionSession
from app.schemas.patient import OUTPATIENT_ACTIVE
from app.services import assessment_progress_service, outpatient_ai_service, patient_service, report_archive_service, staff_service
from app.workers import extraction_agent_runner, outpatient_ai_runner
from app.services.reassessment_service import _today
from app.utils.password import hash_password

SYNTHETIC_PASSWORD = "P1-synthetic-only-2026"


@pytest.fixture
def workflow(b_p0_postgres_engine, monkeypatch, tmp_path):
    if b_p0_postgres_engine is None:
        pytest.skip("设置 TEST_B_P0_POSTGRES=1 使用独立 PostgreSQL")
    engine = b_p0_postgres_engine
    monkeypatch.setattr(get_app_config().files, "root_dir", str(tmp_path))
    root = Path(__file__).resolve().parents[3] / "frontend/public/scale-templates/wst888"
    now = datetime.now(UTC)
    password_hash = hash_password(SYNTHETIC_PASSWORD)
    with Session(engine) as db:
        nurse, outside, doctor = [
            StaffAccount(
                staff_no=code, staff_name=f"合成{code}", password_hash=password_hash,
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
                collection_mode="traditional_form",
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
                question = AssessmentQuestion(
                    scale_version_id=version.id, question_code="q1", question_name="合成睡眠条目",
                    original_text="合成睡眠条目", patient_text="合成睡眠条目",
                    question_type="single_choice", value_type="text", required=True, scored=True,
                )
                db.add(question)
                db.flush()
                option = AssessmentOption(
                    question_id=question.id, option_code="s0", option_value="s0", option_label="合成选项", clinical_score=0,
                )
                db.add(option)
                submission = AssessmentSubmission(
                    submission_no="SYN-ZERO", assessment_instance_id=instance.id,
                    submission_type="patient_self", submitter_type="patient", submitter_id=patient.id,
                    submission_status="submitted", total_score=0, result_summary="合成有效 0 分", submitted_at=now,
                )
                db.add(submission)
                db.flush()
                answer = AssessmentAnswer(
                    submission_id=submission.id, question_id=question.id, answer_type="single_choice",
                    value_source="patient_input", clinical_score=0,
                )
                db.add(answer)
                db.flush()
                db.add(AssessmentAnswerOption(
                    assessment_answer_id=answer.id, option_id=option.id,
                    option_code_snapshot=option.option_code, option_label_snapshot=option.option_label,
                    clinical_score=option.clinical_score,
                ))
                db.add(AssessmentScore(
                    submission_id=submission.id, score_code="total", score_name="总分", score_type="total", score_value=0,
                    calculation_detail={"calculator": template["standard_tool"]},
                ))
        ids = {"task": task.id, "other": other_task.id, "N": nurse.id, "O": outside.id, "D": doctor.id,
               "patient": patient.id, "encounter": encounter.id}
        db.commit()

    def session():
        with Session(engine) as db:
            yield db

    def staff_context(
        request: Request, db: Annotated[Session, Depends(get_db)], actor: Annotated[str | None, Header()] = None,
    ):
        return db.get(StaffAccount, ids[actor]) if actor else require_staff(request, db)

    def patient_context(db: Annotated[Session, Depends(get_db)]):
        return db.get(Patient, ids["patient"]), db.get(PatientEncounter, ids["encounter"])

    app = FastAPI()
    app.add_middleware(
        CORSMiddleware, allow_origins=["http://127.0.0.1:3307"], allow_credentials=True,
        allow_methods=["*"], allow_headers=["*"],
    )
    register_exception_handlers(app)
    for api_router in (router, assessment_followup.router, tool_execution.router, tasks.router,
                       report_archives.router, report_versions.router, auth.router,
                       assessment_activity.router, dialog.router, outpatient_ai.router, patients.router):
        app.include_router(api_router)
    app.dependency_overrides[get_db] = session
    app.dependency_overrides[require_staff] = staff_context
    app.dependency_overrides[require_assessment_patient] = patient_context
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


def test_browser_workflow_and_frozen_report(workflow, monkeypatch, tmp_path):
    if os.getenv("TEST_P1_BROWSER") != "1":
        pytest.skip("启用 TEST_P1_BROWSER 并启动 3307 端口的前端")
    client, engine, ids = workflow
    with engine.begin() as connection:
        connection.execute(delete(AssessmentReportRevision).where(AssessmentReportRevision.task_id == ids["task"]))
    client.app.dependency_overrides.pop(require_staff)

    class SyntheticSessionStore(dict):
        def set(self, key, value, ex):
            self[key] = value
            return True

        def delete(self, key):
            self.pop(key, None)

    sessions = SyntheticSessionStore()
    monkeypatch.setattr(staff_service, "get_redis", lambda: sessions)
    monkeypatch.setattr(get_app_config().security, "staff_session_secure", False)
    monkeypatch.setattr(get_app_config(), "outpatient_ai_enabled", True)
    monkeypatch.setattr(patient_service, "get_patient_context", lambda db, _: (
        db.get(Patient, ids["patient"]), db.get(PatientEncounter, ids["encounter"]),
    ))
    with Session(engine) as db:
        db.get(PatientEncounter, ids["encounter"]).encounter_status = OUTPATIENT_ACTIVE
        db.commit()

    def unavailable_queue(*_):
        raise RuntimeError("synthetic AI queue outage")

    monkeypatch.setattr(outpatient_ai_service, "_enqueue", unavailable_queue)
    monkeypatch.setattr(outpatient_ai_service, "_publish_handoff", lambda *_: None)

    config = uvicorn.Config(client.app, host="127.0.0.1", port=8317, log_level="warning", lifespan="off")
    server = uvicorn.Server(config)
    frontend = Path(__file__).resolve().parents[3] / "frontend"
    word_file = tmp_path / "signed.docx"
    with socket.socket() as bound:
        bound.bind(("127.0.0.1", 8317))
        thread = Thread(target=server.run, kwargs={"sockets": [bound]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 8
            while not server.started and thread.is_alive() and monotonic() < deadline:
                sleep(0.05)
            assert server.started, "浏览器验收后端未启动"
            subprocess.run(
                ["node", "tests/browser/assessment-workflow.mjs"],
                cwd=frontend, env={
                    **os.environ, "P1_TASK_ID": str(ids["task"]), "P1_DOCTOR_ID": str(ids["D"]),
                    "P1_STAFF_PASSWORD": SYNTHETIC_PASSWORD, "P1_WORD_FILE": str(word_file),
                    "P3_TODAY": _today().isoformat(),
                },
                check=True, timeout=150,
            )
        finally:
            server.should_exit = True
            thread.join(timeout=8)
            assert not thread.is_alive(), "浏览器验收后端未停止"
    with ZipFile(word_file) as docx:
        text = docx.read("word/document.xml").decode("utf-8")
    assert "合成现场限制：本次无法进行耳语测量" in text
    assert "现场限制（已核验）" in text
    assert "签署之后新增的现场限制" not in text


def test_p2_plan_revision_and_reassessment_collection(workflow):
    client, engine, ids = workflow
    nurse, doctor, outsider = ({"actor": role} for role in ("N", "D", "O"))
    task = ids["task"]
    content = {
        "problems": [{"description": "合成问题"}],
        "goals": [{"description": "合成目标", "problem_index": 0}],
        "measures": [{"description": "合成措施", "responsible_role": "护士", "problem_index": 0}],
        "reassessment_date": _today().isoformat(),
    }
    create = f"/api/tasks/{task}/intervention-plans"
    assert client.post(create, headers=outsider, json=content).status_code == 403
    plan = _body(client.post(create, headers=nurse, json=content))
    assert _body(client.post(create, headers=nurse, json=content))["id"] == plan["id"]
    path = f"/api/intervention-plans/{plan['id']}"
    assert _body(client.get(f"/api/intervention-plans?task_id={task}", headers=doctor))[0]["id"] == plan["id"]
    pending = _body(client.post(path + "/submit", headers=nurse, json={"expected_version_no": plan["lock_version"]}))
    decision = {"expected_version_no": pending["lock_version"], "note": "合成退回意见"}
    assert client.post(path + "/decision/return", headers=nurse, json=decision).status_code == 403
    returned = _body(client.post(path + "/decision/return", headers=doctor, json=decision))
    assert client.put(path, headers=nurse, json={**content, "expected_version_no": 1}).status_code == 409
    patched = _body(client.put(path, headers=nurse, json={
        **content, "expected_version_no": returned["lock_version"],
        "goals": [{"description": "合成修正目标", "problem_index": 0}],
    }))
    pending = _body(client.post(path + "/submit", headers=nurse, json={"expected_version_no": patched["lock_version"]}))
    decision = {"expected_version_no": pending["lock_version"], "note": "合成确认意见"}
    confirmed = _body(client.post(path + "/decision/confirm", headers=doctor, json=decision))
    assert _body(client.post(path + "/decision/confirm", headers=doctor, json=decision)) == confirmed
    revised = _body(client.post(path + "/revisions", headers=nurse, json={"revision_reason": "合成修订"}))
    assert revised["previous_version_id"] == plan["id"]
    history = _body(client.get(path + "/revisions", headers=nurse))
    assert [item["state"] for item in history] == ["draft", "confirmed"]
    assert [item["note"] for item in history[1]["decisions"]] == ["合成退回意见", "合成确认意见"]
    assert _body(client.get("/api/intervention-plans", headers=outsider)) == []

    options = _body(client.get(f"/api/reassessments/options?source_task_id={task}", headers=nurse))
    assert options["source_plan_version_id"] == confirmed["id"]
    request = {
        "source_task_id": task, "source_plan_version_id": confirmed["id"],
        "scheduled_date": _today().isoformat(), "tool_codes": ["cga_b13"], "request_key": "p2-collect",
    }
    assert client.post("/api/reassessments", headers=nurse, json={
        **request, "source_plan_version_id": revised["id"],
    }).status_code == 422
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = [pool.submit(client.post, "/api/reassessments", headers=nurse, json=request) for _ in range(2)]
        batch = _body(first.result(timeout=10))
        assert _body(second.result(timeout=10))["id"] == batch["id"]
    assert batch["state"] == "scheduled"
    previous = batch["tools"][0]["previous_result"]
    assert previous["result"]["total_score"] == 0
    endpoint = f"/api/reassessments/{batch['id']}"
    assert client.get(endpoint, headers=outsider).status_code == 403

    with Session(engine) as db:
        instance = db.scalar(select(AssessmentInstance).where(AssessmentInstance.task_id == batch["collection_task_id"]))
        version_id = instance.scale_version_id
        for index in range(2, 9):
            question = AssessmentQuestion(
                scale_version_id=version_id, question_code=f"q{index}", question_name=f"合成条目{index}",
                original_text="合成", patient_text="合成", question_type="single_choice", value_type="text",
                required=True, scored=True,
            )
            db.add(question)
            db.flush()
            db.add(AssessmentOption(question_id=question.id, option_code="s0",
                                    option_value="s0", option_label="合成选项", clinical_score=0))
        db.commit()
        instance_id = instance.id
    _body(client.post(
        f"/api/tasks/{batch['collection_task_id']}/standard-tools/{instance_id}",
        headers=nurse, json={"expected_version_hash": previous["scale_version_hash"],
                             "expected_submission_id": None, "answers": {f"q{i}": "s0" for i in range(1, 9)}},
    ))
    assert _body(client.get(endpoint, headers=nurse))["state"] == "completed"
    result = _body(client.get(endpoint + "/comparison", headers=nurse))["items"][0]
    assert result["score_change"] == 0 and result["version_diff"] is None
    assert result["current"]["submission_id"] != previous["submission_id"]
    with Session(engine) as db:
        recorded = db.get(AssessmentSubmission, previous["submission_id"])
        recorded.total_score = 3
        db.commit()
    assert _body(client.get(endpoint + "/comparison", headers=nurse))["items"][0]["score_change"] == 0
    assert client.post(endpoint + "/cancel", headers=nurse).status_code == 409
    second_batch = _body(client.post("/api/reassessments", headers=nurse, json={**request, "request_key": "p2-cancel"}))
    cancel = f"/api/reassessments/{second_batch['id']}/cancel"
    assert _body(client.post(cancel, headers=nurse))["state"] == "cancelled"
    assert _body(client.get("/api/reassessments", headers=outsider)) == []
    assert _body(client.post(cancel, headers=nurse))["state"] == "cancelled"
    activity = _body(client.get(path + "/activity?limit=1", headers=nurse))
    assert activity["items"][0]["operation"] == "confirm"
    assert activity["next_cursor"] == activity["items"][0]["id"]
    older = _body(client.get(path + f"/activity?cursor={activity['next_cursor']}", headers=nurse))
    assert {row["operation"] for row in older["items"]} >= {"submit", "return"}
    assert client.get(path + "/activity", headers=outsider).status_code == 403
    assert [row["operation"] for row in _body(client.get(cancel.removesuffix("/cancel") + "/activity", headers=nurse))["items"]] == [
        "cancel", "create",
    ]


def test_b3_b4_signed_sources_and_pdf(workflow, monkeypatch):
    client, engine, ids = workflow
    nurse, doctor, outsider = ({"actor": role} for role in ("N", "D", "O"))
    task = ids["task"]
    long_text = "合成中文，核对分页和原文。" * 250
    with Session(engine) as db:
        db.execute(delete(AssessmentReportRevision).where(AssessmentReportRevision.task_id == task))
        intake = PreconsultationRevision(
            task_id=task, revision_no=1, status="confirmed", content={"chief_complaint": "合成预问诊"},
            sources={"chief_complaint": {"source": "patient"}}, actor_name="合成护士",
            request_id="synthetic-b3", request_hash="0" * 64,
        )
        plan = InterventionPlanVersion(
            task_id=task, plan_no="SYN-PLAN", version_no=1, lock_version=2, state="confirmed",
            content={"problems": [{"description": "合成干预计划问题"}]},
            lifecycle={"confirmed_at": datetime.now(UTC).isoformat(),
                       "confirmed_by": {"staff_id": ids["D"], "staff_no": "D", "staff_name": "合成医生"}},
        )
        db.add_all([intake, plan])
        db.commit()
        intake_id = intake.id
    created = _body(client.post(f"/api/report-versions/task/{task}", headers=nurse, json={"limitations": long_text}))
    assert created["report"]["preconsultation"]["content"]["chief_complaint"] == "合成预问诊"
    assert created["report"]["intervention_plan"]["problems"][0]["description"] == "合成干预计划问题"
    assert created["report"]["tool_results"][0]["total_score"] == 0
    assert {item["kind"] for item in created["report"]["data_sources"]} >= {
        "preconsultation", "intervention_plan", "assessment_submission",
    }
    revision = f"/api/report-versions/{created['id']}"
    assert client.post(revision + "/exports", headers=nurse, json={}).status_code == 409
    _body(client.post(revision + "/submit", headers=nurse, json={
        "expected_hash": created["content_hash"], "reviewer_id": ids["D"],
    }))
    signed = _body(client.post(revision + "/decision/sign", headers=doctor, json={
        "expected_hash": created["content_hash"], "confirmed": True, "note": "合成签署意见",
    }))
    assert signed["state"] == "signed"
    with Session(engine) as db:
        db.get(PreconsultationRevision, intake_id).content = {"chief_complaint": "签署后新记录"}
        db.commit()
    assert _body(client.get(revision, headers=nurse))["report"]["preconsultation"] == signed["report"]["preconsultation"]

    render = report_archive_service.make_report_pdf
    def fail(_):
        raise RuntimeError("synthetic controlled failure")
    monkeypatch.setattr(report_archive_service, "make_report_pdf", fail)
    failed = _body(client.post(revision + "/exports", headers=nurse, json={}))
    assert failed["state"] == "failed" and failed["attempt_count"] == 1
    assert failed["capabilities"]["can_retry"]
    job_route = f"/api/export-jobs/{failed['id']}"
    assert client.get(job_route + "/download", headers=nurse).status_code == 409
    monkeypatch.setattr(report_archive_service, "make_report_pdf", render)
    finished = _body(client.post(job_route + "/retry", headers=nurse))
    assert finished["state"] == "succeeded" and finished["attempt_count"] == 2
    assert _body(client.post(revision + "/exports", headers=doctor, json={}))["id"] == failed["id"]
    assert _body(client.get(revision + "/exports/latest", headers=nurse))["state"] == "succeeded"
    assert client.get(job_route + "/download", headers=outsider).status_code == 403
    response = client.get(job_route + "/download", headers=doctor)
    assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    pdf = PdfReader(BytesIO(response.content))
    assert len(pdf.pages) > 1
    contents = "".join(page.extract_text() for page in pdf.pages)
    for expected in ("合成预问诊", "合成干预计划问题", "合成签署意见", "总分 0"):
        assert expected in contents
    assert "签署后新记录" not in contents
    assert b"/FontFile2" in response.content
    assert _body(client.get("/api/report-archives?keyword=SYN-T1-CGA", headers=nurse))[0]["export"]["state"] == "succeeded"
    assert _body(client.get("/api/report-archives", headers=outsider)) == []
    with Session(engine) as db:
        downloads = db.scalar(select(func.count()).select_from(OperationAuditLog).where(
            OperationAuditLog.target_type == "export_job", OperationAuditLog.operation_type == "download",
        ))
        assert downloads == 1
    audit = _body(client.get(job_route + "/activity", headers=doctor))["items"]
    assert ("download", "success") in [(row["operation"], row["result"]) for row in audit]
    assert client.get(job_route + "/activity", headers=outsider).status_code == 403


def test_b9_outpatient_model_failure_retry_and_reviewed_evidence(workflow, monkeypatch):
    client, engine, ids = workflow
    task_id = ids["task"]
    nurse, outsider = {"actor": "N"}, {"actor": "O"}
    route = f"/api/patient/tasks/{task_id}/outpatient-ai"
    monkeypatch.setattr(get_app_config(), "outpatient_ai_enabled", True)
    monkeypatch.setattr(model_base, "SessionLocal", lambda: Session(engine, expire_on_commit=False))
    monkeypatch.setattr(type(get_app_config()), "get_agent_model_config", lambda *_: None)
    monkeypatch.setattr(outpatient_ai_runner, "get_redis", lambda: None)
    events = []

    class SyntheticPublisher:
        def __init__(self, *_):
            pass

        def publish(self, event):
            events.append(event)

        def publish_extraction_result(self, **payload):
            events.append(payload)

    monkeypatch.setattr(outpatient_ai_runner, "DialogEventPublisher", SyntheticPublisher)
    queued = []
    monkeypatch.setattr(outpatient_ai_service, "_publish_handoff", lambda *_: None)
    monkeypatch.setattr(outpatient_ai_service, "_enqueue",
                        lambda session_no, row: queued.append((session_no, row.id, row.event_payload["attempt"])))
    with Session(engine) as db:
        db.get(PatientEncounter, ids["encounter"]).encounter_status = OUTPATIENT_ACTIVE
        db.commit()
    assert _body(client.get(route))["can_start"] is True
    started = _body(client.post(route + "/start"))
    session_no = started["session_no"]
    assert _body(client.post(route + "/start"))["session_no"] == session_no
    assert len(queued) == 2
    for work in queued[:]:
        outpatient_ai_runner.run_work(*work)
    failed = _body(client.get(route))
    assert {row["error_code"] for row in failed["work"]} == {"AI_MODEL_UNCONFIGURED"}
    assert len(events) == 2
    dialog_job = next(row for row in failed["work"] if row["agent"] == "dialog")
    retry = route + f"/work/{dialog_job['id']}/retry"
    for _ in range(2):
        data = _body(client.post(retry, json={"request_key": "synthetic-retry"}))
        assert next(row for row in data["work"] if row["id"] == dialog_job["id"])["attempt_count"] == 2
    assert len(queued) == 3
    assert client.get(f"/api/tasks/{task_id}/outpatient-ai", headers=outsider).status_code == 403
    with Session(engine) as db:
        task = db.get(CareTask, task_id)
        session = db.scalar(select(InteractionSession).where(InteractionSession.session_no == session_no))
        frozen = outpatient_ai_service.bound_versions(db, session)
        assert "b03" not in frozen and "b13" in frozen
        assert task.task_status == "pending" and task.collection_mode == "traditional_form"
        assert not task.need_manual_intervention
        instance = db.scalar(select(AssessmentInstance).where(
            AssessmentInstance.task_id == task_id, AssessmentInstance.scale_version_id == frozen["b13"],
        ))
        original = db.scalar(select(AssessmentSubmission).where(AssessmentSubmission.assessment_instance_id == instance.id))
        session.session_status = "active"
        db.add(InteractionMessage(interaction_session_id=session.id, message_no="B9-synthetic-opening",
                                  turn_no=1, role_type="AI", message_type="文本", content_text="合成问题",
                                  occurred_at=datetime.now(UTC)))
        question = db.scalar(select(AssessmentQuestion).where(AssessmentQuestion.scale_version_id == frozen["b13"]))
        for index in range(2, 9):
            extra = AssessmentQuestion(
                scale_version_id=frozen["b13"], question_code=f"q{index}", question_name=f"合成条目{index}",
                original_text="合成", patient_text="合成", question_type="single_choice",
                value_type="text", required=True, scored=True,
            )
            db.add(extra)
            db.flush()
            db.add(AssessmentOption(question_id=extra.id, option_code="s0", option_value="s0",
                                    option_label="合成选项", clinical_score=0))
        db.commit()
        instance_id, original_id, question_id = instance.id, original.id, question.id

    class SyntheticExtraction:
        async def extract_with_retry(self, **request):
            assert request["new_dialog"][0]["patient"] == "合成自述"
            assert request["scale_version"]["version_code"] == "v1"
            return ExtractionResult(overall_confidence=0.7, extracted_answers=[ExtractedAnswer(
                question_id=question_id, question_code="q1", answer_type="single_choice",
                selected_option_codes=["s0"], extraction_confidence=0.7, reasoning="合成",
                source_message_ids=["not-a-message-from-this-session"],
            )])

    class SyntheticRedis(dict):
        def set(self, key, value, ex):
            self[key] = value
            return True

        def acquire_lock(self, *_args, **_kwargs):
            return True

        def release_lock(self, *_args, **_kwargs):
            return None

    from app.managers.assessment_loader import AssessmentQuestionLoader
    from app.managers.dialog_history_manager import DialogHistoryManager
    from app.managers.extraction_result_writer import ExtractionResultWriter
    from app.utils import redis_client

    redis = SyntheticRedis()
    monkeypatch.setattr(redis_client, "get_redis", lambda: redis)
    payload = {"task_id": task_id, "session_id": session_no, "client_message_id": "B9-synthetic-evidence", "content": "合成自述"}
    for _ in range(2):
        assert _body(client.post("/api/dialog/message", json=payload))["message_no"] == "B9-synthetic-evidence"
    assert len(queued) == 6
    assert client.post(retry, json={"request_key": "cannot-retry-old-opening"}).status_code == 409
    monkeypatch.setattr(extraction_agent_runner, "create_extraction_agent", lambda **_: SyntheticExtraction())
    history = DialogHistoryManager()

    async def summarize(*_, **_options):
        return "合成摘要"

    monkeypatch.setattr(history, "summarize_history", summarize)
    runner = extraction_agent_runner.ExtractionAgentRunner(
        loader=AssessmentQuestionLoader(bound_versions=frozen), history_manager=history,
        writer_factory=ExtractionResultWriter, redis_client=redis,
        publisher_factory=outpatient_ai_runner.DialogEventPublisher, model=None,
    )
    result = asyncio.run(runner.run(session_no, ["b13"], source_message_id="B9-synthetic-evidence"))
    assert result["status"] == "turn_completed"
    with Session(engine) as db:
        assessment_progress_service.refresh_assessment_progress(db, session_no)
        candidate = db.scalar(select(AssessmentSubmission).where(
            AssessmentSubmission.assessment_instance_id == instance_id,
            AssessmentSubmission.submission_type == "ai_extraction",
        ))
        assert db.get(CareTask, task_id).task_status == "pending" and candidate.submission_status == "in_progress"
        assert db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id == candidate.id)) is None
    latest = _body(client.get(f"/api/tasks/{task_id}/tool-results/{instance_id}", headers=nurse))
    assert latest["submission_id"] == original_id
    candidates = _body(client.get(f"/api/tasks/{task_id}/outpatient-ai", headers=nurse))["tools"]
    saved_candidate = next(tool for tool in candidates if tool["instance_id"] == instance_id)["candidates"][0]
    assert saved_candidate["confidence"] == 0.7 and saved_candidate["source_message_ids"] == ["B9-synthetic-evidence"]
    assert _body(client.post(route + "/handoff"))["handoff_required"]
    outpatient_ai_runner.run_work(*queued[2])
    with Session(engine) as db:
        assert db.get(InteractionEvent, dialog_job["id"]).handled_status == "cancelled"
    evidence = {
        "expected_version_hash": "1" * 64, "expected_submission_id": original_id,
        "answers": {f"q{i}": "s0" for i in range(1, 9)}, "ai_candidate_ids": {"q1": saved_candidate["candidate_id"]},
        "ai_candidate_hashes": {"q1": saved_candidate["review_hash"]},
    }
    collect = f"/api/tasks/{task_id}/standard-tools/{instance_id}"
    assert client.post(collect, headers=nurse, json={
        **evidence, "ai_candidate_ids": {"q2": saved_candidate["candidate_id"]},
    }).status_code == 409
    verified = _body(client.post(collect, headers=nurse, json=evidence))
    assert verified["total_score"] == 0 and verified["latest_submission_id"] != original_id
    result = _body(client.get(f"/api/tasks/{task_id}/tool-results/{instance_id}", headers=nurse))
    assert result["answers"][0]["source_message_ids"] == ["B9-synthetic-evidence"]
