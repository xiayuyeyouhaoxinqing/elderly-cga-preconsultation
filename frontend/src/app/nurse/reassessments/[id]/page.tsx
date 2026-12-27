'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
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
  REASSESSMENT_TOOL_STATE_LABELS,
  progressLabel,
  resultKind,
  resultRiskLevel,
  resultScore,
} from '@/lib/reassessmentForm';
import type { HistoricalResult, ReassessmentBatch } from '@/lib/types';
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  ChartBarIcon,
  ClipboardDocumentCheckIcon,
} from '@heroicons/react/24/outline';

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

function describeResult(result: HistoricalResult | null, emptyLabel: string) {
  if (!result) return emptyLabel;
  const score = resultScore(result);
  const risk = resultRiskLevel(result);
  const kind = resultKind(result);
  const scoreText = score === null ? '未计分' : `${score} 分`;
  const riskText = risk ?? '未记录等级';
  return `${scoreText} · ${riskText}${kind === 'score' ? '' : '（非计分型）'}`;
}

export default function ReassessmentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const batchId = Number(params?.id);
  const user = useUserStore((state) => state.user);
  const canRead = hasStaffPermission(user, REASSESSMENT_PERMISSIONS.read);
  const canManage = hasStaffPermission(user, REASSESSMENT_PERMISSIONS.manage);

  const [batch, setBatch] = useState<ReassessmentBatch | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!Number.isFinite(batchId) || batchId <= 0) {
        setError('批次编号无效');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const detail = await careRepository.getReassessment(batchId, signal);
        setBatch(detail);
      } catch (cause) {
        if (isRequestCancelled(cause)) return;
        setError(cause instanceof Error ? cause.message : '加载失败，请稍后重试');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [batchId]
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

  const cancel = async () => {
    if (!batch || busy) return;
    const confirmed = globalThis.confirm(
      '取消后本批次不再采集，已采集的结果保留。确定取消这个复评批次吗？'
    );
    if (!confirmed) return;
    setBusy(true);
    setNotice('');
    try {
      const updated = await careRepository.cancelReassessment(batch.id);
      setBatch(updated);
      setNotice('批次已取消');
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '取消失败，请稍后重试');
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (!canRead) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-3xl py-16 text-center">
          <p className="text-lg font-medium">当前账号无权查看复评</p>
          <p className="mt-2 text-sm text-foreground-muted">需要 reassessments:read 权限。</p>
        </div>
      </NurseLayout>
    );
  }

  return (
    <NurseLayout>
      <div className="mx-auto min-w-0 max-w-5xl space-y-5 [overflow-wrap:anywhere] [&_button]:min-h-11">
        <button
          onClick={() => router.push('/nurse/reassessments')}
          className="inline-flex items-center gap-2 text-sm text-foreground-muted hover:text-foreground"
        >
          <ArrowLeftIcon className="h-4 w-4" /> 返回复评列表
        </button>

        {loading && <p className="py-8 text-center text-sm text-foreground-muted">正在加载批次…</p>}

        {!loading && error && (
          <Card>
            <CardContent className="space-y-3 py-10 text-center">
              <p className="text-sm text-red-700">{error}</p>
              <Button onClick={() => void load()}>重试</Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && batch && (
          <>
            <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
              <div>
                <p className="text-sm text-foreground-muted">
                  {batch.patientName} · 来源任务 {batch.sourceTaskNo}
                </p>
                <h1 className="mt-1 font-serif text-3xl font-medium">
                  复评<span className="italic text-primary">批次</span>
                </h1>
                <p className="mt-2 font-mono text-xs text-foreground-muted">{batch.batchNo}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info">
                  {runtimeConfig.dataMode === 'api' ? 'API 已连接' : 'Mock 演示'}
                </Badge>
                <Badge variant={REASSESSMENT_STATE_VARIANTS[batch.state]}>
                  {REASSESSMENT_STATE_LABELS[batch.state]}
                </Badge>
              </div>
            </div>

            {notice && (
              <p className="rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm">
                {notice}
              </p>
            )}

            <Card>
              <CardContent className="flex flex-col gap-4 py-5 md:flex-row md:items-center md:justify-between">
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-foreground-muted">采集进度</span>
                    <span>
                      {progressLabel(batch.completedCount, batch.toolCount || batch.tools.length)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-secondary">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${batch.toolCount > 0 ? Math.round((batch.completedCount / batch.toolCount) * 100) : 0}%`,
                      }}
                    />
                  </div>
                  <p className="text-xs text-foreground-muted">{REASSESSMENT_STATE_HINTS[batch.state]}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() => router.push(`/nurse/reassessments/${batch.id}/comparison`)}
                  >
                    <ChartBarIcon className="mr-1 h-4 w-4" />
                    查看对比
                  </Button>
                  {canManage && batch.capabilities.canCollect && (
                    <Button
                      onClick={() => router.push(`/nurse/tasks/${batch.collectionTaskId}`)}
                    >
                      <ClipboardDocumentCheckIcon className="mr-1 h-4 w-4" />
                      去采集
                    </Button>
                  )}
                  {canManage && batch.capabilities.canCancel && (
                    <Button variant="outline" onClick={() => void cancel()} disabled={busy}>
                      {busy ? '取消中…' : '取消批次'}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>批次信息</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">预约日期</span>
                    <span>{formatDate(batch.scheduledDate)}</span>
                  </p>
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">关联计划版本</span>
                    <span>
                      {batch.sourcePlanVersionId
                        ? `计划版本 #${batch.sourcePlanVersionId}`
                        : '未关联干预计划'}
                    </span>
                  </p>
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">来源任务</span>
                    <button
                      type="button"
                      onClick={() => router.push(`/nurse/tasks/${batch.sourceTaskId}`)}
                      className="text-primary hover:underline"
                    >
                      {batch.sourceTaskNo}
                    </button>
                  </p>
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">创建</span>
                    <span>
                      {batch.createdBy?.name ?? '—'} · {formatTime(batch.createdAt)}
                    </span>
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>采集任务</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">子任务 id</span>
                    <span className="font-mono">{batch.collectionTaskId}</span>
                  </p>
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">工具数</span>
                    <span>{batch.toolCount}</span>
                  </p>
                  <p className="flex justify-between gap-3">
                    <span className="text-foreground-muted">已采集</span>
                    <span>{batch.completedCount}</span>
                  </p>
                  <p className="text-xs text-foreground-muted">
                    采集在子任务里完成；本页只读进度，不改写结果。
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>工具与结果</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {batch.tools.length === 0 && (
                  <p className="py-6 text-center text-sm text-foreground-muted">本批次没有工具。</p>
                )}
                {batch.tools.map((tool) => (
                  <div
                    key={tool.toolCode}
                    className="rounded-xl border border-border bg-surface p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{tool.toolName}</p>
                        <p className="mt-0.5 font-mono text-xs text-foreground-muted">
                          {tool.toolCode}
                        </p>
                      </div>
                      <Badge variant={tool.state === 'collected' ? 'success' : 'default'} size="sm">
                        {REASSESSMENT_TOOL_STATE_LABELS[tool.state] ?? tool.state}
                      </Badge>
                    </div>
                    <div className="mt-3 grid gap-2 text-sm md:grid-cols-2">
                      <p>
                        <span className="text-foreground-muted">前次：</span>
                        {describeResult(tool.previousResult, '无历史结果')}
                        {tool.previousResult && (
                          <span className="ml-1 text-xs text-foreground-muted">
                            （{formatDate(tool.previousResult.assessedAt)}）
                          </span>
                        )}
                      </p>
                      <p>
                        <span className="text-foreground-muted">本次：</span>
                        {describeResult(tool.currentResult, '未采集')}
                        {tool.currentResult && (
                          <span className="ml-1 text-xs text-foreground-muted">
                            （{formatDate(tool.currentResult.assessedAt)}）
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <p className="flex items-center gap-2 text-xs text-foreground-muted">
              <ArrowPathIcon className="h-4 w-4" />
              批次状态由服务端按子任务状态与采集进度推导；前端不推断 in_progress 的触发条件。
            </p>
          </>
        )}
      </div>
    </NurseLayout>
  );
}
