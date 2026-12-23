import { expect, it } from 'vitest';
import { filterReportVersions } from '@/lib/reportStatusFilter';
import type { ReportVersionSummary } from '@/lib/repositories/reportVersionRepository';

const rows: ReportVersionSummary[] = ['signed', 'pending_review', 'returned', 'pending_review'].map((state, index) => ({
  id: String(index), taskId: '1', reportNo: 'test', versionNo: index + 1,
  state: state as ReportVersionSummary['state'], createdAt: '2026-12-22',
}));

it('筛选保持原顺序及原始数据', () => {
  const before = structuredClone(rows);
  expect(filterReportVersions(rows, 'pending_review').map(row => row.id)).toEqual(['1', '3']);
  expect(filterReportVersions(rows, 'returned').map(row => row.id)).toEqual(['2']);
  expect(filterReportVersions(rows, 'signed').map(row => row.id)).toEqual(['0']);
  expect(filterReportVersions(rows, 'all')).toEqual(before);
  expect(rows).toEqual(before);
});

it('处理空列表和无匹配结果', () => {
  expect(filterReportVersions([], 'all')).toEqual([]);
  expect(filterReportVersions([rows[0]], 'returned')).toEqual([]);
});
