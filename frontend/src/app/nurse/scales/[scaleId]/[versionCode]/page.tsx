'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import NurseLayout from '@/components/layout/NurseLayout';
import { Button } from '@/components/shared/Button';
import { careRepository } from '@/lib/repositories';
import { isRequestCancelled } from '@/lib/api/httpClient';
import { useUserStore } from '@/lib/stores/useUserStore';
import { runtimeConfig } from '@/lib/runtime/config';
import type { ScalePreview } from '@/lib/types/scalePreview';
import { searchScalePreview } from '@/lib/scalePreviewSearch';

const questionTypes: Record<string, string> = {
  single_choice: '单选', multiple_choice: '多选', text: '文字', number: '数值',
  boolean: '是 / 否', date: '日期', time: '时间', datetime: '日期时间', derived: '系统计算',
};

export default function ScalePreviewPage() {
  const { scaleId, versionCode } = useParams<{ scaleId: string; versionCode: string }>();
  const user = useUserStore((state) => state.user);
  const [data, setData] = useState<ScalePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState({ scope: '', value: '' });
  const scope = JSON.stringify([scaleId, versionCode]);
  const keyword = search.scope === scope ? search.value : '';

  useEffect(() => {
    if (user?.role !== 'nurse') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError('');
      setData(null);
      void careRepository.previewScale(scaleId, versionCode, controller.signal)
        .then((result) => { if (!controller.signal.aborted) setData(result); })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted && !isRequestCancelled(failure)) {
            setError(failure instanceof Error ? failure.message : '量表预览加载失败');
          }
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [user?.role, scaleId, versionCode, retry]);

  const questionCount = data?.sections.reduce((sum, section) => sum + section.questions.length, 0) ?? 0;
  const results = searchScalePreview(data?.sections ?? [], keyword);
  return (
    <NurseLayout>
      <div className="cga-screen mx-auto max-w-5xl rounded-xl p-4 sm:p-6">
        <Link href="/nurse/scales" className="mb-5 inline-flex min-h-11 items-center gap-2 font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4">
          <span aria-hidden="true">←</span> 返回已发布量表
        </Link>
        {user?.role === 'nurse' && (
          <div aria-busy={loading}>
            {loading ? <p role="status" className="rounded-xl border border-border bg-surface p-6">正在加载量表内容…</p>
              : error ? <div role="alert" className="rounded-xl border border-border bg-surface p-6">
                <h1 className="text-2xl font-semibold">暂时无法预览</h1>
                <p className="my-4 break-words leading-relaxed">{error}</p>
                <Button variant="outline" className="min-h-12" onClick={() => setRetry((value) => value + 1)}>重新加载</Button>
              </div>
              : data && <>
                <header className="mb-6 border-l-4 border-primary pl-4">
                  <p className="mb-2 text-foreground-muted">量表管理 / 内容预览</p>
                  <h1 className="break-words text-2xl font-semibold leading-snug sm:text-3xl">{data.scaleName}</h1>
                  <p className="mt-3 max-w-3xl whitespace-pre-wrap break-words leading-relaxed">{data.description}</p>
                  <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 text-base">
                    <div><dt className="text-foreground-muted">版本</dt><dd className="mt-1 break-all font-semibold">{data.versionCode}</dd></div>
                    <div><dt className="text-foreground-muted">量表编码</dt><dd className="mt-1 break-all">{data.scaleCode}</dd></div>
                    <div><dt className="text-foreground-muted">评估题目</dt><dd className="mt-1">{data.questionCount} 项{questionCount > (data.questionCount ?? 0) && `，另含 ${questionCount - (data.questionCount ?? 0)} 项系统计算`}</dd></div>
                  </dl>
                </header>
                <p className="mb-6 rounded-lg bg-primary-tint p-4 text-base leading-relaxed text-foreground">
                  {runtimeConfig.dataMode === 'mock' ? '当前为演示量表。' : '当前为已发布版本。'}本页仅供查看，条件条目的实际显示以评估流程为准。
                </p>
                {questionCount > 0 && <div role="search" aria-label="量表条目检索" className="mb-6 rounded-xl border border-border bg-surface p-4">
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="min-w-0 flex-1 basis-64 font-medium">
                      <span className="mb-2 block">查找题目或选项</span>
                      <input type="search" className="cga-field" maxLength={100} value={keyword}
                        onChange={(event) => setSearch({ scope, value: event.target.value })}
                        placeholder="输入文字即可筛选" aria-describedby="preview-search-count" />
                    </label>
                    <Button type="button" variant="outline" className="min-h-12" disabled={!keyword}
                      onClick={() => setSearch({ scope, value: '' })}>清空检索</Button>
                  </div>
                  <p id="preview-search-count" role="status" aria-live="polite" className="mt-3 text-foreground-muted">
                    {keyword.trim() ? `匹配 ${results.count} / ${questionCount} 项` : `显示全部 ${questionCount} 项`}，保留原分组与条目编号。
                  </p>
                </div>}
                {questionCount === 0 ? <p className="rounded-xl border border-border bg-surface p-6">此版本暂无可预览题目，请联系量表管理员核对。</p>
                  : results.count === 0 ? <p className="rounded-xl border border-border bg-surface p-6">未找到匹配条目，请更换关键词或清空检索查看全部内容。</p>
                  : <div className="space-y-6">{results.groups.map((section) => (
                    <section key={section.id ?? 'ungrouped'} className="overflow-hidden rounded-xl border border-border bg-surface">
                      <header className="border-b border-border bg-surface-secondary px-4 py-4 sm:px-6">
                        <h2 className="break-words text-xl font-semibold">{section.name}</h2>
                        {section.conditional && <p className="mt-2 leading-relaxed text-foreground-muted">条件分组，由评估流程决定是否显示。</p>}
                      </header>
                      <ol className="divide-y divide-border">{section.questions.map((question) => (
                        <li key={question.id} value={question.originalNumber} className="p-4 sm:px-6 sm:py-5">
                          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground-muted">
                            <span>第 {question.originalNumber} 项</span>
                            <span>{question.derived ? '系统计算项' : questionTypes[question.questionType] ?? '其他类型'}</span>
                            <span>{question.required ? '必填' : '选填'}</span>
                            {question.unit && <span>单位：{question.unit}</span>}
                          </div>
                          <h3 className="whitespace-pre-wrap break-words text-lg font-medium leading-relaxed">{question.text}</h3>
                          {question.options.length > 0 && <ul aria-label="可选答案" className="mt-3 grid gap-2 sm:grid-cols-2">{question.options.map((option, optionIndex) => (
                            <li key={optionIndex} className="flex gap-3 rounded-lg border border-border px-4 py-3 leading-relaxed">
                              <span className="shrink-0 text-foreground-muted" aria-hidden="true">{optionIndex + 1}.</span>
                              <span className="min-w-0 whitespace-pre-wrap break-words">{option.label}</span>
                            </li>
                          ))}</ul>}
                        </li>
                      ))}</ol>
                    </section>
                  ))}</div>}
              </>}
          </div>
        )}
      </div>
    </NurseLayout>
  );
}
