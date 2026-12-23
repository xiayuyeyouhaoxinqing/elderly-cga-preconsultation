import type { ReportVersionSummary } from '@/lib/repositories/reportVersionRepository';

export type ReportStatusFilter = 'all' | 'pending_review' | 'returned' | 'signed';

export function filterReportVersions(rows: ReportVersionSummary[], status: ReportStatusFilter) {
  return status === 'all' ? rows : rows.filter(row => row.state === status);
}
