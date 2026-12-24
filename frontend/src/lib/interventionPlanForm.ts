/**
 * 干预计划的表单规则：状态判定、必填校验、复评日期校验与提交体转换。
 *
 * 只做「页面能不能操作」和「字段填没填对」，不做临床规则判断
 * （何时必须转诊、复评周期上限等由服务端与 A/B 的口径决定）。
 */

import type {
  InterventionPlan,
  InterventionPlanInput,
  InterventionPlanItem,
  InterventionPlanItemInput,
} from './types/interventionPlan';

export const INTERVENTION_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待医生确认',
  confirmed: '已确认',
  returned: '已退回',
  archived: '已归档',
};

export const INTERVENTION_REVISION_LABELS: Record<string, string> = {
  create: '创建草稿',
  save: '保存草稿',
  submit: '提交医生确认',
  confirm: '医生确认',
  return: '退回修改',
  revise: '创建修订',
};

export const INTERVENTION_ITEM_REQUIRED: Array<keyof InterventionPlanItemInput> = [
  'problem',
  'goal',
  'action',
];

export const INTERVENTION_PERMISSIONS = {
  read: 'plans:read',
  write: 'plans:manage',
  confirm: 'plans:confirm',
} as const;

export const EMPTY_INTERVENTION_ITEM: InterventionPlanItemInput = {
  problem: '',
  goal: '',
  action: '',
  ownerName: '',
  referral: '',
  reassessDate: '',
};

export type InterventionItemErrors = Partial<Record<keyof InterventionPlanItemInput, string>>;

export interface InterventionValidation {
  ok: boolean;
  /** 下标 → 字段 → 提示 */
  errors: Record<number, InterventionItemErrors>;
  /** 汇总后的第一条提示，便于顶部提示 */
  message: string;
}

export function interventionStatusLabel(status: string): string {
  return INTERVENTION_STATUS_LABELS[status] ?? status;
}

export function interventionRevisionLabel(action: string): string {
  return INTERVENTION_REVISION_LABELS[action] ?? action;
}

/** 草稿和退回版本可以编辑。 */
export function isInterventionEditable(status: string): boolean {
  return status === 'draft' || status === 'returned';
}

export function canEditIntervention(user: { canWrite: boolean }, status: string): boolean {
  return user.canWrite && isInterventionEditable(status);
}

export function canSubmitIntervention(user: { canWrite: boolean }, status: string): boolean {
  return user.canWrite && isInterventionEditable(status);
}

export function canConfirmIntervention(
  user: { canConfirm: boolean },
  status: string,
): boolean {
  return user.canConfirm && status === 'pending_confirm';
}

/** 复评日期：允许留空；填写时须为 YYYY-MM-DD 且不早于今天。 */
export function reassessDateError(value: string, today: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return '请使用 YYYY-MM-DD 格式';
  const parsed = new Date(`${trimmed}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return '不是有效日期';
  const normalized = `${parsed.getFullYear()}-${`${parsed.getMonth() + 1}`.padStart(2, '0')}-${`${parsed.getDate()}`.padStart(2, '0')}`;
  if (normalized !== trimmed) return '不是有效日期';
  if (trimmed < today) return '不能早于今天';
  return null;
}

/** 逐条校验必填与复评日期，返回按下标索引的错误集合。 */
export function validateInterventionItems(
  items: InterventionPlanItemInput[],
  today: string,
): InterventionValidation {
  const errors: Record<number, InterventionItemErrors> = {};
  const messages: string[] = [];

  items.forEach((item, index) => {
    const itemErrors: InterventionItemErrors = {};
    for (const field of INTERVENTION_ITEM_REQUIRED) {
      if (!item[field].trim()) {
        itemErrors[field] =
          field === 'problem' ? '请填写问题' : field === 'goal' ? '请填写目标' : '请填写措施';
      }
    }
    const dateError = reassessDateError(item.reassessDate, today);
    if (dateError) itemErrors.reassessDate = dateError;
    if (Object.keys(itemErrors).length > 0) {
      errors[index] = itemErrors;
      messages.push(`第 ${index + 1} 条：${Object.values(itemErrors)[0]}`);
    }
  });

  if (items.length === 0) messages.push('至少需要一条干预措施');

  return {
    ok: messages.length === 0,
    errors,
    message: messages[0] ?? '',
  };
}

/** 把服务端计划转成可提交的表单体，丢弃 id 等服务端字段。 */
export function toInterventionInput(items: InterventionPlanItem[]): InterventionPlanInput {
  return {
    items: items.map((item) => ({
      problem: item.problem,
      goal: item.goal,
      action: item.action,
      ownerName: item.ownerName,
      referral: item.referral,
      reassessDate: item.reassessDate,
    })),
  };
}

/** 计划内容是否与最近一次服务端结果一致，用于「未保存修改」提示。 */
export function isInterventionDirty(plan: InterventionPlan | null, draft: InterventionPlanInput): boolean {
  if (!plan) return draft.items.length > 0;
  const current = toInterventionInput(plan.items);
  if (current.items.length !== draft.items.length) return true;
  return current.items.some((item, index) => {
    const other = draft.items[index];
    return (Object.keys(item) as Array<keyof InterventionPlanItemInput>).some(
      (key) => item[key].trim() !== other[key].trim(),
    );
  });
}
