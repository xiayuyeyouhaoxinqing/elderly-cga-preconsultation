import { apiRequest } from '@/lib/api/httpClient';
import { runtimeConfig } from '@/lib/runtime/config';
import type { Condition, StandardQuestion, StandardAnswers } from './standardToolRepository';

export const screeningQuestions = {
  mobility_difficulty: '步行或上楼困难',
  urinary_symptoms: '漏尿或憋不住尿',
  constipation_bother: '受便秘困扰',
  insomnia_bother: '受失眠困扰',
  chronic_pain: '疼痛持续超过三个月',
  pain_self_report_possible: '能够自行评定疼痛',
  pressure_injury_indicator: '长期卧床或有皮肤异常',
  swallowing_screen_positive: '已有吞咽筛查阳性结果',
  nutrition_screen_positive: '已有营养风险筛查阳性结果',
} as const;

export type ScreeningAnswers = Partial<Record<keyof typeof screeningQuestions, boolean>>;
export type EvidenceKind = 'screening_record' | 'field_record' | 'assessment_answer' | 'assessment_submission' | 'protected_file';
export type EvidenceRef = { kind: EvidenceKind; id: number };
export type DispositionKind = 'not_applicable' | 'refused' | 'cannot_complete';
export type Choice = { toolCode: string; reasonText: string };
export type RepeatedMeasurement = { question_code: string; value: number | string; measured_at?: string | null };
type State = 'pending' | 'in_progress' | 'pending_onsite' | 'pending_review' | 'completed';
type Applicability = 'pending_rule' | 'applicable' | 'not_applicable';
type FieldState = 'draft' | 'submitted' | 'confirmed' | 'returned';
type Staff = { staff_id: number; staff_no: string; staff_name: string };

type ProgressDto = {
  task_id: number;
  task_no: string;
  version_no: number;
  path_version: string | null;
  screening_completed: boolean;
  screening_answers: ScreeningAnswers;
  hearing_choice: { tool_code: string; reason_text: string } | null;
  nutrition_choice: { tool_code: string; reason_text: string } | null;
  progress_stage: 'collecting' | 'pending_onsite' | 'pending_review' | 'completed';
  tools: {
    tool_code: string;
    tool_name: string;
    applicability: Applicability;
    collection_state: State;
    collection_result: { total_score: number | null; result_kind: string; result_summary: string | null } | null;
    disposition: {
      disposition: DispositionKind; reason_text: string; reason_code: string; operator: Staff;
      decided_at: string; alternative_tool_code: string | null; evidence_refs: EvidenceRef[]; rule_ref: string | null;
    } | null;
    override_reason: string | null;
    requires_onsite: boolean;
  }[];
};

type FileDto = { id: number; file_no: string; original_name: string };

type FieldDto = {
  id: number; tool_code: string; record_no: string; version_no: number; state: FieldState;
  payload: { raw_values: StandardAnswers; repeated_measurements: RepeatedMeasurement[] };
  restrictions: string[]; evidence_refs: EvidenceRef[]; evidence_files: FileDto[];
  operator: Staff; recorded_at: string; decision_note: string | null;
  capabilities: { can_edit: boolean; can_submit: boolean; can_confirm: boolean };
};

export type ToolDefinition = {
  tool_code: string;
  conditions: Record<string, Condition>;
  sections: { code: string; name: string; questions: StandardQuestion[] }[];
};

export type ExecutionContract = { tools: ToolDefinition[]; reasons: Record<DispositionKind, Record<string, string>> };

const mapChoice = (choice: ProgressDto['hearing_choice']): Choice | null => choice
  ? { toolCode: choice.tool_code, reasonText: choice.reason_text } : null;
const choiceDto = (choice: Choice | null) => choice
  ? { tool_code: choice.toolCode, reason_text: choice.reasonText } : null;
const mapFile = (file: FileDto) => ({ id: file.id, fileNo: file.file_no, originalName: file.original_name });

function mapProgress(dto: ProgressDto) {
  return {
    taskId: dto.task_id, taskNo: dto.task_no, versionNo: dto.version_no, pathVersion: dto.path_version,
    stage: dto.progress_stage, answers: dto.screening_answers,
    hearingChoice: mapChoice(dto.hearing_choice), nutritionChoice: mapChoice(dto.nutrition_choice),
    tools: dto.tools.map(tool => ({
      code: tool.tool_code, name: tool.tool_name, applicability: tool.applicability,
      collectionState: tool.collection_state, requiresOnsite: tool.requires_onsite, overrideReason: tool.override_reason,
      result: tool.collection_result && {
        score: tool.collection_result.total_score, kind: tool.collection_result.result_kind,
        summary: tool.collection_result.result_summary,
      },
      disposition: tool.disposition && {
        kind: tool.disposition.disposition, reason: tool.disposition.reason_text,
        staffName: tool.disposition.operator.staff_name, time: tool.disposition.decided_at,
        alternative: tool.disposition.alternative_tool_code, evidence: tool.disposition.evidence_refs,
      },
    })),
  };
}

function mapRecord(dto: FieldDto) {
  return {
    id: dto.id, toolCode: dto.tool_code, recordNo: dto.record_no, versionNo: dto.version_no,
    state: dto.state, answers: dto.payload.raw_values, repeats: dto.payload.repeated_measurements,
    restrictions: dto.restrictions, evidence: dto.evidence_refs, files: dto.evidence_files.map(mapFile),
    staffName: dto.operator.staff_name, recordedAt: dto.recorded_at, decisionNote: dto.decision_note,
    canEdit: dto.capabilities.can_edit, canSubmit: dto.capabilities.can_submit, canConfirm: dto.capabilities.can_confirm,
  };
}

export type WorkflowProgress = ReturnType<typeof mapProgress>;
export type FieldRecord = ReturnType<typeof mapRecord>;
export type EvidenceFile = ReturnType<typeof mapFile>;
export type FieldInput = {
  answers: StandardAnswers; repeats: RepeatedMeasurement[]; restrictions: string[]; evidence: EvidenceRef[];
};
export type WriteKey = { request_key: string; expected_version_no: number };

const taskPath = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}`;
const fieldPath = (id: number) => `/api/field-records/${id}`;

export const assessmentWorkflowRepository = {
  definition: (signal?: AbortSignal) =>
    apiRequest<ExecutionContract>('/api/standard-tools/execution-contract', { signal }),
  async progress(task: string, signal?: AbortSignal) {
    return mapProgress(await apiRequest<ProgressDto>(`${taskPath(task)}/progress`, { signal }));
  },
  async screen(task: string, key: WriteKey, answers: ScreeningAnswers, hearing: Choice | null, nutrition: Choice | null) {
    return mapProgress(await apiRequest<ProgressDto>(`${taskPath(task)}/screening`, {
      method: 'PUT', body: { ...key, answers, hearing_choice: choiceDto(hearing), nutrition_choice: choiceDto(nutrition) },
    }));
  },
  async disposition(task: string, code: string, key: WriteKey, kind: DispositionKind, reasonCode: string,
    reasonText: string, evidence: EvidenceRef[], ruleRef: string | null) {
    return mapProgress(await apiRequest<ProgressDto>(`${taskPath(task)}/tools/${code}/disposition`, {
      method: 'PUT', body: {
        ...key, disposition: kind, reason_code: reasonCode, reason_text: reasonText,
        evidence_refs: evidence, rule_ref: ruleRef,
      },
    }));
  },
  async records(task: string, signal?: AbortSignal) {
    return (await apiRequest<FieldDto[]>(`${taskPath(task)}/field-records`, { signal })).map(mapRecord);
  },
  async history(id: number) {
    return (await apiRequest<FieldDto[]>(`${fieldPath(id)}/history`)).map(mapRecord);
  },
  async save(task: string, id: number | undefined, toolCode: string, key: WriteKey, input: FieldInput) {
    const body = {
      ...key, payload: { raw_values: input.answers, repeated_measurements: input.repeats },
      restrictions: input.restrictions, evidence_refs: input.evidence,
    };
    return mapRecord(await apiRequest<FieldDto>(id ? fieldPath(id) : `${taskPath(task)}/field-records`, {
      method: id ? 'PUT' : 'POST', body: id ? body : { ...body, tool_code: toolCode },
    }));
  },
  async transition(id: number, key: WriteKey, action: 'submit' | 'confirm' | 'return', note: string) {
    return mapRecord(await apiRequest<FieldDto>(
      `${fieldPath(id)}/${action === 'submit' ? 'submit' : `decision/${action}`}`,
      { method: 'POST', body: action === 'submit' ? key : { ...key, note } },
    ));
  },
  async upload(taskId: number, file: File, requestKey: string) {
    const formData = new FormData();
    formData.set('task_id', String(taskId));
    formData.set('file', file);
    return mapFile(await apiRequest<FileDto>('/api/files', {
      method: 'POST', formData, headers: { 'Idempotency-Key': requestKey },
    }));
  },
  download(fileNo: string) {
    return `${runtimeConfig.apiBaseUrl}/api/files/${encodeURIComponent(fileNo)}/download`;
  },
};
