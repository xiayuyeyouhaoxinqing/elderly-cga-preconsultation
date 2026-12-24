import type { StaffRef } from './interventionPlan';

/**
 * 复评（B2）前端类型。
 *
 * 口径取自 B 的落地实现：
 * - 路由 backend/app/api/assessment_followup.py（/api/reassessments*）
 * - 详情与对比 backend/app/services/reassessment_service.py
 * - 创建请求 schema backend/app/schemas/assessment_followup.py::ReassessmentCreate
 *
 * 与 docs/api/C7复评消费契约.md 的差异以本文件注释为准（文档已同步校准）。
 */

/** 批次状态：实现由子任务状态 + 采集进度推导，只有这四种 */
export type ReassessmentState = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

/** 单个工具在复评批次里的采集状态：实现只有 pending / collected 两态 */
export type ReassessmentToolState = 'pending' | 'collected';

/** options 返回的可预约工具（只信服务端给出的范围，前端不自行推导适用性） */
export interface ReassessmentToolOption {
  toolCode: string;
  toolName: string;
  scaleVersionCode: string | null;
  /** 源任务在同一工具上是否有可比的已完成结果 */
  hasHistory: boolean;
}

export interface ReassessmentOptions {
  sourceTaskId: number;
  /** 源任务最近一个已确认干预计划版本 id，没有则为 null */
  sourcePlanVersionId: number | null;
  /** 最早可预约日期（服务端按东八区当天给出） */
  scheduledDateMin: string;
  /** 推荐日期，取自已确认计划的 reassessment_date */
  suggestedDate: string | null;
  tools: ReassessmentToolOption[];
}

/** 结果快照：A 的结果契约原样透出，前端不重算 */
export interface ResultSnapshot {
  resultKind?: string | null;
  totalScore?: number | null;
  riskLevel?: string | null;
  [key: string]: unknown;
}

export interface HistoricalResult {
  submissionId: number;
  assessmentInstanceId: number;
  assessedAt: string;
  scaleVersionCode: string | null;
  scaleVersionHash: string | null;
  result: ResultSnapshot;
  /** 结果里缺失的字段名（如 total_score、risk_level） */
  missingFields: string[];
}

export interface ReassessmentBatchSummary {
  id: number;
  /** 复评子任务业务编号，形如 RA-<32 位 hex> */
  batchNo: string;
  patientId: number;
  patientName: string;
  sourceTaskId: number;
  sourceTaskNo: string;
  sourcePlanVersionId: number | null;
  /** 采集（复评）子任务 id，去采集时跳它 */
  collectionTaskId: number;
  scheduledDate: string;
  state: ReassessmentState;
  toolCount: number;
  completedCount: number;
  createdBy: StaffRef | null;
  createdAt: string;
}

export interface ReassessmentTool {
  toolCode: string;
  toolName: string;
  state: ReassessmentToolState;
  /** 源任务里原始采集实例 id */
  sourceInstanceId: number;
  /** 复评子任务里的新采集实例 id */
  collectionInstanceId: number;
  previousResult: HistoricalResult | null;
  currentResult: HistoricalResult | null;
}

export interface ReassessmentCapabilities {
  canCancel: boolean;
  canCollect: boolean;
}

export interface ReassessmentBatch extends ReassessmentBatchSummary {
  tools: ReassessmentTool[];
  capabilities: ReassessmentCapabilities;
}

export interface LevelChange {
  from: string | null;
  to: string | null;
}

export interface ReassessmentComparisonItem {
  toolCode: string;
  toolName: string;
  previous: HistoricalResult | null;
  current: HistoricalResult | null;
  /** 仅当无版本差异、两侧 result_kind 都是 score、total_score 双非 null 时给值 */
  scoreChange: number | null;
  levelChange: LevelChange | null;
  /** 非 null 表示量表版本变了，键为 version_hash / version_code / calculator_id */
  versionDiff: Record<string, LevelChange> | null;
  /** 顶层 previous_result / current_result 缺失标记 + previous.xxx / current.xxx 字段缺项 */
  missingFields: string[];
}

export interface ReassessmentComparison {
  batchId: number;
  items: ReassessmentComparisonItem[];
}

export interface ReassessmentCreateInput {
  sourceTaskId: number;
  sourcePlanVersionId: number | null;
  scheduledDate: string;
  toolCodes: string[];
}

export interface ReassessmentListFilters {
  patientId?: number;
  state?: ReassessmentState;
}
