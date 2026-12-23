import { expect, it } from 'vitest';
import { filterTaskList, matchesTaskKeyword, normalizeTaskKeyword } from '@/lib/taskListFilter';
import type { CareTask } from '@/lib/types';

const makeTask = (
  taskNo: string,
  patientName: string,
  taskStatus: CareTask['taskStatus'],
): CareTask =>
  ({
    id: `id-${taskNo}`,
    taskNo,
    patientId: 'patient-1',
    encounterId: 'encounter-1',
    patientName,
    bedNo: '01',
    taskType: 'traditional',
    collectionMode: 'nurse_led',
    taskStatus,
    assignedNurseId: 'nurse-1',
    assignedNurseName: '责任护士',
  }) as unknown as CareTask;

const tasks: CareTask[] = [
  makeTask('TK20261223001', '张伟', 'pending'),
  makeTask('TK20261223002', '李娜', 'in_progress'),
  makeTask('TK20261223003', '王强', 'pending_review'),
  makeTask('TK20261223004', '张敏', 'completed'),
  makeTask('tk20261223005', 'Alice Chen', 'in_progress'),
];

it('关键词匹配患者姓名或任务号，忽略大小写', () => {
  expect(filterTaskList(tasks, { status: 'all', keyword: '张' }).map((task) => task.taskNo))
    .toEqual(['TK20261223001', 'TK20261223004']);
  expect(filterTaskList(tasks, { status: 'all', keyword: '3003' }).map((task) => task.taskNo))
    .toEqual(['TK20261223003']);
  expect(filterTaskList(tasks, { status: 'all', keyword: 'alice' }).map((task) => task.taskNo))
    .toEqual(['tk20261223005']);
  expect(filterTaskList(tasks, { status: 'all', keyword: 'ALICE CHEN' }).map((task) => task.taskNo))
    .toEqual(['tk20261223005']);
});

it('去掉首尾空格，只有空白的输入视为不限关键词', () => {
  expect(filterTaskList(tasks, { status: 'all', keyword: '  李娜  ' }).map((task) => task.taskNo))
    .toEqual(['TK20261223002']);
  expect(filterTaskList(tasks, { status: 'all', keyword: '   ' }).map((task) => task.taskNo))
    .toEqual(tasks.map((task) => task.taskNo));
  expect(normalizeTaskKeyword('  AbC  ')).toBe('abc');
  expect(normalizeTaskKeyword('')).toBe('');
});

it('关键词与状态筛选组合后同时生效', () => {
  expect(filterTaskList(tasks, { status: 'in_progress', keyword: '张' })).toEqual([]);
  expect(filterTaskList(tasks, { status: 'pending', keyword: '张' }).map((task) => task.taskNo))
    .toEqual(['TK20261223001']);
  expect(filterTaskList(tasks, { status: 'completed', keyword: '3004' }).map((task) => task.taskNo))
    .toEqual(['TK20261223004']);
  expect(filterTaskList(tasks, { status: 'all', keyword: '' }).map((task) => task.taskNo))
    .toEqual(tasks.map((task) => task.taskNo));
});

it('处理空列表、无匹配和缺少姓名的任务', () => {
  expect(filterTaskList([], { status: 'all', keyword: '张' })).toEqual([]);
  expect(filterTaskList(tasks, { status: 'all', keyword: '不存在的患者' })).toEqual([]);
  expect(filterTaskList(tasks, { status: 'pending_review', keyword: '李娜' })).toEqual([]);
  const missingName = { taskNo: 'TK20261223009', patientName: undefined } as unknown as CareTask;
  expect(matchesTaskKeyword(missingName, '张')).toBe(false);
  expect(matchesTaskKeyword(missingName, '3009')).toBe(true);
});

it('保持原始顺序且不修改入参', () => {
  const before = structuredClone(tasks);
  const result = filterTaskList(tasks, { status: 'all', keyword: 'tk2026' });
  expect(result.map((task) => task.taskNo)).toEqual([
    'TK20261223001',
    'TK20261223002',
    'TK20261223003',
    'TK20261223004',
    'tk20261223005',
  ]);
  expect(result[0]).toBe(tasks[0]);
  expect(tasks).toEqual(before);
});
