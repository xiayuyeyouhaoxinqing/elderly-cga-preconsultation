"""审核者与待签快照身份校验。"""
from types import SimpleNamespace

import pytest

from app.errors.handlers import AppError
from app.services.report_version_service import enforce_reviewer


@pytest.mark.parametrize(("role", "staff_id", "allowed"), [
    ("doctor", 12, True),
    ("doctor", 13, False),
    ("nurse", 12, False),
    ("config_admin", 12, False),
])
def test_only_assigned_current_doctor_can_review(role, staff_id, allowed):
    version = SimpleNamespace(reviewer_staff_id=12)
    staff = SimpleNamespace(id=staff_id, role_code=role)
    if allowed:
        enforce_reviewer(version, staff)
    else:
        with pytest.raises(AppError):
            enforce_reviewer(version, staff)
