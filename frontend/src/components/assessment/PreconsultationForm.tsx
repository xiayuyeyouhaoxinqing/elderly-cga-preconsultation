'use client';

import { useEffect, useState } from 'react';
import { ApiError, isRequestCancelled } from '@/lib/api/httpClient';
import { careRepository } from '@/lib/repositories';
import {
  intakeFields, intakeStatusLabels, type IntakeContent, type IntakeField,
  type IntakeSource, type IntakeWrite, type IntakeReview, type Preconsultation,
} from '@/lib/types/preconsultation';

const fieldClass = 'w-full rounded-lg border border-border bg-surface px-3 py-3 text-lg leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
type Command = { kind: 'patient'; input: IntakeWrite } | { kind: 'staff'; input: IntakeReview };

function dateText(value: string) {
  return new Date(value).toLocaleString('zh-CN');
}

export function PreconsultationForm({ taskId, staff = false, assistanceScope = [] }: {
  taskId: string; staff?: boolean; assistanceScope?: string[];
}) {
  const [snapshot, setSnapshot] = useState<Preconsultation>();
  const [content, setContent] = useState<IntakeContent>({});
  const [sources, setSources] = useState<Partial<Record<IntakeField, IntakeSource>>>({});
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Command>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void careRepository.getPreconsultation(taskId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setSnapshot(result);
      setContent(result.content);
      setSources(Object.fromEntries(Object.entries(result.sources).map(([key, value]) => [key, value?.source])));
      setNote('');
      setError('');
      setConflict(false);
      setPending(undefined);
    }).catch((failure) => {
      if (!isRequestCancelled(failure) && !controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : '预问诊记录加载失败');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [taskId, attempt]);

  const changed = intakeFields.filter(({ key }) =>
    (content[key] ?? '') !== (snapshot?.content[key] ?? '')
    || (sources[key] ?? 'patient') !== (snapshot?.sources[key]?.source ?? 'patient')
  );
  const dirty = staff ? Boolean(note) : changed.length > 0;
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);

  const editable = !staff && snapshot && ['draft', 'returned'].includes(snapshot.status);
  const reviewable = staff && snapshot?.status === 'submitted';

  async function perform(command: Command) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    setPending(command);
    try {
      const result = command.kind === 'patient'
        ? await careRepository.savePreconsultation(taskId, command.input)
        : await careRepository.reviewPreconsultation(taskId, command.input);
      setSnapshot(result);
      setContent(result.content);
      setSources(Object.fromEntries(Object.entries(result.sources).map(([key, value]) => [key, value?.source])));
      setNote('');
      setPending(undefined);
      setMessage(`已保存第 ${result.revision} 版，${intakeStatusLabels[result.status]}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存失败，请重试');
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) {
        setPending(undefined);
        setConflict(failure.status === 409);
      }
    } finally {
      setBusy(false);
    }
  }

  function save(action: IntakeWrite['action']) {
    if (!snapshot || pending || busy) return;
    if (action === 'submit' && !content.chief_complaint?.trim()) {
      setError('请填写本次就诊的主诉');
      document.getElementById('intake-chief_complaint')?.focus();
      return;
    }
    void perform({ kind: 'patient', input: {
      expected_revision: snapshot.revision, request_id: crypto.randomUUID(), action,
      content: Object.fromEntries(changed.map(({ key }) => [key, content[key] ?? ''])),
      sources: Object.fromEntries(changed.map(({ key }) => [key, sources[key] ?? 'patient'])),
    } });
  }

  function review(action: IntakeReview['action']) {
    if (!snapshot || pending || busy) return;
    if (action === 'return' && !note.trim()) {
      setError('请填写给患者的补充要求');
      document.getElementById('intake-review-note')?.focus();
      return;
    }
    void perform({ kind: 'staff', input: {
      expected_revision: snapshot.revision, request_id: crypto.randomUUID(), action, note,
    } });
  }

  function reload() {
    if (dirty && !window.confirm('重新读取将替换当前未保存的修改，继续吗？')) return;
    setLoading(true);
    setMessage('');
    setAttempt((current) => current + 1);
  }

  if (loading) return <p role="status">正在读取预问诊记录…</p>;
  if (!snapshot) return (
    <div className="space-y-3">
      <p role="alert">{error}</p>
      <button type="button" className="min-h-12 rounded-lg border border-border px-4" onClick={reload}>重新读取</button>
    </div>
  );

  return (
    <div className="space-y-5 text-base leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium">{snapshot.revision === 0 ? '尚未填写' : `${intakeStatusLabels[snapshot.status]}，第 ${snapshot.revision} 版`}</p>
        <button type="button" className="min-h-11 text-primary underline underline-offset-4" disabled={busy} onClick={reload}>重新读取</button>
      </div>
      {!staff && <p className="text-foreground-muted">请按实际情况填写。不清楚的内容可以写明不清楚，未填写的内容将保留为空。</p>}
      {snapshot.note && (
        <div className="rounded-lg border border-primary bg-primary-tint p-4">
          <p className="font-semibold">{snapshot.status === 'confirmed' ? '职工核验说明' : '职工补充要求'}</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{snapshot.note}</p>
        </div>
      )}
      <fieldset disabled={busy || Boolean(pending) || conflict} className="space-y-5">
        {intakeFields.map((field) => {
          const source = snapshot.sources[field.key];
          const canAssist = assistanceScope.includes(field.scope);
          return (
            <section key={field.key} className="rounded-lg border border-border bg-surface p-4">
              <label htmlFor={`intake-${field.key}`} className="text-lg font-semibold">{field.label}</label>
              {editable ? (
                <>
                  <p id={`hint-${field.key}`} className="mt-1 text-foreground-muted">{field.hint}</p>
                  <textarea id={`intake-${field.key}`} rows={3} maxLength={4000}
                    aria-describedby={`hint-${field.key}`} className={`${fieldClass} mt-3`}
                    value={content[field.key] ?? ''} onChange={(event) => {
                      setContent((current) => ({ ...current, [field.key]: event.target.value }));
                      setMessage('');
                    }} />
                  <label className="mt-3 block" htmlFor={`source-${field.key}`}>{field.label}的信息来源</label>
                  <select id={`source-${field.key}`} className={`${fieldClass} mt-1`}
                    value={sources[field.key] ?? 'patient'} onChange={(event) => {
                      setSources((current) => ({ ...current, [field.key]: event.target.value as IntakeSource }));
                      setMessage('');
                    }}>
                    <option value="patient">患者本人陈述</option>
                    <option value="assistance" disabled={!canAssist}>已授权协助人补充{canAssist ? '' : '（需相应授权）'}</option>
                  </select>
                </>
              ) : (
                <p className="mt-2 whitespace-pre-wrap break-words">{content[field.key] || '未填写'}</p>
              )}
              {source && <p className="mt-2 text-sm text-foreground-muted">
                已保存来源为{source.source === 'patient' ? '患者本人' : `${source.helper_name}（${source.helper_relation}）协助`}
                ，记录于 {dateText(source.recorded_at)}
              </p>}
            </section>
          );
        })}
        {reviewable && <div>
          <label htmlFor="intake-review-note" className="text-lg font-semibold">核验说明或补充要求</label>
          <textarea id="intake-review-note" className={`${fieldClass} mt-2`} value={note} rows={3}
            maxLength={2000} onChange={(event) => setNote(event.target.value)} />
        </div>}
      </fieldset>
      {dirty && !busy && <p role="status">尚有未保存的修改。</p>}
      {message && <p role="status" className="text-primary">{message}</p>}
      {error && <p role="alert" className="rounded-lg border border-danger p-3 text-danger">{error}</p>}
      {busy && <p role="status">正在保存…</p>}
      {pending && !busy ? (
        <button type="button" className="min-h-12 w-full rounded-lg bg-primary px-4 text-white" onClick={() => void perform(pending)}>重试上次操作</button>
      ) : (
        <div className="flex flex-wrap gap-3">
          {editable && <>
            <button type="button" className="min-h-12 flex-1 rounded-lg border border-primary px-4 text-primary" disabled={busy || conflict} onClick={() => save('draft')}>保存草稿</button>
            <button type="button" className="min-h-12 flex-1 rounded-lg bg-primary px-4 text-white" disabled={busy || conflict} onClick={() => save('submit')}>提交预问诊</button>
          </>}
          {reviewable && <>
            <button type="button" className="min-h-12 rounded-lg border border-primary px-5 text-primary" disabled={busy || conflict} onClick={() => review('return')}>退回补充</button>
            <button type="button" className="min-h-12 rounded-lg bg-primary px-5 text-white" disabled={busy || conflict} onClick={() => review('confirm')}>确认核验</button>
          </>}
        </div>
      )}
      {snapshot.history.length > 0 && <details className="rounded-lg border border-border bg-surface p-4">
        <summary className="min-h-11 cursor-pointer font-semibold">查看历史记录（{snapshot.history.length} 版）</summary>
        <div className="mt-3 space-y-3">
          {snapshot.history.map((row) => <details key={row.revision} className="border-t border-border pt-3">
            <summary className="min-h-11 cursor-pointer">
              第 {row.revision} 版，{intakeStatusLabels[row.status]}，{row.actor_name}，{dateText(row.recorded_at)}
            </summary>
            {intakeFields.map(({ key, label }) => <p key={key} className="my-3 whitespace-pre-wrap break-words">
              <span className="font-medium">{label}</span><br />{row.content[key] || '未填写'}
              {row.sources[key] && <span className="block text-sm text-foreground-muted">
                来源为{row.sources[key]?.source === 'patient' ? '患者本人' : row.sources[key]?.helper_name}
              </span>}
            </p>)}
            {row.note && <p className="whitespace-pre-wrap break-words">核验记录　{row.note}</p>}
          </details>)}
        </div>
      </details>}
    </div>
  );
}
