import { expect, it } from 'vitest';
import { sortReportVersions } from '@/lib/reportListSort';
import type { ReportVersionSummary } from '@/lib/repositories/reportVersionRepository';

const makeRow = (
  id: string,
  versionNo: number,
  createdAt: string,
): ReportVersionSummary => ({
  id,
  taskId: '1',
  reportNo: `RPT-${id}`,
  versionNo,
  state: 'pending_review',
  createdAt,
});

const rows: ReportVersionSummary[] = [
  makeRow('a', 1, '2026-12-20T09:00:00'),
  makeRow('b', 3, '2026-12-22T09:00:00'),
  makeRow('c', 2, '2026-12-21T09:00:00'),
];

const ids = (values: ReportVersionSummary[]) => values.map(row => row.id);

it('默认顺序返回副本，保持服务端顺序且不修改入参', () => {
  const before = structuredClone(rows);
  const result = sortReportVersions(rows, 'server');
  expect(ids(result)).toEqual(['a', 'b', 'c']);
  expect(result).not.toBe(rows);
  expect(rows).toEqual(before);
});

it('按生成时间新到旧和旧到新排序', () => {
  expect(ids(sortReportVersions(rows, 'created_desc'))).toEqual(['b', 'c', 'a']);
  expect(ids(sortReportVersions(rows, 'created_asc'))).toEqual(['a', 'c', 'b']);
});

it('按版本号由高到低排序', () => {
  expect(ids(sortReportVersions(rows, 'version_desc'))).toEqual(['b', 'c', 'a']);
});

it('相同键值保持原有相对顺序', () => {
  const sameDate: ReportVersionSummary[] = [
    makeRow('x', 2, '2026-12-20T09:00:00'),
    makeRow('y', 2, '2026-12-20T09:00:00'),
    makeRow('z', 1, '2026-12-21T09:00:00'),
  ];
  expect(ids(sortReportVersions(sameDate, 'created_asc'))).toEqual(['x', 'y', 'z']);
  expect(ids(sortReportVersions(sameDate, 'created_desc'))).toEqual(['z', 'x', 'y']);
  expect(ids(sortReportVersions(sameDate, 'version_desc'))).toEqual(['x', 'y', 'z']);
});

it('处理空列表与无效生成时间', () => {
  expect(sortReportVersions([], 'created_desc')).toEqual([]);
  const dirty: ReportVersionSummary[] = [
    makeRow('p', 1, ''),
    makeRow('q', 2, '2026-12-22T09:00:00'),
    makeRow('r', 3, 'not-a-date'),
  ];
  expect(ids(sortReportVersions(dirty, 'created_desc'))).toEqual(['q', 'p', 'r']);
  expect(ids(sortReportVersions(dirty, 'created_asc'))).toEqual(['q', 'p', 'r']);
});

it('排序不修改原数组和对象顺序', () => {
  const before = structuredClone(rows);
  sortReportVersions(rows, 'created_desc');
  sortReportVersions(rows, 'version_desc');
  expect(rows).toEqual(before);
  expect(ids(rows)).toEqual(['a', 'b', 'c']);
  expect(ids(sortReportVersions(rows, 'created_desc'))[0]).toBe('b');
});
