"""量表预览的鉴权、版本隔离、排序与失效边界。"""
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
import os
from uuid import uuid4

import pytest

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import BigInteger, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api import scales
from app.api.dependencies import require_scale_reader
from app.errors.handlers import register_exception_handlers
from app.models.assessment_template import (
    AssessmentOption, AssessmentQuestion, AssessmentScale, AssessmentScaleVersion, AssessmentSection,
)
from app.models.base import Base, get_db
from app.models.staff_account import StaffAccount


@compiles(JSONB, "sqlite")
def sqlite_json(*args, **kwargs):
    return "JSON"


@compiles(BigInteger, "sqlite")
def sqlite_integer(*args, **kwargs):
    return "INTEGER"


@pytest.fixture(params=["sqlite", "postgresql"])
def preview_engine(request):
    if request.param == "sqlite":
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        yield engine
        engine.dispose()
        return
    if os.getenv("TEST_WEEK2_LIVE_SERVICES") != "1":
        pytest.skip("真实服务验证需显式开启")
    url = make_url(os.environ["TEST_DATABASE_URL"])
    assert url.host == "127.0.0.1" and url.database.startswith("cga_week2_test")
    schema = "preview_test_" + uuid4().hex
    base = create_engine(url)
    with base.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = base.execution_options(schema_translate_map={None: schema})
    try:
        yield engine
    finally:
        with base.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        base.dispose()


def test_preview_pins_current_version_hides_inactive_content_and_requires_staff(preview_engine):
    engine = preview_engine
    Base.metadata.create_all(engine, tables=[m.__table__ for m in (
        StaffAccount, AssessmentScale, AssessmentScaleVersion, AssessmentSection, AssessmentQuestion, AssessmentOption,
    )])
    with Session(engine) as db:
        db.add(AssessmentScale(id=1, scale_code="preview", scale_name="预览测试", scale_type="test", status="启用"))
        db.flush()
        for ident, code, status in [(1, "old", "已发布"), (2, "current", "已发布"), (3, "draft", "草稿")]:
            db.add(AssessmentScaleVersion(id=ident, scale_id=1, version_code=code, version_name=code,
                publish_status=status, scale_snapshot={}, content_hash=code))
        db.flush()
        db.add(AssessmentSection(id=1, scale_version_id=2, section_code="s", section_name="分组", sort_no=1))
        db.flush()
        for ident, version, section, sort_no, deleted in [(1, 1, None, 0, 0), (2, 2, 1, 2, 0), (3, 2, 1, 1, 0), (4, 3, None, 0, 0), (5, 2, 1, 0, 1)]:
            db.add(AssessmentQuestion(id=ident, scale_version_id=version, section_id=section,
                question_code=f"q{ident}", question_name=f"题目{ident}", original_text=f"原文{ident}",
                patient_text=f"题目{ident}", question_type="single_choice", value_type="string",
                required=True, derived=ident == 2, sort_no=sort_no, deleted=deleted))
        db.flush()
        for ident, question, label, sort_no, deleted in [(1, 3, "选项二", 2, 0), (2, 3, "选项一", 1, 0), (3, 3, "已删除", 0, 1), (4, 4, "草稿私有选项", 1, 0)]:
            db.add(AssessmentOption(id=ident, question_id=question, option_code=f"opt{ident}",
                option_label=label, option_value=str(ident), sort_no=sort_no, deleted=deleted))
        db.commit()

    def session():
        with Session(engine) as db:
            yield db

    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(scales.router)
    app.dependency_overrides[get_db] = session
    app.dependency_overrides[require_scale_reader] = lambda: SimpleNamespace(id=1)
    path = "/api/scales/1/preview"
    with TestClient(app) as client:
        response = client.get(path, params={"version_code": "current"})
        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data["version_code"] == "current"
        assert data["question_count"] == 1
        assert [q["id"] for q in data["sections"][0]["questions"]] == [3, 2]
        assert [o["label"] for o in data["sections"][0]["questions"][0]["options"]] == ["选项一", "选项二"]
        for code in ["old", "draft", "missing"]:
            assert client.get(path, params={"version_code": code}).status_code == 404
        assert client.get(path).status_code == 422
        assert client.get("/api/scales/999/preview?version_code=current").status_code == 404
        for attr, value in [("effective_time", datetime.now(UTC) + timedelta(days=1)),
                            ("expire_time", datetime.now(UTC) - timedelta(days=1)), ("deleted", 1)]:
            with Session(engine) as db:
                version = db.get(AssessmentScaleVersion, 2)
                previous = getattr(version, attr)
                setattr(version, attr, value)
                db.commit()
            assert client.get(path, params={"version_code": "current"}).status_code == 404
            with Session(engine) as db:
                setattr(db.get(AssessmentScaleVersion, 2), attr, previous)
                db.commit()
        with Session(engine) as db:
            db.get(AssessmentScale, 1).deleted = 1
            db.commit()
        assert client.get(path, params={"version_code": "current"}).status_code == 404

        def deny():
            raise HTTPException(status_code=401)

        app.dependency_overrides[require_scale_reader] = deny
        assert client.get(path, params={"version_code": "current"}).status_code == 401
    engine.dispose()
