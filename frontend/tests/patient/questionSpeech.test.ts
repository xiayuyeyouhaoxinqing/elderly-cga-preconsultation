import { describe, expect, it } from 'vitest';
import { getQuestionSpeechText } from '@/components/assessment/questionSpeech';
import type { AssessmentQuestion } from '@/lib/types';

const question: AssessmentQuestion = {
  id: 'question-1',
  questionCode: 'Q1',
  questionText: '您平时怎样出门？',
  questionType: 'single_choice',
  required: true,
  scored: true,
  derived: false,
  options: [
    { optionCode: 'independent', optionLabel: '自己出门', clinicalScore: 2 },
    { optionCode: 'assisted', optionLabel: '需要陪同', clinicalScore: 0 },
  ],
};

describe('患者问卷朗读文案', () => {
  it.each(['single_choice', 'multiple_choice'] as const)('按显示顺序读出 %s 的选项标签', (questionType) => {
    expect(getQuestionSpeechText({ ...question, questionType })).toBe(
      '您平时怎样出门？选项有，自己出门；需要陪同。'
    );
  });

  it('是非题读出页面上的两个选项', () => {
    expect(getQuestionSpeechText({ ...question, questionType: 'boolean' })).toBe(
      '您平时怎样出门？选项有，是；否。'
    );
  });

  it.each(['text', 'number', 'date'] as const)('没有选项时只朗读题目 (%s)', (questionType) => {
    expect(getQuestionSpeechText({ ...question, questionType })).toBe(question.questionText);
  });

  it('跳过派生题上未显示的选项', () => {
    expect(getQuestionSpeechText({ ...question, derived: true })).toBe(question.questionText);
  });
});
