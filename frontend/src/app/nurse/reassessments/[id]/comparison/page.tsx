'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Badge } from '@/components/shared/Badge';
import { Button } from '@/components/shared/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/shared/Card';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { careRepository } from '@/lib/repositories';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';
import {
  REASSESSMENT_PERMISSIONS,
  levelChangeLabel,
  missingFieldsLabel,
  resultRiskLevel,
  resultScore,
  scoreChangeLabel,
  versionDiffLabel,
} from '@/lib/reassessmentForm';
import type { HistoricalResult, ReassessmentBatch, ReassessmentComparison } from '@/lib/types';
import { ArrowLeftIcon, ArrowsRightLeftIcon } from '@heroicons/react/24/outline';

function pad(value: number) {
  return `${value}`.padStart(2, '0');
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function ResultCard({ title, result, emptyLabel }: { title: string; result: HistoricalResult | null; emptyLabel: string }) {
  const score = resultScore(result);
  const risk = resultRiskLevel(result);
  return (
    <div className="rounded-xl border border-border bg-surface-secondary/40 p-4">
      <p className="text-xs font-medium text-foreground-muted">{title}</p>
      {!result ? (
        <p className="mt-2 text-sm text-foreground-muted">{emptyLabel}</p>
      ) : (
        <div className="mt-2 space-y-1">
          <p className="font-serif text-2xl">
            {score === null ? '未计分' : `${score}`}
            {score !== null && <span className="ml-1 text-sm text-foreground-muted">分</span>}
          </p>
          <p className="text-sm">
            <span className="text-foreground-muted">风险等级：</span>
            {risk ?? '未记录'}
          </p>
          <p className="text-xs text-foreground-muted">
            {formatDate(result.assessedAt)} · 版本 {result.scaleVersionCode ?? '未记录'}
          </p>
        </div>
      )}
    </div>
  );
}

export default function ReassessmentComparisonPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const batchId = Number(params?.id);
  const user = useUserStore((state) => state.user);
  const canRead = hasStaffPermission(user, REASSESSMENT_PERMISSIONS.read);

  const [batch, setBatch] = useState<ReassessmentBatch | null>(null);
  const [comparison, setComparison] = useState<ReassessmentComparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
        const [detail, data] = await Promise.all([
          careRepository.getReassessment(batchId, signal),
          careRepository.getReassessmentComparison(batchId, signal),
        ]);
        setBatch(detail);
        setComparison(data);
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
          onClick={() => router.push(`/nurse/reassessments/${batchId}`)}
          className="inline-flex items-center gap-2 text-sm text-foreground-muted hover:text-foreground"
        >
          <ArrowLeftIcon className="h-4 w-4" /> 返回批次详情
        </button>

        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div>
            <p className="text-sm text-foreground-muted">
              {batch ? `${batch.patientName} · 来源任务 ${batch.sourceTaskNo}` : '复评结果对比'}
            </p>
            <h1 className="mt-1 font-serif text-3xl font-medium">
              前后<span className="italic text-primary">对比</span>
            </h1>
            <p className="mt-2 text-sm text-foreground-muted">
              分数变化、等级变化与版本差异均由服务端计算；「—」表示不可比，「无变化」表示数值相同。
            </p>
          </div>
          <Badge variant="info">只读</Badge>
        </div>

        {loading && <p className="py-8 text-center text-sm text-foreground-muted">正在加载对比结果…</p>}

        {!loading && error && (
          <Card>
            <CardContent className="space-y-3 py-10 text-center">
              <p className="text-sm text-red-700">{error}</p>
              <Button onClick={() => void load()}>重试</Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && comparison && comparison.items.length === 0 && (
          <Card>
            <CardContent className="py-12 text-center text-sm text-foreground-muted">
              本批次没有可对比的工具。
            </CardContent>
          </Card>
        )}

        {!loading && !error && comparison && comparison.items.length > 0 && (
          <div className="space-y-4">
            {comparison.items.map((item) => {
              const missing = missingFieldsLabel(item.missingFields);
              const versionChanged = item.versionDiff !== null;
              return (
                <Card key={item.toolCode}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>{item.toolName}</CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-foreground-muted">{item.toolCode}</span>
                        <Badge variant={versionChanged ? 'warning' : 'default'} size="sm">
                          {versionChanged ? '量表版本已变化' : '量表版本未变'}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid gap-3 md:grid-cols-2">
                      <ResultCard title="前次结果" result={item.previous} emptyLabel="无历史结果" />
                      <ResultCard title="本次结果" result={item.current} emptyLabel="未采集" />
                    </div>

                    <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 text-sm md:grid-cols-3">
                      <div>
                        <p className="text-xs text-foreground-muted">分数变化</p>
                        <p className="mt-1 font-serif text-xl">{scoreChangeLabel(item.scoreChange)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-foreground-muted">等级变化</p>
                        <p className="mt-1">{levelChangeLabel(item.levelChange)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-foreground-muted">版本差异</p>
                        <p className="mt-1">{versionDiffLabel(item.versionDiff)}</p>
                      </div>
                    </div>

                    {missing && (
                      <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                        <ArrowsRightLeftIcon className="mt-0.5 h-4 w-4 shrink-0" />
                        {missing}
                      </p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </NurseLayout>
  );
}
