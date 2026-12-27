/**
 * 干预计划（对齐 B1 正式契约 `docs/api/B方B1干预计划与B2复评`）。
 *
 * 结构为四段：problems / goals / measures / referrals，加计划级 reassessmentDate。
 * goals、measures 与 referrals 通过**零起始的 problemIndex** 指回本版本 problems；服务端越界即 422。
 * 版本语义：versionNo 是历史版本序号，lockVersion 才是并发令牌，
 * 提交编辑 / 提交确认 / 医生决定时传的 expectedVersionNo 取 lockVersion。
 */

export type InterventionPlanState =
  | 'draft'
  | 'pending_confirm'
  | 'confirmed'
  | 'returned';

export type InterventionDecisionAction = 'confirm' | 'return';

export interface StaffRef {
  staffId: number;
  name: string;
  roleCode?: string | null;
  staffNo?: string | null;
}

export interface PlanProblem {
  description: string;
  /** 来源类型，服务端默认 manual；前端新建时不主动填写 */
  sourceType: string;
  sourceRef: string | null;
}

export interface PlanGoal {
  description: string;
  targetValue: string | null;
  /** YYYY-MM-DD */
  dueDate: string | null;
  problemIndex: number | null;
}

export interface PlanMeasure {
  description: string;
  responsibleRole: string | null;
  responsibleName: string | null;
  frequency: string | null;
  /** YYYY-MM-DD */
  dueDate: string | null;
  problemIndex: number | null;
}

export interface PlanReferral {
  department: string;
  reason: string;
  /** YYYY-MM-DD */
  appointmentDate: string | null;
  problemIndex: number | null;
}

export interface PlanDecisionEntry {
  state: string;
  operator: StaffRef | null;
  at: string;
  note: string;
}

export interface PlanCapabilities {
  canEdit: boolean;
  canSubmit: boolean;
  canConfirm: boolean;
  canCreateRevision: boolean;
}

/** 服务端返回的计划版本。四段内容与生命周期字段平铺，不做嵌套。 */
export interface InterventionPlan {
  id: number;
  /** 该计划第一版（版本链根）的 id */
  planId: number | null;
  planNo: string;
  taskId: string;
  taskNo: string;
  patientId: number;
  patientName: string;

  versionNo: number;
  lockVersion: number;
  previousVersionId: number | null;
  state: InterventionPlanState | string;

  problems: PlanProblem[];
  goals: PlanGoal[];
  measures: PlanMeasure[];
  referrals: PlanReferral[];
  reassessmentDate: string | null;

  createdBy: StaffRef | null;
  revisionReason: string | null;
  submittedBy: StaffRef | null;
  submittedAt: string | null;
  confirmedBy: StaffRef | null;
  confirmedAt: string | null;
  decidedBy: StaffRef | null;
  decidedAt: string | null;
  decisionNote: string | null;
  decisions: PlanDecisionEntry[];

  createdAt: string;
  updatedAt: string;
  capabilities: PlanCapabilities;
}

/** 表单可编辑的四段内容，空串表示未填写。 */
export interface PlanProblemInput {
  description: string;
  sourceType: string;
  sourceRef: string;
}

export interface PlanGoalInput {
  description: string;
  targetValue: string;
  dueDate: string;
  /** 空串表示不关联具体问题 */
  problemIndex: string;
}

export interface PlanMeasureInput {
  description: string;
  responsibleRole: string;
  responsibleName: string;
  frequency: string;
  dueDate: string;
  problemIndex: string;
}

export interface PlanReferralInput {
  department: string;
  reason: string;
  appointmentDate: string;
  problemIndex: string;
}

export interface PlanContentInput {
  problems: PlanProblemInput[];
  goals: PlanGoalInput[];
  measures: PlanMeasureInput[];
  referrals: PlanReferralInput[];
  reassessmentDate: string;
}

/** 提交给服务端的请求体（snake_case，由仓储层负责转换）。 */
export interface PlanContentRequest {
  problems: Array<{ description: string; source_type?: string; source_ref?: string | null }>;
  goals: Array<{
    description: string;
    target_value?: string | null;
    due_date?: string | null;
    problem_index?: number | null;
  }>;
  measures: Array<{
    description: string;
    responsible_role?: string | null;
    responsible_name?: string | null;
    frequency?: string | null;
    due_date?: string | null;
    problem_index?: number | null;
  }>;
  referrals: Array<{ department: string; reason: string; appointment_date?: string | null; problem_index?: number | null }>;
  reassessment_date?: string | null;
}
