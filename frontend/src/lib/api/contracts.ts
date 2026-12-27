import type {
  AssessmentScene,
  CollectionMode,
  ConsentClause,
  ParticipantType,
  TaskStatus,
} from '@/lib/types';

export type ApiId = string | number;

export interface ApiResponse<T> {
  code: string;
  message: string;
  data: T;
}

export interface PatientDto {
  id: ApiId;
  patient_no: string;
  his_patient_id?: string;
  patient_name: string;
  sex?: string;
  birthday?: string;
  phone?: string;
  id_card_masked?: string;
  emergency_contact_name?: string;
  emergency_contact_relation?: string;
  emergency_contact_phone?: string;
  address?: string;
}

export interface PatientEncounterDto {
  id: ApiId;
  encounter_no: string;
  inpatient_no?: string;
  patient_id: ApiId;
  department_code?: string;
  department_name?: string;
  ward_name?: string;
  bed_no?: string;
  admission_time: string;
  discharge_time?: string;
  encounter_status: string;
  diagnosis_snapshot?: Record<string, unknown>;
  admission_source?: string;
  nursing_level?: string;
  insurance_type?: string;
  allergy_summary?: string;
}

export interface PatientTaskSummaryDto {
  total: number;
  pending_review: number;
  in_progress: number;
  handoff_required: boolean;
}

export interface PatientRecordDto {
  patient: PatientDto;
  encounter: PatientEncounterDto;
  task_summary?: PatientTaskSummaryDto;
}

export type InHospitalPatientDto = PatientRecordDto;

export interface PatientLoginRequest {
  id_card_no: string;
  phone: string;
  encounter_kind?: 'inpatient' | 'outpatient';
}

export interface PatientLoginResponse {
  patient: PatientDto;
  encounter: PatientEncounterDto;
  tasks: BackendTaskDto[];
}

export interface PatientNotificationDto {
  id: ApiId;
  notification_no: string;
  notification_type: string;
  title: string;
  content: string;
  priority: string;
  payload: Record<string, unknown>;
  read_at?: string | null;
  created_at: string;
}

export interface WardGuideDto {
  id: ApiId;
  guide_code: string;
  category: string;
  title: string;
  content: string;
  department_name?: string | null;
  ward_name?: string | null;
  sort_no: number;
}

export interface PatientAssistantMessageDto {
  message_no: string;
  role: 'patient' | 'assistant' | 'system';
  content: string;
  result_status?: string | null;
  source_guide_id?: ApiId | null;
  occurred_at: string;
}

export interface PatientAssistantSessionDto {
  session_no: string;
  channel_type: string;
  session_status: string;
  handoff_required: boolean;
  handoff_reason?: string | null;
  messages: PatientAssistantMessageDto[];
}

export interface ConsentSnapshotDto {
  task_no: string;
  record_id: number;
  consent_code: string;
  consent_name: string;
  consent_type: string;
  document_version: string;
  full_text: string;
  record_status: string;
  patient_confirmed: boolean;
  participant_type: string;
  clauses: Array<Record<string, unknown>>;
  confirmations: Array<Record<string, unknown>>;
  playback: Array<Record<string, unknown>>;
  participants: Array<Record<string, unknown>>;
  signatures: Array<Record<string, unknown>>;
}

export interface StaffDto {
  id: ApiId;
  staff_no: string;
  staff_name: string;
  role_code: string;
  permissions?: string[];
  department_name?: string;
}

export interface StaffLoginResponse {
  staff: StaffDto;
}

export interface AssessmentScaleDto {
  id: ApiId;
  scale_code: string;
  scale_name: string;
  scale_type: string;
  question_count: number;
  version_code: string;
  description?: string;
}

export interface ScalePreviewDto extends AssessmentScaleDto {
  version_id: ApiId;
  sections: {
    id: ApiId | null;
    name: string;
    conditional: boolean;
    questions: {
      id: ApiId;
      text: string;
      question_type: string;
      required: boolean;
      derived: boolean;
      unit?: string | null;
      options: { label: string }[];
    }[];
  }[];
}

export interface EducationMaterialConfigDto {
  id: ApiId;
  version_id: ApiId;
  unit_id: ApiId;
  category: string;
  title: string;
  document_version: string;
  original_content: string;
  patient_content: string;
  spoken_content: string;
  source_name?: string | null;
  priority: 'low' | 'medium' | 'high';
  requires_acknowledgement: boolean;
  auto_play: boolean;
  enabled: boolean;
}

export interface InteractionRuleConfigDto {
  id: ApiId;
  rule_code: string;
  rule_name: string;
  scope_type: string;
  scope_id?: ApiId | null;
  keywords: string[];
  patterns: string[];
  action_type: string;
  prompt: string;
  tags: string[];
  priority: number;
  enabled: boolean;
}

export interface InteractionRuleMatchDto {
  rule_code: string;
  rule_name: string;
  matched_terms: string[];
  action_type: string;
  prompt: string;
  priority: number;
}

export interface AssessmentScaleConfigSummaryDto {
  id: ApiId;
  scale_code: string;
  scale_name: string;
  scale_type: string;
  clinical_purpose?: string | null;
  status: string;
  version_id: ApiId;
  version_code: string;
  version_name: string;
  publish_status: string;
  section_count: number;
  question_count: number;
  option_count: number;
  rule_count: number;
  action_count: number;
}

export interface TaskScaleProgressDto {
  scale_id: ApiId;
  scale_name: string;
  answered_question_count: number;
  total_question_count: number;
  status: 'pending' | 'collecting' | 'completed';
}

export interface TaskPreparationStageDto {
  status: 'pending' | 'running' | 'completed' | 'failed';
  output?: Record<string, unknown>;
  error?: string | null;
  updated_at?: string | null;
}

export interface TaskPreparationDto {
  status: 'not_required' | 'queued' | 'running' | 'ready' | 'failed';
  stage?: string | null;
  attempt: number;
  error?: string | null;
  patient_visible_at?: string | null;
  stages: Record<string, TaskPreparationStageDto>;
}

export interface BackendTaskDto {
  id?: ApiId;
  task_id?: ApiId;
  task_no: string;
  session_id?: ApiId;
  patient_id: ApiId;
  encounter_id: ApiId;
  encounter_no?: string;
  patient_name?: string;
  inpatient_no?: string;
  bed_no?: string;
  department?: string;
  ward_name?: string;
  sex?: string;
  age?: number;
  admission_time?: string;
  encounter_status?: string;
  task_type?: string;
  collection_mode: CollectionMode;
  task_status: TaskStatus;
  preparation?: TaskPreparationDto | null;
  nurse_id?: ApiId;
  assigned_nurse_id?: ApiId;
  assigned_nurse_name?: string;
  scale_ids?: ApiId[];
  scale_names?: string[];
  scale_progress?: TaskScaleProgressDto[];
  scale_version?: string;
  participant_type?: ParticipantType;
  participant_name?: string;
  relationship_to_patient?: string;
  assessment_scene?: AssessmentScene;
  consent_required?: boolean;
  assessment_consent_status?: 'pending' | 'agreed' | 'declined' | null;
  assistance_authorization_status?: 'none' | 'active' | 'revoked' | null;
  assistance_helper_name?: string | null;
  assistance_scope?: string[] | null;
  education_topics?: string[];
  planned_start_time?: string;
  notes?: string;
  handoff_required?: boolean;
  handoff_reason?: string;
  current_stage?: string;
  ai_summary?: string;
  answered_question_count?: number;
  total_question_count?: number;
  created_at: string;
  updated_at?: string;
  completed_at?: string;
  need_manual_intervention?: boolean;
  intervention_reason?: string;
}

export interface PatientProfileDto {
  id: ApiId;
  profile_no: string;
  source_submission_ids: ApiId[];
  cooperation_level: string;
  cognition_level: string;
  self_care_level: string;
  fall_risk_level: string;
  pressure_risk_level: string;
  nutrition_risk_level: string;
  communication_level: string;
  education_need_level: string;
  profile_detail: Record<string, unknown>;
  generated_by: string;
  generated_at: string;
}

export interface NursingPlanItemDto {
  id: ApiId;
  item_type: string;
  item_code: string;
  item_content: string;
  source_type: string;
  source_id?: string | null;
  priority: 'low' | 'medium' | 'high' | string;
  nurse_action: 'pending' | 'accepted' | 'modified' | 'rejected' | string;
  nurse_comment?: string | null;
}

export interface NursingPlanDto {
  id: ApiId;
  task_id: ApiId;
  plan_no: string;
  plan_status: string;
  risk_summary: string;
  education_summary: string;
  handover_summary: string;
  generated_by: string;
  confirmed_by?: ApiId | null;
  confirmed_at?: string | null;
  profile: PatientProfileDto;
  items: NursingPlanItemDto[];
}

export interface CreateTaskRequest {
  patient_id: number;
  encounter_id: number;
  assigned_nurse_id?: number;
  scale_ids: number[];
  collection_mode: CollectionMode;
  participant_type: ParticipantType;
  assessment_scene: AssessmentScene;
  planned_start_time?: string;
  task_type?: string;
  task_name?: string;
  task_source?: string;
}

export interface CreateTaskResponse {
  task_id: ApiId;
  task_no: string;
  session_id?: ApiId;
  status?: TaskStatus;
  task?: BackendTaskDto;
}

export interface QuestionnaireOptionDto {
  id: ApiId;
  option_code: string;
  option_label: string;
  option_value: string;
  clinical_score?: number | null;
  requires_follow_up?: boolean;
  extra_input_type?: string | null;
  extra_input_unit?: string | null;
}

export interface QuestionnaireQuestionDto {
  id: ApiId;
  scale_id: ApiId;
  scale_name: string;
  scale_version_id: ApiId;
  section_id?: ApiId | null;
  section_name?: string | null;
  question_code: string;
  question_text: string;
  question_type: string;
  value_type: string;
  required: boolean;
  scored: boolean;
  derived: boolean;
  unit?: string | null;
  value_precision?: number | null;
  allow_other?: boolean;
  validation_rule?: Record<string, unknown> | null;
  sort_no: number;
  options?: QuestionnaireOptionDto[];
  assist_allowed?: boolean;
  staff_only?: boolean;
  collection_blocked?: boolean;
  collection_block_reason?: string | null;
}

export interface QuestionnaireAnswerDto {
  question_id: ApiId;
  question_code: string;
  answer_type: string;
  answer_text?: string | null;
  answer_number?: number | null;
  answer_boolean?: boolean | null;
  answer_date?: string | null;
  selected_options?: string[];
  selected_option_labels?: string[];
  selected_option_values?: string[];
  display_value?: string | null;
  clinical_score?: number | null;
  value_source?: string | null;
}

export interface QuestionnaireAssistanceDto {
  status: 'none' | 'active' | 'revoked';
  helper_name?: string | null;
  scope: string[];
}

export interface QuestionnaireScoreDto {
  scale_id: ApiId;
  scale_name: string;
  total_score?: number | null;
  risk_level?: string | null;
  result_summary?: string | null;
}

export interface AssessmentConsentDto {
  record_id: ApiId;
  title: string;
  version: string;
  full_text: string;
  status: 'pending' | 'agreed' | 'declined';
  decided_at: string | null;
}

export interface AssistanceScopeOptionDto {
  code: string;
  label: string;
}

export interface AssistanceAuthorizationDto {
  status: 'none' | 'active' | 'revoked';
  helper_name: string | null;
  helper_relation: string | null;
  helper_contact_masked: string | null;
  scope: string[];
  authorized_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  scope_options: AssistanceScopeOptionDto[];
  relation_options: string[];
  non_assistable: AssistanceScopeOptionDto[];
}

export interface QuestionnaireDto {
  task_id: ApiId;
  task_no: string;
  collection_mode: 'traditional_form';
  status:
    | 'not_started'
    | 'in_progress'
    | 'submitted'
    | 'returned'
    | 'confirmed';
  questions: QuestionnaireQuestionDto[];
  answers: QuestionnaireAnswerDto[];
  scores: QuestionnaireScoreDto[];
  submission_id?: ApiId | null;
  return_reason?: string | null;
  submitted_at?: string | null;
  updated_at?: string | null;
  submitter_type?: string | null;
  assistance?: QuestionnaireAssistanceDto | null;
}

export interface AssessmentReportPatientDto {
  patient_name?: string | null;
  sex?: string | null;
  age?: number | null;
  department_name?: string | null;
  bed_no?: string | null;
  inpatient_no?: string | null;
  encounter_no?: string | null;
}

export interface AssessmentReportAssistanceDto {
  status: 'none' | 'active' | 'revoked';
  helper_name?: string | null;
  helper_relation?: string | null;
  scope: string[];
  scope_labels: string[];
  authorized_at?: string | null;
  revoked_at?: string | null;
}

export interface AssessmentReportSourceStatDto {
  self_count: number;
  assistance_count: number;
  nurse_count: number;
  ai_count: number;
  other_count: number;
  unanswered_count: number;
  assistance_ratio?: number | null;
}

export interface AssessmentReportItemDto {
  question_code: string;
  question_text: string;
  display_value?: string | null;
  unit?: string | null;
  value_source?: string | null;
  value_source_label: string;
  assist_allowed: boolean;
  abnormal_flag: boolean;
}

export interface AssessmentReportSectionDto {
  section_name?: string | null;
  items: AssessmentReportItemDto[];
}

export interface AssessmentReportScaleDto {
  scale_id: ApiId;
  scale_name: string;
  scale_version_id?: ApiId | null;
  version_code?: string | null;
  version_source?: string | null;
  version_hash?: string | null;
  total_score?: number | null;
  risk_level?: string | null;
  result_summary?: string | null;
  answered_count: number;
  total_count: number;
  source_stat: AssessmentReportSourceStatDto;
  sections: AssessmentReportSectionDto[];
}

export interface AssessmentReportCautionDto {
  scale_name: string;
  question_text: string;
  reason: string;
  answered: boolean;
  display_value?: string | null;
}

export interface AssessmentReportDto {
  task_id: ApiId;
  task_no: string;
  report_title: string;
  status:
    | 'not_started'
    | 'in_progress'
    | 'submitted'
    | 'returned'
    | 'confirmed';
  collection_mode: string;
  patient: AssessmentReportPatientDto;
  submitted_at?: string | null;
  submitter_type?: string | null;
  assistance: AssessmentReportAssistanceDto;
  scales: AssessmentReportScaleDto[];
  overall_stat: AssessmentReportSourceStatDto;
  cautions: AssessmentReportCautionDto[];
  preconsultation?: { revision: number; status: string; content: Record<string, string>; sources: Record<string, string> } | null;
  intervention_plan?: {
    plan_no: string; version_no: number; confirmed_by: { staff_name: string };
    problems: { description: string }[]; goals: { description: string; due_date?: string | null }[];
    measures: { description: string; responsible_name?: string | null; responsible_role?: string | null }[];
    referrals: { department: string; reason: string }[]; reassessment_date?: string | null;
  } | null;
  workflow_findings?: {
    tool_code: string;
    source: 'disposition' | 'field_record';
    reference_id: number;
    version_no: number;
    status: string;
    notes: string[];
  }[];
  generated_at: string;
}

export interface EducationUnderstandingItemDto {
  event_id: string;
  material_id: string;
  category: string;
  category_label: string;
  level: number;
  grade: 'routine' | 'medical';
  grade_label: string;
  title: string;
  priority?: string;
  teachback_required?: boolean;
  patient_acknowledged?: boolean;
  acknowledged_at?: string | null;
  understanding: 'unconfirmed' | 'understood' | 'partial' | 'not_understood';
  understanding_label: string;
  need_retell?: boolean;
  nurse_comment?: string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  delivered_at?: string | null;
}

export interface EducationUnderstandingStatDto {
  total_count?: number;
  routine_count?: number;
  medical_count?: number;
  acknowledged_count?: number;
  understood_count?: number;
  partial_count?: number;
  not_understood_count?: number;
  unconfirmed_count?: number;
  need_retell_count?: number;
  understanding_ratio?: number | null;
}

export interface EducationUnderstandingDto {
  task_id: ApiId;
  task_no: string;
  patient_name?: string | null;
  items?: EducationUnderstandingItemDto[];
  stat?: EducationUnderstandingStatDto;
  generated_at: string;
}

export interface EducationUnderstandingReviewRequest {
  understanding: 'understood' | 'partial' | 'not_understood';
  need_retell: boolean;
  comment: string;
}

export interface SendDialogMessageRequest {
  session_id: string;
  task_id: string;
  content: string;
  client_message_id: string;
  input_mode: 'text' | 'voice';
}

export interface DialogMessageDto {
  message_id?: string;
  message_no?: string;
  session_id?: ApiId;
  turn_no: number;
  role?: 'assistant' | 'ai' | 'patient' | 'user' | 'system';
  role_type?: string;
  message_type?: string;
  cicare_stage?: string;
  intent_type?: string;
  content_text?: string;
  audio_url?: string;
  asr_text?: string;
  tts_text?: string;
  occurred_at?: string;
  related_question_ids?: ApiId[];
}

export interface DialogHistoryResponse {
  session_id?: ApiId;
  session_no?: ApiId;
  task_id?: ApiId;
  task_no?: string;
  session_status?: string;
  current_cicare_stage?: string;
  answered_question_count?: number;
  total_question_count?: number;
  ai_summary?: string;
  messages: DialogMessageDto[];
}

export interface ExtractedFieldDto {
  field_id?: ApiId;
  question_id: ApiId;
  question_code: string;
  question_text: string;
  answer_type?: string;
  options?: Array<{ code: string; label: string; value?: string; score?: number | null }>;
  answer_text?: string;
  answer_number?: number;
  answer_boolean?: boolean;
  selected_options?: string[];
  selected_option_labels?: string[];
  selected_option_values?: string[];
  display_value?: string;
  source_message_ids?: string[];
  confidence?: number;
  corrected?: boolean;
  invalid?: boolean;
  invalid_reason?: string;
  raw_answer?: Record<string, unknown>;
}

export interface ExtractedFieldsResponse {
  session_id: ApiId;
  fields: ExtractedFieldDto[];
  task_id?: ApiId;
  manual_intervention?: boolean;
  intervention_reason?: string;
}

export interface RatingRequest {
  task_id: string;
  message_id: string;
  reviewer_id: number;
  rating?: 'like' | 'dislike';
  score?: number;
  issue_tags: string[];
  comment?: string;
}

export interface MessageRatingDto {
  feedback_id: ApiId;
  task_id: ApiId;
  message_id: ApiId;
  reviewer_id: ApiId;
  rating: 'like' | 'dislike';
  score?: number;
  issue_tags: string[];
  comment?: string;
  reviewed_at: string;
}

export interface MessageRatingListResponse {
  items: MessageRatingDto[];
}

export interface QualityReviewRequest {
  task_id: string;
  reviewer_id: number;
  dialogue_scores: Record<string, number>;
  assessment_scores: Record<string, number>;
  dialogue_comments?: Record<string, string>;
  assessment_comments?: Record<string, string>;
  evidence_message_ids?: Record<string, string[]>;
  evidence_question_ids?: Record<string, string[]>;
  comment?: string;
}

export interface QualityReviewDto {
  task_id: ApiId;
  reviewer_id: ApiId;
  dialogue_scores: Record<string, number>;
  assessment_scores: Record<string, number>;
  dialogue_comments?: Record<string, string>;
  assessment_comments?: Record<string, string>;
  comment?: string;
  submitted_at?: string;
}

export interface ConsentSignRequest {
  task_id: string;
  participant_name: string;
  decision: 'agreed' | 'refused' | 'needs_explanation';
  signature_data?: string;
  clauses: ConsentClause[];
}

export interface HandoffRequest {
  task_id: string;
  reason: string;
  client_invocation_id?: string;
}

export type SseEventType =
  | 'session_snapshot'
  | 'session_status'
  | 'user_transcript_delta'
  | 'user_transcript_completed'
  | 'patient_audio_delta'
  | 'assistant_message_started'
  | 'assistant_text_delta'
  | 'assistant_audio_delta'
  | 'assistant_message_completed'
  | 'extraction_updated'
  | 'progress_updated'
  | 'education_triggered'
  | 'education_status_updated'
  | 'consent_triggered'
  | 'consent_status_updated'
  | 'handoff_requested'
  | 'handoff_resolved'
  | 'task_status_updated'
  | 'error'
  | 'heartbeat';

export interface SseEnvelope<TPayload = Record<string, unknown>> {
  event_id: string;
  stream_id?: string;
  event_type: SseEventType;
  task_id: string;
  session_id?: string;
  message_id?: string;
  occurred_at: string;
  payload: TPayload;
}

export type VoiceClientMessage =
  | {
      type: 'start';
      task_id: string;
      session_id: string;
      format: 'pcm_s16le';
      sample_rate: 16000;
      channels: 1;
    }
  | { type: 'commit' }
  | { type: 'interrupt' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'confirm_transcript'; transcript_id: string }
  | { type: 'retry_transcript'; transcript_id: string }
  | { type: 'close' };

export type VoiceServerMessage =
  | { type: 'ready' }
  | { type: 'mode'; turn_detection: 'server_vad' | 'smart_turn' | 'manual' }
  | { type: 'speech_started' }
  | { type: 'speech_stopped' }
  | { type: 'interrupted' }
  | { type: 'response_completed'; response_id?: string }
  | {
      type: 'state';
      state:
        | 'listening'
        | 'transcribing'
        | 'thinking'
        | 'speaking'
        | 'paused';
    }
  | { type: 'audio'; sequence: number; sample_rate: number; audio_base64: string }
  | {
      type: 'transcript_ready';
      transcript_id: string;
      text: string;
      turn_no: number;
      message_id?: string;
      audio_url?: string | null;
      is_final: boolean;
    }
  | { type: 'transcript_confirmed'; transcript_id: string }
  | { type: 'transcript_discarded'; transcript_id: string }
  | { type: 'error'; code?: string; message: string }
  | { type: 'closed' };
export interface ScaleReleaseDto {
  id: number;
  scale_id: number;
  scale_code: string;
  name: string;
  version_code: string;
  status: string;
  content_hash: string;
  upload_staff_id: number;
  latest_event_id: number;
  source: string;
  snapshot: Record<string, unknown> | null;
  events: { id: number; action: string; operator: string; operator_role: string; comment: string; created_at: string }[];
}

/**
 * 干预计划 DTO —— 对齐 B1 正式契约（`docs/api/B方B1干预计划与B2复评`）。
 *
 * 四段内容与生命周期字段平铺；version_no 是历史版本序号，lock_version 是并发令牌，
 * 编辑 / 提交 / 医生决定时把 lock_version 作为 expected_version_no 回传。
 */
export interface StaffRefDto {
  staff_id: number;
  staff_name: string;
  role_code?: string | null;
  staff_no?: string | null;
}

export interface PlanProblemDto {
  description: string;
  source_type: string;
  source_ref: string | null;
}

export interface PlanGoalDto {
  description: string;
  target_value: string | null;
  due_date: string | null;
  problem_index: number | null;
}

export interface PlanMeasureDto {
  description: string;
  responsible_role: string | null;
  responsible_name: string | null;
  frequency: string | null;
  due_date: string | null;
  problem_index: number | null;
}

export interface PlanReferralDto {
  department: string;
  reason: string;
  appointment_date: string | null;
  problem_index: number | null;
}

export interface PlanDecisionDto {
  state: string;
  operator: StaffRefDto | null;
  at: string;
  note: string;
}

export interface PlanCapabilitiesDto {
  can_edit: boolean;
  can_submit: boolean;
  can_confirm: boolean;
  can_create_revision: boolean;
}

export interface InterventionPlanDto {
  id: number;
  plan_id: number | null;
  plan_no: string;
  task_id: number;
  task_no: string;
  patient_id: number;
  patient_name: string;
  version_no: number;
  lock_version: number;
  previous_version_id: number | null;
  state: string;
  problems: PlanProblemDto[];
  goals: PlanGoalDto[];
  measures: PlanMeasureDto[];
  referrals: PlanReferralDto[];
  reassessment_date: string | null;
  created_by: StaffRefDto | null;
  revision_reason: string | null;
  submitted_by: StaffRefDto | null;
  submitted_at: string | null;
  confirmed_by: StaffRefDto | null;
  confirmed_at: string | null;
  decided_by: StaffRefDto | null;
  decided_at: string | null;
  decision_note: string | null;
  decisions: PlanDecisionDto[];
  created_at: string;
  updated_at: string;
  capabilities: PlanCapabilitiesDto;
}

/**
 * 复评 DTO —— 对齐 B2 正式契约（`/api/reassessments*`）。
 *
 * 口径取自 B 的实现代码：工具只有 pending / collected 两态；options 带 suggested_date；
 * 详情带 collection_task_id 与每个工具的 source/collection 实例 id；comparison 的
 * score_change 仅在无版本差异、两侧 result_kind 都是 score、total_score 双非 null 时给值。
 */
export interface HistoricalResultDto {
  submission_id: number;
  assessment_instance_id: number;
  assessed_at: string;
  scale_version_code: string | null;
  scale_version_hash: string | null;
  result: Record<string, unknown>;
  missing_fields: string[];
}

export interface ReassessmentOptionDto {
  tool_code: string;
  tool_name: string;
  scale_version_code: string | null;
  has_history: boolean;
}

export interface ReassessmentOptionsDto {
  source_task_id: number;
  source_plan_version_id: number | null;
  scheduled_date_min: string;
  suggested_date: string | null;
  tools: ReassessmentOptionDto[];
}

export interface ReassessmentToolDto {
  tool_code: string;
  tool_name: string;
  state: string;
  source_instance_id: number;
  collection_instance_id: number;
  previous_result: HistoricalResultDto | null;
  current_result: HistoricalResultDto | null;
}

export interface ReassessmentCapabilitiesDto {
  can_cancel: boolean;
  can_collect: boolean;
}

export interface ReassessmentBatchDto {
  id: number;
  batch_no: string;
  patient_id: number;
  patient_name: string;
  source_task_id: number;
  source_task_no: string;
  source_plan_version_id: number | null;
  collection_task_id: number;
  scheduled_date: string;
  state: string;
  tool_count: number;
  completed_count: number;
  created_by: StaffRefDto | null;
  created_at: string;
  tools: ReassessmentToolDto[];
  capabilities: ReassessmentCapabilitiesDto;
}

export interface ReassessmentComparisonItemDto {
  tool_code: string;
  tool_name: string;
  previous: HistoricalResultDto | null;
  current: HistoricalResultDto | null;
  score_change: number | null;
  level_change: { from: string | null; to: string | null } | null;
  version_diff: Record<string, { from: string | null; to: string | null }> | null;
  missing_fields: string[];
}

export interface ReassessmentComparisonDto {
  batch_id: number;
  items: ReassessmentComparisonItemDto[];
}

export interface ReassessmentCreateRequest {
  source_task_id: number;
  source_plan_version_id: number | null;
  scheduled_date: string;
  tool_codes: string[];
}

// ============================================================
// 报告归档与 PDF 导出（C8 / B3-B4）
// 口径：backend/app/api/report_archives.py、services/export_job_service.py
// ============================================================

export interface ExportSummaryDto {
  job_id: number | null;
  state: 'none' | 'pending' | 'running' | 'succeeded' | 'failed';
  error_code: string | null;
  can_retry: boolean;
}

export interface ReportArchiveCapabilitiesDto {
  can_view_history: boolean;
  can_download_word: boolean;
  can_export_pdf: boolean;
}

export interface ReportArchiveItemDto {
  report_no: string;
  task_id: number;
  task_no: string;
  patient_id: number;
  patient_name: string;
  latest_revision_id: number;
  latest_version_no: number;
  latest_state: 'draft' | 'pending_review' | 'returned' | 'signed';
  signed_revision_id: number | null;
  signed_version_no: number | null;
  signed_at: string | null;
  export: ExportSummaryDto;
  capabilities: ReportArchiveCapabilitiesDto;
  updated_at: string;
}

export interface ExportFileDto {
  file_no: string;
  original_name: string;
  media_type: string;
  byte_size: number;
  sha256: string;
}

export interface ExportJobDto {
  id: number;
  job_no: string;
  report_revision_id: number;
  task_id: number;
  export_type: 'pdf';
  state: 'pending' | 'running' | 'succeeded' | 'failed';
  attempt_count: number;
  max_attempts: number;
  error_code: string | null;
  error_message: string | null;
  requested_by_staff_id: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  file: ExportFileDto | null;
  capabilities: { can_download: boolean; can_retry: boolean };
}

export interface ExportCreateRequest {
  export_type: 'pdf';
}
