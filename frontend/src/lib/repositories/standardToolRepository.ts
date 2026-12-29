import { apiRequest } from '@/lib/api/httpClient';
import type { AssessmentQuestion, PrototypeAnswerValue } from '@/lib/types';

export type StandardAnswers = Record<string, PrototypeAnswerValue>;
export type Condition = { code: string; values: (string | boolean)[] } | { any: Condition[] };
export interface StandardQuestion {
  code: string; text: string; patient_text?: string; type: string; required: boolean;
  minimum?: number | string | null; maximum?: number | string | null;
  options?: {code: string; label: string; score?: number | string | null}[];
}
export interface StandardTool {
  instance_id: number; name: string; tool: string; version_hash: string; version_code: string; source: string;
  collector: string; conditions: Record<string, Condition>;
  sections: {code: string; name: string; questions: StandardQuestion[]}[];
  answers: StandardAnswers; latest_submission_id: number | null;
  total_score: number | null; result_summary: string | null; clinical_note: string; submitted_at: string | null;
}
export function conditionActive(condition: Condition | undefined, answers: StandardAnswers): boolean {
  if (!condition) return true;
  if ('any' in condition) return condition.any.some(item => conditionActive(item, answers));
  return condition.values.some(value => answers[condition.code] === value);
}
export function activeAnswers(tool: Pick<StandardTool, 'conditions'>, answers: StandardAnswers): StandardAnswers {
  const clean = {...answers};
  for (let i=0; i<=Object.keys(answers).length; i++) {
    let changed = false;
    for (const key of Object.keys(clean)) if (!conditionActive(tool.conditions[key], clean)) {delete clean[key]; changed=true;}
    if (!changed) break;
  }
  return clean;
}
export function toStandardQuestion(q: StandardQuestion, conditional: boolean): AssessmentQuestion {
  const type = q.type === 'integer' || q.type === 'decimal' ? 'number' : (q.type==='textarea'?'text':q.type);
  return {id:q.code, questionCode:q.code, questionText:q.patient_text ?? q.text,
    questionType:type as AssessmentQuestion['questionType'], required:q.required || conditional, derived:false,
    scored:(q.options ?? []).some(o=>o.score!=null),
    options:q.options?.map(o=>({optionCode:o.code,optionLabel:o.label,clinicalScore:o.score==null?undefined:Number(o.score)})),
    validationRule:{min:q.minimum==null?undefined:Number(q.minimum),max:q.maximum==null?undefined:Number(q.maximum)}};
}
const path = (task: string) => `/api/tasks/${encodeURIComponent(task)}/standard-tools`;
export const standardToolRepository = {
  list(task: string, signal?: AbortSignal) { return apiRequest<StandardTool[]>(path(task), {signal}); },
  save(task: string, tool: StandardTool, answers: StandardAnswers, note: string, candidates: Record<string, number> = {}, hashes: Record<string, string> = {}) {
    return apiRequest<StandardTool>(`${path(task)}/${tool.instance_id}`, {method:'POST',body:{
      expected_version_hash:tool.version_hash, expected_submission_id:tool.latest_submission_id,
      answers:activeAnswers(tool,answers), clinical_note:note,
      ai_candidate_ids:candidates,ai_candidate_hashes:hashes,
    }});
  },
};
