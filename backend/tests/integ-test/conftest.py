"""PostgreSQL 集成测试夹具。"""
import os
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

DEFAULT_TEST_DATABASE_URL = (
    "postgresql://medical:medical_dev_password@localhost:15432/medical_evaluate"
)


@pytest.fixture
def postgres_session_factory():
    """提供可提交但最终整体回滚的真实 PostgreSQL 会话工厂。"""
    database_url = os.getenv("TEST_DATABASE_URL", DEFAULT_TEST_DATABASE_URL)
    engine = create_engine(database_url, pool_pre_ping=True)
    try:
        connection = engine.connect()
        outer_transaction = connection.begin()
        connection.execute(text("SELECT 1"))
    except OperationalError as exc:
        engine.dispose()
        pytest.skip(f"PostgreSQL 测试环境不可用: {exc}")

    factory = sessionmaker(
        bind=connection,
        expire_on_commit=False,
        join_transaction_mode="create_savepoint",
    )
    try:
        yield factory
    finally:
        if outer_transaction.is_active:
            outer_transaction.rollback()
        connection.close()
        engine.dispose()


@pytest.fixture
def b_p0_postgres_engine():
    """按需迁移独立 PostgreSQL 数据库，供多连接和真实约束验证。"""
    if os.getenv("TEST_B_P0_POSTGRES") != "1":
        yield None
        return

    database_url = os.environ.get("TEST_DATABASE_URL")
    if not database_url:
        pytest.fail("启用 B 方 PostgreSQL 测试时必须配置 TEST_DATABASE_URL")
    source_url = make_url(database_url)
    loopback_hosts = {"127.0.0.1", "localhost", "::1"}
    if source_url.get_backend_name() != "postgresql" or source_url.host not in loopback_hosts:
        pytest.fail("B 方 PostgreSQL 测试需要独立的本机 PostgreSQL 实例")

    database_name = f"cga_b_p0_test_{uuid4().hex}"
    admin_engine = create_engine(source_url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin_engine.connect() as connection:
            connection.execute(text(f'CREATE DATABASE "{database_name}"'))
        try:
            test_url = source_url.set(database=database_name)
            backend_root = Path(__file__).resolve().parents[2]
            config = Config(str(backend_root / "alembic.ini"))
            config.set_main_option("script_location", str(backend_root / "alembic"))
            config.set_main_option(
                "sqlalchemy.url", test_url.render_as_string(hide_password=False).replace("%", "%%"),
            )
            command.upgrade(config, "head")
            test_engine = create_engine(test_url)
            try:
                yield test_engine
            finally:
                test_engine.dispose()
        finally:
            with admin_engine.connect() as connection:
                connection.execute(text(f'DROP DATABASE "{database_name}"'))
    finally:
        admin_engine.dispose()
