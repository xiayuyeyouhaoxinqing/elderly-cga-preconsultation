import { describe, expect, it } from 'vitest';
import { getQuestionnaireProgress, validateQuestionnaireQuestions, patientQuestionnaireInput } from '@/lib/patient/questionnaireProgress';
import type { AssessmentQuestion } from '@/lib/types';

function question(id: string, overrides: Partial<AssessmentQuestion> = {}): AssessmentQuestion {
  return {
    id,
    questionCode: id,
    questionText: '示例问题',
    questionType: 'text',
    sectionName: '第一组',
    required: true,
    scored: false,
    derived: false,
    ...overrides,
  };
}

describe('传统问卷漏答提醒', () => {
  it('最新范围排除受限与专业题目的本地旧编辑，保留有效0与否及对应来源', () => {
    const values = { zero: 0, false: false, blocked: '旧编辑', staff: '专业值', unknown: '未知' };
    const input = patientQuestionnaireInput([
      question('zero'), question('false'), question('blocked', { collectionBlocked: true }), question('staff', { staffOnly: true }),
    ], values, { zero: 'self', false: 'assistance', blocked: 'self', staff: 'self', unknown: 'self' });
    expect(input).toEqual({ answers: { zero: 0, false: false }, answerSources: { zero: 'self', false: 'assistance' } });
    expect(values.blocked).toBe('旧编辑');
  });
  const questions = [
    question('first'),
    question('multiple', { questionType: 'multiple_choice', sectionName: '第二组' }),
    question('boolean', { questionType: 'boolean' }),
    question('number', { questionType: 'number' }),
    question('optional', { required: false }),
    question('derived', { derived: true }),
    question('ungrouped', { sectionName: undefined }),
  ];

  it('按问卷顺序查找未答题，并排除非必答题和派生题', () => {
    const result = getQuestionnaireProgress(questions, {
      first: '填写完成', multiple: [], boolean: false, number: 0,
    });
    expect(result.requiredCount).toBe(5);
    expect(result.answeredCount).toBe(3);
    expect(result.missingQuestions.map((item) => item.id)).toEqual(['multiple', 'ungrouped']);
  });

  it('将留空、清空、空数组与纯空格视为未答，并在补全后更新进度', () => {
    const answers = { first: ' ', multiple: [], boolean: false, number: 0, ungrouped: null };
    expect(getQuestionnaireProgress(questions, answers).missingQuestions.map((item) => item.id))
      .toEqual(['first', 'multiple', 'ungrouped']);
    expect(getQuestionnaireProgress(questions, {
      ...answers, first: '完成', multiple: ['option_1'], ungrouped: '完成',
    })).toMatchObject({ requiredCount: 5, answeredCount: 5, missingQuestions: [] });
  });

  it('提交时检查跨分组漏答及数值范围，正确接受零和否', () => {
    const checked = [
      question('range', { questionType: 'number', validationRule: { min: 0, max: 10 } }),
      ...questions,
    ];
    expect(validateQuestionnaireQuestions(checked, {
      range: 11, first: '完成', multiple: [], boolean: false, number: 0, ungrouped: '完成',
    })).toEqual({ range: '数值不能大于 10', multiple: '此题为必填项' });
  });
});
