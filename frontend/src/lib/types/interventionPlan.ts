/**
 * 干预计划页面使用的行结构。
 *
 * 字段按交接单 C6 的描述：问题、目标、措施、责任人、转诊、复评日期；
 * 状态按服务端返回的草稿 / 待确认 / 已确认展示，前端不自行推进状态。
 */

export type InterventionPlanStatus =
  | 'draft'
  | 'pending_confirm'
  | 'returned'
  | 'confirmed'
  | 'archived';

export type InterventionPlanRevisionAction =
  | 'create'
  | 'save'
  | 'submit'
  | 'confirm'
  | 'return';

export interface InterventionPlanItem {
  id: number;
  /** 问题 */
  problem: string;
  /** 目标 */
  goal: string;
  /** 措施 */
  action: string;
  /** 责任人姓名 */
  ownerName: string;
  /** 责任人职工 id（可选） */
  ownerStaffId?: number | null;
  /** 转诊 */
  referral: string;
  /** 复评日期，YYYY-MM-DD，空串表示未安排 */
  reassessDate: string;
}

export interface InterventionPlanRevision {
  id: number;
  version: number;
  action: InterventionPlanRevisionAction | string;
  operator: string;
  operatorRole: string;
  comment: string;
  createdAt: string;
}

export interface InterventionPlan {
  id: number;
  taskId: string;
  planNo: string;
  status: InterventionPlanStatus | string;
  version: number;
  items: InterventionPlanItem[];
  lockVersion?: number;
  canEdit?: boolean;
  canSubmit?: boolean;
  canConfirm?: boolean;
  createdAt: string;
  updatedAt: string;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
  revisions: InterventionPlanRevision[];
}

export interface InterventionPlanItemInput {
  problem: string;
  goal: string;
  action: string;
  ownerName: string;
  referral: string;
  reassessDate: string;
}

export interface InterventionPlanInput {
  items: InterventionPlanItemInput[];
}
