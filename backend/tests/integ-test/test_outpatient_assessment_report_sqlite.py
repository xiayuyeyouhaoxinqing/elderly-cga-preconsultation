"""门诊评估报告接口的 HTTP 边界测试，使用 SQLite 与替身会话。"""

import sys
from datetime import UTC, datetime
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import BigInteger, create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api import tasks
from app.api.dependencies import require_assessment_patient, require_staff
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
from app.models.assessment_workflow import AssessmentFieldRevision, AssessmentPathRevision
from app.models.assessment_followup import InterventionPlanVersion
from app.models.preconsultation import PreconsultationRevision
from app.models.base import Base, get_db
from app.models.patient_assistance import PatientAssistanceAuthorization
from app.models.patient_portal import ConsentDocument, ConsentDocumentVersion, ConsentRecord
from app.models.patient_task import CareTask, Patient, PatientEncounter
from app.schemas.patient import OUTPATIENT_ACTIVE

TASK = "/api/tasks/T30/questionnaire"
REPORT = "/api/tasks/T30/assessment-report"


@compiles(JSONB, "sqlite")
def sqlite_json(*_args, **_kwargs):
    return "JSON"


@compiles(BigInteger, "sqlite")
def sqlite_integer(*_args, **_kwargs):
    return "INTEGER"


def _build_app(engine, *, staff_id: int = 7) -> FastAPI:
    """同时提供患者会话与护士会话，便于先提交问卷再读报告。"""

    def get_session():
        with Session(engine) as db:
            yield db

    def patient_context():
        return (
            SimpleNamespace(id=1),
            SimpleNamespace(id=20, encounter_status=OUTPATIENT_ACTIVE),
        )

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(tasks.router)
    app.dependency_overrides[get_db] = get_session
    app.dependency_overrides[require_assessment_patient] = patient_context
    app.dependency_overrides[require_staff] = lambda: SimpleNamespace(
        id=staff_id, staff_no="N7", staff_name="责任护士"
    )
    return app


def _tables():
    return [
        Patient.__table__,
        PatientEncounter.__table__,
        CareTask.__table__,
        AssessmentPathRevision.__table__,
        AssessmentFieldRevision.__table__,
        InterventionPlanVersion.__table__,
        PreconsultationRevision.__table__,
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
        AssessmentReview.__table__,
        AssessmentSubmission.__table__,
        AssessmentAnswer.__table__,
        AssessmentAnswerOption.__table__,
        AssessmentScore.__table__,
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


def _seed(
    engine,
    *,
    collection_mode: str = "traditional_form",
    scope: list[str] | None = None,
) -> None:
    now = datetime.now(UTC)
    with Session(engine) as db:
        db.add(Patient(id=1, patient_no="P1", patient_name="合成患者", sex="女"))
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
                collection_mode=collection_mode,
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
        db.add(
            PatientAssistanceAuthorization(
                id=70,
                patient_id=1,
                encounter_id=20,
                consent_record_id=60,
                helper_name="合成家属",
                helper_relation="子女",
                assist_scope=scope or ["sleep"],
                status="active",
                authorized_at=now,
                recorded_by="patient:1",
            )
        )

        # 入院评估单：自理能力可代答、意识状态必须本人、睡眠可代答。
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
                sex_snapshot="女",
                age_snapshot=78,
                department_name_snapshot="老年医学科",
                bed_no_snapshot="12",
                inpatient_no_snapshot="ZY0001",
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


def _new_engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine, tables=_tables())
    return engine


def _submit(client: TestClient) -> None:
    """提交一份“睡眠代答 + 本人作答”的问卷。"""
    response = client.post(
        f"{TASK}/submit",
        json={
            "task_id": "T30",
            "answers": {
                "sleep": "难入睡",
                "self_care_ability": "full",
                "consciousness": "清楚",
            },
            "answer_sources": {"sleep": "assistance"},
        },
    )
    assert response.status_code == 200, response.text


def test_report_counts_sources_and_assistance_ratio(monkeypatch):
    engine = _new_engine()
    _seed(engine)
    # 提交后护理计划会异步派发，测试用替身模块避免依赖 Redis。
    monkeypatch.setitem(
        sys.modules,
        "app.celery_app.tasks",
        SimpleNamespace(nursing_plan_worker=SimpleNamespace(delay=lambda *args, **kwargs: None)),
    )

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        _submit(client)
        report = client.get(REPORT)
        assert report.status_code == 200, report.text
        data = report.json()["data"]

    # 抬头取评估实例快照。
    assert data["report_title"] == "门诊综合评估报告"
    assert data["patient"]["patient_name"] == "合成患者"
    assert data["patient"]["age"] == 78
    assert data["patient"]["department_name"] == "老年医学科"
    assert data["patient"]["bed_no"] == "12"
    assert data["submitter_type"] == "patient_assisted"

    # 授权摘要带中文范围标签，打印页不再自行维护映射。
    assert data["assistance"]["status"] == "active"
    assert data["assistance"]["helper_name"] == "合成家属"
    assert data["assistance"]["scope"] == ["sleep"]
    assert data["assistance"]["scope_labels"] == ["B.13 阿森斯失眠量表"]

    # 整份报告：2 项本人、1 项代答、1 项未采集，占比 1/3。
    overall = data["overall_stat"]
    assert (overall["self_count"], overall["assistance_count"]) == (2, 1)
    assert overall["unanswered_count"] == 1
    assert overall["assistance_ratio"] == round(1 / 3, 4)

    admission, braden = data["scales"]
    assert admission["scale_name"] == "入院评估单"
    assert (admission["answered_count"], admission["total_count"]) == (3, 3)
    assert admission["source_stat"]["assistance_ratio"] == round(1 / 3, 4)
    assert admission["sections"][0]["section_name"] == "护理评估"
    items = {item["question_code"]: item for item in admission["sections"][0]["items"]}
    assert items["sleep"]["display_value"] == "难入睡"
    assert items["sleep"]["value_source"] == "assistance_input"
    assert items["sleep"]["value_source_label"] == "协助人代答"
    assert items["self_care_ability"]["value_source_label"] == "本人作答"
    assert items["self_care_ability"]["display_value"] == "完全自理"

    # 压疮量表未作答，占比为空而不是 0%。
    assert braden["scale_name"] == "Braden 压疮评估"
    assert braden["answered_count"] == 0
    assert braden["source_stat"]["assistance_ratio"] is None
    engine.dispose()


def test_report_lists_non_assistable_items_only(monkeypatch):
    engine = _new_engine()
    _seed(engine)
    monkeypatch.setitem(
        sys.modules,
        "app.celery_app.tasks",
        SimpleNamespace(nursing_plan_worker=SimpleNamespace(delay=lambda *args, **kwargs: None)),
    )

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        _submit(client)
        data = client.get(REPORT).json()["data"]

    questions = {item["question_text"]: item for item in data["cautions"]}
    # 意识状态需本人现场作答，压疮整表需专业观察，两者都进附录。
    assert "意识状态" in questions
    assert questions["意识状态"]["reason"] == "该题需本人现场作答或由医务人员测量"
    assert questions["意识状态"]["answered"] is True
    assert questions["意识状态"]["display_value"] == "清楚"
    assert "压疮风险评分" in questions
    assert questions["压疮风险评分"]["reason"] == "该量表需专业观察或现场测试，不能由协助人代答"
    # 可代答题目（即使本次未授权代答）不应出现在附录里。
    assert "自理能力" not in questions
    assert "睡眠" not in questions
    engine.dispose()


def test_report_before_submission_returns_empty_stat():
    engine = _new_engine()
    _seed(engine)

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        response = client.get(REPORT)
        assert response.status_code == 200, response.text
        data = response.json()["data"]

    assert data["status"] == "not_started"
    assert data["overall_stat"]["unanswered_count"] == 4
    assert data["overall_stat"]["assistance_ratio"] is None
    assert data["scales"][0]["answered_count"] == 0
    engine.dispose()


def test_report_rejects_non_traditional_task_and_foreign_nurse():
    engine = _new_engine()
    _seed(engine, collection_mode="ai_dialogue")

    with TestClient(_build_app(engine), base_url="https://testserver") as client:
        rejected = client.get(REPORT)
        assert rejected.status_code == 409
        assert "传统问卷" in rejected.json()["message"]

    with TestClient(_build_app(engine, staff_id=8), base_url="https://testserver") as other:
        assert other.get(REPORT).status_code == 403
    engine.dispose()
