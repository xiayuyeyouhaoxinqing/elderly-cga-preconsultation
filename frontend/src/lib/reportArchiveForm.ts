import type {
  ExportJob,
  ExportState,
  ExportSummary,
  ReportArchiveItem,
  ReportRevisionState,
} from './types';

/**
 * 报告归档前端的文案、权限与展示规则。
 *
 * 只做展示换算，不重算分值、不判定签署结论：
 * 是否已签、导出状态、能否重试一律以服务端返回的能力标记为准。
 */

export type BadgeVariant = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export const REPORT_ARCHIVE_PERMISSIONS = {
  export: 'reports:export',
} as const;

export const REPORT_STATE_LABELS: Record<ReportRevisionState, string> = {
  draft: '草稿',
  pending_review: '待审核',
  returned: '已退回',
  signed: '已签署',
};

export const REPORT_STATE_VARIANTS: Record<ReportRevisionState, BadgeVariant> = {
  draft: 'default',
  pending_review: 'warning',
  returned: 'danger',
  signed: 'success',
};

export const EXPORT_STATE_LABELS: Record<ExportState, string> = {
  none: '未导出',
  pending: '排队中',
  running: '处理中',
  succeeded: '已生成',
  failed: '导出失败',
};

export const EXPORT_STATE_VARIANTS: Record<ExportState, BadgeVariant> = {
  none: 'default',
  pending: 'info',
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
};

/** 归档筛选：服务端只接受 signed / all */
export const REPORT_ARCHIVE_STATE_OPTIONS: Array<{
  value: 'signed' | 'all';
  label: string;
  hint: string;
}> = [
  { value: 'signed', label: '仅已签署', hint: '只显示已有签署版本、可导出的报告' },
  { value: 'all', label: '含未签署', hint: '连同草稿、待审核、已退回的报告一起显示' },
];

/** 归档默认页大小，与服务端默认 50 保持一致 */
export const REPORT_ARCHIVE_PAGE_SIZE = 50;

export function versionLabel(versionNo: number | null): string {
  return versionNo === null ? '未签署' : `v${versionNo}`;
}

/**
 * 版本对照：已签与最新一致时只显示一个版本，不一致时并列提示。
 * 已签 v2 且最新 v3 → 「已签 v2 · 最新 v3」。
 */
export function versionPairLabel(
  item: Pick<ReportArchiveItem, 'signedVersionNo' | 'latestVersionNo'>,
): string {
  if (item.signedVersionNo === null) {
    return `未签署 · 最新 v${item.latestVersionNo}`;
  }
  if (item.signedVersionNo === item.latestVersionNo) {
    return `v${item.signedVersionNo}`;
  }
  return `已签 v${item.signedVersionNo} · 最新 v${item.latestVersionNo}`;
}

/** 已签版本落后于最新版本时提示「签署快照非最新」 */
export function isSignedStale(
  item: Pick<ReportArchiveItem, 'signedVersionNo' | 'latestVersionNo'>,
): boolean {
  return item.signedVersionNo !== null && item.signedVersionNo < item.latestVersionNo;
}

export function canTriggerExport(
  item: Pick<ReportArchiveItem, 'signedRevisionId' | 'capabilities'>,
): boolean {
  return item.signedRevisionId !== null && item.capabilities.canExportPdf;
}

/** 导出按钮不可用时的原因，可用时返回 null */
export function exportDisabledReason(
  item: Pick<ReportArchiveItem, 'signedRevisionId' | 'capabilities' | 'export'>,
): string | null {
  if (item.signedRevisionId === null) return '报告尚未签署，签署后才能导出 PDF';
  if (!item.capabilities.canExportPdf) return '当前账号没有该报告的导出权限';
  if (item.export.state === 'pending' || item.export.state === 'running') {
    return '已有导出任务在执行，请稍候';
  }
  return null;
}

export function exportStateText(summary: Pick<ExportSummary, 'state' | 'errorCode'>): string {
  const label = EXPORT_STATE_LABELS[summary.state];
  if (summary.state === 'failed' && summary.errorCode) {
    return `${label} · ${summary.errorCode}`;
  }
  return label;
}

/** 尝试次数：第 N / M 次 */
export function attemptLabel(job: Pick<ExportJob, 'attemptCount' | 'maxAttempts'>): string {
  return `第 ${job.attemptCount} / ${job.maxAttempts} 次`;
}

export function remainingAttempts(job: Pick<ExportJob, 'attemptCount' | 'maxAttempts'>): number {
  return Math.max(job.maxAttempts - job.attemptCount, 0);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function shortHash(hash: string | null | undefined): string {
  if (!hash) return '—';
  return hash.slice(0, 12);
}

/** 「加载更多」下一页游标：条数不足一页即到底 */
export function nextCursor(
  rows: Array<Pick<ReportArchiveItem, 'latestRevisionId'>>,
  limit: number,
): number | null {
  if (rows.length < limit || rows.length === 0) return null;
  return rows[rows.length - 1].latestRevisionId;
}

/** 是否还有下一页（配合 nextCursor 使用） */
export function hasMore(
  rows: Array<Pick<ReportArchiveItem, 'latestRevisionId'>>,
  limit: number,
): boolean {
  return nextCursor(rows, limit) !== null;
}

/** mock 与本地的关键词匹配：患者名、报告号、任务号 */
export function matchesKeyword(item: ReportArchiveItem, keyword: string): boolean {
  const text = keyword.trim().toLowerCase();
  if (!text) return true;
  return (
    item.patientName.toLowerCase().includes(text) ||
    item.reportNo.toLowerCase().includes(text) ||
    item.taskNo.toLowerCase().includes(text)
  );
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => `${n}`.padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** 下载文件名：CGA-{taskId}-v{version}.pdf，服务端 Content-Disposition 优先 */
export function downloadFilename(taskId: number, versionNo: number | null): string {
  return `CGA-${taskId}-v${versionNo ?? 1}.pdf`;
}
