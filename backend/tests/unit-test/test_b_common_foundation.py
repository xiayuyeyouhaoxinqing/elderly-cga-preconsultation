"""B 方公共底座的纯函数与权限矩阵测试。"""
from types import SimpleNamespace

import pytest

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.services import export_job_service, file_storage_service
from app.services.staff_permissions import permissions_for_role


@pytest.mark.parametrize('data,media_type,max_bytes,allowed,code', [
    (b'', 'application/pdf', 10, None, ErrorCode.ERR_COMMON_001),
    (b'12345678901', 'application/pdf', 10, None, ErrorCode.ERR_FILE_003),
    (b'hello', 'application/x-executable', 10, None, ErrorCode.ERR_FILE_002),
])
def test_file_validation_rejects_invalid_upload(data, media_type, max_bytes, allowed, code):
    with pytest.raises(AppError) as exc:
        file_storage_service.validate_upload(
            data=data, media_type=media_type, max_bytes=max_bytes, allowed_media_types=allowed,
        )
    assert exc.value.code == code


def test_file_validation_accepts_allowed_type_and_hashes():
    size, digest = file_storage_service.validate_upload(
        data=b'%PDF-1.4 synthetic', media_type='application/pdf',
        max_bytes=1024, allowed_media_types={'application/pdf'},
    )
    assert size == len(b'%PDF-1.4 synthetic')
    assert len(digest) == 64


@pytest.mark.parametrize('raw,expected', [
    ('../../etc/passwd', 'passwd'),
    ('..\\..\\windows\\system32\\x.pdf', 'x.pdf'),
    ('  报告 v1.pdf  ', '报告 v1.pdf'),
    ('...', 'file'),
    ('', 'file'),
])
def test_sanitize_filename_strips_paths(raw, expected):
    assert file_storage_service.sanitize_filename(raw) == expected


def test_write_storage_rejects_traversal(tmp_path):
    with pytest.raises(AppError):
        file_storage_service.write_storage(b'x', '../escape.bin', root=tmp_path)
    assert not (tmp_path.parent / 'escape.bin').exists()


@pytest.mark.parametrize('content,ok', [(b'abcd', True), (b'WXYZ', False), (b'a', False), (b'abcde', False)])
def test_protected_read_matches_original_length_and_content(tmp_path, content, ok):
    size, digest = file_storage_service.validate_upload(data=b'abcd', media_type='text/plain')
    record = SimpleNamespace(storage_key='test/file', byte_size=size, sha256=digest)
    file_storage_service.write_storage(content, record.storage_key, root=tmp_path)
    if ok:
        assert file_storage_service.read_bytes(record, root=tmp_path) == b'abcd'
    else:
        with pytest.raises(AppError) as exc:
            file_storage_service.read_bytes(record, root=tmp_path)
        assert exc.value.http_status == 409


def test_missing_protected_file_is_not_reconstructed(tmp_path):
    record = SimpleNamespace(storage_key='missing/file', byte_size=4, sha256='0' * 64)
    with pytest.raises(AppError) as exc:
        file_storage_service.read_bytes(record, root=tmp_path)
    assert exc.value.http_status == 404
    assert not (tmp_path / record.storage_key).exists()


def _file(scope='task', patient_id=80001, task_id=90001):
    return SimpleNamespace(
        access_scope=scope, patient_id=patient_id, task_id=task_id,
        storage_key='x', file_no='PF-TEST',
    )


@pytest.mark.parametrize('role,actor_id,allowed,patient_id,ok', [
    ('patient', 80001, None, 80001, True),
    ('patient', 80001, None, 80002, False),
    ('anonymous', None, None, None, False),
    ('nurse', 70001, {70001}, None, True),
    ('nurse', 70001, {70002}, None, False),
    ('nurse', 70001, None, None, False),
    ('doctor', 70002, None, None, False),
    ('nurse', 70001, None, 80001, False),
])
def test_authorize_read_task_scope_fail_closed(role, actor_id, allowed, patient_id, ok):
    record = _file()
    if ok:
        file_storage_service.authorize_read(
            record, actor_role=role, actor_id=actor_id,
            allowed_staff_ids=allowed, patient_id=patient_id,
        )
        return
    with pytest.raises(AppError) as exc:
        file_storage_service.authorize_read(
            record, actor_role=role, actor_id=actor_id,
            allowed_staff_ids=allowed, patient_id=patient_id,
        )
    assert exc.value.code == ErrorCode.ERR_FILE_004


def test_config_scope_only_config_roles():
    record = _file(scope='config', patient_id=None, task_id=None)
    for role in ('config_admin', 'doctor'):
        file_storage_service.authorize_read(record, actor_role=role, actor_id=1)
    for role in ('nurse', 'assessor', 'patient', 'anonymous'):
        with pytest.raises(AppError) as exc:
            file_storage_service.authorize_read(record, actor_role=role, actor_id=1)
        assert exc.value.code == ErrorCode.ERR_FILE_004


def test_role_capability_matrix_for_b_work_packages():
    nurse = set(permissions_for_role('nurse'))
    doctor = set(permissions_for_role('doctor'))
    config = set(permissions_for_role('config_admin'))
    assert {'plans:manage', 'reassessments:manage', 'field:record', 'reports:export'} <= nurse
    assert 'plans:confirm' in doctor
    assert 'plans:manage' not in doctor and 'field:record' not in doctor
    assert {'audit:read', 'consent:write'} <= config
    assert 'care:access' not in config


def test_export_retry_capability():
    assert export_job_service.can_retry(SimpleNamespace(state='failed', attempt_count=1, max_attempts=3))
    assert not export_job_service.can_retry(SimpleNamespace(state='failed', attempt_count=3, max_attempts=3))
    assert not export_job_service.can_retry(SimpleNamespace(state='running', attempt_count=1, max_attempts=3))
