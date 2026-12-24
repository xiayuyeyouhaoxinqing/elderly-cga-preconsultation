import type {
  HistoricalResult,
  LevelChange,
  ReassessmentCreateInput,
  ReassessmentState,
} from './types';

/**
 * 复评前端的文案、权限与校验规则。
 *
 * 只做展示与表单约束，不重算分数、不判定临床结论：
 * 分数变化、等级变化、版本差异全部以服务端 comparison 返回值为准。
 */

export const REASSESSMENT_STATE_LABELS: Record<ReassessmentState, string> = {
  scheduled: '已预约',
  in_progress: '进行中',
  completed: '已完成',
  cancelled: '已取消',
};

export const REASSESSMENT_STATE_VARIANTS: Record<
  ReassessmentState,
  'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info'
> = {
  scheduled: 'info',
  in_progress: 'warning',
  completed: 'success',
  cancelled: 'default',
};

export const REASSESSMENT_STATE_HINTS: Record<ReassessmentState, string> = {
  scheduled: '已排期，尚未开始采集；可取消。',
  in_progress: '已开始采集，部分工具尚未提交结果。',
  completed: '本批次所有工具均已采集完成。',
  cancelled: '批次已取消，不再采集。',
};

export const REASSESSMENT_TOOL_STATE_LABELS: Record<string, string> = {
  pending: '未采集',
  collected: '已采集',
};

export const REASSESSMENT_PERMISSIONS = {
  read: 'reassessments:read',
  manage: 'reassessments:manage',
} as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const VERSION_DIFF_FIELD_LABELS: Record<string, string> = {
  version_hash: '版本哈希',
  version_code: '版本号',
  calculator_id: '计算器',
  versionHash: '版本哈希',
  versionCode: '版本号',
  calculatorId: '计算器',
};

function normalizeDate(text: string): string | null {
  const parsed = new Date(`${text}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getFullYear();
  const month = `${parsed.getMonth() + 1}`.padStart(2, '0');
  const day = `${parsed.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 预约日期校验：必填、YYYY-MM-DD、真实存在的日期、不早于服务端给的 scheduled_date_min。
 * 与 B2 create 的校验一致（早于今天由服务端 422 拒绝，前端先拦一道）。
 */
export function reassessmentDateError(value: string, minDate: string): string | null {
  const text = value.trim();
  if (!text) return '请选择复评日期';
  if (!DATE_RE.test(text)) return '复评日期请使用 YYYY-MM-DD 格式';
  const normalized = normalizeDate(text);
  if (normalized !== text) return '复评日期不是有效日期';
  if (minDate && text < minDate) return `复评日期不能早于 ${minDate}`;
  return null;
}

/** 工具多选：已选则移除，未选则追加（保持选择顺序，便于提交时稳定排序）。 */
export function toggleToolCode(codes: string[], code: string): string[] {
  return codes.includes(code) ? codes.filter((item) => item !== code) : [...codes, code];
}

export interface ReassessmentCreateErrors {
  date?: string;
  tools?: string;
}

/** 提交前整体校验；通过返回空对象。 */
export function validateReassessmentCreate(
  input: ReassessmentCreateInput,
  minDate: string
): ReassessmentCreateErrors {
  const errors: ReassessmentCreateErrors = {};
  const dateError = reassessmentDateError(input.scheduledDate, minDate);
  if (dateError) errors.date = dateError;
  if (input.toolCodes.length === 0) {
    errors.tools = '请至少选择一个复评工具';
  } else if (new Set(input.toolCodes).size !== input.toolCodes.length) {
    errors.tools = '复评工具不能重复';
  }
  return errors;
}

/** 分数变化：null 与 0 必须区分开，null 不推断为 0。 */
export function scoreChangeLabel(change: number | null): string {
  if (change === null || change === undefined) return '—';
  if (change === 0) return '无变化';
  return change > 0 ? `+${change}` : `${change}`;
}

/** 等级变化：null 表示无可比分级；单侧缺失按「未记录」展示。 */
export function levelChangeLabel(change: LevelChange | null): string {
  if (!change) return '无可比分级';
  const from = change.from ?? '未记录';
  const to = change.to ?? '未记录';
  return `${from} → ${to}`;
}

/** 版本差异：null 表示量版本未变；非 null 时逐字段列出「旧 → 新」。 */
export function versionDiffLabel(
  diff: Record<string, LevelChange> | null
): string {
  if (!diff) return '量表版本未变';
  const parts = Object.entries(diff).map(([key, value]) => {
    const label = VERSION_DIFF_FIELD_LABELS[key] ?? key;
    const from = value.from ?? '未记录';
    const to = value.to ?? '未记录';
    return `${label} ${from} → ${to}`;
  });
  return parts.length ? `量表版本已变化：${parts.join('；')}` : '量表版本未变';
}

/** 缺项提示：字段名按服务端原文透出，不翻译成临床结论。 */
export function missingFieldsLabel(fields: string[]): string | null {
  if (!fields || fields.length === 0) return null;
  return `缺 ${fields.length} 项：${fields.join('、')}`;
}

export function progressLabel(completed: number, total: number): string {
  return `${completed} / ${total}`;
}

/** 结果里的分数：只认数字，缺失返回 null（页面按 null 显示未计分）。 */
export function resultScore(result: HistoricalResult | null): number | null {
  const value = result?.result?.total_score;
  return typeof value === 'number' ? value : null;
}

/** 结果里的风险等级：只认非空字符串。 */
export function resultRiskLevel(result: HistoricalResult | null): string | null {
  const value = result?.result?.risk_level;
  return typeof value === 'string' && value ? value : null;
}

/** 结果里的 result_kind，用于提示「是否计分型量表」。 */
export function resultKind(result: HistoricalResult | null): string | null {
  const value = result?.result?.result_kind;
  return typeof value === 'string' && value ? value : null;
}

/** 批次号过长（实现是 RA-<32 位 hex>），列表里截断展示。 */
export function shortBatchNo(batchNo: string, head = 10): string {
  const text = batchNo.trim();
  if (text.length <= head + 3) return text;
  return `${text.slice(0, head)}…`;
}
