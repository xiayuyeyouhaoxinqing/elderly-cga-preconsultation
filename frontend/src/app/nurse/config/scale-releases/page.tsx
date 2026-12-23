'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import NurseLayout from '@/components/layout/NurseLayout';
import { careRepository } from '@/lib/repositories';
import { runtimeConfig } from '@/lib/runtime/config';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { readScaleUploadFile } from '@/lib/scaleUploadFile';
import { useUserStore } from '@/lib/stores/useUserStore';
import type { ScaleRelease, ReleaseAction } from '@/lib/types/scaleRelease';

const button = 'min-h-11 rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-primary-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50';
const primaryButton = `${button} border-primary bg-primary text-white hover:bg-primary-hover`;
const actionLabels: Record<string, string> = { upload: '上传草稿', submit: '提交审核', return: '退回修改', publish: '批准发布' };
const roleLabels: Record<string, string> = { config_admin: '配置管理员', doctor: '医生' };
type Snapshot = {
  sections: { code: string; name: string; questions: { code: string; text: string; patient_text?: string; type: string;
    required: boolean; unit?: string; minimum?: string; maximum?: string;
    options: { code: string; label: string; score?: string | null }[] }[] }[];
  rules: { code: string; minimum?: string | null; maximum?: string | null; result: string; risk_level?: string | null }[];
};

export default function ScaleReleasesPage() {
  const user = useUserStore(state => state.user);
  const canRead = hasStaffPermission(user, 'config:read');
  const canWrite = hasStaffPermission(user, 'config:write');
  const canReview = hasStaffPermission(user, 'scales:review');
  const api = runtimeConfig.dataMode === 'api';
  const [rows, setRows] = useState<ScaleRelease[]>([]);
  const [beforeId, setBeforeId] = useState<string>();
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<ScaleRelease | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(api);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [message, setMessage] = useState('');
  const [comment, setComment] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!api || !canRead) return;
    const controller = new AbortController();
    void careRepository.listScaleReleases(beforeId, controller.signal).then(setRows).catch(err => {
      if (!isRequestCancelled(err)) setError(err instanceof Error ? err.message : '读取版本失败');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => abortRequest(controller);
  }, [api, canRead, beforeId, refresh]);

  useEffect(() => {
    if (!api || !canRead || !selectedId) return;
    const controller = new AbortController();
    void careRepository.getScaleRelease(selectedId, controller.signal).then(setDetail).catch(err => {
      if (!isRequestCancelled(err)) setError(err instanceof Error ? err.message : '读取版本失败');
    });
    return () => abortRequest(controller);
  }, [api, canRead, selectedId, refresh]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError(''); setMessage(''); setUploadError('');
    const checked = await readScaleUploadFile(file);
    if (!checked.ok) { setUploadError(checked.message); return; }
    setBusy(true);
    try {
      const result = await careRepository.uploadScaleRelease(checked.text);
      setBeforeId(undefined); setSelectedId(result.id); setDetail(result); setRefresh(n => n + 1);
      setComment(''); setConfirmed(false);
      setMessage('版本已保存。相同内容重复上传会返回原版本，不改变审核状态。');
    } catch (err) { setUploadError(err instanceof Error ? err.message : '上传失败，请检查后重新选择文件。'); }
    finally { setBusy(false); }
  }

  async function act(action: ReleaseAction) {
    if (!detail) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await careRepository.changeScaleRelease(detail.id, action, {
        expectedEventId: detail.latestEventId, expectedContentHash: detail.contentHash,
        comment: comment.trim(), clinicalSourceConfirmed: confirmed,
      });
      setDetail(result); setRefresh(n => n + 1);
      setComment(''); setConfirmed(false);
      setMessage(`${actionLabels[action]}已完成。`);
    } catch (err) { setError(err instanceof Error ? err.message : '操作失败，请刷新版本后重试'); }
    finally { setBusy(false); }
  }

  const snapshot = detail?.snapshot as Snapshot | null;
  const selfReview = detail?.uploadStaffId === user?.id;
  const canSubmit = canWrite && detail?.status === '草稿';
  const canDecide = canReview && !selfReview && detail?.status === '审核中';

  return <NurseLayout wide>
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div><Link href="/nurse/config" className="text-sm text-primary hover:underline">返回配置中心</Link>
        <h1 className="mt-2 text-3xl font-semibold">量表上传与审核</h1>
        <p className="mt-2 text-foreground-muted">配置员提交固定版本，医生核对内容与来源后批准发布。修改内容需上传新版本。</p></div>
      {api && canRead && <button className={button} disabled={busy} onClick={() => { setError(''); setConfirmed(false); setRefresh(n => n + 1); }}>刷新版本</button>}
    </div>
    {!canRead ? <p role="alert">当前角色无权访问量表审核。</p> : !api ?
      <div className="rounded-2xl border border-border bg-white p-6">此流程需要连接API环境，演示模式不生成审核或发布记录。</div> : <>
      {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error} 请检查后重试；状态冲突时先刷新版本。</div>}
      {message && <p role="status" className="mb-4 rounded-xl bg-primary-tint p-4 text-primary">{message}</p>}
      {canWrite && <section aria-label="上传草稿" className="mb-5 rounded-2xl border border-border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div><h2 className="text-lg font-semibold">上传量表草稿</h2>
            <p className="mt-1 text-sm text-foreground-muted">UTF-8 JSON，最多1MiB。仅保存草稿，上传不会自动发布。</p></div>
          <a href="/examples/scale-upload.json" download className="text-sm text-primary underline">下载格式示例（合成内容）</a>
        </div>
        <label htmlFor="scale-file" className="mt-4 block text-sm font-medium">选择结构化量表文件</label>
        <input id="scale-file" ref={fileInputRef} type="file" accept=".json,application/json" disabled={busy} onChange={upload}
          className="mt-2 w-full min-w-0 rounded-xl border border-border p-3 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary-tint file:px-3 file:py-2 file:text-primary disabled:opacity-50" />
        {uploadError && <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="break-words">{uploadError}</p>
          <button type="button" className={`${button} mt-3`} disabled={busy} onClick={() => fileInputRef.current?.click()}>重新选择文件</button>
        </div>}
        <p className="mt-2 text-xs text-foreground-muted">首版格式支持普通题目、选项加总与闭区间解释。现场测试、条件分支等特殊工具须按标准另行配置核对。</p>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-sm">
          <span className="font-medium">WS/T 888—2026 待审核草稿</span>
          <p className="w-full text-foreground-muted">新版草稿绑定固定标准计算器，专业工具须由责任职工现场采集；全部草稿需经医生审核发布。</p>
          {[
            ['03','B.3 简易体能'],['05','B.5 视觉功能'],['07','B.7 耳语试验'],['08','B.8 认知功能'],
            ['12','B.12 便秘症状'],['13','B.13 睡眠障碍（6分待复核）'],['15','B.15 疼痛行为'],
            ['17','B.17 吞咽障碍'],['18','B.18 营养风险'],['19','B.19 微营养'],
            ['20','B.20 营养不良标准'],['21','B.21 谵妄评估'],
          ].map(([number,label])=><a key={number} href={`/scale-templates/wst888/b${number}.json`}
            download={`wst888-b${number}.json`} className="inline-flex min-h-11 items-center text-primary underline">下载 {label}</a>)}
          <a href="/scale-templates/wst888/b01.json" download="wst888-b01.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.1 基本日常活动</a>
          <a href="/scale-templates/wst888/b02.json" download="wst888-b02.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.2 工具性日常活动</a>
          <a href="/scale-templates/wst888/b04.json" download="wst888-b04.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.4 视力简易评估</a>
          <a href="/scale-templates/wst888/b06.json" download="wst888-b06.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.6 听力简易评估</a>
          <a href="/scale-templates/wst888/b09.json" download="wst888-b09.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.9 居家环境筛查</a>
          <a href="/scale-templates/wst888/b10.json" download="wst888-b10.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.10 衰弱评估</a>
          <a href="/scale-templates/wst888/b11.json" download="wst888-b11.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.11 尿失禁问卷</a>
          <a href="/scale-templates/wst888/b14.json" download="wst888-b14.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.14 慢性疼痛数字评定</a>
          <a href="/scale-templates/wst888/b16.json" download="wst888-b16.json" className="inline-flex min-h-11 items-center text-primary underline">下载 B.16 压力性损伤风险</a>
        </div>
      </section>}
      <div className="grid items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <section className="min-w-0 rounded-2xl border border-border bg-white p-4" aria-label="版本列表">
          <h2 className="mb-3 text-lg font-semibold">{beforeId ? '更早版本' : '最近版本'}</h2>
          {loading ? <p role="status">正在读取版本…</p> : !rows.length ? <p className="py-5 text-foreground-muted">暂无上传版本。</p> :
            <ul className="space-y-2">{rows.map(row => <li key={row.id}>
              <button type="button" disabled={busy} aria-pressed={selectedId === row.id}
                onClick={() => {
                  if (selectedId === row.id) return;
                  setDetail(null); setComment(''); setConfirmed(false); setError(''); setSelectedId(row.id);
                }}
                className={`w-full rounded-xl border p-3 text-left focus-visible:outline-2 focus-visible:outline-primary ${selectedId === row.id ? 'border-primary bg-primary-tint' : 'border-border hover:bg-primary-tint/40'}`}>
                <span className="block font-medium">{row.name}</span>
                <span className="mt-1 block break-all text-xs text-foreground-muted">{row.scaleCode} · {row.versionCode}</span>
                <span className="mt-2 inline-block rounded-md bg-primary-tint px-2 py-1 text-xs text-primary">{row.status}</span>
              </button>
            </li>)}</ul>}
          <div className="mt-4 flex flex-wrap gap-2">
            {beforeId && <button className={button} disabled={busy} onClick={() => { setBeforeId(undefined); setLoading(true); }}>返回最新</button>}
            {rows.length === 50 && <button className={button} disabled={busy} onClick={() => { setBeforeId(rows.at(-1)?.id); setLoading(true); }}>查看更早版本</button>}
          </div>
        </section>
        <section className="min-w-0 rounded-2xl border border-border bg-white p-5" aria-label="版本详情">
          {!detail ? <p role="status" className="py-10 text-center text-foreground-muted">{selectedId ? '正在读取所选版本…' : '选择一个版本，查看内容和审核记录。'}</p> : <>
            <div className="border-b border-border pb-4"><h2 className="text-xl font-semibold">{detail.name}</h2>
              <p className="mt-2 break-all text-sm">{detail.versionCode} · {detail.status}</p>
              <p className="mt-2 break-words text-sm text-foreground-muted">来源：{detail.source}</p>
              <details className="mt-2 text-xs text-foreground-muted"><summary className="cursor-pointer">内容校验值</summary><p className="mt-2 break-all font-mono">{detail.contentHash}</p></details>
            </div>
            <h3 className="mb-3 mt-5 font-semibold">固定版本内容</h3>
            {snapshot?.sections?.map(section => <div key={section.code} className="mb-4">
              <h4 className="font-medium text-primary">{section.name}</h4>
              <ol className="mt-2 list-inside list-decimal space-y-3">{section.questions.map(q => <li key={q.code} className="rounded-xl bg-background p-3 text-sm">
                <span className="font-medium">{q.text}</span><span className="ml-2 text-xs text-foreground-muted">{q.required ? '必填' : '选填'}{q.unit ? ` · ${q.unit}` : ''}</span>
                {q.patient_text && q.patient_text !== q.text && <p className="mt-1 text-foreground-muted">患者表述：{q.patient_text}</p>}
                {(q.minimum != null || q.maximum != null) && <p className="mt-1">数值范围：{q.minimum ?? '不限'} 至 {q.maximum ?? '不限'}</p>}
                <ul className="mt-2 space-y-1 pl-4">{q.options.map(o => <li key={o.code}>{o.label}{o.score != null ? `（${o.score}分）` : ''}</li>)}</ul>
              </li>)}</ol>
            </div>)}
            {!!snapshot?.rules?.length && <div className="mb-4 rounded-xl bg-primary-tint p-3 text-sm"><h4 className="font-medium">总分解释（边界均包含）</h4>
              <ul className="mt-2 space-y-2">{snapshot.rules.map(rule => <li key={rule.code}>{rule.minimum ?? '无下限'} 至 {rule.maximum ?? '无上限'}：{rule.result}{rule.risk_level ? ` · ${rule.risk_level}` : ''}</li>)}</ul></div>}
            <details className="mb-5 text-sm"><summary className="cursor-pointer text-primary">查看完整JSON快照</summary>
              <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-background p-3 text-xs">{JSON.stringify(detail.snapshot, null, 2)}</pre></details>
            {(canSubmit || canDecide) && <div className="mb-5 rounded-xl border border-border p-4">
              <label htmlFor="review-comment" className="block font-medium">{canSubmit ? '提交说明' : '审核意见'}（必填）</label>
              <textarea id="review-comment" value={comment} onChange={e => setComment(e.target.value)} maxLength={2000} disabled={busy}
                className="mt-2 min-h-24 w-full rounded-xl border border-border p-3 text-sm focus:outline-primary" />
              {canDecide && <label className="mt-3 flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />已核对本版本全部题目、计分与临床来源，同意发布后用于新建任务。</label>}
              <p className="mt-2 text-xs text-foreground-muted">填写说明后可操作。批准发布还需勾选来源核对确认。</p>
              <div className="mt-4 flex flex-wrap gap-3">
                {canSubmit && <button className={primaryButton} disabled={busy || !comment.trim()} onClick={() => void act('submit')}>提交医生审核</button>}
                {canDecide && <><button className={button} disabled={busy || !comment.trim()} onClick={() => void act('return')}>退回并记录原因</button>
                  <button className={primaryButton} disabled={busy || !comment.trim() || !confirmed} onClick={() => void act('publish')}>批准发布</button></>}
              </div>
            </div>}
            {canReview && selfReview && detail.status === '审核中' && <p className="mb-5 rounded-xl bg-primary-tint p-3 text-sm">您是该版本的上传人，请交由另一位医生审核。</p>}
            <h3 className="font-semibold">流转记录</h3>
            <ol className="mt-3 space-y-3">{detail.events.map(e => <li key={e.id} className="border-l-2 border-primary/30 pl-3 text-sm">
              <p className="font-medium">{actionLabels[e.action] ?? e.action} · {e.operator}（{roleLabels[e.operatorRole] ?? '职工'}）</p>
              <time className="text-xs text-foreground-muted">{new Date(e.createdAt).toLocaleString('zh-CN')}</time><p className="mt-1 whitespace-pre-wrap break-words">{e.comment}</p>
            </li>)}</ol>
          </>}
        </section>
      </div>
    </>}
  </NurseLayout>;
}
