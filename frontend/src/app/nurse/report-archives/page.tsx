'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Badge } from '@/components/shared/Badge';
import { Button } from '@/components/shared/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/shared/Card';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { reportArchiveRepository } from '@/lib/repositories/reportArchiveRepository';
import { runtimeConfig } from '@/lib/runtime/config';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';
import {
  EXPORT_STATE_VARIANTS,
  REPORT_ARCHIVE_PAGE_SIZE,
  REPORT_ARCHIVE_PERMISSIONS,
  REPORT_ARCHIVE_STATE_OPTIONS,
  REPORT_STATE_LABELS,
  REPORT_STATE_VARIANTS,
  attemptLabel,
  canTriggerExport,
  exportDisabledReason,
  exportStateText,
  formatBytes,
  formatDateTime,
  hasMore as hasMoreRows,
  isSignedStale,
  nextCursor,
  shortHash,
  versionPairLabel,
} from '@/lib/reportArchiveForm';
import type { ExportJob, ReportArchiveItem } from '@/lib/types';
import {
  ArchiveBoxIcon,
  ArrowDownTrayIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DocumentArrowDownIcon,
  ArrowPathIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline';

const POLL_INTERVAL_MS = 2500;
const POLL_MAX_TIMES = 12;

export default function ReportArchivesPage() {
  const router = useRouter();
  const user = useUserStore((state) => state.user);
  const canExport = hasStaffPermission(user, REPORT_ARCHIVE_PERMISSIONS.export);

  const [items, setItems] = useState<ReportArchiveItem[]>([]);
  const [stateFilter, setStateFilter] = useState<'signed' | 'all'>('signed');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<number[]>([]);
  const [jobs, setJobs] = useState<Record<number, ExportJob>>({});
  const [jobLoading, setJobLoading] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState('');
  const pollTimers = useRef<Record<number, ReturnType<typeof globalThis.setTimeout>>>({});

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const rows = await reportArchiveRepository.list(
          { keyword, state: stateFilter, limit: REPORT_ARCHIVE_PAGE_SIZE },
          signal
        );
        setItems(rows);
      } catch (cause) {
        if (isRequestCancelled(cause)) return;
        setError(cause instanceof Error ? cause.message : '加载失败，请稍后重试');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [keyword, stateFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => {
      void load(controller.signal);
    }, 320);
    return () => {
      globalThis.clearTimeout(timer);
      abortRequest(controller);
    };
  }, [load]);

  useEffect(() => {
    const timers = pollTimers.current;
    return () => {
      Object.values(timers).forEach((timer) => globalThis.clearTimeout(timer));
    };
  }, []);

  const stats = useMemo(() => {
    const signed = items.filter((item) => item.signedRevisionId !== null);
    return {
      total: items.length,
      signed: signed.length,
      exported: items.filter((item) => item.export.state === 'succeeded').length,
      failed: items.filter((item) => item.export.state === 'failed').length,
    };
  }, [items]);

  const more = hasMoreRows(items, REPORT_ARCHIVE_PAGE_SIZE);

  const loadMore = async () => {
    const cursor = nextCursor(items, REPORT_ARCHIVE_PAGE_SIZE);
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setError('');
    try {
      const rows = await reportArchiveRepository.list({
        keyword,
        state: stateFilter,
        limit: REPORT_ARCHIVE_PAGE_SIZE,
        cursor,
      });
      setItems((prev) => [...prev, ...rows]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载更多失败，请稍后重试');
    } finally {
      setLoadingMore(false);
    }
  };

  const patchRowExport = (taskId: number, job: ExportJob) => {
    setItems((prev) =>
      prev.map((item) =>
        item.taskId === taskId
          ? {
              ...item,
              export: {
                jobId: job.id,
                state: job.state,
                errorCode: job.errorCode,
                canRetry: job.capabilities.canRetry,
              },
            }
          : item
      )
    );
  };

  const pollJob = (taskId: number, jobId: number, times = 0) => {
    const existing = pollTimers.current[taskId];
    if (existing) globalThis.clearTimeout(existing);
    pollTimers.current[taskId] = globalThis.setTimeout(async () => {
      try {
        const job = await reportArchiveRepository.getExportJob(jobId);
        setJobs((prev) => ({ ...prev, [taskId]: job }));
        patchRowExport(taskId, job);
        if ((job.state === 'pending' || job.state === 'running') && times + 1 < POLL_MAX_TIMES) {
          pollJob(taskId, jobId, times + 1);
        }
      } catch {
        // 轮询失败不覆盖已有结果，用户可手动刷新
      }
    }, POLL_INTERVAL_MS);
  };

  const toggleExpanded = async (item: ReportArchiveItem) => {
    const opened = expanded.includes(item.taskId);
    setExpanded((prev) =>
      opened ? prev.filter((id) => id !== item.taskId) : [...prev, item.taskId]
    );
    if (opened || item.signedRevisionId === null) return;
    if (jobs[item.taskId] || jobLoading[item.taskId]) return;
    setJobLoading((prev) => ({ ...prev, [item.taskId]: true }));
    try {
      const job = await reportArchiveRepository.latestExport(item.signedRevisionId);
      if (job) setJobs((prev) => ({ ...prev, [item.taskId]: job }));
    } catch {
      // 明细拉取失败时保持行内摘要
    } finally {
      setJobLoading((prev) => ({ ...prev, [item.taskId]: false }));
    }
  };

  const runExport = async (item: ReportArchiveItem) => {
    if (!item.signedRevisionId || busy[item.taskId]) return;
    setBusy((prev) => ({ ...prev, [item.taskId]: true }));
    setNotice('');
    try {
      const job = await reportArchiveRepository.createExport(item.signedRevisionId);
      setJobs((prev) => ({ ...prev, [item.taskId]: job }));
      patchRowExport(item.taskId, job);
      setExpanded((prev) => (prev.includes(item.taskId) ? prev : [...prev, item.taskId]));
      if (job.state === 'pending' || job.state === 'running') {
        pollJob(item.taskId, job.id);
        setNotice(`导出已提交（${job.jobNo}），正在生成…`);
      } else if (job.state === 'succeeded') {
        setNotice(`导出完成：${job.jobNo}`);
      } else {
        setNotice(`导出失败：${job.errorMessage ?? job.errorCode ?? '未知原因'}`);
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '导出失败，请稍后重试');
    } finally {
      setBusy((prev) => ({ ...prev, [item.taskId]: false }));
    }
  };

  const runRetry = async (item: ReportArchiveItem, jobId: number) => {
    if (busy[item.taskId]) return;
    setBusy((prev) => ({ ...prev, [item.taskId]: true }));
    setNotice('');
    try {
      const job = await reportArchiveRepository.retryExport(jobId);
      setJobs((prev) => ({ ...prev, [item.taskId]: job }));
      patchRowExport(item.taskId, job);
      if (job.state === 'pending' || job.state === 'running') {
        pollJob(item.taskId, job.id);
      }
      setNotice(
        job.state === 'succeeded'
          ? `重试成功：${job.jobNo}`
          : `重试失败：${job.errorMessage ?? job.errorCode ?? '未知原因'}`
      );
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '重试失败，请稍后重试');
    } finally {
      setBusy((prev) => ({ ...prev, [item.taskId]: false }));
    }
  };

  const refreshJob = async (taskId: number, jobId: number) => {
    setJobLoading((prev) => ({ ...prev, [taskId]: true }));
    try {
      const job = await reportArchiveRepository.getExportJob(jobId);
      setJobs((prev) => ({ ...prev, [taskId]: job }));
      patchRowExport(taskId, job);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '刷新导出状态失败');
    } finally {
      setJobLoading((prev) => ({ ...prev, [taskId]: false }));
    }
  };

  const runDownload = async (item: ReportArchiveItem, jobId: number) => {
    setNotice('');
    try {
      const { blob, filename } = await reportArchiveRepository.downloadExport(jobId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`已开始下载 ${filename}`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '下载失败，请稍后重试');
    }
  };

  if (!canExport) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-3xl py-16 text-center">
          <p className="text-lg font-medium">当前账号无权查看报告归档</p>
          <p className="mt-2 text-sm text-foreground-muted">
            需要 reports:export 权限，请联系管理员分配。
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
            <p className="text-sm text-foreground-muted">
              集中查看已签署的报告快照，生成并下载 PDF 归档副本
            </p>
            <h1 className="mt-1 font-serif text-3xl font-medium">
              报告<span className="italic text-primary">归档</span>
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="info">
              {runtimeConfig.dataMode === 'api' ? 'API 已连接' : 'Mock 演示'}
            </Badge>
            <Badge variant="success">可导出 PDF</Badge>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>筛选</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block text-sm">
              <span className="text-foreground-muted">按患者姓名、报告号或任务号搜索</span>
              <span className="mt-1 flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
                <MagnifyingGlassIcon className="h-4 w-4 text-foreground-muted" />
                <input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="如：张小华 / T2026080001-CGA"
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
              {REPORT_ARCHIVE_STATE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setStateFilter(option.value)}
                  title={option.hint}
                  className={`rounded-full px-3 py-1 text-sm ${
                    stateFilter === option.value
                      ? 'bg-primary text-white'
                      : 'bg-surface-secondary text-foreground-muted'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-foreground-muted">
              本页 {stats.total} 份 · 已签署 {stats.signed} 份 · 已生成 PDF {stats.exported} 份
              {stats.failed > 0 ? ` · 导出失败 ${stats.failed} 份` : ''}
              。列表按最新版本倒序，导出只针对已签快照。
            </p>
          </CardContent>
        </Card>

        {notice && (
          <div className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground">
            {notice}
          </div>
        )}

        {loading && <p className="py-8 text-center text-sm text-foreground-muted">正在加载归档报告…</p>}

        {!loading && error && (
          <Card>
            <CardContent className="space-y-3 py-8 text-center">
              <p className="text-sm text-red-700">加载失败：{error}</p>
              <Button onClick={() => void load()}>重试</Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && items.length === 0 && (
          <Card>
            <CardContent className="space-y-3 py-12 text-center">
              <ArchiveBoxIcon className="mx-auto h-10 w-10 text-primary" />
              <p className="text-sm text-foreground-muted">
                {stateFilter === 'signed'
                  ? '当前没有已签署的报告。切换到「含未签署」可查看草稿与待审核报告。'
                  : '当前筛选条件下没有报告归档。'}
              </p>
              {keyword && (
                <Button variant="outline" onClick={() => setKeyword('')}>
                  清除搜索条件
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {!loading && !error && items.length > 0 && (
          <div className="space-y-3">
            {items.map((item) => {
              const job = jobs[item.taskId];
              const disabledReason = exportDisabledReason(item);
              const isOpen = expanded.includes(item.taskId);
              const exporting = busy[item.taskId] === true;
              const stale = isSignedStale(item);
              return (
                <div
                  key={item.reportNo}
                  className="rounded-2xl border border-border bg-surface p-5"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-lg font-medium">{item.patientName}</p>
                        <Badge variant={REPORT_STATE_VARIANTS[item.latestState]} size="sm">
                          最新 {REPORT_STATE_LABELS[item.latestState]}
                        </Badge>
                        {item.signedRevisionId !== null && (
                          <Badge variant="success" size="sm">
                            已签署
                          </Badge>
                        )}
                        {stale && (
                          <Badge variant="warning" size="sm">
                            签署快照非最新
                          </Badge>
                        )}
                      </div>
                      <p className="font-mono text-xs text-foreground-muted">
                        {item.reportNo} · 任务 {item.taskNo}
                      </p>
                      <p className="text-sm">
                        版本 <span className="font-medium">{versionPairLabel(item)}</span>
                        {item.signedAt ? (
                          <span className="ml-2 text-xs text-foreground-muted">
                            签署于 {formatDateTime(item.signedAt)}
                          </span>
                        ) : (
                          <span className="ml-2 text-xs text-foreground-muted">
                            尚未签署，签署后可导出 PDF
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-foreground-muted">
                        最近更新 {formatDateTime(item.updatedAt)}
                      </p>
                    </div>

                    <div className="flex flex-col items-start gap-2 lg:items-end">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-foreground-muted">导出</span>
                        <Badge variant={EXPORT_STATE_VARIANTS[item.export.state]} size="sm">
                          {exportStateText(item.export)}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {item.export.state === 'succeeded' && item.export.jobId !== null ? (
                          <Button
                            size="sm"
                            onClick={() => void runDownload(item, item.export.jobId as number)}
                          >
                            <ArrowDownTrayIcon className="mr-1 h-4 w-4" />
                            下载 PDF
                          </Button>
                        ) : item.export.state === 'failed' &&
                          item.export.jobId !== null &&
                          item.export.canRetry ? (
                          <Button
                            size="sm"
                            disabled={exporting}
                            onClick={() => void runRetry(item, item.export.jobId as number)}
                          >
                            <ArrowPathIcon className="mr-1 h-4 w-4" />
                            {exporting ? '重试中…' : '重试导出'}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            disabled={!canTriggerExport(item) || disabledReason !== null || exporting}
                            title={disabledReason ?? '基于已签版本生成 PDF'}
                            onClick={() => void runExport(item)}
                          >
                            <DocumentArrowDownIcon className="mr-1 h-4 w-4" />
                            {exporting ? '导出中…' : '导出 PDF'}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void toggleExpanded(item)}
                        >
                          {isOpen ? (
                            <ChevronUpIcon className="mr-1 h-4 w-4" />
                          ) : (
                            <ChevronDownIcon className="mr-1 h-4 w-4" />
                          )}
                          导出明细
                        </Button>
                        {item.capabilities.canViewHistory && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              router.push(`/nurse/tasks/${item.taskId}/report/versions`)
                            }
                          >
                            版本记录
                          </Button>
                        )}
                      </div>
                      {disabledReason && item.export.state !== 'failed' && (
                        <p className="text-xs text-foreground-muted">{disabledReason}</p>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-4 rounded-xl border border-border bg-surface-secondary/60 p-4">
                      {item.signedRevisionId === null ? (
                        <p className="text-sm text-foreground-muted">
                          该报告还没有签署版本，无法生成 PDF 归档。
                        </p>
                      ) : jobLoading[item.taskId] && !job ? (
                        <p className="text-sm text-foreground-muted">正在读取导出任务…</p>
                      ) : !job ? (
                        <p className="text-sm text-foreground-muted">
                          尚无导出任务。点击「导出 PDF」基于已签 v{item.signedVersionNo} 生成。
                        </p>
                      ) : (
                        <div className="space-y-3">
                          <div className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
                            <p>
                              <span className="text-foreground-muted">任务号：</span>
                              <span className="font-mono text-xs">{job.jobNo}</span>
                            </p>
                            <p>
                              <span className="text-foreground-muted">状态：</span>
                              <Badge variant={EXPORT_STATE_VARIANTS[job.state]} size="sm">
                                {exportStateText({ state: job.state, errorCode: job.errorCode })}
                              </Badge>
                            </p>
                            <p>
                              <span className="text-foreground-muted">尝试：</span>
                              {attemptLabel(job)}
                            </p>
                            <p>
                              <span className="text-foreground-muted">创建：</span>
                              {formatDateTime(job.createdAt)}
                            </p>
                            <p>
                              <span className="text-foreground-muted">完成：</span>
                              {formatDateTime(job.finishedAt)}
                            </p>
                            {job.file && (
                              <>
                                <p>
                                  <span className="text-foreground-muted">文件：</span>
                                  {job.file.originalName}
                                </p>
                                <p>
                                  <span className="text-foreground-muted">大小：</span>
                                  {formatBytes(job.file.byteSize)}
                                </p>
                                <p className="md:col-span-2">
                                  <span className="text-foreground-muted">SHA-256：</span>
                                  <span className="font-mono text-xs">
                                    {shortHash(job.file.sha256)}…
                                  </span>
                                </p>
                              </>
                            )}
                          </div>
                          {job.errorMessage && (
                            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                              {job.errorCode} · {job.errorMessage}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={jobLoading[item.taskId] === true}
                              onClick={() => void refreshJob(item.taskId, job.id)}
                            >
                              刷新状态
                            </Button>
                            {job.capabilities.canDownload && (
                              <Button size="sm" onClick={() => void runDownload(item, job.id)}>
                                下载 PDF
                              </Button>
                            )}
                            {job.capabilities.canRetry && (
                              <Button
                                size="sm"
                                disabled={busy[item.taskId] === true}
                                onClick={() => void runRetry(item, job.id)}
                              >
                                重试
                              </Button>
                            )}
                            {!job.capabilities.canDownload && !job.capabilities.canRetry && (
                              <span className="text-xs text-foreground-muted">
                                重试次数已用尽（{attemptLabel(job)}），请联系管理员检查服务端导出配置。
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="flex flex-col items-center gap-2 pt-2">
              {more ? (
                <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
                  {loadingMore ? '加载中…' : '加载更多'}
                </Button>
              ) : (
                <p className="text-xs text-foreground-muted">已到底部（每页 {REPORT_ARCHIVE_PAGE_SIZE} 份）</p>
              )}
            </div>
          </div>
        )}
      </div>
    </NurseLayout>
  );
}
