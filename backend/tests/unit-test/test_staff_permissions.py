"""角色能力与真实路由依赖的权限边界，不依赖外部数据库。"""
from types import SimpleNamespace
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.api import dependencies, patients, scales, system_config
from app.errors.handlers import register_exception_handlers
from app.models.base import get_db
from app.services import staff_service, system_config_service, patient_service, scale_service
from app.services.staff_permissions import permissions_for_role
from app.schemas.staff import StaffLoginRequest
from app.errors.handlers import AppError


@pytest.mark.parametrize('role,care,read,write', [
    ('nurse', True, False, False), ('assessor', True, False, False),
    ('doctor', True, True, False), ('config_admin', False, True, True),
    ('patient', False, False, False), ('admin', False, False, False),
])
def test_role_matrix(role, care, read, write):
    permissions = permissions_for_role(role)
    assert ('care:access' in permissions) == care
    assert ('config:read' in permissions) == read
    assert ('config:write' in permissions) == write


def test_unknown_role_cannot_create_session(monkeypatch):
    staff = SimpleNamespace(password_hash='hash', account_status='启用', role_code='admin')
    monkeypatch.setattr(staff_service, 'verify_password', lambda *args: True)
    monkeypatch.setattr(staff_service, 'get_redis', lambda: pytest.fail('未知角色不能创建会话'))
    with pytest.raises(AppError, match='职工角色未配置或不受支持'):
        staff_service.login_staff(SimpleNamespace(scalar=lambda q: staff),
                                  StaffLoginRequest(staff_no='S', password='password'))


def test_route_authorization_rechecks_role_and_blocks_patient_data(monkeypatch):
    staff = SimpleNamespace(id=1, staff_no='TEST', role_code='nurse')
    monkeypatch.setattr(staff_service, 'get_staff_context', lambda db, request: staff)
    monkeypatch.setattr(system_config_service, 'list_scale_configs', lambda db: [])
    monkeypatch.setattr(patient_service, 'list_patients', lambda *a, **k: [])
    monkeypatch.setattr(scale_service, 'list_published_scales', lambda *a, **k: [])
    app = FastAPI(); register_exception_handlers(app)
    app.include_router(system_config.router);app.include_router(patients.router);app.include_router(scales.router)
    app.dependency_overrides[get_db] = lambda: object()
    with TestClient(app) as client:
        assert client.get('/api/system-config/scales').status_code == 403
        staff.role_code = 'doctor'
        assert client.get('/api/system-config/scales').status_code == 200
        # 权限依赖必须先于业务执行，完整请求也不能令医生变为配置管理员。
        assert client.put('/api/system-config/scales/1', json={}).status_code == 403
        staff.role_code = 'config_admin'
        assert client.get('/api/system-config/scales').status_code == 200
        assert client.get('/api/patients').status_code == 403
        assert client.get('/api/scales').status_code == 200
        staff.role_code = 'unknown'
        assert client.get('/api/scales').status_code == 403
