/**
 * 干预计划表单规则（对齐 B1 正式契约）。
 *
 * 只负责「页面能不能操作」与「字段填没填对」，临床口径（何时必须转诊、复评周期）由业务方定。
 * 状态推进、按钮可用性以服务端 capabilities 为准，这里只给出兜底判断。
 */

import type {
  InterventionPlan,
  PlanContentInput,
  PlanContentRequest,
  PlanGoal,
  PlanMeasure,
  PlanProblem,
  PlanReferral,
} from './types/interventionPlan';

export const INTERVENTION_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待医生确认',
  confirmed: '已确认',
  returned: '已退回',
};

export const INTERVENTION_DECISION_LABELS: Record<string, string> = {
  confirm: '医生确认',
  return: '退回修改',
  confirmed: '医生确认',
  returned: '退回修改',
};

export const PLAN_PERMISSIONS = {
  read: 'plans:read',
  manage: 'plans:manage',
  confirm: 'plans:confirm',
} as const;

/** 服务端 Text 字段上限 */
export const PLAN_TEXT_MAX = 2000;
export const PLAN_COUNT_MAX = 50;

export const EMPTY_PROBLEM: PlanContentInput['problems'][number] = {
  description: '',
  sourceType: '',
  sourceRef: '',
};

export const EMPTY_GOAL: PlanContentInput['goals'][number] = {
  description: '',
  targetValue: '',
  dueDate: '',
  problemIndex: '',
};

export const EMPTY_MEASURE: PlanContentInput['measures'][number] = {
  description: '',
  responsibleRole: '',
  responsibleName: '',
  frequency: '',
  dueDate: '',
  problemIndex: '',
};

export const EMPTY_REFERRAL: PlanContentInput['referrals'][number] = {
  department: '',
  reason: '',
  appointmentDate: '',
  problemIndex: '',
};

export const EMPTY_PLAN_CONTENT: PlanContentInput = {
  problems: [{ ...EMPTY_PROBLEM }],
  goals: [],
  measures: [],
  referrals: [],
  reassessmentDate: '',
};

export function interventionStatusLabel(state: string): string {
  return INTERVENTION_STATUS_LABELS[state] ?? state;
}

export function interventionDecisionLabel(action: string): string {
  return INTERVENTION_DECISION_LABELS[action] ?? action;
}

/** 草稿与已退回可编辑；待确认、已确认只读。 */
export function isPlanEditable(state: string): boolean {
  return state === 'draft' || state === 'returned';
}

export function planContentFromPlan(plan: InterventionPlan): PlanContentInput {
  return {
    problems: plan.problems.map((item) => ({
      description: item.description,
      sourceType: item.sourceType ?? '',
      sourceRef: item.sourceRef ?? '',
    })),
    goals: plan.goals.map((item) => ({
      description: item.description,
      targetValue: item.targetValue ?? '',
      dueDate: item.dueDate ?? '',
      problemIndex: item.problemIndex === null ? '' : String(item.problemIndex),
    })),
    measures: plan.measures.map((item) => ({
      description: item.description,
      responsibleRole: item.responsibleRole ?? '',
      responsibleName: item.responsibleName ?? '',
      frequency: item.frequency ?? '',
      dueDate: item.dueDate ?? '',
      problemIndex: item.problemIndex === null ? '' : String(item.problemIndex),
    })),
    referrals: plan.referrals.map((item) => ({
      department: item.department,
      reason: item.reason,
      appointmentDate: item.appointmentDate ?? '',
      problemIndex: item.problemIndex == null ? '' : String(item.problemIndex),
    })),
    reassessmentDate: plan.reassessmentDate ?? '',
  };
}

const trimOrNull = (value: string) => {
  const text = value.trim();
  return text ? text : null;
};

/** 表单 → 请求体：空串转 null，problemIndex 空串转 null。 */
export function planContentToRequest(input: PlanContentInput): PlanContentRequest {
  return {
    problems: input.problems.map((item) => ({
      description: item.description.trim(),
      ...(item.sourceType.trim() ? { source_type: item.sourceType.trim() } : {}),
      source_ref: trimOrNull(item.sourceRef),
    })),
    goals: input.goals.map((item) => ({
      description: item.description.trim(),
      target_value: trimOrNull(item.targetValue),
      due_date: trimOrNull(item.dueDate),
      problem_index: item.problemIndex === '' ? null : Number(item.problemIndex),
    })),
    measures: input.measures.map((item) => ({
      description: item.description.trim(),
      responsible_role: trimOrNull(item.responsibleRole),
      responsible_name: trimOrNull(item.responsibleName),
      frequency: trimOrNull(item.frequency),
      due_date: trimOrNull(item.dueDate),
      problem_index: item.problemIndex === '' ? null : Number(item.problemIndex),
    })),
    referrals: input.referrals.map((item) => ({
      department: item.department.trim(),
      reason: item.reason.trim(),
      appointment_date: trimOrNull(item.appointmentDate),
      problem_index: item.problemIndex === '' ? null : Number(item.problemIndex),
    })),
    reassessment_date: trimOrNull(input.reassessmentDate),
  };
}

/** 服务端回填：四段内容恢复为表单输入，供保存后同步本地草稿。 */
export function planContentFields(plan: InterventionPlan): {
  problems: PlanProblem[];
  goals: PlanGoal[];
  measures: PlanMeasure[];
  referrals: PlanReferral[];
} {
  return {
    problems: plan.problems,
    goals: plan.goals,
    measures: plan.measures,
    referrals: plan.referrals,
  };
}

export type FieldErrors = Record<string, string>;

export interface PlanContentErrors {
  problems: Record<number, FieldErrors>;
  goals: Record<number, FieldErrors>;
  measures: Record<number, FieldErrors>;
  referrals: Record<number, FieldErrors>;
  reassessmentDate?: string;
  form?: string;
}

export interface PlanValidation {
  ok: boolean;
  errors: PlanContentErrors;
  message: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 日期只校验格式与真实存在，不限制早晚（计划里的复评日期只是提示，排期约束在复评批次）。 */
export function planDateError(value: string, label: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (!DATE_RE.test(text)) return `${label}请使用 YYYY-MM-DD 格式`;
  const parsed = new Date(`${text}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return `${label}不是有效日期`;
  const normalized = `${parsed.getFullYear()}-${`${parsed.getMonth() + 1}`.padStart(2, '0')}-${`${parsed.getDate()}`.padStart(2, '0')}`;
  return normalized === text ? null : `${label}不是有效日期`;
}

function checkText(
  value: string,
  label: string,
  errors: FieldErrors,
  key: string,
  required: boolean,
): void {
  const text = value.trim();
  if (required && !text) {
    errors[key] = `请填写${label}`;
    return;
  }
  if (text.length > PLAN_TEXT_MAX) errors[key] = `${label}不能超过 ${PLAN_TEXT_MAX} 字`;
}

function checkProblemIndex(
  value: string,
  problemCount: number,
  errors: FieldErrors,
): void {
  if (value === '') return;
  const index = Number(value);
  if (!Number.isInteger(index) || index < 0 || index >= problemCount) {
    errors.problemIndex = '关联问题不在本计划范围内';
  }
}

export function validatePlanContent(input: PlanContentInput): PlanValidation {
  const errors: PlanContentErrors = {
    problems: {},
    goals: {},
    measures: {},
    referrals: {},
  };
  const messages: string[] = [];

  if (input.problems.length === 0) {
    errors.form = '至少需要一条问题';
    messages.push(errors.form);
  }
  if (input.problems.length > PLAN_COUNT_MAX) {
    errors.form = `问题不能超过 ${PLAN_COUNT_MAX} 条`;
    messages.push(errors.form);
  }

  input.problems.forEach((item, index) => {
    const itemErrors: FieldErrors = {};
    checkText(item.description, '问题', itemErrors, 'description', true);
    checkText(item.sourceType, '来源类型', itemErrors, 'sourceType', false);
    checkText(item.sourceRef, '来源说明', itemErrors, 'sourceRef', false);
    if (Object.keys(itemErrors).length > 0) {
      errors.problems[index] = itemErrors;
      messages.push(`问题 ${index + 1}：${Object.values(itemErrors)[0]}`);
    }
  });

  input.goals.forEach((item, index) => {
    const itemErrors: FieldErrors = {};
    checkText(item.description, '目标', itemErrors, 'description', true);
    checkText(item.targetValue, '目标值', itemErrors, 'targetValue', false);
    const dateError = planDateError(item.dueDate, '目标完成日期');
    if (dateError) itemErrors.dueDate = dateError;
    checkProblemIndex(item.problemIndex, input.problems.length, itemErrors);
    if (Object.keys(itemErrors).length > 0) {
      errors.goals[index] = itemErrors;
      messages.push(`目标 ${index + 1}：${Object.values(itemErrors)[0]}`);
    }
  });

  input.measures.forEach((item, index) => {
    const itemErrors: FieldErrors = {};
    checkText(item.description, '措施', itemErrors, 'description', true);
    if (!item.responsibleRole.trim() && !item.responsibleName.trim()) {
      itemErrors.responsibility = '请填写责任角色或责任人';
    }
    checkText(item.responsibleRole, '责任角色', itemErrors, 'responsibleRole', false);
    checkText(item.responsibleName, '责任人', itemErrors, 'responsibleName', false);
    checkText(item.frequency, '频次', itemErrors, 'frequency', false);
    const dateError = planDateError(item.dueDate, '措施截止日期');
    if (dateError) itemErrors.dueDate = dateError;
    checkProblemIndex(item.problemIndex, input.problems.length, itemErrors);
    if (Object.keys(itemErrors).length > 0) {
      errors.measures[index] = itemErrors;
      messages.push(`措施 ${index + 1}：${Object.values(itemErrors)[0]}`);
    }
  });

  if (input.referrals.length > PLAN_COUNT_MAX) {
    errors.form = `转诊不能超过 ${PLAN_COUNT_MAX} 条`;
    messages.push(errors.form);
  }
  input.referrals.forEach((item, index) => {
    const itemErrors: FieldErrors = {};
    checkText(item.department, '转诊科室', itemErrors, 'department', true);
    checkText(item.reason, '转诊原因', itemErrors, 'reason', true);
    const dateError = planDateError(item.appointmentDate, '预约日期');
    if (dateError) itemErrors.appointmentDate = dateError;
    checkProblemIndex(item.problemIndex, input.problems.length, itemErrors);
    if (Object.keys(itemErrors).length > 0) {
      errors.referrals[index] = itemErrors;
      messages.push(`转诊 ${index + 1}：${Object.values(itemErrors)[0]}`);
    }
  });

  const reassessmentError = planDateError(input.reassessmentDate, '复评日期');
  if (reassessmentError) {
    errors.reassessmentDate = reassessmentError;
    messages.push(reassessmentError);
  }

  return { ok: messages.length === 0, errors, message: messages[0] ?? '' };
}

/** 医生决定必须填写意见（服务端 note 1–2000 必填）。 */
export function decisionNoteError(note: string): string | null {
  const text = note.trim();
  if (!text) return '请填写处理意见';
  if (text.length > PLAN_TEXT_MAX) return `意见不能超过 ${PLAN_TEXT_MAX} 字`;
  return null;
}

/** 修订原因必填（服务端 revision_reason 1–2000）。 */
export function revisionReasonError(reason: string): string | null {
  const text = reason.trim();
  if (!text) return '请填写修订原因';
  if (text.length > PLAN_TEXT_MAX) return `修订原因不能超过 ${PLAN_TEXT_MAX} 字`;
  return null;
}

function normalizeInput(input: PlanContentInput): string {
  return JSON.stringify(planContentToRequest(input));
}

/** 当前表单内容是否与最近一次服务端结果一致。 */
export function isPlanDirty(plan: InterventionPlan | null, draft: PlanContentInput): boolean {
  if (!plan) {
    return draft.problems.length > 1 || draft.problems[0]?.description.trim() !== ''
      || draft.goals.length > 0 || draft.measures.length > 0
      || draft.referrals.length > 0 || draft.reassessmentDate.trim() !== '';
  }
  return normalizeInput(planContentFromPlan(plan)) !== normalizeInput(draft);
}
