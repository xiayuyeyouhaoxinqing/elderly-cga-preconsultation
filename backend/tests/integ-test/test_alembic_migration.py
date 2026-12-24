"""Alembic 初始迁移临时数据库集成测试。"""
import os
from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url

from alembic import command

DEFAULT_DATABASE_URL = (
    "postgresql://medical:medical_dev_password@localhost:15432/medical_evaluate"
)
EXPECTED_REVISION = "20261225_assessment_followup"
EXPECTED_TABLE_COUNT = 60
P0_TABLES = {"operation_audit_log", "protected_file", "export_job"}
P1_TABLES = {"assessment_path_revision", "assessment_field_revision"}
P2_TABLES = {"intervention_plan_version", "reassessment_batch"}
COMMON_REVISION = "20261223_b_common_foundation"
CONSENT_REVISION = "20261223_consent_document_config"
LEGACY_CONSENT_CODE = "SYN-B5-MIGRATION"
LEGACY_CONSENT_TEXT = "合成迁移前文书原文"


def _insert_legacy_consent_version(engine):
    with engine.begin() as connection:
        document_id = connection.scalar(
            text(
                "INSERT INTO consent_document (consent_code, consent_name, consent_type, status) "
                "VALUES (:code, '合成旧文书', 'outpatient_assessment', 'active') RETURNING id"
            ),
            {"code": LEGACY_CONSENT_CODE},
        )
        return connection.scalar(
            text(
                "INSERT INTO consent_document_version "
                "(consent_document_id, version_code, publish_status, full_text, content_hash) "
                "VALUES (:document_id, 'v1', 'published', :full_text, 'synthetic') RETURNING id"
            ),
            {"document_id": document_id, "full_text": LEGACY_CONSENT_TEXT},
        )
BACKEND_ROOT = Path(__file__).resolve().parents[2]


def test_initial_migration_upgrade_and_downgrade():
    """初始迁移应能在独立临时数据库完整升级和回滚。"""
    source_url = make_url(os.getenv("TEST_DATABASE_URL", DEFAULT_DATABASE_URL))
    database_name = f"medical_evaluate_test_{uuid4().hex}"
    admin_url = source_url.set(database="postgres")
    test_url = source_url.set(database=database_name)
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")

    with admin_engine.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{database_name}"'))

    try:
        alembic_config = Config(str(BACKEND_ROOT / "alembic.ini"))
        alembic_config.set_main_option(
            "script_location",
            str(BACKEND_ROOT / "alembic"),
        )
        alembic_config.set_main_option(
            "sqlalchemy.url",
            test_url.render_as_string(hide_password=False),
        )

        command.upgrade(alembic_config, COMMON_REVISION)
        common_engine = create_engine(test_url)
        try:
            legacy_version_id = _insert_legacy_consent_version(common_engine)
        finally:
            common_engine.dispose()
        command.upgrade(alembic_config, "head")

        test_engine = create_engine(test_url)
        try:
            table_names = set(inspect(test_engine).get_table_names())
            assert "alembic_version" in table_names
            assert len(table_names - {"alembic_version"}) == EXPECTED_TABLE_COUNT
            assert "assessment_scale_release_event" in table_names
            assert "assessment_report_revision" in table_names
            assert P0_TABLES <= table_names
            assert P1_TABLES <= table_names
            assert P2_TABLES <= table_names
            inspector = inspect(test_engine)
            patient_columns = {
                column["name"] for column in inspector.get_columns("patient")
            }
            encounter_columns = {
                column["name"]
                for column in inspector.get_columns("patient_encounter")
            }
            event_columns = {
                column["name"]
                for column in inspector.get_columns("interaction_event")
            }
            assert {
                "emergency_contact_name",
                "emergency_contact_relation",
                "emergency_contact_phone",
                "address",
            } <= patient_columns
            assert {
                "admission_source",
                "nursing_level",
                "insurance_type",
                "allergy_summary",
            } <= encounter_columns
            assert "source_invocation_id" in event_columns
            assert "return_reason" in {
                column["name"] for column in inspector.get_columns("assessment_review")
            }
            with test_engine.connect() as connection:
                revision = connection.scalar(text("SELECT version_num FROM alembic_version"))
                legacy = connection.execute(
                    text(
                        "SELECT full_text, clinical_status, source_file_id "
                        "FROM consent_document_version WHERE id = :id"
                    ),
                    {"id": legacy_version_id},
                ).one()
            assert revision == EXPECTED_REVISION
            assert tuple(legacy) == (LEGACY_CONSENT_TEXT, "pending_clinical", None)
            source_file_fk = [
                fk for fk in inspector.get_foreign_keys("consent_document_version")
                if fk["constrained_columns"] == ["source_file_id"]
            ]
            assert len(source_file_fk) == 1
            assert source_file_fk[0]["referred_table"] == "protected_file"
            assert source_file_fk[0]["options"]["ondelete"] == "RESTRICT"
        finally:
            test_engine.dispose()

        command.check(alembic_config)
        command.downgrade(alembic_config, "20261224_assessment_workflow")
        p1_engine = create_engine(test_url)
        try:
            assert P2_TABLES.isdisjoint(inspect(p1_engine).get_table_names())
            assert P1_TABLES <= set(inspect(p1_engine).get_table_names())
        finally:
            p1_engine.dispose()
        command.downgrade(alembic_config, CONSENT_REVISION)
        consent_engine = create_engine(test_url)
        try:
            inspector = inspect(consent_engine)
            assert P1_TABLES.isdisjoint(inspector.get_table_names())
            assert {"request_key", "request_hash"}.isdisjoint(
                column["name"] for column in inspector.get_columns("protected_file")
            )
        finally:
            consent_engine.dispose()
        command.downgrade(alembic_config, COMMON_REVISION)
        common_engine = create_engine(test_url)
        try:
            columns = {column["name"] for column in inspect(common_engine).get_columns("consent_document_version")}
            assert {"clinical_status", "source_file_id"}.isdisjoint(columns)
            assert P0_TABLES <= set(inspect(common_engine).get_table_names())
            with common_engine.connect() as connection:
                assert connection.scalar(
                    text("SELECT full_text FROM consent_document_version WHERE id = :id"),
                    {"id": legacy_version_id},
                ) == LEGACY_CONSENT_TEXT
        finally:
            common_engine.dispose()
        command.downgrade(alembic_config, "20261218_report_revision")
        parent_engine = create_engine(test_url)
        try:
            assert not (P0_TABLES & set(inspect(parent_engine).get_table_names()))
        finally:
            parent_engine.dispose()
        command.upgrade(alembic_config, "head")
        command.check(alembic_config)
        # 更早的历史类型清理迁移不可逆，回滚到患者门户之前即可。
        command.downgrade(alembic_config, "20260822_task_preparation")

        downgraded_engine = create_engine(test_url)
        try:
            remaining = set(inspect(downgraded_engine).get_table_names())
            assert len(remaining - {"alembic_version"}) == 33
            with downgraded_engine.connect() as connection:
                revision = connection.scalar(
                    text("SELECT version_num FROM alembic_version")
                )
            assert revision == "20260822_task_preparation"
        finally:
            downgraded_engine.dispose()
    finally:
        with admin_engine.connect() as connection:
            connection.execute(
                text(
                    "SELECT pg_terminate_backend(pid) "
                    "FROM pg_stat_activity "
                    "WHERE datname = :database_name AND pid <> pg_backend_pid()"
                ),
                {"database_name": database_name},
            )
            connection.execute(text(f'DROP DATABASE IF EXISTS "{database_name}"'))
        admin_engine.dispose()
