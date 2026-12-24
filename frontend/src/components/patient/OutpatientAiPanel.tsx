'use client';

import { useEffect, useRef, useState } from 'react';
import { createClientInvocationId } from '@/lib/clientInvocation';
import { outpatientAiRepository as repository, type DialogueMessage, type OutpatientAiStatus } from '@/lib/repositories/outpatientAiRepository';
import { runtimeConfig } from '@/lib/runtime/config';

const agents = { dialog: '对话', schedule: '问诊引导', extraction: '信息提取' };

export function OutpatientAiPanel({ taskId }: { taskId: string }) {
  const [status, setStatus] = useState<OutpatientAiStatus | null>(null);
  const [messages, setMessages] = useState<DialogueMessage[]>([]);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingMessage = useRef<{ content: string; id: string } | null>(null);
  const retries = useRef(new Map<number, string>());
  const session = status?.session_no;
  const open = status?.state === 'active' || status?.state === 'pending';

  useEffect(() => {
    if (runtimeConfig.dataMode !== 'api') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const next = await repository.status(taskId, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(next);
        if (next.session_no) {
          const history = await repository.history(next.session_no, controller.signal);
          if (!controller.signal.aborted) setMessages(history.messages);
          if (next.state === 'pending' || next.state === 'active') timer = setTimeout(refresh, 2500);
        }
      } catch {
        if (!controller.signal.aborted && session && open) timer = setTimeout(refresh, 3000);
      }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [taskId, session, open]);

  async function action(run: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await run(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'AI 操作暂未完成'); }
    finally { setBusy(false); }
  }

  if (!status || (!status.can_start && !session)) return null;
  const last = messages.at(-1);
  return <section aria-label="AI 辅助问诊" className="space-y-3 rounded-2xl border border-border bg-surface p-4">
    <h2 className="text-lg font-semibold">AI 辅助问诊</h2>
    {!session && <button className="patient-outline-button w-full" disabled={busy}
      onClick={() => void action(async () => { setStatus(await repository.start(taskId)); })}>开启 AI 辅助问诊</button>}
    {messages.length > 0 && <ul aria-label="问诊记录" className="max-h-72 space-y-2 overflow-y-auto">
      {messages.map(message => <li key={message.message_no} className="break-words">
        <strong>{message.role_type === '患者' ? '我' : 'AI'}：</strong>{message.content_text || message.asr_text}
      </li>)}
    </ul>}
    {status.state === 'pending' && <p role="status">等待 AI 首问。也可以直接开始问卷。</p>}
    {status.state === 'completed' && <p role="status">已保存本次对话，医护将核对提取的信息。</p>}
    {status.state === 'closed' && <p role="status">已转人工，可以继续填写原问卷。</p>}
    {status.work.filter(work => work.state === 'failed').map(work => <div key={work.id} className="flex flex-wrap items-center gap-2">
      <p role="status">{agents[work.agent]}暂不可用。</p>
      {work.can_retry && <button className="patient-outline-button" disabled={busy}
        onClick={() => void action(async () => {
          const key = retries.current.get(work.id) ?? createClientInvocationId('retry');
          retries.current.set(work.id, key);
          setStatus(await repository.retry(taskId, work.id, key));
          retries.current.delete(work.id);
        })}>重试{agents[work.agent]}</button>}
    </div>)}
    {session && status.enabled && status.state === 'active' && last && last.role_type !== '患者' &&
      !status.work.some(work => work.agent === 'extraction' && ['queued', 'running'].includes(work.state)) && <form className="space-y-2"
      onSubmit={event => {
        event.preventDefault();
        void action(async () => {
          const value = content.trim();
          if (!value) return;
          const previous = pendingMessage.current;
          const messageId = previous?.content === value ? previous.id : createClientInvocationId('outpatient');
          pendingMessage.current = { content: value, id: messageId };
          await repository.send(taskId, session, value, messageId);
          pendingMessage.current = null;
          setContent('');
          setMessages((await repository.history(session)).messages);
        });
      }}>
      <label className="block">您的回答
        <textarea value={content} onChange={event => setContent(event.target.value)} maxLength={2000}
          disabled={busy} className="mt-2 w-full rounded-xl border border-border bg-surface p-3" />
      </label>
      <button className="patient-primary-button min-h-11 w-full" disabled={busy || !content.trim()}>发送</button>
    </form>}
    {open && <button className="patient-outline-button w-full" disabled={busy}
      onClick={() => void action(async () => { setStatus(await repository.handoff(taskId)); })}>请医护人工协助</button>}
    {error && <p role="alert" className="break-words text-danger">{error}</p>}
  </section>;
}
