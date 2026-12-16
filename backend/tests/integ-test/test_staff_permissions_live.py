"""隔离PostgreSQL与Redis中的角色变更及旧会话撤权验证。"""
import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from app.configs.app_config import get_app_config
from app.main import create_app
from app.models import base
from app.models.staff_account import StaffAccount
from app.utils.password import hash_password


@pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需显式开启隔离服务')
def test_live_role_change_restricts_existing_session():
    cfg = get_app_config()
    assert cfg.database.host == '127.0.0.1' and cfg.database.db.startswith('cga_week2_test')
    ident = None
    with TestClient(create_app(), base_url='https://testserver') as client:
        assert client.get('/api/system-config/scales').status_code == 401
        staff_no = 'ROLE' + uuid4().hex[:10].upper()
        with base.SessionLocal() as db:
            staff = StaffAccount(staff_no=staff_no, staff_name='合成角色验证', role_code='config_admin',
                                 password_hash=hash_password('synthetic-role-test'))
            db.add(staff);db.commit();ident=staff.id
        try:
            login = client.post('/api/auth/staff/login', json={'staff_no':staff_no,'password':'synthetic-role-test'})
            assert login.status_code == 200
            assert 'config:write' in login.json()['data']['staff']['permissions']
            assert client.get('/api/system-config/scales').status_code == 200
            assert client.get('/api/patients').status_code == 403
            assert client.get('/api/tasks').status_code == 403
            assert client.get('/api/scales').status_code == 200
            with base.SessionLocal() as db:
                db.get(StaffAccount, ident).role_code = 'nurse';db.commit()
            # 同一cookie保持登录，数据库角色变化立即撤销配置权限。
            assert client.get('/api/system-config/scales').status_code == 403
            current = client.get('/api/auth/staff/me').json()['data']['staff']
            assert current['role_code'] == 'nurse' and 'config:write' not in current['permissions']
            assert client.get('/api/patients').status_code == 200
            client.post('/api/auth/staff/logout')
            assert client.get('/api/scales').status_code == 401
        finally:
            with base.SessionLocal() as db:
                db.execute(delete(StaffAccount).where(StaffAccount.id == ident));db.commit()
