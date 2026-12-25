import { describe, expect, it } from 'vitest';
import {
  levelChangeLabel,
  missingFieldsLabel,
  progressLabel,
  reassessmentDateError,
  resultKind,
  resultRiskLevel,
  resultScore,
  scoreChangeLabel,
  shortBatchNo,
  toggleToolCode,
  validateReassessmentCreate,
  versionDiffLabel,
} from '@/lib/reassessmentForm';
import type { HistoricalResult, ReassessmentCreateInput } from '@/lib/types';

function buildHistorical(patch: Partial<HistoricalResult> = {}): HistoricalResult {
  return {
    submissionId: 1,
    assessmentInstanceId: 2,
    assessedAt: '2026-12-01T09:00:00',
    scaleVersionCode: 'ADL-2.0',
    scaleVersionHash: 'cga_adl@ADL-2.0',
    result: { result_kind: 'score', total_score: 60, risk_level: '中度依赖' },
    missingFields: [],
    ...patch,
  };
}

function buildInput(patch: Partial<ReassessmentCreateInput> = {}): ReassessmentCreateInput {
  return {
    sourceTaskId: 1,
    sourcePlanVersionId: null,
    scheduledDate: '2026-12-30',
    toolCodes: ['cga_adl'],
    ...patch,
  };
}

describe('reassessmentDateError', () => {
  it('空值提示必填', () => {
    expect(reassessmentDateError('', '2026-12-25')).toBe('请选择复评日期');
  });

  it('非 YYYY-MM-DD 格式被拦截', () => {
    expect(reassessmentDateError('2026/12/30', '2026-12-25')).toBe(
      '复评日期请使用 YYYY-MM-DD 格式'
    );
  });

  it('不存在的日期被拦截', () => {
    expect(reassessmentDateError('2027-02-31', '2026-12-25')).toBe('复评日期不是有效日期');
  });

  it('早于最早可预约日期被拦截', () => {
    expect(reassessmentDateError('2026-12-24', '2026-12-25')).toBe(
      '复评日期不能早于 2026-12-25'
    );
  });

  it('等于下限与晚于下限都通过', () => {
    expect(reassessmentDateError('2026-12-25', '2026-12-25')).toBeNull();
    expect(reassessmentDateError('2027-01-08', '2026-12-25')).toBeNull();
  });
});

describe('toggleToolCode', () => {
  it('未选则追加到末尾', () => {
    expect(toggleToolCode(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('已选则移除', () => {
    expect(toggleToolCode(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('不修改原数组', () => {
    const input = ['a'];
    toggleToolCode(input, 'b');
    expect(input).toEqual(['a']);
  });
});

describe('validateReassessmentCreate', () => {
  it('未选工具被拦截', () => {
    const errors = validateReassessmentCreate(buildInput({ toolCodes: [] }), '2026-12-25');
    expect(errors.tools).toBe('请至少选择一个复评工具');
    expect(errors.date).toBeUndefined();
  });

  it('日期与工具同时出错时两项都报', () => {
    const errors = validateReassessmentCreate(
      buildInput({ scheduledDate: '2026-12-01', toolCodes: [] }),
      '2026-12-25'
    );
    expect(errors.date).toContain('不能早于');
    expect(errors.tools).toBe('请至少选择一个复评工具');
  });

  it('重复工具被拦截', () => {
    const errors = validateReassessmentCreate(
      buildInput({ toolCodes: ['cga_adl', 'cga_adl'] }),
      '2026-12-25'
    );
    expect(errors.tools).toBe('复评工具不能重复');
  });

  it('合法输入返回空对象', () => {
    expect(validateReassessmentCreate(buildInput(), '2026-12-25')).toEqual({});
  });
});

describe('scoreChangeLabel', () => {
  it('null 显示破折号，不与 0 混淆', () => {
    expect(scoreChangeLabel(null)).toBe('—');
  });

  it('0 显示无变化', () => {
    expect(scoreChangeLabel(0)).toBe('无变化');
  });

  it('正数带加号、负数带减号', () => {
    expect(scoreChangeLabel(3)).toBe('+3');
    expect(scoreChangeLabel(-7)).toBe('-7');
  });
});

describe('levelChangeLabel', () => {
  it('null 表示无可比分级', () => {
    expect(levelChangeLabel(null)).toBe('无可比分级');
  });

  it('单侧缺失显示未记录', () => {
    expect(levelChangeLabel({ from: null, to: '高风险' })).toBe('未记录 → 高风险');
  });

  it('双侧有值显示箭头', () => {
    expect(levelChangeLabel({ from: '中风险', to: '高风险' })).toBe('中风险 → 高风险');
  });
});

describe('versionDiffLabel', () => {
  it('null 表示版本未变', () => {
    expect(versionDiffLabel(null)).toBe('量表版本未变');
  });

  it('列出中文口径的字段差异（camelCase 键）', () => {
    const label = versionDiffLabel({
      versionCode: { from: 'ADL-1.0', to: 'ADL-2.0' },
    });
    expect(label).toContain('版本号 ADL-1.0 → ADL-2.0');
  });

  it('服务端 snake_case 键也能映射', () => {
    const label = versionDiffLabel({
      version_hash: { from: 'cga_adl@ADL-1.0', to: 'cga_adl@ADL-2.0' },
    });
    expect(label).toContain('版本哈希 cga_adl@ADL-1.0 → cga_adl@ADL-2.0');
  });

  it('未知键原样透出', () => {
    const label = versionDiffLabel({ calculator_id: { from: 'calc-a', to: 'calc-b' } });
    expect(label).toContain('计算器 calc-a → calc-b');
  });
});

describe('missingFieldsLabel', () => {
  it('空数组返回 null', () => {
    expect(missingFieldsLabel([])).toBeNull();
  });

  it('非空时带数量与字段名', () => {
    expect(missingFieldsLabel(['previous.total_score'])).toBe('缺 1 项：previous.total_score');
  });
});

describe('progressLabel', () => {
  it('按已完成 / 总数展示', () => {
    expect(progressLabel(2, 3)).toBe('2 / 3');
  });
});

describe('result 读取', () => {
  it('没有结果时分数与等级都为 null', () => {
    expect(resultScore(null)).toBeNull();
    expect(resultRiskLevel(null)).toBeNull();
    expect(resultKind(null)).toBeNull();
  });

  it('0 分按数字返回，不当作空值', () => {
    const result = buildHistorical({ result: { result_kind: 'score', total_score: 0 } });
    expect(resultScore(result)).toBe(0);
  });

  it('非数字分数返回 null', () => {
    const result = buildHistorical({ result: { total_score: '60' } });
    expect(resultScore(result)).toBeNull();
  });

  it('等级与 result_kind 读原文', () => {
    const result = buildHistorical({ result: { result_kind: 'score', risk_level: '低风险' } });
    expect(resultRiskLevel(result)).toBe('低风险');
    expect(resultKind(result)).toBe('score');
  });
});

describe('shortBatchNo', () => {
  it('长批次号截断并加省略号', () => {
    const text = shortBatchNo('RA-4f2c1a9b7d3e4c5f8a1b2c3d4e5f6a7b');
    expect(text.endsWith('…')).toBe(true);
    expect(text.length).toBe(11);
  });

  it('短批次号原样返回', () => {
    expect(shortBatchNo('RA-0001')).toBe('RA-0001');
  });
});
