'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import NurseLayout from '@/components/layout/NurseLayout';
import { ReportContent } from '@/components/ReportContent';
import { reportVersionRepository as repository, type ReportPdfJob, type ReportVersion, type ReportVersionSummary } from '@/lib/repositories/reportVersionRepository';
import { runtimeConfig } from '@/lib/runtime/config';
import { useUserStore } from '@/lib/stores/useUserStore';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { filterReportVersions, type ReportStatusFilter } from '@/lib/reportStatusFilter';
import { reportSortOptions, sortReportVersions, type ReportSortOrder } from '@/lib/reportListSort';
import { isPdfPending, watchReportPdf } from '@/lib/reportPdfPolling';
import { abortRequest } from '@/lib/api/httpClient';

const states = { draft: '草稿', pending_review: '待审核', returned: '已退回', signed: '已签署' };
const actionClass = 'inline-flex min-h-11 items-center rounded-xl border border-primary px-4 py-2 text-sm font-medium text-primary hover:bg-primary-tint disabled:opacity-50';
const fieldClass = 'mt-2 min-h-11 w-full rounded-xl border border-border bg-white p-3';
type Reviewer = Awaited<ReturnType<typeof repository.reviewers>>[number];

function PdfActions({ revisionId }: { revisionId: string }) {
  const [job, setJob] = useState<ReportPdfJob | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void watchReportPdf(() => repository.latestPdf(revisionId, controller.signal), next => {
      setJob(next);
      setChecking(false);
    }, controller.signal).then(result => {
      if (!controller.signal.aborted && result === 'waiting') setError('PDF仍在生成，可刷新状态或稍后再查看。');
    }).catch(err => {
      if (!controller.signal.aborted) {
        setChecking(false);
        setError(err instanceof Error ? err.message : '状态查询失败，请刷新状态。');
      }
    });
    return () => abortRequest(controller);
  }, [revisionId, refresh]);

  async function generate() {
    setBusy(true);
    setError('');
    try {
      const next = job?.capabilities?.can_retry ? await repository.retryPdf(job.id) : await repository.createPdf(revisionId);
      setJob(next);
      if (isPdfPending(next)) {
        setChecking(true);
        setRefresh(value => value + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF 导出未完成');
    } finally {
      setBusy(false);
    }
  }

  return <>
    {job?.capabilities?.can_download
      ? <a href={repository.pdfUrl(job.id)} className={actionClass}>下载归档 PDF</a>
      : <button type="button" className={actionClass} onClick={() => void generate()}
          disabled={busy || checking || isPdfPending(job) || (job?.state === 'failed' && !job.capabilities.can_retry)}>
          {busy || isPdfPending(job) ? '正在生成 PDF' : job?.state === 'failed' ? '重试 PDF 导出' : '生成归档 PDF'}
        </button>}
    <button type="button" className={actionClass} disabled={busy || checking} onClick={() => {
      setChecking(true);
      setError('');
      setRefresh(value => value + 1);
    }}>
      刷新 PDF 状态
    </button>
    {(error || job?.error_message || isPdfPending(job)) && <p role="status"
      className={`text-sm ${error || job?.error_message ? 'text-red-800' : 'text-foreground-muted'}`}>
      {error || job?.error_message || 'PDF正在生成，完成后将自动显示下载入口。'}
    </p>}
  </>;
}

export default function ReportVersionWorkspace({ taskId }: { taskId?: string }) {
  const user = useUserStore(state => state.user);
  const [rows, setRows] = useState<ReportVersionSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState<ReportStatusFilter>('all');
  const [sortOrder, setSortOrder] = useState<ReportSortOrder>('server');
  const [reviewers, setReviewers] = useState<Reviewer[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [selected, setSelected] = useState<ReportVersion | null>(null);
  const [doctorId, setDoctorId] = useState('');
  const [reason, setReason] = useState('');
  const [limitations, setLimitations] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const api = runtimeConfig.dataMode === 'api';
  const allowed = taskId ? hasStaffPermission(user, 'care:access') : hasStaffPermission(user, 'reports:sign');

  useEffect(() => {
    if (!api || !allowed) return;
    const controller = new AbortController();
    void repository.list(taskId, controller.signal).then(values => {
      setRows(values); setLoaded(true);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    if (taskId) {
      void repository.reviewers(controller.signal).then(setReviewers).catch(err => {
        if (!controller.signal.aborted) setError(err.message);
      });
    }
    return () => controller.abort();
  }, [api, allowed, taskId, refresh]);

  useEffect(() => {
    if (!api || !allowed || !selectedId) return;
    const controller = new AbortController();
    void repository.get(selectedId, controller.signal).then(setSelected).catch(err => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [api, allowed, selectedId, refresh]);

  function choose(id: string) {
    if (id === selectedId) return;
    setSelectedId(id); setSelected(null); setNote(''); setConfirmed(false); setError('');
  }

  async function update(operation: () => Promise<ReportVersion>, success: string) {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await operation();
      setSelected(result); setSelectedId(result.id); setRefresh(value => value + 1);
      setNote(''); setConfirmed(false); setReason(''); setMessage(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally { setBusy(false); }
  }

  const latest = rows[0];
  // 任务版本历史保持服务端顺序；医生审核列表先按状态筛选，再按所选方式稳定排序
  const visibleRows = taskId
    ? rows
    : sortReportVersions(filterReportVersions(rows, statusFilter), sortOrder);
  const canSend = taskId && selected?.id === latest?.id && selected?.state === 'draft';
  const canDecide = !taskId && selected?.state === 'pending_review' && selected.reviewerStaffId === user?.id;
  return <NurseLayout wide>
    <div className="assessment-report mx-auto max-w-5xl">
      <header className="report-no-print mb-5">
        {taskId && <Link className="text-sm text-primary underline" href={`/nurse/tasks/${taskId}/report`}>返回报告预览</Link>}
        <h1 className="mt-2 text-3xl font-semibold">{taskId ? '综合评估报告版本' : '医生报告审核'}</h1>
        <p className="mt-2 text-foreground-muted">{taskId ? '保存评估快照，选定审核医生后送审。' : '核对分派给您的报告，填写审核意见后退回或签署。'}</p>
      </header>
      {!api ? <p>连接 API 环境后可生成和审核报告版本。</p> : !allowed ? <p role="alert">当前身份无权访问。</p> : <>
        <section className="report-no-print mb-4 space-y-4 rounded-2xl border border-border bg-white p-5">
          {error && <p role="alert" className="text-red-800">{error} <button className="text-primary underline" onClick={() => { setError(''); setRefresh(n => n + 1); }}>刷新</button></p>}
          {message && <p role="status" className="text-primary">{message}</p>}
          {taskId && latest?.state !== 'pending_review' && <div className="rounded-xl border border-border p-4">
            <h2 className="font-semibold">{latest ? '保存修订版本' : '保存报告草稿'}</h2>
            {latest && <label className="mt-3 block">修订原因（必填）
              <input className={fieldClass} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} />
            </label>}
            <label className="mt-3 block">数据限制
              <textarea className={fieldClass} maxLength={4000} value={limitations} onChange={e => setLimitations(e.target.value)}
                disabled={busy} placeholder="记录未采集、尚未核验或存在冲突的内容" />
            </label>
            <button className={`${actionClass} mt-3`} disabled={busy || !loaded || (!!latest && !reason.trim())}
              onClick={() => void update(() => repository.save(taskId, latest?.id, limitations, reason), '报告快照已保存。')}>保存报告草稿</button>
          </div>}
          <h2 className="font-semibold">{taskId ? '历史版本' : '已分派报告'}</h2>
          {!taskId && <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="report-status">报告状态</label>
            <select id="report-status" className="min-h-11 rounded-xl border border-border bg-white px-3"
              value={statusFilter} disabled={busy} onChange={event => setStatusFilter(event.target.value as ReportStatusFilter)}>
              <option value="all">全部</option><option value="pending_review">待审核</option>
              <option value="returned">已退回</option><option value="signed">已签署</option>
            </select>
            <label htmlFor="report-sort">排序</label>
            <select id="report-sort" className="min-h-11 rounded-xl border border-border bg-white px-3"
              value={sortOrder} disabled={busy} onChange={event => setSortOrder(event.target.value as ReportSortOrder)}>
              {reportSortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            {loaded && <span role="status">匹配 {visibleRows.length} 份，共 {rows.length} 份</span>}
          </div>}
          {!loaded ? <p role="status">正在读取报告…</p> : rows.length === 0 ? <p className="text-foreground-muted">暂无报告版本。</p> :
            visibleRows.length === 0 ? <p>当前状态下暂无报告，可切换“全部”查看。</p> :
            <ul className="grid gap-2 sm:grid-cols-2">{visibleRows.map(row => <li key={row.id}>
              <button className={`${actionClass} w-full flex-wrap justify-between gap-2 ${row.id === selectedId ? 'bg-primary-tint' : ''}`}
                type="button" aria-pressed={row.id === selectedId} disabled={busy} onClick={() => choose(row.id)}>
                <span className="break-all">{row.patientName ?? row.reportNo} · 第{row.versionNo}版</span>
                <span>{states[row.state]}</span>
              </button>
            </li>)}</ul>}
          {selectedId && !selected && <p role="status">正在读取所选版本…</p>}
          {canSend && selected && <div>
            <label htmlFor="report-doctor" className="block">审核医生</label>
            <select id="report-doctor" className={fieldClass} value={doctorId} onChange={e => setDoctorId(e.target.value)} disabled={busy}>
              <option value="">请选择审核医生</option>
              {reviewers.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.staffNo}{doctor.department ? ` · ${doctor.department}` : ''}</option>)}
            </select>
            <button className={`${actionClass} mt-2`} type="button" disabled={!doctorId || busy}
              onClick={() => void update(() => repository.submit(selected, doctorId), '报告已送审。')}>提交医生审核</button>
          </div>}
          {selected && <Link className="text-sm text-primary underline"
            href={`/nurse/tasks/${selected.taskId}/assessment-workflow`}>查看任务初筛与现场记录</Link>}
          {canDecide && selected && <div className="space-y-3">
            <label className="block">审核与综合意见（必填）
              <textarea className={fieldClass} maxLength={4000} disabled={busy} value={note} onChange={e => setNote(e.target.value)} />
            </label>
            <label className="flex items-start gap-2"><input className="mt-1 h-5 w-5" type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} />
              我已核对本版本的数据、计分和限制，同意以当前账号签署。</label>
            <div className="flex flex-wrap gap-3">
              <button className={actionClass} disabled={busy || !note.trim()}
                onClick={() => void update(() => repository.decide(selected, 'return', note, false), '报告已退回。')}>填写意见并退回</button>
              <button className={`${actionClass} bg-primary text-white hover:bg-primary-hover`} disabled={busy || !note.trim() || !confirmed}
                onClick={() => void update(() => repository.decide(selected, 'sign', note, confirmed), '报告已签署并锁定。')}>签署此报告版本</button>
            </div>
          </div>}
          {selected?.state === 'signed' && <div className="flex flex-wrap gap-3">
            <a className={actionClass} href={repository.wordUrl(selected.id)}>下载签署版 Word</a>
            <PdfActions key={selected.id} revisionId={selected.id} />
            <button className={actionClass} onClick={() => window.print()}>打印签署版 / 另存 PDF</button>
          </div>}
        </section>
        {selected && <ReportContent key={selected.id} report={selected.report} version={selected} />}
      </>}
    </div>
  </NurseLayout>;
}
