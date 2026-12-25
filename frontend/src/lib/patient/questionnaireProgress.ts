import type { AssessmentQuestion, PrototypeAnswerValue, AnswerSourceMap } from '@/lib/types';

type Answers = Record<string, PrototypeAnswerValue>;

export function patientQuestionnaireInput(questions: AssessmentQuestion[], values: Answers, sources: AnswerSourceMap) {
  const allowed = new Set(questions.filter(q => !q.staffOnly && !q.collectionBlocked && !q.derived).map(q => q.id));
  const answers = Object.fromEntries(Object.entries(values).filter(([id]) => allowed.has(id)));
  const answerSources = Object.fromEntries(Object.entries(sources).filter(([id]) => Object.hasOwn(answers, id)));
  return { answers, answerSources };
}

function hasAnswer(answer: PrototypeAnswerValue | undefined): boolean {
  if (Array.isArray(answer)) return answer.length > 0;
  if (typeof answer === 'string') return answer.trim().length > 0;
  return answer !== undefined && answer !== null;
}

export function getQuestionnaireProgress(questions: AssessmentQuestion[], answers: Answers) {
  const requiredQuestions = questions.filter((question) => question.required && !question.derived);
  const missingQuestions = requiredQuestions.filter((question) => !hasAnswer(answers[question.id]));
  return {
    requiredCount: requiredQuestions.length,
    answeredCount: requiredQuestions.length - missingQuestions.length,
    missingQuestions,
  };
}

export function validateQuestionnaireQuestions(questions: AssessmentQuestion[], answers: Answers) {
  const errors: Record<string, string> = {};
  for (const question of questions) {
    if (question.derived) continue;
    const answer = answers[question.id];
    if (!hasAnswer(answer)) {
      if (question.required) errors[question.id] = '此题为必填项';
      continue;
    }
    if (question.questionType !== 'number') continue;
    const value = Number(answer);
    if (question.validationRule?.min !== undefined && value < question.validationRule.min) {
      errors[question.id] = `数值不能小于 ${question.validationRule.min}`;
    }
    if (question.validationRule?.max !== undefined && value > question.validationRule.max) {
      errors[question.id] = `数值不能大于 ${question.validationRule.max}`;
    }
  }
  return errors;
}
