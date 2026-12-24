import { apiRequest } from '@/lib/api/httpClient';
import { mapAssessmentReport } from '@/lib/api/mappers';
import type { AssessmentReportDto } from '@/lib/api/contracts';
import type { AssessmentReport } from '@/lib/types';
import { runtimeConfig } from '@/lib/runtime/config';

type ReportState = 'draft' | 'pending_review' | 'returned' | 'signed';
interface SummaryDto {
  id: number;
  task_id: number;
  report_no: string;
  version_no: number;
  previous_revision_id: number | null;
  patient_name: string | null;
  state: ReportState;
  created_at: string;
  reviewer_staff_id: number | null;
  signed_staff_no: string | null;
  signed_staff_name: string | null;
  signed_at: string | null;
}
interface RevisionDto extends SummaryDto {
  content_hash: string;
  limitations: string;
  revision_reason: string;
  decision_note: string | null;
  decided_at: string | null;
  report: AssessmentReportDto;
}

export interface ReportVersionSummary {
  id: string;
  taskId: string;
  reportNo: string;
  versionNo: number;
  previousRevisionId?: string;
  patientName?: string;
  state: ReportState;
  createdAt: string;
  reviewerStaffId?: string;
  signedStaffNo?: string;
  signedStaffName?: string;
  signedAt?: string;
}

export interface ReportVersion extends ReportVersionSummary {
  contentHash: string;
  limitations: string;
  revisionReason: string;
  decisionNote?: string;
  decidedAt?: string;
  report: AssessmentReport;
}

function mapSummary(value: SummaryDto): ReportVersionSummary {
  return {
    id: String(value.id), taskId: String(value.task_id), reportNo: value.report_no, versionNo: value.version_no,
    previousRevisionId: value.previous_revision_id == null ? undefined : String(value.previous_revision_id),
    patientName: value.patient_name ?? undefined, state: value.state, createdAt: value.created_at,
    reviewerStaffId: value.reviewer_staff_id == null ? undefined : String(value.reviewer_staff_id),
    signedStaffNo: value.signed_staff_no ?? undefined, signedStaffName: value.signed_staff_name ?? undefined,
    signedAt: value.signed_at ?? undefined,
  };
}

function mapVersion(value: RevisionDto): ReportVersion {
  return {
    ...mapSummary(value), contentHash: value.content_hash, limitations: value.limitations,
    revisionReason: value.revision_reason, decisionNote: value.decision_note ?? undefined,
    decidedAt: value.decided_at ?? undefined, report: mapAssessmentReport(value.report),
  };
}

function path(id: string) {
  return `/api/report-versions/${encodeURIComponent(id)}`;
}

export type ReportPdfJob = {
  id: number;
  state: 'pending' | 'running' | 'failed' | 'succeeded';
  error_message: string | null;
  capabilities: { can_download: boolean; can_retry: boolean };
};

export const reportVersionRepository = {
  async list(taskId?: string, signal?: AbortSignal) {
    const url = taskId ? `/api/report-versions/task/${encodeURIComponent(taskId)}` : '/api/report-versions/assigned';
    return (await apiRequest<SummaryDto[]>(url, { signal })).map(mapSummary);
  },
  async reviewers(signal?: AbortSignal) {
    const response = await apiRequest<{id: number; staff_name: string; staff_no: string; department_name: string | null}[]>(
      '/api/report-versions/reviewers', { signal }
    );
    return response.map(row => ({
      id: String(row.id), name: row.staff_name, staffNo: row.staff_no, department: row.department_name,
    }));
  },
  async get(id: string, signal?: AbortSignal) {
    return mapVersion(await apiRequest<RevisionDto>(path(id), { signal }));
  },
  async save(taskId: string, previous: string | undefined, limitations: string, reason: string) {
    return mapVersion(await apiRequest<RevisionDto>(`/api/report-versions/task/${encodeURIComponent(taskId)}`, {
      method: 'POST', body: {
        expected_previous_id: previous == null ? null : Number(previous), limitations, revision_reason: reason,
      },
    }));
  },
  async submit(version: ReportVersion, reviewerId: string) {
    return mapVersion(await apiRequest<RevisionDto>(`${path(version.id)}/submit`, {
      method: 'POST', body: { reviewer_id: Number(reviewerId), expected_hash: version.contentHash },
    }));
  },
  async decide(version: ReportVersion, action: 'return' | 'sign', note: string, confirmed: boolean) {
    return mapVersion(await apiRequest<RevisionDto>(`${path(version.id)}/decision/${action}`, {
      method: 'POST', body: { expected_hash: version.contentHash, note, confirmed },
    }));
  },
  wordUrl(id: string) {
    return `${runtimeConfig.apiBaseUrl}${path(id)}/word`;
  },
  latestPdf(id: string, signal?: AbortSignal) {
    return apiRequest<ReportPdfJob | null>(`${path(id)}/exports/latest`, { signal });
  },
  createPdf(id: string) {
    return apiRequest<ReportPdfJob>(`${path(id)}/exports`, { method: 'POST', body: { export_type: 'pdf' }, timeoutMs: 60000 });
  },
  retryPdf(id: number) {
    return apiRequest<ReportPdfJob>(`/api/export-jobs/${id}/retry`, { method: 'POST', timeoutMs: 60000 });
  },
  pdfUrl(id: number) {
    return `${runtimeConfig.apiBaseUrl}/api/export-jobs/${id}/download`;
  },
};
