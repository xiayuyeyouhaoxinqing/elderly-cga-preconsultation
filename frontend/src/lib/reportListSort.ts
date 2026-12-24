import type { ReportVersionSummary } from '@/lib/repositories/reportVersionRepository';

/** 医生报告审核列表的排序方式。server 表示保持服务端返回顺序。 */
export type ReportSortOrder = 'server' | 'created_desc' | 'created_asc' | 'version_desc';

export const reportSortOptions: { value: ReportSortOrder; label: string }[] = [
  { value: 'server', label: '默认顺序' },
  { value: 'created_desc', label: '生成时间 新→旧' },
  { value: 'created_asc', label: '生成时间 旧→新' },
  { value: 'version_desc', label: '版本号 高→低' },
];

/** 解析生成时间，无法解析时返回 null，交由比较函数排到末尾。 */
function timeOf(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * 比较两个数值，null 一律排在末尾且不受 desc 影响，
 * 避免脏数据在升降序之间来回跳动。
 */
function compareNumber(left: number | null, right: number | null, desc: boolean): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return desc ? right - left : left - right;
}

/**
 * 稳定排序报告版本列表：相同键值保持原有相对顺序。
 * 返回新数组，不修改入参；server 顺序也返回副本，便于调用方安全复用。
 */
export function sortReportVersions(
  rows: ReportVersionSummary[],
  order: ReportSortOrder,
): ReportVersionSummary[] {
  if (order === 'server') return rows.slice();
  const decorated = rows.map((row, index) => ({ row, index }));
  decorated.sort((left, right) => {
    const result =
      order === 'version_desc'
        ? compareNumber(left.row.versionNo ?? null, right.row.versionNo ?? null, true)
        : compareNumber(
            timeOf(left.row.createdAt),
            timeOf(right.row.createdAt),
            order === 'created_desc',
          );
    return result !== 0 ? result : left.index - right.index;
  });
  return decorated.map(item => item.row);
}
