'use client';

import { useEffect, useId, useState } from 'react';
import { reportResultText } from '@/lib/reportResultText';
import { useQuestionnaireReadingStore } from '@/lib/stores/useQuestionnaireReadingStore';
import { Badge } from '@/components/shared/Badge';
import type { AssessmentReport } from '@/lib/types';
import type { ReportVersion } from '@/lib/repositories/reportVersionRepository';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import '@/app/nurse/tasks/[id]/report/report.css';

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
  nurse: '职工采集',
};

function ratioText(ratio?: number) {
  return ratio === undefined ? '—' : `${(ratio * 100).toFixed(1)}%`;
}

function maskValue(value?: string) {
  return value && value.trim() ? value : '未采集';
}

export function ReportContent({ report, version }: { report: AssessmentReport; version?: ReportVersion }) {
  const scope = useId();
  const [target, setTarget] = useState('');
  const { largeText, highContrast, restorePreferences, togglePreference } = useQuestionnaireReadingStore();
  useEffect(() => restorePreferences(), [restorePreferences]);
  const anchor = (index: number) => `${scope}-report-tool-${index}`;
  function locate() {
    const element = document.getElementById(anchor(Number(target)));
    if (!element || target === '') return;
    element.style.scrollMarginTop = `${(document.querySelector('[data-staff-print-hide]')?.getBoundingClientRect().height ?? 64) + 16}px`;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'start', behavior: 'auto' });
  }
  const stat = report.overallStat;
  const assisted = stat.assistanceCount > 0;
  return (
        <div data-large-text={largeText} data-high-contrast={highContrast} className="report-shell min-w-0 rounded-2xl border border-border bg-surface px-4 py-8 shadow-sm md:px-10">
          <section className="report-no-print report-reading-controls mb-6 rounded-xl border border-border p-3" aria-label="报告阅读设置与工具目录">
            <div className="flex flex-wrap gap-3">
              <button type="button" aria-pressed={largeText} onClick={() => togglePreference('largeText')}>大字模式</button>
              <button type="button" aria-pressed={highContrast} onClick={() => togglePreference('highContrast')}>高对比</button>
            </div>
            {report.scales.length > 0 && <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3">
              <label htmlFor={`${scope}-directory`}>报告工具目录</label>
              <select id={`${scope}-directory`} value={target} onChange={e => setTarget(e.target.value)} className="min-w-0 flex-1">
                <option value="">请选择工具</option>
                {report.scales.map((scale, index) => <option key={`${scale.scaleId}-${index}`} value={index}>{index + 1}. {scale.scaleName}（已采集 {scale.answeredCount}/{scale.totalCount}）</option>)}
              </select>
              <button type="button" disabled={target === ''} onClick={locate}>前往工具</button>
            </div>}
          </section>
          <header className="border-b border-border pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold text-foreground">
                  {report.reportTitle}
                </h1>
                <p className="mt-1 text-sm text-foreground-muted">
                  {version ? `报告编号 ${version.reportNo} · 第${version.versionNo}版` : `任务号 ${report.taskNo} · 实时预览`} · 生成时间{' '}
                  {new Date(report.generatedAt).toLocaleString('zh-CN')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info">问卷{STATUS_LABELS[report.status]}</Badge>
                {assisted && <Badge variant="warning">含协助人代答</Badge>}
                {version?.state === 'signed' && <Badge variant="success">医生已签署</Badge>}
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
              {stat.nurseCount > 0 && <p>职工采集：{stat.nurseCount} 项</p>}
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
                本次就诊未登记家属协助。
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

          {report.scales.map((scale, index) => (
            <section
              key={scale.scaleId}
              id={anchor(index)} tabIndex={-1} aria-label={scale.scaleName}
              className="report-card mt-4 rounded-xl border border-border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="report-section-title font-semibold">
                  {scale.scaleName}
                </h2>
                {scale.versionCode && <p className="mt-1 text-xs text-foreground-muted">量表版本 {scale.versionCode}</p>}
                {scale.versionSource && <p className="mt-1 text-xs text-foreground-muted">{scale.versionSource}</p>}
                <span className="text-xs text-foreground-muted">
                  已采集 {scale.answeredCount} / {scale.totalCount} 项 · 代答占比{' '}
                  {ratioText(scale.sourceStat.assistanceRatio)}
                </span>
              </div>
              <p className="report-result mt-2 text-sm">{reportResultText(scale)}</p>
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

          {report.supplementarySections?.map(section => (
            <section key={section.title} aria-label={section.title} className="report-card mt-4 rounded-xl border border-border p-4">
              <h2 className="report-section-title font-semibold">{section.title}</h2>
              {section.lines.map((line, index) => <p key={index} className="mt-1 break-words">{line}</p>)}
            </section>
          ))}
          {!!report.workflowFindings?.length && (
            <section aria-label="现场限制与例外" className="report-card mt-4 rounded-xl border border-border p-4">
              <h2 className="report-section-title font-semibold">现场限制与例外</h2>
              <ul className="mt-2 space-y-2">
                {report.workflowFindings.map(finding => (
                  <li key={`${finding.source}-${finding.referenceId}-${finding.toolCode}`} className="break-words">
                    <p className="font-medium">{finding.toolCode} · {finding.status} · 第{finding.versionNo}版</p>
                    {finding.notes.map((note, index) => <p key={index}>{note}</p>)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="report-card mt-4 rounded-xl border border-border p-4">
            <h2 className="report-section-title flex items-center gap-2 font-semibold">
              <ExclamationTriangleIcon className="h-4 w-4 text-amber-600" />
              不可代答项核对
            </h2>
            {report.cautions.length ? (
              <>
                <p className="mt-1 text-xs text-foreground-muted">
                  以下项目未开放代答，请按各量表的采集要求核对。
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
                本次任务没有标记为不可代答的项目。
              </p>
            )}
          </section>

          <footer className="mt-5 border-t border-border pt-4">
            {version && <div className="space-y-3">
              {version.revisionReason && <p>修订原因：{version.revisionReason}</p>}
              <p>数据限制：{version.limitations || '未另行记录'}</p>
              {version.decisionNote && <p className="whitespace-pre-wrap">医生意见：{version.decisionNote}</p>}
              {version.state === 'signed' && <p>
                签署医生 {version.signedStaffName}（{version.signedStaffNo}）
                {' · '}{new Date(version.signedAt!).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}
              </p>}
            </div>}
          </footer>
        </div>
  );
}
