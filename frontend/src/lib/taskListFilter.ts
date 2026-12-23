import type { CareTask } from '@/lib/types';

export type TaskListStatus = 'all' | CareTask['taskStatus'];

export interface TaskListFilter {
  status: TaskListStatus;
  keyword: string;
}

/**
 * 关键词归一化：去掉首尾空格并统一小写。
 * 返回空串表示不限制关键词。
 */
export function normalizeTaskKeyword(keyword: string): string {
  return (keyword ?? '').trim().toLowerCase();
}

/**
 * 患者姓名或任务号包含关键词即命中。
 * 关键词为空（含只有空格）时视为不限，全部命中。
 */
export function matchesTaskKeyword(
  task: Pick<CareTask, 'patientName' | 'taskNo'>,
  keyword: string,
): boolean {
  const normalized = normalizeTaskKeyword(keyword);
  if (!normalized) {
    return true;
  }
  const patientName = (task.patientName ?? '').toLowerCase();
  const taskNo = (task.taskNo ?? '').toLowerCase();
  return patientName.includes(normalized) || taskNo.includes(normalized);
}

/**
 * 状态筛选与关键词搜索组合过滤。
 * 只作用于传入的已授权任务数组：保持原始顺序和对象引用，不修改入参，不扩大授权范围。
 */
export function filterTaskList(tasks: CareTask[], filter: TaskListFilter): CareTask[] {
  const { status, keyword } = filter;
  return tasks.filter(
    (task) =>
      (status === 'all' || task.taskStatus === status) && matchesTaskKeyword(task, keyword),
  );
}
