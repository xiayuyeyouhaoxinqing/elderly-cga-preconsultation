import { apiRequest } from '@/lib/api/httpClient';
import type {
  ExportFileDto,
  ExportJobDto,
  ReportArchiveItemDto,
} from '@/lib/api/contracts';
import { runtimeConfig, type DataMode } from '@/lib/runtime/config';
import type {
  ExportDownload,
  ExportFile,
  ExportJob,
  ReportArchiveFilters,
  ReportArchiveItem,
} from '@/lib/types/reportArchive';
import { REPORT_ARCHIVE_PAGE_SIZE, matchesKeyword } from '@/lib/reportArchiveForm';

/**
 * 报告归档/导出数据访问。
 *
 * 契约以 B3/B4 落地实现为准（见 docs/api/C8报告归档消费契约.md）：
 * - 列表 `limit` + `cursor` 分页，无 next_cursor，按最后一条 latestRevisionId 续页
 * - 创建导出按 `report:{revision_id}:pdf:{content_hash}` 幂等
 * - 创建导出与重试均为同步执行，返回终态 job
 * - 下载走 /api/export-jobs/{id}/download，需带 cookie
 */
export interface ReportArchiveRepository {
  list(filters?: ReportArchiveFilters, signal?: AbortSignal): Promise<ReportArchiveItem[]>;
  latestExport(revisionId: number, signal?: AbortSignal): Promise<ExportJob | null>;
  createExport(revisionId: number): Promise<ExportJob>;
  getExportJob(jobId: number, signal?: AbortSignal): Promise<ExportJob>;
  retryExport(jobId: number): Promise<ExportJob>;
  downloadExport(jobId: number): Promise<ExportDownload>;
}

function mapExportFile(dto: ExportFileDto | null): ExportFile | null {
  if (!dto) return null;
  return {
    fileNo: dto.file_no,
    originalName: dto.original_name,
    mediaType: dto.media_type,
    byteSize: dto.byte_size,
    sha256: dto.sha256,
  };
}

function mapJob(dto: ExportJobDto): ExportJob {
  return {
    id: dto.id,
    jobNo: dto.job_no,
    reportRevisionId: dto.report_revision_id,
    taskId: dto.task_id,
    exportType: dto.export_type,
    state: dto.state,
    attemptCount: dto.attempt_count,
    maxAttempts: dto.max_attempts,
    errorCode: dto.error_code,
    errorMessage: dto.error_message,
    requestedByStaffId: dto.requested_by_staff_id,
    createdAt: dto.created_at,
    startedAt: dto.started_at,
    finishedAt: dto.finished_at,
    file: mapExportFile(dto.file),
    capabilities: {
      canDownload: dto.capabilities.can_download,
      canRetry: dto.capabilities.can_retry,
    },
  };
}

function mapArchiveItem(dto: ReportArchiveItemDto): ReportArchiveItem {
  return {
    reportNo: dto.report_no,
    taskId: dto.task_id,
    taskNo: dto.task_no,
    patientId: dto.patient_id,
    patientName: dto.patient_name,
    latestRevisionId: dto.latest_revision_id,
    latestVersionNo: dto.latest_version_no,
    latestState: dto.latest_state,
    signedRevisionId: dto.signed_revision_id,
    signedVersionNo: dto.signed_version_no,
    signedAt: dto.signed_at,
    export: {
      jobId: dto.export.job_id,
      state: dto.export.state,
      errorCode: dto.export.error_code,
      canRetry: dto.export.can_retry,
    },
    capabilities: {
      canViewHistory: dto.capabilities.can_view_history,
      canDownloadWord: dto.capabilities.can_download_word,
      canExportPdf: dto.capabilities.can_export_pdf,
    },
    updatedAt: dto.updated_at,
  };
}

function archiveQuery(filters: ReportArchiveFilters): string {
  const params = new URLSearchParams();
  const keyword = filters.keyword?.trim();
  if (keyword) params.set('keyword', keyword);
  if (filters.patientId) params.set('patient_id', String(filters.patientId));
  params.set('state', filters.state ?? 'signed');
  params.set('limit', String(filters.limit ?? REPORT_ARCHIVE_PAGE_SIZE));
  if (filters.cursor) params.set('cursor', String(filters.cursor));
  return params.toString();
}

/** 从 Content-Disposition 取文件名，兼容 filename*=UTF-8''… */
function parseFilename(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      return encoded[1];
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] ?? null;
}

export class ApiReportArchiveRepository implements ReportArchiveRepository {
  async list(
    filters: ReportArchiveFilters = {},
    signal?: AbortSignal
  ): Promise<ReportArchiveItem[]> {
    const rows = await apiRequest<ReportArchiveItemDto[]>(
      `/api/report-archives?${archiveQuery(filters)}`,
      { signal }
    );
    return rows.map(mapArchiveItem);
  }

  async latestExport(revisionId: number, signal?: AbortSignal): Promise<ExportJob | null> {
    const dto = await apiRequest<ExportJobDto | null>(
      `/api/report-versions/${revisionId}/exports/latest`,
      { signal }
    );
    return dto ? mapJob(dto) : null;
  }

  async createExport(revisionId: number): Promise<ExportJob> {
    return mapJob(
      await apiRequest<ExportJobDto>(`/api/report-versions/${revisionId}/exports`, {
        method: 'POST',
        body: { export_type: 'pdf' },
        timeoutMs: 60_000,
      })
    );
  }

  async getExportJob(jobId: number, signal?: AbortSignal): Promise<ExportJob> {
    return mapJob(await apiRequest<ExportJobDto>(`/api/export-jobs/${jobId}`, { signal }));
  }

  async retryExport(jobId: number): Promise<ExportJob> {
    return mapJob(
      await apiRequest<ExportJobDto>(`/api/export-jobs/${jobId}/retry`, {
        method: 'POST',
        timeoutMs: 60_000,
      })
    );
  }

  async downloadExport(jobId: number): Promise<ExportDownload> {
    const response = await fetch(
      `${runtimeConfig.apiBaseUrl}/api/export-jobs/${jobId}/download`,
      { credentials: 'include' }
    );
    if (!response.ok) {
      throw new Error(
        response.status === 404 ? '导出文件不存在或完整性校验未通过' : '下载失败，请稍后重试'
      );
    }
    const blob = await response.blob();
    const filename = parseFilename(response.headers.get('content-disposition'));
    return { blob, filename: filename ?? `export-${jobId}.pdf` };
  }
}

// ============================================================
// mock 实现：3 条归档覆盖「已签落后最新且已导出」「导出失败可重试」「未签署」
// ============================================================

const MOCK_ARCHIVES: ReportArchiveItem[] = [
  {
    reportNo: 'T2026080001-CGA',
    taskId: 1,
    taskNo: 'T2026080001',
    patientId: 1,
    patientName: '张小华',
    latestRevisionId: 5003,
    latestVersionNo: 3,
    latestState: 'draft',
    signedRevisionId: 5002,
    signedVersionNo: 2,
    signedAt: '2026-08-20T09:12:00',
    export: { jobId: 7001, state: 'succeeded', errorCode: null, canRetry: false },
    capabilities: { canViewHistory: true, canDownloadWord: true, canExportPdf: true },
    updatedAt: '2026-08-22T10:05:00',
  },
  {
    reportNo: 'T2026080002-CGA',
    taskId: 2,
    taskNo: 'T2026080002',
    patientId: 2,
    patientName: '李建国',
    latestRevisionId: 5004,
    latestVersionNo: 1,
    latestState: 'signed',
    signedRevisionId: 5004,
    signedVersionNo: 1,
    signedAt: '2026-08-21T15:40:00',
    export: { jobId: 7002, state: 'failed', errorCode: 'ERR_EXPORT_003', canRetry: true },
    capabilities: { canViewHistory: true, canDownloadWord: true, canExportPdf: true },
    updatedAt: '2026-08-21T16:02:00',
  },
  {
    reportNo: 'T2026080004-CGA',
    taskId: 4,
    taskNo: 'T2026080004',
    patientId: 4,
    patientName: '赵德华',
    latestRevisionId: 5005,
    latestVersionNo: 1,
    latestState: 'draft',
    signedRevisionId: null,
    signedVersionNo: null,
    signedAt: null,
    export: { jobId: null, state: 'none', errorCode: null, canRetry: false },
    capabilities: { canViewHistory: true, canDownloadWord: false, canExportPdf: false },
    updatedAt: '2026-08-19T11:20:00',
  },
];

const MOCK_JOBS: ExportJob[] = [
  {
    id: 7001,
    jobNo: 'EXP-20260820-A1B2C3D4E5F6',
    reportRevisionId: 5002,
    taskId: 1,
    exportType: 'pdf',
    state: 'succeeded',
    attemptCount: 1,
    maxAttempts: 3,
    errorCode: null,
    errorMessage: null,
    requestedByStaffId: 1,
    createdAt: '2026-08-20T09:30:00',
    startedAt: '2026-08-20T09:30:01',
    finishedAt: '2026-08-20T09:30:04',
    file: {
      fileNo: 'F202608200001',
      originalName: 'CGA-T2026080001-v2.pdf',
      mediaType: 'application/pdf',
      byteSize: 48_213,
      sha256: '9f2c41d7ab6c58e0d4a1b73c9e5f80a2d6c4b19e7f3a5c8d02b6e4f19a7c3d58',
    },
    capabilities: { canDownload: true, canRetry: false },
  },
  {
    id: 7002,
    jobNo: 'EXP-20260821-0F1E2D3C4B5A',
    reportRevisionId: 5004,
    taskId: 2,
    exportType: 'pdf',
    state: 'failed',
    attemptCount: 2,
    maxAttempts: 3,
    errorCode: 'ERR_EXPORT_003',
    errorMessage: 'PDF 生成失败，请检查服务端字体或存储配置后重试',
    requestedByStaffId: 1,
    createdAt: '2026-08-21T15:52:00',
    startedAt: '2026-08-21T15:52:01',
    finishedAt: '2026-08-21T15:52:03',
    file: null,
    capabilities: { canDownload: false, canRetry: true },
  },
];

let mockSeq = 7100;

function cloneJob(job: ExportJob): ExportJob {
  return { ...job, file: job.file ? { ...job.file } : null, capabilities: { ...job.capabilities } };
}

function rebuildSummary(revisionId: number | null): ReportArchiveItem['export'] {
  if (revisionId === null) {
    return { jobId: null, state: 'none', errorCode: null, canRetry: false };
  }
  const job = MOCK_JOBS.filter((row) => row.reportRevisionId === revisionId).sort(
    (a, b) => b.id - a.id
  )[0];
  if (!job) return { jobId: null, state: 'none', errorCode: null, canRetry: false };
  return {
    jobId: job.id,
    state: job.state,
    errorCode: job.errorCode,
    canRetry: job.capabilities.canRetry,
  };
}

function mockPdf(text: string): Blob {
  const content = `BT /F1 18 Tf 60 760 Td (${text}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${`${offset}`.padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefStart}\n%%EOF`;
  return new Blob([new TextEncoder().encode(pdf)], { type: 'application/pdf' });
}

export class MockReportArchiveRepository implements ReportArchiveRepository {
  async list(filters: ReportArchiveFilters = {}): Promise<ReportArchiveItem[]> {
    const state = filters.state ?? 'signed';
    const limit = filters.limit ?? REPORT_ARCHIVE_PAGE_SIZE;
    const rows = MOCK_ARCHIVES.map((item) => ({
      ...item,
      export: rebuildSummary(item.signedRevisionId),
      capabilities: { ...item.capabilities },
    }))
      .filter((item) => (state === 'signed' ? item.signedRevisionId !== null : true))
      .filter((item) => (filters.patientId ? item.patientId === filters.patientId : true))
      .filter((item) => matchesKeyword(item, filters.keyword ?? ''))
      .filter((item) => (filters.cursor ? item.latestRevisionId < filters.cursor : true))
      .sort((a, b) => b.latestRevisionId - a.latestRevisionId);

    // 与真实接口一致：返回条数不足一页即到底，前端凭条数判断 hasMore
    return rows.slice(0, limit);
  }

  async latestExport(revisionId: number): Promise<ExportJob | null> {
    const job = MOCK_JOBS.filter((row) => row.reportRevisionId === revisionId).sort(
      (a, b) => b.id - a.id
    )[0];
    return job ? cloneJob(job) : null;
  }

  async createExport(revisionId: number): Promise<ExportJob> {
    const archive = MOCK_ARCHIVES.find((item) => item.signedRevisionId === revisionId);
    if (!archive) {
      throw new Error('ERR_EXPORT_002 报告尚未签署，无法导出 PDF');
    }
    const existing = MOCK_JOBS.filter((row) => row.reportRevisionId === revisionId).sort(
      (a, b) => b.id - a.id
    )[0];
    if (existing) return cloneJob(existing);

    mockSeq += 1;
    const job: ExportJob = {
      id: mockSeq,
      jobNo: `EXP-20260825-${mockSeq.toString(16).toUpperCase().padStart(12, '0')}`,
      reportRevisionId: revisionId,
      taskId: archive.taskId,
      exportType: 'pdf',
      state: 'succeeded',
      attemptCount: 1,
      maxAttempts: 3,
      errorCode: null,
      errorMessage: null,
      requestedByStaffId: 1,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      file: {
        fileNo: `F${mockSeq}`,
        originalName: `CGA-${archive.taskNo}-v${archive.signedVersionNo ?? 1}.pdf`,
        mediaType: 'application/pdf',
        byteSize: 39_884,
        sha256: '3b7d90c1e4a8652f0b9c7d13e5a2f84690cb1d7e3a5f426d8c0e9b17a3d5c6f2',
      },
      capabilities: { canDownload: true, canRetry: false },
    };
    MOCK_JOBS.push(job);
    return cloneJob(job);
  }

  async getExportJob(jobId: number): Promise<ExportJob> {
    const job = MOCK_JOBS.find((row) => row.id === jobId);
    if (!job) throw new Error('ERR_EXPORT_001 导出任务不存在');
    return cloneJob(job);
  }

  async retryExport(jobId: number): Promise<ExportJob> {
    const job = MOCK_JOBS.find((row) => row.id === jobId);
    if (!job) throw new Error('ERR_EXPORT_001 导出任务不存在');
    if (job.state !== 'failed') throw new Error('ERR_EXPORT_003 当前状态不允许重试');
    if (job.attemptCount >= job.maxAttempts) throw new Error('ERR_EXPORT_004 重试次数已用尽');

    job.attemptCount += 1;
    job.startedAt = new Date().toISOString();
    job.finishedAt = new Date().toISOString();
    if (job.attemptCount >= 2) {
      const archive = MOCK_ARCHIVES.find((item) => item.signedRevisionId === job.reportRevisionId);
      job.state = 'succeeded';
      job.errorCode = null;
      job.errorMessage = null;
      job.file = {
        fileNo: `F${job.id}R${job.attemptCount}`,
        originalName: `CGA-${archive?.taskNo ?? `T${job.taskId}`}-v${archive?.signedVersionNo ?? 1}.pdf`,
        mediaType: 'application/pdf',
        byteSize: 41_206,
        sha256: 'c51a7e0d93b4f6280a1d5c7e93b0f4a8d2c6e1b7a9f304d5c8e2b6a1f7d9c3e5',
      };
      job.capabilities = { canDownload: true, canRetry: false };
    }
    return cloneJob(job);
  }

  async downloadExport(jobId: number): Promise<ExportDownload> {
    const job = MOCK_JOBS.find((row) => row.id === jobId);
    if (!job || job.state !== 'succeeded' || !job.file) {
      throw new Error('ERR_EXPORT_003 PDF 尚不可下载');
    }
    return {
      blob: mockPdf(`CGA report mock pdf job ${job.jobNo}`),
      filename: job.file.originalName,
    };
  }
}

const repositories: Record<DataMode, ReportArchiveRepository> = {
  mock: new MockReportArchiveRepository(),
  api: new ApiReportArchiveRepository(),
};

export function getReportArchiveRepository(
  mode: DataMode = runtimeConfig.dataMode
): ReportArchiveRepository {
  return repositories[mode];
}

export const reportArchiveRepository = getReportArchiveRepository();

export { mapArchiveItem, mapJob };
