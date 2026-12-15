'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Badge } from '@/components/shared/Badge';
import { Button } from '@/components/shared/Button';
import { careRepository } from '@/lib/repositories';
import type { AssessmentReport } from '@/lib/types';
import {
  ArrowLeftIcon,
  ExclamationTriangleIcon,
  PrinterIcon,
} from '@heroicons/react/24/outline';
import './report.css';

const STATUS_LABELS: Record<AssessmentReport['status'], string> = {
  not_started: '未开始',
  in_progress: '填写中',
  submitted: '待复核',
  returned: '已退回',
  confirmed: '已确认',
};

const SUBMITTER_LABELS: Record<string, string> = {
  patient: '患者本人提交',
  patient_assisted: '含协助人代答',
  nurse: '护士提交',
};

function ratioText(ratio?: number) {
  return ratio === undefined ? '—' : `${(ratio * 100).toFixed(1)}%`;
}

function maskValue(value?: string) {
  return value && value.trim() ? value : '未采集';
}

export default function NurseAssessmentReportPage() {
  const { id: taskId } = useParams<{ id: string }>();
  const [report, setReport] = useState<AssessmentReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void careRepository
      .getAssessmentReport(taskId, controller.signal)
      .then((data) => {
        setReport(data);
        setError('');
      })
      .catch((fetchError: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          fetchError instanceof Error ? fetchError.message : '评估报告加载失败'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [taskId]);

  if (loading) {
    return (
      <NurseLayout>
        <div className="assessment-report mx-auto max-w-4xl">
          <p className="text-foreground-muted">正在生成评估报告…</p>
        </div>
      </NurseLayout>
    );
  }

  if (error || !report) {
    return (
      <NurseLayout>
        <div className="assessment-report mx-auto max-w-4xl">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error || '评估报告不可用'}
          </div>
          <Link
            href={`/nurse/tasks/${taskId}`}
            className="mt-4 inline-flex items-center gap-2 text-sm text-primary"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            返回任务详情
          </Link>
        </div>
      </NurseLayout>
    );
  }

  const assisted = report.overallStat.assistanceCount > 0;
  const stat = report.overallStat;

  return (
    <NurseLayout>
      <div className="assessment-report mx-auto max-w-4xl">
        <div className="report-no-print mb-4 flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/nurse/tasks/${taskId}`}
            className="inline-flex items-center gap-2 text-sm text-foreground-muted"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            返回任务详情
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/nurse/tasks/${taskId}/review`}
              className="text-sm text-primary"
            >
              进入评估复核
            </Link>
            <Button onClick={() => window.print()}>
              <PrinterIcon className="mr-2 h-5 w-5" />
              打印 / 另存为 PDF
            </Button>
          </div>
        </div>

        <div className="report-shell rounded-2xl border border-border bg-surface px-6 py-8 shadow-sm md:px-10">
          <header className="border-b border-border pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold text-foreground">
                  {report.reportTitle}
                </h1>
                <p className="mt-1 text-sm text-foreground-muted">
                  任务号 {report.taskNo} · 生成时间{' '}
                  {new Date(report.generatedAt).toLocaleString('zh-CN')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info">{STATUS_LABELS[report.status]}</Badge>
                {assisted ? (
                  <Badge variant="warning">含协助人代答</Badge>
                ) : (
                  <Badge variant="success">全部本人作答</Badge>
                )}
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
              <div>
                <dt className="text-xs text-foreground-muted">患者姓名</dt>
                <dd className="mt-0.5 font-medium">
                  {maskValue(report.patient.patientName)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-foreground-muted">性别 / 年龄</dt>
                <dd className="mt-0.5 font-medium">
                  {report.patient.sex || '—'} /{' '}
                  {report.patient.age === undefined ? '—' : `${report.patient.age} 岁`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-foreground-muted">科室 / 床号</dt>
                <dd className="mt-0.5 font-medium">
                  {report.patient.departmentName || '—'} /{' '}
                  {report.patient.bedNo || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-foreground-muted">就诊号</dt>
                <dd className="mt-0.5 font-medium">
                  {report.patient.encounterNo || '—'}
                </dd>
              </div>
            </dl>
          </header>

          <section className="report-card mt-6 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="report-section-title font-semibold">来源与代答占比</h2>
              <span
                className={`text-lg font-semibold ${
                  assisted ? 'text-amber-700' : 'text-foreground'
                }`}
              >
                代答占比 {ratioText(stat.assistanceRatio)}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <p>本人作答：{stat.selfCount} 项</p>
              <p className={assisted ? 'font-semibold text-amber-700' : ''}>
                协助人代答：{stat.assistanceCount} 项
              </p>
              {stat.nurseCount > 0 && <p>护士确认：{stat.nurseCount} 项</p>}
              {stat.aiCount > 0 && <p>AI 抽取：{stat.aiCount} 项</p>}
            </div>
            <p className="mt-2 text-xs text-foreground-muted">
              未采集 {stat.unansweredCount} 项
              {stat.otherCount > 0 ? ` · 其他来源 ${stat.otherCount} 项` : ''}
              ；占比分母只统计患者端来源（本人作答 + 协助人代答）。
            </p>
            <p className="mt-3 text-sm">
              提交方式：
              {SUBMITTER_LABELS[report.submitterType ?? ''] ?? '—'}
              {report.submittedAt
                ? ` · 提交时间 ${new Date(report.submittedAt).toLocaleString('zh-CN')}`
                : ''}
            </p>
          </section>

          <section className="report-card mt-4 rounded-xl border border-border p-4">
            <h2 className="report-section-title font-semibold">协助授权</h2>
            {report.assistance.status === 'none' ? (
              <p className="mt-2 text-sm text-foreground-muted">
                本次就诊未登记家属协助，全部条目由本人作答。
              </p>
            ) : (
              <div className="mt-2 space-y-1 text-sm">
                <p>
                  协助人：{maskValue(report.assistance.helperName)}
                  {report.assistance.helperRelation
                    ? `（${report.assistance.helperRelation}）`
                    : ''}
                  <span className="ml-2 text-foreground-muted">
                    {report.assistance.status === 'active' ? '授权生效中' : '授权已撤销'}
                  </span>
                </p>
                <p>
                  授权范围：
                  {report.assistance.scopeLabels.length
                    ? report.assistance.scopeLabels.join('；')
                    : '—'}
                </p>
              </div>
            )}
          </section>

          {report.scales.map((scale) => (
            <section
              key={scale.scaleId}
              className="report-card mt-4 rounded-xl border border-border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="report-section-title font-semibold">
                  {scale.scaleName}
                </h2>
                <span className="text-xs text-foreground-muted">
                  已采集 {scale.answeredCount} / {scale.totalCount} 项 · 代答占比{' '}
                  {ratioText(scale.sourceStat.assistanceRatio)}
                </span>
              </div>
              {scale.totalScore !== undefined && (
                <p className="mt-2 text-sm">
                  总分 {scale.totalScore}
                  {scale.riskLevel ? ` · ${scale.riskLevel}` : ''}
                  {scale.resultSummary ? ` · ${scale.resultSummary}` : ''}
                </p>
              )}
              {scale.sections.map((section) => (
                <div key={`${scale.scaleId}-${section.sectionName ?? 'default'}`} className="mt-3">
                  {section.sectionName && (
                    <p className="mb-1 text-xs font-medium text-foreground-muted">
                      {section.sectionName}
                    </p>
                  )}
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: '46%' }}>评估项目</th>
                        <th style={{ width: '34%' }}>结果</th>
                        <th style={{ width: '20%' }}>来源</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.items.map((item) => (
                        <tr key={`${scale.scaleId}-${item.questionCode}`}>
                          <td>{item.questionText}</td>
                          <td className={item.displayValue ? '' : 'text-foreground-muted'}>
                            {item.displayValue || '未采集'}
                            {item.displayValue && item.unit ? ` ${item.unit}` : ''}
                          </td>
                          <td
                            className={
                              item.valueSource === 'assistance_input'
                                ? 'font-medium text-amber-700'
                                : 'text-foreground-muted'
                            }
                          >
                            {item.valueSourceLabel}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </section>
          ))}

          <section className="report-card mt-4 rounded-xl border border-border p-4">
            <h2 className="report-section-title flex items-center gap-2 font-semibold">
              <ExclamationTriangleIcon className="h-4 w-4 text-amber-600" />
              不可代答项核对
            </h2>
            {report.cautions.length ? (
              <>
                <p className="mt-1 text-xs text-foreground-muted">
                  以下项目按规则必须由本人现场完成或由医务人员观察，任何授权都不允许协助人代答。
                </p>
                <table className="mt-2">
                  <thead>
                    <tr>
                      <th style={{ width: '26%' }}>量表</th>
                      <th style={{ width: '26%' }}>项目</th>
                      <th style={{ width: '30%' }}>不可代答原因</th>
                      <th style={{ width: '18%' }}>当前结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.cautions.map((caution) => (
                      <tr key={`${caution.scaleName}-${caution.questionText}`}>
                        <td>{caution.scaleName}</td>
                        <td>{caution.questionText}</td>
                        <td className="text-foreground-muted">{caution.reason}</td>
                        <td className={caution.answered ? '' : 'text-foreground-muted'}>
                          {caution.answered ? caution.displayValue || '已采集' : '未采集'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="mt-2 text-sm text-foreground-muted">
                本次任务未包含必须本人现场完成的项目。
              </p>
            )}
          </section>

          <footer className="mt-5 border-t border-border pt-4 text-xs text-foreground-muted">
            <p>
              本报告由系统根据患者提交答案、协助授权记录与量表规则自动汇总，护士确认后的结果作为临床最终记录。
            </p>
            <p className="mt-4">护士核对签名：________________ 日期：________________</p>
          </footer>
        </div>
      </div>
    </NurseLayout>
  );
}
