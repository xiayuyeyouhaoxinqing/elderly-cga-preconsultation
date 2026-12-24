import { activeAnswers, conditionActive, toStandardQuestion,
  type StandardAnswers, type StandardTool } from '@/lib/repositories/standardToolRepository';
import { getQuestionnaireProgress, validateQuestionnaireQuestions } from '@/lib/patient/questionnaireProgress';

type Tool = Pick<StandardTool, 'conditions' | 'sections'>;

export function prepareStandardDraft(tool: Tool, values: StandardAnswers) {
  const answers = activeAnswers(tool, values);
  const definitions = tool.sections.flatMap(section => section.questions);
  for (const [key,value] of Object.entries(answers)) {
    if (value==null || typeof value==='string'&&!value.trim() || Array.isArray(value)&&!value.length) {
      delete answers[key];
      continue;
    }
    const type=definitions.find(q=>q.code===key)?.type;
    if ((type==='integer'||type==='decimal') && typeof value==='string' && Number.isFinite(Number(value))) answers[key]=Number(value);
  }
  const visible=definitions.filter(q=>conditionActive(tool.conditions[q.code],answers));
  const questions=visible.map(q=>toStandardQuestion(q,Boolean(tool.conditions[q.code])));
  const progress=getQuestionnaireProgress(questions,answers);
  const errors=validateQuestionnaireQuestions(questions,answers);
  for (const q of visible) {
    const value=answers[q.code];
    if (value===undefined || !['integer','decimal'].includes(q.type)) continue;
    if (!Number.isFinite(Number(value))) errors[q.code]='请输入有效数值';
    else if (q.type==='integer'&&!Number.isInteger(Number(value))) errors[q.code]='请输入整数';
  }
  return {answers,errors,requiredCount:progress.requiredCount,answeredCount:progress.answeredCount,
    missingCode:questions.find(q=>errors[q.id])?.id};
}

export function draftSignature(tool: Tool, answers: StandardAnswers, note: string) {
  const normalized=prepareStandardDraft(tool,answers).answers;
  return JSON.stringify({answers:Object.fromEntries(Object.keys(normalized).sort().map(key=>[
    key,Array.isArray(normalized[key])?[...(normalized[key] as string[])].sort():normalized[key],
  ])),note});
}
