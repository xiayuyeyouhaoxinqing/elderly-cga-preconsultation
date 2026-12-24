import { describe, expect, it } from 'vitest';
import {
  attemptLabel,
  canTriggerExport,
  downloadFilename,
  EXPORT_STATE_LABELS,
  exportDisabledReason,
  exportStateText,
  formatBytes,
  formatDateTime,
  hasMore,
  isSignedStale,
  matchesKeyword,
  nextCursor,
  remainingAttempts,
  REPORT_STATE_LABELS,
  shortHash,
  versionLabel,
  versionPairLabel,
} from '@/lib/reportArchiveForm';
import type { ExportJob, ExportSummary, ReportArchiveItem } from '@/lib/types';

function buildItem(patch: Partial<ReportArchiveItem> = {}): ReportArchiveItem {
  return {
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
    ...patch,
  };
}

function buildJob(patch: Partial<ExportJob> = {}): ExportJob {
  return {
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
    ...patch,
  };
}

describe('报告归档文案', () => {
  it('版本号与版本对照：一致时只显示一个版本', () => {
    expect(versionLabel(2)).toBe('v2');
    expect(versionLabel(null)).toBe('未签署');
    expect(versionPairLabel({ signedVersionNo: 2, latestVersionNo: 2 })).toBe('v2');
    expect(versionPairLabel({ signedVersionNo: 2, latestVersionNo: 3 })).toBe(
      '已签 v2 · 最新 v3'
    );
    expect(versionPairLabel({ signedVersionNo: null, latestVersionNo: 1 })).toBe(
      '未签署 · 最新 v1'
    );
  });

  it('签署版本落后于最新版本时标记快照非最新', () => {
    expect(isSignedStale({ signedVersionNo: 2, latestVersionNo: 3 })).toBe(true);
    expect(isSignedStale({ signedVersionNo: 3, latestVersionNo: 3 })).toBe(false);
    expect(isSignedStale({ signedVersionNo: null, latestVersionNo: 3 })).toBe(false);
  });

  it('报告状态与导出状态文案齐全', () => {
    expect(REPORT_STATE_LABELS.signed).toBe('已签署');
    expect(REPORT_STATE_LABELS.pending_review).toBe('待审核');
    expect(EXPORT_STATE_LABELS.none).toBe('未导出');
    expect(EXPORT_STATE_LABELS.succeeded).toBe('已生成');
  });

  it('导出失败时状态文案带上错误码', () => {
    const summary: ExportSummary = {
      jobId: 7002,
      state: 'failed',
      errorCode: 'ERR_EXPORT_003',
      canRetry: true,
    };
    expect(exportStateText(summary)).toBe('导出失败 · ERR_EXPORT_003');
    expect(exportStateText({ state: 'none', errorCode: null })).toBe('未导出');
    expect(exportStateText({ state: 'failed', errorCode: null })).toBe('导出失败');
  });
});

describe('导出可用性判定', () => {
  it('已签且有权限才可导出', () => {
    expect(canTriggerExport(buildItem())).toBe(true);
    expect(
      canTriggerExport(buildItem({ capabilities: { canViewHistory: true, canDownloadWord: false, canExportPdf: false } }))
    ).toBe(false);
    expect(canTriggerExport(buildItem({ signedRevisionId: null, signedVersionNo: null }))).toBe(
      false
    );
  });

  it('禁用原因按未签署 / 无权限 / 执行中区分', () => {
    expect(
      exportDisabledReason(buildItem({ signedRevisionId: null, signedVersionNo: null }))
    ).toBe('报告尚未签署，签署后才能导出 PDF');
    expect(
      exportDisabledReason(
        buildItem({
          capabilities: { canViewHistory: true, canDownloadWord: true, canExportPdf: false },
        })
      )
    ).toBe('当前账号没有该报告的导出权限');
    expect(
      exportDisabledReason(
        buildItem({
          export: { jobId: 7003, state: 'running', errorCode: null, canRetry: false },
        })
      )
    ).toBe('已有导出任务在执行，请稍候');
    expect(exportDisabledReason(buildItem())).toBeNull();
  });

  it('尝试次数与剩余次数', () => {
    const job = buildJob({ attemptCount: 2, maxAttempts: 3 });
    expect(attemptLabel(job)).toBe('第 2 / 3 次');
    expect(remainingAttempts(job)).toBe(1);
    expect(remainingAttempts(buildJob({ attemptCount: 3, maxAttempts: 3 }))).toBe(0);
  });
});

describe('展示格式化', () => {
  it('字节数按量级格式化', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(48_213)).toBe('47.1 KB');
    expect(formatBytes(2_621_440)).toBe('2.50 MB');
  });

  it('sha256 只展示前 12 位', () => {
    expect(shortHash('9f2c41d7ab6c58e0d4a1b73c9e5f80a2')).toBe('9f2c41d7ab6c');
    expect(shortHash(null)).toBe('—');
  });

  it('时间按 YYYY-MM-DD HH:mm 输出', () => {
    expect(formatDateTime('2026-08-20T09:12:00')).toBe('2026-08-20 09:12');
    expect(formatDateTime(null)).toBe('—');
  });

  it('下载文件名带任务与版本', () => {
    expect(downloadFilename(1, 2)).toBe('CGA-1-v2.pdf');
    expect(downloadFilename(4, null)).toBe('CGA-4-v1.pdf');
  });
});

describe('分页与关键词', () => {
  it('满页时用最后一条 latestRevisionId 续页，不满页即到底', () => {
    const full = [{ latestRevisionId: 5005 }, { latestRevisionId: 5004 }];
    expect(nextCursor(full, 2)).toBe(5004);
    expect(hasMore(full, 2)).toBe(true);
    expect(nextCursor([{ latestRevisionId: 5005 }], 2)).toBeNull();
    expect(hasMore([], 50)).toBe(false);
  });

  it('关键词匹配患者名 / 报告号 / 任务号', () => {
    const item = buildItem();
    expect(matchesKeyword(item, '张小华')).toBe(true);
    expect(matchesKeyword(item, 't2026080001-cga')).toBe(true);
    expect(matchesKeyword(item, '李建国')).toBe(false);
    expect(matchesKeyword(item, '  ')).toBe(true);
  });
});
