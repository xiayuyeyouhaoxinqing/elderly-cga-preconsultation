import type { ReportPdfJob } from '@/lib/repositories/reportVersionRepository';

export const isPdfPending = (job: ReportPdfJob | null) => job?.state === 'pending' || job?.state === 'running';

function wait(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => {
      globalThis.clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(new DOMException('状态查询已取消', 'AbortError'));
    };
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

/** 有限次数、串行、可取消的只读查询；从不推定成功或自动重复POST。 */
export async function watchReportPdf(
  load: () => Promise<ReportPdfJob | null>,
  receive: (job: ReportPdfJob | null) => void,
  signal: AbortSignal,
  { intervalMs = 2000, maxReads = 30 } = {},
): Promise<'complete' | 'waiting'> {
  for (let index = 0; index < maxReads; index++) {
    signal.throwIfAborted();
    const job = await load();
    signal.throwIfAborted();
    receive(job);
    if (!isPdfPending(job)) return 'complete';
    if (index + 1 < maxReads) await wait(intervalMs, signal);
  }
  return 'waiting';
}
