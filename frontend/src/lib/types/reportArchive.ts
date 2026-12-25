/**
 * 报告归档（B3/B4）前端类型。
 *
 * 口径取自 B 的落地实现：
 * - 归档列表与导出 backend/app/api/report_archives.py
 * - 导出任务 backend/app/services/export_job_service.py、report_archive_service.py
 * - 版本 DTO backend/app/schemas/report_revision.py
 *
 * 与 docs/api/C8报告归档消费契约.md 的差异以该文档 §6 校准记录为准。
 */

/** 报告版本状态 */
export type ReportRevisionState = 'draft' | 'pending_review' | 'returned' | 'signed';

/** 导出状态；`none` 只出现在归档行摘要里 */
export type ExportState = 'none' | 'pending' | 'running' | 'succeeded' | 'failed';

/** 归档行的导出摘要 */
export interface ExportSummary {
  jobId: number | null;
  state: ExportState;
  errorCode: string | null;
  canRetry: boolean;
}

export interface ReportArchiveCapabilities {
  /** 本人是否为该任务责任护士（决定是否给版本时间线入口） */
  canViewHistory: boolean;
  canDownloadWord: boolean;
  canExportPdf: boolean;
}

export interface ReportArchiveItem {
  reportNo: string;
  taskId: number;
  taskNo: string;
  patientId: number;
  patientName: string;
  latestRevisionId: number;
  latestVersionNo: number;
  latestState: ReportRevisionState;
  signedRevisionId: number | null;
  signedVersionNo: number | null;
  signedAt: string | null;
  export: ExportSummary;
  capabilities: ReportArchiveCapabilities;
  updatedAt: string;
}

export interface ExportFile {
  fileNo: string;
  originalName: string;
  mediaType: string;
  byteSize: number;
  sha256: string;
}

export interface ExportJob {
  id: number;
  jobNo: string;
  reportRevisionId: number;
  taskId: number;
  exportType: 'pdf';
  state: Exclude<ExportState, 'none'>;
  attemptCount: number;
  maxAttempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  requestedByStaffId: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  file: ExportFile | null;
  capabilities: { canDownload: boolean; canRetry: boolean };
}

export interface ReportArchiveFilters {
  keyword?: string;
  patientId?: number;
  /** 默认 signed（只出已签署），all 含未签署 */
  state?: 'signed' | 'all';
  limit?: number;
  cursor?: number | null;
}

export interface ExportDownload {
  blob: Blob;
  filename: string;
}
