'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Badge } from '@/components/shared/Badge';
import { Button } from '@/components/shared/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/shared/Card';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { careRepository } from '@/lib/repositories';
import { runtimeConfig } from '@/lib/runtime/config';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';
import {
  REASSESSMENT_PERMISSIONS,
  REASSESSMENT_STATE_HINTS,
  REASSESSMENT_STATE_LABELS,
  REASSESSMENT_STATE_VARIANTS,
  progressLabel,
  shortBatchNo,
} from '@/lib/reassessmentForm';
import type { ReassessmentBatch, ReassessmentState } from '@/lib/types';
import {
  ArrowPathIcon,
  ArrowRightIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline';

const STATE_ORDER: ReassessmentState[] = ['scheduled', 'in_progress', 'completed', 'cancelled'];

function pad(value: number) {
  return `${value}`.padStart(2, '0');
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${formatDate(value)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function ReassessmentsPage() {
  const router = useRouter();
  const user = useUserStore((state) => state.user);
  const canRead = hasStaffPermission(user, REASSESSMENT_PERMISSIONS.read);
  const canManage = hasStaffPermission(user, REASSESSMENT_PERMISSIONS.manage);

  const [batches, setBatches] = useState<ReassessmentBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | ReassessmentState>('all');
  const [keyword, setKeyword] = useState('');

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const rows = await careRepository.listReassessments(undefined, signal);
        setBatches(rows);
      } catch (cause) {
        if (isRequestCancelled(cause)) return;
        setError(cause instanceof Error ? cause.message : '加载失败，请稍后重试');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => {
      void load(controller.signal);
    }, 0);
    return () => {
      globalThis.clearTimeout(timer);
      abortRequest(controller);
    };
  }, [load]);

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: batches.length };
    for (const state of STATE_ORDER) {
      result[state] = batches.filter((batch) => batch.state === state).length;
    }
    return result;
  }, [batches]);

  const filtered = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return batches
      .filter((batch) => (stateFilter === 'all' ? true : batch.state === stateFilter))
      .filter((batch) => {
        if (!text) return true;
        return (
          batch.patientName.toLowerCase().includes(text) ||
          batch.sourceTaskNo.toLowerCase().includes(text) ||
          batch.batchNo.toLowerCase().includes(text)
        );
      });
  }, [batches, keyword, stateFilter]);

  if (!canRead) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-3xl py-16 text-center">
          <p className="text-lg font-medium">当前账号无权查看复评</p>
          <p className="mt-2 text-sm text-foreground-muted">
            需要 reassessments:read 权限，请联系管理员分配。
          </p>
        </div>
      </NurseLayout>
    );
  }

  return (
    <NurseLayout>
      <div className="mx-auto min-w-0 max-w-6xl space-y-5 [overflow-wrap:anywhere] [&_button]:min-h-11">
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div>
            <p className="text-sm text-foreground-muted">对已出院或住院中的患者按计划发起复评，跟踪采集进度并对比前后结果</p>
            <h1 className="mt-1 font-serif text-3xl font-medium">
              复评<span className="italic text-primary">管理</span>
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="info">
              {runtimeConfig.dataMode === 'api' ? 'API 已连接' : 'Mock 演示'}
            </Badge>
            <Badge variant={canManage ? 'success' : 'warning'}>
              {canManage ? '可发起与取消' : '只读'}
            </Badge>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>筛选</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block text-sm">
              <span className="text-foreground-muted">按患者姓名、来源任务号或批次号搜索</span>
              <span className="mt-1 flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
                <MagnifyingGlassIcon className="h-4 w-4 text-foreground-muted" />
                <input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="如：张小华 / T2026080001"
                  className="w-full bg-transparent text-sm focus:outline-none"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    className="text-xs text-foreground-muted hover:text-foreground"
                  >
                    清空
                  </button>
                )}
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setStateFilter('all')}
                className={`rounded-full px-3 py-1 text-sm ${stateFilter === 'all' ? 'bg-primary text-white' : 'bg-surface-secondary text-foreground-muted'}`}
              >
                全部（{counts.all ?? 0}）
              </button>
              {STATE_ORDER.map((state) => (
                <button
                  key={state}
                  type="button"
                  onClick={() => setStateFilter(state)}
                  className={`rounded-full px-3 py-1 text-sm ${stateFilter === state ? 'bg-primary text-white' : 'bg-surface-secondary text-foreground-muted'}`}
                >
                  {REASSESSMENT_STATE_LABELS[state]}（{counts[state] ?? 0}）
                </button>
              ))}
            </div>
            <p className="text-xs text-foreground-muted">
              共 {filtered.length} 个批次，按批次编号倒序。状态由服务端按采集进度推导，前端不改写。
            </p>
          </CardContent>
        </Card>

        {loading && <p className="py-8 text-center text-sm text-foreground-muted">正在加载复评批次…</p>}

        {!loading && error && (
          <Card>
            <CardContent className="space-y-3 py-8 text-center">
              <p className="text-sm text-red-700">加载失败：{error}</p>
              <Button onClick={() => void load()}>重试</Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && filtered.length === 0 && (
          <Card>
            <CardContent className="space-y-3 py-12 text-center">
              <ArrowPathIcon className="mx-auto h-10 w-10 text-primary" />
              <p className="text-sm text-foreground-muted">
                {batches.length === 0 ? '还没有复评批次。' : '当前筛选条件下没有批次。'}
              </p>
              <Button variant="outline" onClick={() => router.push('/nurse/tasks?status=completed')}>
                去任务列表发起复评
              </Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && filtered.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2">
            {filtered.map((batch) => {
              const total = batch.toolCount || batch.tools.length;
              const done = batch.completedCount;
              const ratio = total > 0 ? Math.round((done / total) * 100) : 0;
              return (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => router.push(`/nurse/reassessments/${batch.id}`)}
                  className="rounded-2xl border border-border bg-surface p-5 text-left transition hover:border-primary/40 hover:shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-lg font-medium">{batch.patientName}</p>
                      <p className="mt-1 text-xs text-foreground-muted">
                        来源任务 {batch.sourceTaskNo} · {formatDate(batch.scheduledDate)} 复评
                      </p>
                    </div>
                    <Badge variant={REASSESSMENT_STATE_VARIANTS[batch.state]} size="sm">
                      {REASSESSMENT_STATE_LABELS[batch.state]}
                    </Badge>
                  </div>

                  <div className="mt-4 space-y-1">
                    <div className="flex items-center justify-between text-xs text-foreground-muted">
                      <span>采集进度</span>
                      <span>{progressLabel(done, total)}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-secondary">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${ratio}%` }} />
                    </div>
                  </div>

                  <p className="mt-3 text-xs text-foreground-muted">{REASSESSMENT_STATE_HINTS[batch.state]}</p>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-foreground-muted">
                    <span className="font-mono">{shortBatchNo(batch.batchNo)}</span>
                    <span className="inline-flex items-center gap-1">
                      {batch.createdBy?.name ?? '—'} · {formatTime(batch.createdAt)}
                      <ArrowRightIcon className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </NurseLayout>
  );
}
