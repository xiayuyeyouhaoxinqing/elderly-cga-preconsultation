"""分级宣教掌握度接口的 HTTP 边界测试，使用 SQLite 与替身会话。"""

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
from app.api.dependencies import require_staff
from app.errors.handlers import register_exception_handlers
from app.models.base import Base, get_db
from app.models.interaction import InteractionEvent, InteractionSession
from app.models.patient_task import CareTask, Patient, PatientEncounter

BOARD = "/api/tasks/T30/education-understanding"
REVIEW = "/api/tasks/T30/education-understanding/{material_id}/review"
DELIVERED_AT = datetime(2026, 12, 22, 9, 0, tzinfo=UTC)
ACKNOWLEDGED_AT = datetime(2026, 12, 22, 9, 5, tzinfo=UTC)


@compiles(JSONB, "sqlite")
def sqlite_json(*_args, **_kwargs):
    return "JSON"


@compiles(BigInteger, "sqlite")
def sqlite_integer(*_args, **_kwargs):
    return "INTEGER"


def _build_app(engine, *, staff_id: int = 7) -> FastAPI:
    """提供护士会话，staff_id 可切换用于越权用例。"""

    def get_session():
        with Session(engine) as db:
            yield db

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(tasks.router)
    app.dependency_overrides[get_db] = get_session
    app.dependency_overrides[require_staff] = lambda: SimpleNamespace(
        id=staff_id, staff_no="N7", staff_name="责任护士"
    )
    return app


def _tables():
    return [
        Patient.__table__,
        PatientEncounter.__table__,
        CareTask.__table__,
        InteractionSession.__table__,
        InteractionEvent.__table__,
    ]


def _add_event(
    db: Session,
    *,
    event_id: int,
    session_id: int,
    event_type: str,
    payload: dict,
    source: str,
) -> None:
    db.add(
        InteractionEvent(
            id=event_id,
            interaction_session_id=session_id,
            event_type=event_type,
            event_payload=payload,
            handled_status="completed",
            source_invocation_id=source,
            creator="dialog_agent",
        )
    )


def _seed(engine) -> None:
    """两名患者、两条任务：T30 有宣教事件，T31 没有任何宣教。"""
    with Session(engine) as db:
        db.add(Patient(id=1, patient_no="P1", patient_name="合成患者", sex="女"))
        db.add(
            PatientEncounter(
                id=20,
                encounter_no="E20",
                patient_id=1,
                admission_time=DELIVERED_AT,
                encounter_status="in_hospital",
            )
        )
        db.add(
            CareTask(
                id=30,
                task_no="T30",
                patient_id=1,
                encounter_id=20,
                task_type="assessment",
                task_name="入院评估",
                task_source="manual",
                collection_mode="ai_dialog",
                task_status="in_progress",
                assigned_nurse_id=7,
            )
        )
        db.add(
            CareTask(
                id=31,
                task_no="T31",
                patient_id=1,
                encounter_id=20,
                task_type="assessment",
                task_name="无宣教任务",
                task_source="manual",
                collection_mode="ai_dialog",
                task_status="pending",
                assigned_nurse_id=7,
            )
        )
        db.add(
            InteractionSession(
                id=100,
                session_no="S100",
                task_id=30,
                patient_id=1,
                encounter_id=20,
                participant_type="patient",
                interaction_type="assessment",
                channel_type="text",
                session_status="active",
                started_at=DELIVERED_AT,
            )
        )
        # 常规宣教：level 1，患者已确认阅读。
        _add_event(
            db,
            event_id=1,
            session_id=100,
            event_type="education_triggered",
            payload={
                "event_id": "EDU-EVENT-1",
                "material_id": "EDU-TOBACCO-V1-L1",
                "category": "tobacco",
                "level": 1,
                "title": "吸烟对伤口愈合的影响",
                "priority": "low",
                "occurred_at": DELIVERED_AT.isoformat(),
            },
            source="EDU-EVENT-1",
        )
        _add_event(
            db,
            event_id=2,
            session_id=100,
            event_type="education_status_updated",
            payload={
                "source_event_id": "EDU-EVENT-1",
                "material_id": "EDU-TOBACCO-V1-L1",
                "status": "acknowledged",
                "acknowledged": True,
                "acknowledged_at": ACKNOWLEDGED_AT.isoformat(),
            },
            source="EDU-STATUS-1",
        )
        # 医学常识宣教：level 3，未确认阅读；同材料重复播报只保留最新一条。
        _add_event(
            db,
            event_id=3,
            session_id=100,
            event_type="education_triggered",
            payload={
                "event_id": "EDU-EVENT-2",
                "material_id": "EDU-ALLERGY-V1-L3",
                "category": "allergy",
                "level": 3,
                "title": "造影剂过敏史必须提前告知",
                "priority": "high",
                "occurred_at": DELIVERED_AT.isoformat(),
            },
            source="EDU-EVENT-2",
        )
        _add_event(
            db,
            event_id=4,
            session_id=100,
            event_type="education_triggered",
            payload={
                "event_id": "EDU-EVENT-3",
                "material_id": "EDU-ALLERGY-V1-L3",
                "category": "allergy",
                "level": 3,
                "title": "造影剂过敏史必须提前告知（重播）",
                "priority": "high",
                "occurred_at": (DELIVERED_AT.replace(hour=10)).isoformat(),
            },
            source="EDU-EVENT-3",
        )
        db.commit()


def _new_engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine, tables=_tables())
    return engine


def _client(engine, *, staff_id: int = 7) -> TestClient:
    return TestClient(_build_app(engine, staff_id=staff_id))


def test_board_grades_routine_and_medical_materials():
    engine = _new_engine()
    _seed(engine)

    response = _client(engine).get(BOARD)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["code"] == "OK"
    data = body["data"]
    assert data["task_no"] == "T30"
    assert data["patient_name"] == "合成患者"
    # 医学常识宣教排在常规宣教之前，重复播报按 material_id 合并为一行。
    assert [item["material_id"] for item in data["items"]] == [
        "EDU-ALLERGY-V1-L3",
        "EDU-TOBACCO-V1-L1",
    ]
    medical, routine = data["items"]
    assert medical["grade"] == "medical"
    assert medical["grade_label"] == "医学常识宣教"
    assert medical["teachback_required"] is True
    assert medical["title"] == "造影剂过敏史必须提前告知（重播）"
    assert medical["patient_acknowledged"] is False
    assert medical["understanding"] == "unconfirmed"
    assert medical["understanding_label"] == "未复核"
    assert routine["grade"] == "routine"
    assert routine["teachback_required"] is False
    assert routine["patient_acknowledged"] is True
    assert routine["category_label"] == "吸烟"

    stat = data["stat"]
    assert stat["total_count"] == 2
    assert stat["routine_count"] == 1
    assert stat["medical_count"] == 1
    assert stat["acknowledged_count"] == 1
    assert stat["unconfirmed_count"] == 2
    assert stat["understanding_ratio"] == 0.0


def test_review_records_latest_understanding_and_retell_flag():
    engine = _new_engine()
    _seed(engine)
    client = _client(engine)

    first = client.post(
        REVIEW.format(material_id="EDU-ALLERGY-V1-L3"),
        json={"understanding": "understood", "comment": "患者能复述过敏史要点"},
    )
    assert first.status_code == 200, first.text
    item = first.json()["data"]["items"][0]
    assert item["understanding"] == "understood"
    assert item["understanding_label"] == "已掌握"
    assert item["reviewed_by"] == "责任护士"
    assert item["reviewed_at"] is not None
    assert first.json()["data"]["stat"]["understanding_ratio"] == 0.5

    # 二次复核覆盖展示结果，但两次事件都保留在 interaction_event 中。
    second = client.post(
        REVIEW.format(material_id="EDU-ALLERGY-V1-L3"),
        json={
            "understanding": "partial",
            "need_retell": True,
            "comment": "仅记得要告知，不记得为何要告知",
        },
    )
    assert second.status_code == 200, second.text
    data = second.json()["data"]
    assert data["items"][0]["understanding"] == "partial"
    assert data["items"][0]["need_retell"] is True
    assert data["items"][0]["nurse_comment"].startswith("仅记得要告知")
    assert data["stat"]["partial_count"] == 1
    assert data["stat"]["understood_count"] == 0
    assert data["stat"]["need_retell_count"] == 1
    assert data["stat"]["understanding_ratio"] == 0.0

    with Session(engine) as db:
        reviews = list(
            db.scalars(
                select(InteractionEvent).where(
                    InteractionEvent.event_type == "education_understanding_reviewed"
                )
            ).all()
        )
    assert len(reviews) == 2


def test_review_rejects_material_not_delivered_in_task():
    engine = _new_engine()
    _seed(engine)

    response = _client(engine).post(
        REVIEW.format(material_id="EDU-DIABETES-V1-L2"),
        json={"understanding": "understood"},
    )

    assert response.status_code == 404
    assert response.json()["code"] == "ERR_COMMON_002"


def test_board_and_review_deny_other_nurse():
    engine = _new_engine()
    _seed(engine)
    client = _client(engine, staff_id=8)

    assert client.get(BOARD).status_code == 403
    denied = client.post(
        REVIEW.format(material_id="EDU-ALLERGY-V1-L3"),
        json={"understanding": "understood"},
    )
    assert denied.status_code == 403


def test_board_without_events_returns_empty_stat():
    engine = _new_engine()
    _seed(engine)

    response = _client(engine).get("/api/tasks/T31/education-understanding")

    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["items"] == []
    assert data["stat"]["total_count"] == 0
    assert data["stat"]["understanding_ratio"] is None
