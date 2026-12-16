import { expect, it } from 'vitest';
import { canVisitStaffPath, hasStaffPermission } from '@/lib/staffPermissions';
import { mapStaffUser } from '@/lib/api/mappers';

it('API缺少能力时不从角色字符串推断授权', () => {
  const user = mapStaffUser({ staff: { id: 1, staff_no: 'D', staff_name: '测试', role_code: 'doctor' } });
  expect(user.staffRole).toBe('doctor');
  expect(hasStaffPermission(user, 'config:write')).toBe(false);
  expect(canVisitStaffPath(user, '/nurse/config')).toBe(false);
});
it('配置管理员不进入患者界面，医生不能编辑配置', () => {
  const config = { id: 'c', role: 'nurse' as const, name: '配置员', staffRole: 'config_admin' };
  expect(canVisitStaffPath(config, '/nurse/config')).toBe(true);
  expect(canVisitStaffPath(config, '/nurse/scales')).toBe(true);
  expect(canVisitStaffPath(config, '/nurse/patients')).toBe(false);
  expect(hasStaffPermission({ ...config, staffRole: 'doctor' }, 'config:write')).toBe(false);
  expect(hasStaffPermission({ ...config, role: 'patient' }, 'config:write')).toBe(false);
});
