"""职工角色与能力，禁止将职工认证等同于全部业务授权。"""
from app.errors.codes import ErrorCode
from app.errors.handlers import AppError

CARE = frozenset({'care:access', 'scales:read'})
ROLE_PERMISSIONS = {
    'nurse': CARE,
    'assessor': CARE,
    'doctor': CARE | {'config:read', 'scales:review', 'reports:sign'},
    'config_admin': frozenset({'scales:read', 'config:read', 'config:write'}),
}


def permissions_for_role(role: str) -> list[str]:
    return sorted(ROLE_PERMISSIONS.get(role, frozenset()))


def require_permission(staff, permission: str) -> None:
    if permission not in ROLE_PERMISSIONS.get(staff.role_code, frozenset()):
        raise AppError(ErrorCode.ERR_COMMON_002, '当前职工角色无权执行此操作', 403)
