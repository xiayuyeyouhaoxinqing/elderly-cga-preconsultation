import { afterEach, expect, it, vi } from 'vitest';
import { watchReportPdf } from '@/lib/reportPdfPolling';
import type { ReportPdfJob } from '@/lib/repositories/reportVersionRepository';

const job = (state: ReportPdfJob['state']): ReportPdfJob => ({ id: 1, state, error_message: null,
  capabilities: { can_download: state === 'succeeded', can_retry: state === 'failed' } });
afterEach(() => vi.useRealTimers());

it('polls pending and running serially, and exposes the actual succeeded response', async () => {
  vi.useFakeTimers(); const receive = vi.fn();
  const load = vi.fn().mockResolvedValueOnce(job('pending')).mockResolvedValueOnce(job('running')).mockResolvedValueOnce(job('succeeded'));
  const result = watchReportPdf(load, receive, new AbortController().signal, { intervalMs: 50, maxReads: 4 });
  await vi.advanceTimersByTimeAsync(100);
  expect(await result).toBe('complete'); expect(load).toHaveBeenCalledTimes(3);
  expect(receive).toHaveBeenLastCalledWith(job('succeeded'));
  await vi.advanceTimersByTimeAsync(500); expect(load).toHaveBeenCalledTimes(3);
});

it.each([null, job('failed'), job('succeeded')])('does not poll a terminal or absent job: %j', async value => {
  const load = vi.fn().mockResolvedValue(value);
  expect(await watchReportPdf(load, vi.fn(), new AbortController().signal)).toBe('complete');
  expect(load).toHaveBeenCalledTimes(1);
});

it('stops after the configured limit without pretending the job succeeded', async () => {
  vi.useFakeTimers(); const receive = vi.fn(); const load = vi.fn().mockResolvedValue(job('pending'));
  const result = watchReportPdf(load, receive, new AbortController().signal, { intervalMs: 50, maxReads: 3 });
  await vi.advanceTimersByTimeAsync(100);
  expect(await result).toBe('waiting'); expect(load).toHaveBeenCalledTimes(3);
  expect(receive).toHaveBeenLastCalledWith(job('pending'));
});

it('aborts pending waits and never applies a late response from the previous report', async () => {
  const controller = new AbortController(), receive = vi.fn();
  let resolve!: (value: ReportPdfJob) => void;
  const load = vi.fn(() => new Promise<ReportPdfJob>(done => { resolve = done; }));
  const result = watchReportPdf(load, receive, controller.signal);
  controller.abort(); resolve(job('succeeded'));
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(receive).not.toHaveBeenCalled(); expect(load).toHaveBeenCalledTimes(1);
});

it('does not silently swallow status failures or keep polling after them', async () => {
  const failure = new Error('状态暂不可读取'), load = vi.fn().mockRejectedValue(failure);
  await expect(watchReportPdf(load, vi.fn(), new AbortController().signal)).rejects.toBe(failure);
  expect(load).toHaveBeenCalledTimes(1);
});

it('clears its scheduled timer immediately when leaving during a pending wait', async () => {
  vi.useFakeTimers(); const controller = new AbortController();
  const load = vi.fn().mockResolvedValue(job('pending'));
  const result = watchReportPdf(load, vi.fn(), controller.signal);
  const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(1);
  controller.abort(); await rejected;
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(5000); expect(load).toHaveBeenCalledTimes(1);
});

it('never starts a query for an already cancelled report', async () => {
  const controller = new AbortController(), load = vi.fn(); controller.abort();
  await expect(watchReportPdf(load, vi.fn(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(load).not.toHaveBeenCalled();
});
