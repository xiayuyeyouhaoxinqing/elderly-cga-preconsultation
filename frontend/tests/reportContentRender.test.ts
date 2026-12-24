import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReportContent } from '@/components/ReportContent';
import type { AssessmentReport } from '@/lib/types';

const stat = { selfCount: 0, assistanceCount: 0, nurseCount: 1, aiCount: 0, otherCount: 0, unansweredCount: 0, assistanceRatio: 0 };
function fixture(): AssessmentReport {
  return { taskId: 'synthetic', taskNo: 'SYNTHETIC', reportTitle: '合成阅读样例', status: 'submitted', collectionMode: 'traditional_form',
    patient: { patientName: '合成患者' }, assistance: { status: 'none', scope: [], scopeLabels: [] }, overallStat: stat,
    cautions: [], generatedAt: '2026-12-24T00:00:00Z', scales: [
      { scaleId: 'zero', scaleName: '合成零分工具', totalScore: 0, resultSummary: '合成零分说明', answeredCount: 1, totalCount: 1, sourceStat: stat, sections: [] },
      { scaleId: 'qualitative', scaleName: '合成非评分工具', resultSummary: '由医务人员判断', answeredCount: 1, totalCount: 1, sourceStat: stat, sections: [] },
    ] };
}

describe('实际报告组件接入结果与阅读目录', () => {
  it('非评分判定与0分均进入实际组件，渲染不改报告', () => {
    const report=fixture();const before=JSON.stringify(report);
    const html=renderToStaticMarkup(createElement(ReportContent,{report}));
    expect(html).toContain('总分 0 · 合成零分说明');
    expect(html).toContain('判定：由医务人员判断');
    expect(JSON.stringify(report)).toBe(before);
  });
  it('工具目录覆盖21项并提供可聚焦的正文区', () => {
    const report=fixture();report.scales=Array.from({length:21},(_,i)=>({...report.scales[0],scaleId:String(i),scaleName:`合成工具${i+1}`}));
    const html=renderToStaticMarkup(createElement(ReportContent,{report}));
    expect(html.match(/<option /g)).toHaveLength(22);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(21);
    expect(html).toContain('报告工具目录');expect(html).toContain('report-no-print report-reading-controls');
  });
  it('结果缺失时不伪造0分或正常结论', () => {
    const report=fixture();report.scales=[{...report.scales[0],totalScore:undefined,resultSummary:undefined}];
    const html=renderToStaticMarkup(createElement(ReportContent,{report}));
    expect(html).toContain('未提供计分或判定结果');expect(html).not.toContain('总分 0');
  });
});
