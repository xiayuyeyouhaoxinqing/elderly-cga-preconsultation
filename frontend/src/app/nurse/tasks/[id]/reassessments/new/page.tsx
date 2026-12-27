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
import { getTaskById } from '@/lib/mock/data';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';
import {
  REASSESSMENT_PERMISSIONS,
  REASSESSMENT_STATE_LABELS,
  REASSESSMENT_STATE_VARIANTS,
  reassessmentDateError,
  toggleToolCode,
  validateReassessmentCreate,
  type ReassessmentCreateErrors,
} from '@/lib/reassessmentForm';
import type { CareTask, ReassessmentBatch, ReassessmentOptions } from '@/lib/types';
import {
  ArrowLeftIcon,
  CalendarDaysIcon,
  CheckCircleIcon,
} from '@heroicons/react/24/outline';

const inputClass =
  'mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';

function pad(value: number) {
  return `${value}`.padStart(2, '0');
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export default function NewReassessmentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const taskId = params?.id ? String(params.id) : '';
  const user = useUserStore((state) => state.user);
  const canManage = hasStaffPermission(user, REASSESSMENT_PERMISSIONS.manage);

  const [task, setTask] = useState<CareTask | null>(
    runtimeConfig.dataMode === 'mock' ? getTaskById(taskId) ?? null : null
  );
  const [options, setOptions] = useState<ReassessmentOptions | null>(null);
  const [history, setHistory] = useState<ReassessmentBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');
  const [toolCodes, setToolCodes] = useState<string[]>([]);
  const [errors, setErrors] = useState<ReassessmentCreateErrors>({});
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!taskId) {
        setError('任务编号缺失');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const [data, batches] = await Promise.all([
          careRepository.listReassessmentOptions(taskId, signal),
          careRepository.listReassessments(undefined, signal),
        ]);
        setOptions(data);
        setHistory(batches.filter((batch) => batch.sourceTaskId === Number(taskId)));
        const defaultDate =
          data.suggestedDate && data.suggestedDate >= data.scheduledDateMin
            ? data.suggestedDate
            : data.scheduledDateMin;
        setScheduledDate((current) => current || defaultDate);
        setToolCodes((current) =>
          current.length > 0
            ? current
            : data.tools.filter((tool) => tool.hasHistory).map((tool) => tool.toolCode)
        );
        if (runtimeConfig.dataMode === 'api') {
          const detail = await careRepository.getTask(taskId, signal);
          setTask(detail);
        }
      } catch (cause) {
        if (isRequestCancelled(cause)) return;
        setError(cause instanceof Error ? cause.message : '加载失败，请稍后重试');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [taskId]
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

  const dateError = options ? reassessmentDateError(scheduledDate, options.scheduledDateMin) : null;

  const submit = async () => {
    if (!options || submitting || !canManage) return;
    const checked = validateReassessmentCreate(
      {
        sourceTaskId: options.sourceTaskId || Number(taskId),
        sourcePlanVersionId: options.sourcePlanVersionId,
        scheduledDate,
        toolCodes,
      },
      options.scheduledDateMin
    );
    setErrors(checked);
    if (checked.date || checked.tools) return;
    setSubmitting(true);
    setNotice('');
    try {
      const batch = await careRepository.createReassessment({
        sourceTaskId: options.sourceTaskId || Number(taskId),
        sourcePlanVersionId: options.sourcePlanVersionId,
        scheduledDate,
        toolCodes,
      });
      router.push(`/nurse/reassessments/${batch.id}`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '创建失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  if (!canManage) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-3xl py-16 text-center">
          <p className="text-lg font-medium">当前账号无权发起复评</p>
          <p className="mt-2 text-sm text-foreground-muted">需要 reassessments:manage 权限。</p>
        </div>
      </NurseLayout>
    );
  }

  return (
    <NurseLayout>
      <div className="mx-auto min-w-0 max-w-4xl space-y-5 [overflow-wrap:anywhere] [&_button]:min-h-11">
        <button
          onClick={() => router.push(`/nurse/tasks/${taskId}`)}
          className="inline-flex items-center gap-2 text-sm text-foreground-muted hover:text-foreground"
        >
          <ArrowLeftIcon className="h-4 w-4" /> 返回任务详情
        </button>

        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div>
            <p className="text-sm text-foreground-muted">
              {task ? `${task.patientName} · ${task.bedNo} · ${task.taskNo}` : `任务 ${taskId}`}
            </p>
            <h1 className="mt-1 font-serif text-3xl font-medium">
              复评<span className="italic text-primary">预约</span>
            </h1>
            <p className="mt-2 text-sm text-foreground-muted">
              选择日期与工具后生成复评批次；工具范围由服务端按原任务绑定情况给出，不可手填。
            </p>
          </div>
          <Badge variant="info">
            {runtimeConfig.dataMode === 'api' ? 'API 已连接' : 'Mock 演示'}
          </Badge>
        </div>

        {loading && <p className="py-8 text-center text-sm text-foreground-muted">正在加载可预约范围…</p>}

        {!loading && error && (
          <Card>
            <CardContent className="space-y-3 py-10 text-center">
              <p className="text-sm text-red-700">{error}</p>
              <Button onClick={() => void load()}>重试</Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && options && (
          <>
            {notice && (
              <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {notice}
              </p>
            )}

            <Card>
              <CardHeader>
                <CardTitle>排期</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <label className="block text-sm">
                  <span className="text-foreground-muted">复评日期</span>
                  <input
                    type="date"
                    value={scheduledDate}
                    min={options.scheduledDateMin}
                    onChange={(event) => setScheduledDate(event.target.value)}
                    className={inputClass}
                  />
                </label>
                <p className="text-xs text-foreground-muted">
                  最早 {formatDate(options.scheduledDateMin)}
                  {options.suggestedDate && ` · 建议 ${formatDate(options.suggestedDate)}（取自当前已确认干预计划）`}
                </p>
                {dateError && <p className="text-xs text-red-700">{dateError}</p>}
                <p className="flex items-center gap-2 text-xs text-foreground-muted">
                  <CalendarDaysIcon className="h-4 w-4" />
                  {options.sourcePlanVersionId
                    ? `关联干预计划版本 #${options.sourcePlanVersionId}`
                    : '当前任务没有已确认的干预计划，本批次将不关联计划版本'}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>复评工具</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-foreground-muted">
                  只列出原任务中唯一绑定的标准工具；标「无历史结果」的工具首次采集，对比页不会有前次数据。
                </p>
                {options.tools.length === 0 && (
                  <p className="py-6 text-center text-sm text-foreground-muted">
                    该任务没有可复评的标准工具。
                  </p>
                )}
                <div className="grid gap-2 md:grid-cols-2">
                  {options.tools.map((tool) => {
                    const selected = toolCodes.includes(tool.toolCode);
                    return (
                      <button
                        key={tool.toolCode}
                        type="button"
                        onClick={() => setToolCodes((current) => toggleToolCode(current, tool.toolCode))}
                        className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                          selected
                            ? 'border-primary/50 bg-primary-tint'
                            : 'border-border bg-surface hover:border-primary/30'
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                            selected ? 'border-primary bg-primary text-white' : 'border-border'
                          }`}
                        >
                          {selected && <CheckCircleIcon className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{tool.toolName}</span>
                          <span className="mt-0.5 block font-mono text-xs text-foreground-muted">
                            {tool.toolCode} · {tool.scaleVersionCode ?? '未记录版本'}
                          </span>
                          <span className="mt-1 block text-xs text-foreground-muted">
                            {tool.hasHistory ? '有历史结果，可对比' : '无历史结果，首次采集'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                {errors.tools && <p className="text-xs text-red-700">{errors.tools}</p>}
                {errors.date && <p className="text-xs text-red-700">{errors.date}</p>}
              </CardContent>
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-foreground-muted">
                已选 {toolCodes.length} / {options.tools.length} 个工具
              </p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => router.push(`/nurse/tasks/${taskId}`)}>
                  取消
                </Button>
                <Button onClick={() => void submit()} disabled={submitting}>
                  {submitting ? '创建中…' : '创建复评批次'}
                </Button>
              </div>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>本任务的历史批次</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {history.length === 0 && (
                  <p className="py-4 text-center text-sm text-foreground-muted">还没有复评批次。</p>
                )}
                {history.map((batch) => (
                  <button
                    key={batch.id}
                    type="button"
                    onClick={() => router.push(`/nurse/reassessments/${batch.id}`)}
                    className="flex w-full items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-left text-sm hover:border-primary/40"
                  >
                    <span>
                      {formatDate(batch.scheduledDate)} · {batch.batchNo.slice(0, 12)}…
                    </span>
                    <Badge variant={REASSESSMENT_STATE_VARIANTS[batch.state]} size="sm">
                      {REASSESSMENT_STATE_LABELS[batch.state]}
                    </Badge>
                  </button>
                ))}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </NurseLayout>
  );
}
