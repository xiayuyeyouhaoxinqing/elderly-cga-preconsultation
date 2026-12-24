import type { User } from '@/lib/types';

const demoPermissions: Record<string, string[]> = {
  nurse: ['care:access', 'scales:read', 'interventions:read', 'interventions:write'],
  assessor: ['care:access', 'scales:read', 'interventions:read'],
  doctor: [
    'care:access',
    'scales:read',
    'config:read',
    'scales:review',
    'reports:sign',
    'interventions:read',
    'interventions:write',
    'interventions:confirm',
  ],
  config_admin: ['scales:read', 'config:read', 'config:write'],
};

export function hasStaffPermission(user: User | null, permission: string): boolean {
  if (!user || user.role !== 'nurse') return false;
  // API映射总是明确返回permissions；仅旧演示对象按演示角色提供导航能力。
  return (user.permissions ?? demoPermissions[user.staffRole ?? 'nurse'] ?? []).includes(permission);
}

export function canVisitStaffPath(user: User | null, pathname: string): boolean {
  if (pathname.startsWith('/nurse/report-reviews')) return hasStaffPermission(user, 'reports:sign');
  const permission = pathname.startsWith('/nurse/config') ? 'config:read'
    : pathname.startsWith('/nurse/scales') ? 'scales:read' : 'care:access';
  return hasStaffPermission(user, permission);
}
