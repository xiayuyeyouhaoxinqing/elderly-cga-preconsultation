"""门诊评估代答来源与范围校验的 HTTP 边界测试，使用 SQLite 和替身会话。"""

import sys
from datetime import UTC, datetime
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import BigInteger, create_engine, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api import tasks
from app.api.dependencies import require_assessment_patient
from app.errors.handlers import register_exception_handlers
from app.models.assessment_execution import (
    AssessmentAnswer,
    AssessmentAnswerOption,
    AssessmentInstance,
    AssessmentReview,
    AssessmentScore,
    AssessmentSubmission,
)
from app.models.assessment_template import (
    AssessmentOption,
    AssessmentQuestion,
    AssessmentRule,
    AssessmentScale,
    AssessmentScaleVersion,
    AssessmentSection,
)
from app.models.base import Base, get_db
from app.models.assessment_workflow import AssessmentPathRevision
from app.models.patient_assistance import PatientAssistanceAuthorization
from app.models.patient_portal import ConsentDocument, ConsentDocumentVersion, ConsentRecord
from app.models.patient_task import CareTask, Patient, PatientEncounter
from app.schemas.patient import OUTPATIENT_ACTIVE, OUTPATIENT_CLOSED

TASK = "/api/tasks/T30/questionnaire"


@compiles(JSONB, "sqlite")
def sqlite_json(*_args, **_kwargs):
    return "JSON"


@compiles(BigInteger, "sqlite")
def sqlite_integer(*_args, **_kwargs):
    return "INTEGER"


def _build_app(
    engine,
    *,
    encounter_status: str = OUTPATIENT_ACTIVE,
) -> FastAPI:
    """按患者会话构造只挂载任务路由的最小应用。"""

    def get_session():
        with Session(engine) as db:
            yield db

    def patient_context():
        return (
            SimpleNamespace(id=1),
            SimpleNamespace(id=20, encounter_status=encounter_status),
        )

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(tasks.router)
    app.dependency_overrides[get_db] = get_session
    app.dependency_overrides[require_assessment_patient] = patient_context
    return app


def _tables():
    return [
        Patient.__table__,
        PatientEncounter.__table__,
        CareTask.__table__,
        AssessmentPathRevision.__table__,
        ConsentDocument.__table__,
        ConsentDocumentVersion.__table__,
        ConsentRecord.__table__,
        PatientAssistanceAuthorization.__table__,
        AssessmentScale.__table__,
        AssessmentScaleVersion.__table__,
        AssessmentSection.__table__,
        AssessmentQuestion.__table__,
        AssessmentOption.__table__,
        AssessmentRule.__table__,
        AssessmentInstance.__table__,
        AssessmentSubmission.__table__,
        AssessmentAnswer.__table__,
        AssessmentAnswerOption.__table__,
        AssessmentScore.__table__,
        AssessmentReview.__table__,
    ]


def _add_question(
    db: Session,
    *,
    question_id: int,
    version_id: int,
    section_id: int,
    code: str,
    name: str,
    question_type: str = "text",
    options: tuple[tuple[str, str], ...] = (),
) -> None:
    db.add(
        AssessmentQuestion(
            id=question_id,
            scale_version_id=version_id,
            section_id=section_id,
            question_code=code,
            question_name=name,
            original_text=name,
            patient_text=name,
            question_type=question_type,
            value_type="string",
            required=False,
            scored=False,
            derived=False,
            allow_other=False,
            sort_no=question_id,
        )
    )
    for index, (option_code, label) in enumerate(options):
        db.add(
            AssessmentOption(
                id=question_id * 10 + index,
                question_id=question_id,
                option_code=option_code,
                option_label=label,
                option_value=option_code,
                requires_follow_up=False,
                sort_no=index,
            )
        )


def _seed(engine, *, with_authorization: bool = True, scope: list[str] | None = None) -> None:
    now = datetime.now(UTC)
    with Session(engine) as db:
        db.add(Patient(id=1, patient_no="P1", patient_name="合成患者"))
        db.add(
            PatientEncounter(
                id=20,
                encounter_no="E20",
                patient_id=1,
                admission_time=now,
                encounter_status=OUTPATIENT_ACTIVE,
            )
        )
        db.add(
            CareTask(
                id=30,
                task_no="T30",
                patient_id=1,
                encounter_id=20,
                task_type="assessment",
                task_name="门诊评估",
                task_source="manual",
                collection_mode="traditional_form",
                task_status="pending",
                assigned_nurse_id=7,
            )
        )
        db.add(
            ConsentDocument(
                id=40,
                consent_code="C40",
                consent_name="合成同意书",
                consent_type="outpatient_assessment",
            )
        )
        db.add(
            ConsentDocumentVersion(
                id=50,
                consent_document_id=40,
                version_code="v1",
                full_text="合成正文",
            )
        )
        db.add(
            ConsentRecord(
                id=60,
                task_id=30,
                patient_id=1,
                encounter_id=20,
                consent_document_id=40,
                consent_version_id=50,
                participant_type="patient",
                record_status="已完成",
                patient_confirmed=True,
                started_at=now,
                completed_at=now,
            )
        )
        if with_authorization:
            db.add(
                PatientAssistanceAuthorization(
                    id=70,
                    patient_id=1,
                    encounter_id=20,
                    consent_record_id=60,
                    helper_name="合成家属",
                    helper_relation="子女",
                    assist_scope=scope or ["care_need"],
                    status="active",
                    authorized_at=now,
                    recorded_by="patient:1",
                )
            )

        # 门诊入院评估：护理自理能力可代答、意识状态必须本人。
        db.add(
            AssessmentScale(
                id=1,
                scale_code="admission_assessment",
                scale_name="入院评估单",
                scale_type="assessment_form",
                status="已发布",
            )
        )
        db.add(
            AssessmentScaleVersion(
                id=11,
                scale_id=1,
                version_code="v1",
                version_name="v1",
                publish_status="已发布",
                scale_snapshot={},
                content_hash="hash-1",
            )
        )
        db.add(
            AssessmentSection(
                id=12, scale_version_id=11, section_code="S1", section_name="护理评估", sort_no=1
            )
        )
        _add_question(
            db,
            question_id=1,
            version_id=11,
            section_id=12,
            code="self_care_ability",
            name="自理能力",
            question_type="single_choice",
            options=(("full", "完全自理"), ("none", "完全不能自理")),
        )
        _add_question(
            db,
            question_id=2,
            version_id=11,
            section_id=12,
            code="consciousness",
            name="意识状态",
        )
        _add_question(
            db,
            question_id=3,
            version_id=11,
            section_id=12,
            code="sleep",
            name="睡眠",
        )

        # 压疮量表整表需要专业观察，任何授权都不得代答。
        db.add(
            AssessmentScale(
                id=2,
                scale_code="braden_pressure_injury",
                scale_name="Braden 压疮评估",
                scale_type="risk_scale",
                status="已发布",
            )
        )
        db.add(
            AssessmentScaleVersion(
                id=21,
                scale_id=2,
                version_code="v1",
                version_name="v1",
                publish_status="已发布",
                scale_snapshot={},
                content_hash="hash-2",
            )
        )
        db.add(
            AssessmentSection(
                id=22, scale_version_id=21, section_code="S1", section_name="压疮风险", sort_no=1
            )
        )
        _add_question(
            db,
            question_id=4,
            version_id=21,
            section_id=22,
            code="pressure_score",
            name="压疮风险评分",
            question_type="single_choice",
            options=(("low", "低风险"), ("high", "高风险")),
        )

        db.add(
            AssessmentInstance(
                id=100,
                instance_no="AI100",
                task_id=30,
                patient_id=1,
                encounter_id=20,
                scale_id=1,
                scale_version_id=11,
                assessment_scene="outpatient",
                instance_status="pending",
                patient_name_snapshot="合成患者",
                form_snapshot={},
            )
        )
        db.add(
            AssessmentInstance(
                id=101,
                instance_no="AI101",
                task_id=30,
                patient_id=1,
                encounter_id=20,
                scale_id=2,
                scale_version_id=21,
                assessment_scene="outpatient",
                instance_status="pending",
                patient_name_snapshot="合成患者",
                form_snapshot={},
            )
        )
        db.commit()


def _draft(client: TestClient, answers: dict, sources: dict):
    return client.put(
        f"{TASK}/draft",
        json={"task_id": "T30", "answers": answers, "answer_sources": sources},
    )


def _new_engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine, tables=_tables())
    return engine


def test_assisted_answers_require_authorization_and_scope():
    engine = _new_engine()
    _seed(engine, with_authorization=False)

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        # 没有生效授权时不能把答案标成协助人代答。
        assert _draft(client, {"self_care_ability": "full"}, {"self_care_ability": "assistance"}).status_code == 403
        # 未标来源时仍按本人作答写入，不要求授权。
        assert _draft(client, {"self_care_ability": "full"}, {}).status_code == 200
    engine.dispose()


def test_assisted_answers_validate_scope_and_persist_source(monkeypatch):
    engine = _new_engine()
    _seed(engine, scope=["sleep"])
    # 提交后护理计划会异步派发；单测用替身模块避免依赖 Redis 与 Worker。
    monkeypatch.setitem(
        sys.modules,
        "app.celery_app.tasks",
        SimpleNamespace(nursing_plan_worker=SimpleNamespace(delay=lambda *args, **kwargs: None)),
    )

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        # 授权范围只有睡眠，代答自理能力被拒，并指出题目。
        rejected = _draft(client, {"self_care_ability": "full"}, {"self_care_ability": "assistance"})
        assert rejected.status_code == 422
        assert "自理能力" in rejected.json()["message"]
        # 范围外的意识状态即使有授权也不能代答。
        assert _draft(client, {"consciousness": "清楚"}, {"consciousness": "assistance"}).status_code == 422
        # 压疮量表整表不得代答。
        assert _draft(client, {"pressure_score": "low"}, {"pressure_score": "assistance"}).status_code == 422

        accepted = client.post(
            f"{TASK}/submit",
            json={
                "task_id": "T30",
                "answers": {"sleep": "难入睡", "self_care_ability": "full"},
                "answer_sources": {"sleep": "assistance"},
            },
        )
        assert accepted.status_code == 200, accepted.text
        data = accepted.json()["data"]
        assert data["submitter_type"] == "patient_assisted"
        assert data["assistance"]["status"] == "active"
        assert data["assistance"]["helper_name"] == "合成家属"
        sources = {item["question_code"]: item["value_source"] for item in data["answers"]}
        assert sources == {"sleep": "assistance_input", "self_care_ability": "patient_input"}
        # 退回后只编辑本人答案，未编辑的代答来源、授权和选项应复制到新提交。
        with Session(engine) as db:
            task = db.get(CareTask, 30)
            task.task_status = "in_progress"
            db.commit()
        resumed = _draft(client, {"self_care_ability": "none"}, {})
        assert resumed.status_code == 200, resumed.text
        assert resumed.json()["data"]["submitter_type"] == "patient_assisted"
        sources = {item["question_code"]: item["value_source"]
                   for item in resumed.json()["data"]["answers"]}
        assert sources["sleep"] == "assistance_input"


    with Session(engine) as db:
        submission = db.scalar(
            select(AssessmentSubmission).where(
                AssessmentSubmission.assessment_instance_id == 100
            ).order_by(AssessmentSubmission.id.desc()).limit(1)
        )
        assert submission.submitter_type == "patient_assisted"
        assert submission.assistance_authorization_id == 70
        answer = db.scalar(
            select(AssessmentAnswer).where(AssessmentAnswer.question_id == 3)
        )
        assert answer.value_source == "assistance_input"
        self_answer = db.scalar(
            select(AssessmentAnswer).where(AssessmentAnswer.question_id == 1)
        )
        assert self_answer.value_source == "patient_input"
    engine.dispose()


def test_assisted_answers_reject_closed_encounter_and_revoked_authorization():
    engine = _new_engine()
    _seed(engine, scope=["care_need"])

    with TestClient(
        _build_app(engine, encounter_status=OUTPATIENT_CLOSED), base_url="https://testserver"
    ) as closed:
        assert _draft(closed, {"self_care_ability": "full"}, {"self_care_ability": "assistance"}).status_code == 401

    with Session(engine) as db:
        record = db.scalar(select(PatientAssistanceAuthorization).where(PatientAssistanceAuthorization.id == 70))
        record.status = "revoked"
        record.revoked_at = datetime.now(UTC)
        db.commit()

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        assert _draft(client, {"self_care_ability": "full"}, {"self_care_ability": "assistance"}).status_code == 403
    engine.dispose()


def test_answer_sources_must_match_answers():
    engine = _new_engine()
    _seed(engine, scope=["care_need"])

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        assert _draft(client, {}, {"self_care_ability": "assistance"}).status_code == 422
        assert (
            _draft(client, {"self_care_ability": "full"}, {"not_a_question": "assistance"}).status_code
            == 422
        )
    engine.dispose()
