'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Card } from '@/components/shared/Card';
import { Button } from '@/components/shared/Button';
import TaskCard from '@/components/task/TaskCard';
import { useTaskStore } from '@/lib/stores/useTaskStore';
import { filterTaskList, type TaskListStatus } from '@/lib/taskListFilter';
import { PlusIcon, FunnelIcon } from '@heroicons/react/24/outline';

export default function NurseTasksPage() {
  const router = useRouter();
  const tasks = useTaskStore((state) => state.tasks);
  const [filterStatus, setFilterStatus] = useState<TaskListStatus>('all');
  const [keyword, setKeyword] = useState('');

  const hasKeyword = keyword.trim().length > 0;

  // 状态筛选与姓名/任务号搜索组合过滤，保持 service 返回顺序
  const filteredTasks = filterTaskList(tasks, { status: filterStatus, keyword });

  const filterOptions: { value: TaskListStatus; label: string; count: number }[] = [
    { value: 'all', label: '全部', count: tasks.length },
    {
      value: 'pending',
      label: '待开始',
      count: tasks.filter((t) => t.taskStatus === 'pending').length,
    },
    {
      value: 'in_progress',
      label: '进行中',
      count: tasks.filter((t) => t.taskStatus === 'in_progress').length,
    },
    {
      value: 'pending_review',
      label: '待审核',
      count: tasks.filter((t) => t.taskStatus === 'pending_review').length,
    },
    {
      value: 'completed',
      label: '已完成',
      count: tasks.filter((t) => t.taskStatus === 'completed').length,
    },
  ];

  return (
    <NurseLayout>
      {/* 页面头部 */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-3xl font-serif font-medium text-foreground mb-2">
            任务<span className="text-primary italic">管理</span>
          </h1>
          <p className="text-foreground-muted">管理所有护理评估任务</p>
        </div>
        <Button
          onClick={() => router.push('/nurse/tasks/create')}
          className="flex items-center space-x-2"
        >
          <PlusIcon className="w-5 h-5" />
          <span>创建任务</span>
        </Button>
      </div>

      {/* 过滤器 */}
      <Card padding="md" className="mb-6">
        <div className="flex items-center space-x-2 mb-4">
          <FunnelIcon className="w-5 h-5 text-foreground-muted" />
          <span className="text-sm font-medium text-foreground-muted">筛选</span>
        </div>

        {/* 本地关键词搜索：按患者姓名或任务号 */}
        <div role="search" aria-label="任务搜索" className="mb-4">
          <label
            htmlFor="task-keyword"
            className="mb-2 block text-sm font-medium text-foreground-muted"
          >
            按患者姓名或任务号搜索
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="task-keyword"
              type="search"
              className="cga-field min-w-0 flex-1 basis-64"
              maxLength={100}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="输入姓名或任务号即可筛选"
              aria-describedby="task-search-count"
            />
            <Button
              type="button"
              variant="outline"
              disabled={!hasKeyword}
              onClick={() => setKeyword('')}
            >
              清空搜索
            </Button>
          </div>
          <p
            id="task-search-count"
            role="status"
            aria-live="polite"
            className="mt-3 text-sm text-foreground-muted"
          >
            {hasKeyword
              ? `匹配 ${filteredTasks.length} / ${tasks.length} 个任务，保留默认顺序。`
              : filterStatus === 'all'
                ? `显示全部 ${tasks.length} 个任务。`
                : `当前状态筛选下 ${filteredTasks.length} 个任务，共 ${tasks.length} 个。`}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {filterOptions.map((option) => (
            <button
              key={option.value}
              onClick={() => setFilterStatus(option.value)}
              aria-pressed={filterStatus === option.value}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-all duration-200 ${
                filterStatus === option.value
                  ? 'bg-primary text-white shadow-sm'
                  : 'bg-surface-secondary text-foreground-muted hover:bg-border'
              }`}
            >
              {option.label}
              <span className="ml-2 opacity-75">({option.count})</span>
            </button>
          ))}
        </div>
      </Card>

      {/* 任务列表 */}
      {tasks.length === 0 ? (
        <Card padding="lg">
          <div className="text-center py-12">
            <FunnelIcon className="w-16 h-16 text-foreground-muted mx-auto mb-4 opacity-50" />
            <p className="text-foreground-muted">还没有护理评估任务，请先创建任务</p>
          </div>
        </Card>
      ) : filteredTasks.length === 0 ? (
        <Card padding="lg">
          <div className="text-center py-12">
            <FunnelIcon className="w-16 h-16 text-foreground-muted mx-auto mb-4 opacity-50" />
            <p className="text-foreground-muted">
              {hasKeyword
                ? '未找到匹配的任务，请更换关键词、清空搜索或调整状态筛选'
                : '没有符合条件的任务'}
            </p>
            {hasKeyword && (
              <Button
                type="button"
                variant="outline"
                className="mt-4"
                onClick={() => setKeyword('')}
              >
                清空搜索
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTasks.map((task) => (
            <TaskCard key={task.id} task={task} href={`/nurse/tasks/${task.id}`} />
          ))}
        </div>
      )}
    </NurseLayout>
  );
}
