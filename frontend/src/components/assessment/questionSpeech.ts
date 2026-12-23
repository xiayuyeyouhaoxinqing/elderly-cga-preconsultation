import type { AssessmentQuestion } from '@/lib/types';

export const BOOLEAN_ANSWER_OPTIONS = [
  { value: true, label: '是' },
  { value: false, label: '否' },
];

export function getQuestionSpeechText(question: AssessmentQuestion): string {
  const title = question.questionText.trim();

  if (question.derived || !['single_choice', 'multiple_choice', 'boolean'].includes(question.questionType)) {
    return title;
  }

  const labels =
    question.questionType === 'boolean'
      ? BOOLEAN_ANSWER_OPTIONS.map((option) => option.label)
      : question.options?.map((option) => option.optionLabel.trim()).filter(Boolean);

  if (!labels?.length) return title;

  const separator = /[。！？.!?]$/.test(title) ? '' : '。';
  return `${title}${separator}选项有，${labels.join('；')}。`;
}
