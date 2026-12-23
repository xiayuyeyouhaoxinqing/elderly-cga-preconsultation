import { describe, expect, it } from 'vitest';
import { reportResultText } from '@/lib/reportResultText';

describe('报告结果展示不依赖总分真假', () => {
  it('有效0分正常显示', () => expect(reportResultText({ totalScore: 0, resultSummary: '合成零分解释' })).toBe('总分 0 · 合成零分解释'));
  it('非评分保留原判定', () => expect(reportResultText({ resultSummary: '由医务人员判断' })).toBe('判定：由医务人员判断'));
  it('未触发不伪造0分', () => expect(reportResultText({ totalScore: null, resultSummary: '初筛全否，未触发终筛' })).toBe('判定：初筛全否，未触发终筛'));
  it('原文复核限制保留', () => expect(reportResultText({ totalScore: 6, resultSummary: '原标准判定重叠，待临床复核' })).toContain('待临床复核'));
  it('缺结果不冒认为正常或未采集', () => expect(reportResultText({})).toBe('未提供计分或判定结果'));
  it('仅原风险提示也保留且不修改输入', () => {
    const data = Object.freeze({ riskLevel: '合成风险', totalScore: undefined });
    expect(reportResultText(data)).toBe('判定：风险提示：合成风险');
  });
});
