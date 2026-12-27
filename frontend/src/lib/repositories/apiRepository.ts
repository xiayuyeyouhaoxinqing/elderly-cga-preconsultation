import type {
  AssessmentConsentDto,
  AssessmentReportDto,
  AssessmentScaleDto,
  ScalePreviewDto,
  AssistanceAuthorizationDto,
  BackendTaskDto,
  CreateTaskResponse,
  DialogHistoryResponse,
  EducationMaterialConfigDto,
  EducationUnderstandingDto,
  EducationUnderstandingReviewRequest,
  ExtractedFieldsResponse,
  InHospitalPatientDto,
  InteractionRuleConfigDto,
  InteractionRuleMatchDto,
  MessageRatingListResponse,
  NursingPlanDto,
  PatientLoginResponse,
  PatientAssistantSessionDto,
  PatientNotificationDto,
  WardGuideDto,
  ConsentSnapshotDto,
  PatientRecordDto,
  QualityReviewDto,
  AssessmentScaleConfigSummaryDto,
  QuestionnaireDto,
  SseEnvelope,
  StaffLoginResponse,
} from '@/lib/api/contracts';
import { apiRequest } from '@/lib/api/httpClient';
import type { IntakeWrite, IntakeReview, Preconsultation } from '@/lib/types/preconsultation';
import type { ScalePreview } from '@/lib/types/scalePreview';
import type { ScaleRelease, ReleaseAction, ReleaseCommand } from '@/lib/types/scaleRelease';
import type { ScaleReleaseDto } from '@/lib/api/contracts';
import type { InterventionPlanDto, StaffRefDto } from '@/lib/api/contracts';
import type {
  HistoricalResultDto,
  ReassessmentBatchDto,
  ReassessmentComparisonDto,
  ReassessmentCreateRequest,
  ReassessmentOptionsDto,
} from '@/lib/api/contracts';
import type {
  InterventionDecisionAction,
  InterventionPlan,
  PlanContentInput,
  StaffRef,
} from '@/lib/types/interventionPlan';
import type {
  HistoricalResult,
  ReassessmentBatch,
  ReassessmentComparison,
  ReassessmentCreateInput,
  ReassessmentListFilters,
  ReassessmentOptions,
} from '@/lib/types/reassessment';
import { planContentToRequest } from '@/lib/interventionPlanForm';
import { useTaskStore } from '@/lib/stores/useTaskStore';
import {
  mapCreateTaskRequest,
  mapAssessmentScale,
  mapAssessmentReport,
  mapDialogHistory,
  mapEducationUnderstanding,
  mapExtractedField,
  mapInHospitalPatient,
  mapMessageRating,
  mapPatientPortal,
  mapPatientRecord,
  mapQualityReview,
  mapQuestionnaireDto,
  mapStaffUser,
  mapTaskDto,
  toReviewerId,
} from '@/lib/api/mappers';
import type {
  AssessmentScale,
  AssessmentConsent,
  AssessmentScaleConfigSummary,
  AssistanceAuthorization,
  AssistanceAuthorizationInput,
  CareTask,
  EducationMaterialConfig,
  EducationUnderstandingBoard,
  EducationUnderstandingReviewInput,
  InteractionRuleConfig,
  InteractionRuleMatch,
  NursingPlan,
  NursingPlanUpdate,
} from '@/lib/types';
import type {
  CareRepository,
  CreateTaskInput,
  PatientLoginInput,
  PatientTaskVerifyInput,
  PatientNotification,
  WardGuide,
  PatientAssistantSession,
  ConsentSnapshot,
  PatientListFilters,
  PatientRecordInput,
  PatientWithEncounter,
  StaffLoginInput,
} from '@/lib/repositories/types';

function mapScaleRelease(dto: ScaleReleaseDto): ScaleRelease {
  return { id: String(dto.id), scaleId: String(dto.scale_id), scaleCode: dto.scale_code,
    name: dto.name, versionCode: dto.version_code, status: dto.status, contentHash: dto.content_hash,
    uploadStaffId: String(dto.upload_staff_id), latestEventId: String(dto.latest_event_id),
    source: dto.source, snapshot: dto.snapshot,
    events: dto.events.map(e => ({ id: String(e.id), action: e.action, operator: e.operator,
      operatorRole: e.operator_role, comment: e.comment, createdAt: e.created_at })),
  };
}

function mapAssessmentConsent(dto: AssessmentConsentDto): AssessmentConsent {
  return {
    recordId: String(dto.record_id),
    title: dto.title,
    version: dto.version,
    fullText: dto.full_text,
    status: dto.status,
    decidedAt: dto.decided_at ?? undefined,
  };
}

function mapAssistanceAuthorization(
  dto: AssistanceAuthorizationDto
): AssistanceAuthorization {
  return {
    status: dto.status,
    helperName: dto.helper_name ?? undefined,
    helperRelation: dto.helper_relation ?? undefined,
    helperContactMasked: dto.helper_contact_masked ?? undefined,
    scope: dto.scope ?? [],
    authorizedAt: dto.authorized_at ?? undefined,
    revokedAt: dto.revoked_at ?? undefined,
    revokeReason: dto.revoke_reason ?? undefined,
    scopeOptions: dto.scope_options ?? [],
    relationOptions: dto.relation_options ?? [],
    nonAssistable: dto.non_assistable ?? [],
  };
}

function mapEducationMaterial(
  item: EducationMaterialConfigDto
): EducationMaterialConfig {
  return {
    id: String(item.id),
    versionId: String(item.version_id),
    unitId: String(item.unit_id),
    category: item.category,
    title: item.title,
    documentVersion: item.document_version,
    originalContent: item.original_content,
    patientContent: item.patient_content,
    spokenContent: item.spoken_content,
    sourceName: item.source_name ?? undefined,
    priority: item.priority,
    requiresAcknowledgement: item.requires_acknowledgement,
    autoPlay: item.auto_play,
    enabled: item.enabled,
  };
}

function mapPatientNotification(dto: PatientNotificationDto): PatientNotification {
  return {
    id: String(dto.id),
    notificationNo: dto.notification_no,
    notificationType: dto.notification_type,
    title: dto.title,
    content: dto.content,
    priority: dto.priority,
    payload: dto.payload ?? {},
    readAt: dto.read_at ?? undefined,
    createdAt: dto.created_at,
  };
}

function mapWardGuide(dto: WardGuideDto): WardGuide {
  return {
    id: String(dto.id),
    guideCode: dto.guide_code,
    category: dto.category,
    title: dto.title,
    content: dto.content,
    departmentName: dto.department_name ?? undefined,
    wardName: dto.ward_name ?? undefined,
    sortNo: dto.sort_no,
  };
}

function mapAssistantSession(
  dto: PatientAssistantSessionDto
): PatientAssistantSession {
  return {
    sessionNo: dto.session_no,
    channelType: dto.channel_type,
    sessionStatus: dto.session_status,
    handoffRequired: dto.handoff_required,
    handoffReason: dto.handoff_reason ?? undefined,
    messages: dto.messages.map((message) => ({
      messageNo: message.message_no,
      role: message.role,
      content: message.content,
      resultStatus: message.result_status ?? undefined,
      sourceGuideId:
        message.source_guide_id === null ||
        message.source_guide_id === undefined
          ? undefined
          : String(message.source_guide_id),
      occurredAt: message.occurred_at,
    })),
  };
}

function mapConsentSnapshot(dto: ConsentSnapshotDto): ConsentSnapshot {
  return {
    taskNo: dto.task_no,
    recordId: dto.record_id,
    consentCode: dto.consent_code,
    consentName: dto.consent_name,
    consentType: dto.consent_type,
    documentVersion: dto.document_version,
    fullText: dto.full_text,
    recordStatus: dto.record_status,
    patientConfirmed: dto.patient_confirmed,
    participantType: dto.participant_type,
    clauses: dto.clauses ?? [],
    confirmations: dto.confirmations ?? [],
    playback: dto.playback ?? [],
    participants: dto.participants ?? [],
    signatures: dto.signatures ?? [],
  };
}

function toBackendEncounterStatus(
  status: PatientRecordInput['encounter']['encounterStatus']
): '待入院' | '在院' | '已出院' | '取消' {
  if (status === 'pending_admission') return '待入院';
  if (status === 'in_hospital') return '在院';
  if (status === 'cancelled') return '取消';
  return '已出院';
}

function patientRecordBody(input: PatientRecordInput, updating: boolean) {
  return {
    patient: {
      his_patient_id: input.patient.hisPatientId || null,
      patient_name: input.patient.name,
      sex:
        input.patient.gender === 'male'
          ? '男'
          : input.patient.gender === 'female'
            ? '女'
            : '其他',
      birthday: input.patient.birthday,
      ...(input.patient.idCardNo
        ? { id_card_no: input.patient.idCardNo }
        : {}),
      phone: input.patient.phone,
      emergency_contact_name: input.patient.emergencyContactName || null,
      emergency_contact_relation:
        input.patient.emergencyContactRelation || null,
      emergency_contact_phone: input.patient.emergencyContactPhone || null,
      address: input.patient.address || null,
    },
    encounter: {
      ...(updating
        ? { id: Number(input.encounter.id) }
        : {}),
      inpatient_no: input.encounter.inpatientNo,
      department_code: input.encounter.departmentCode || null,
      department_name: input.encounter.department,
      ward_name: input.encounter.ward,
      bed_no: input.encounter.bedNo,
      admission_time: input.encounter.admissionDate,
      discharge_time: input.encounter.dischargeDate || null,
      encounter_status: toBackendEncounterStatus(
        input.encounter.encounterStatus
      ),
      diagnosis_snapshot: {
        primary: input.encounter.primaryDiagnosis,
        secondary: input.encounter.secondaryDiagnoses,
        risk_note: input.encounter.riskNote || '',
      },
      admission_source: input.encounter.admissionSource || null,
      nursing_level: input.encounter.nursingLevel || null,
      insurance_type: input.encounter.insuranceType || null,
      allergy_summary: input.encounter.allergySummary || null,
    },
  };
}

function mapInteractionRule(
  item: InteractionRuleConfigDto
): InteractionRuleConfig {
  return {
    id: String(item.id),
    ruleCode: item.rule_code,
    ruleName: item.rule_name,
    scopeType: item.scope_type,
    scopeId:
      item.scope_id === null || item.scope_id === undefined
        ? undefined
        : String(item.scope_id),
    keywords: item.keywords,
    patterns: item.patterns,
    actionType: item.action_type,
    prompt: item.prompt,
    tags: item.tags,
    priority: item.priority,
    enabled: item.enabled,
  };
}

function mapInteractionRuleMatch(
  item: InteractionRuleMatchDto
): InteractionRuleMatch {
  return {
    ruleCode: item.rule_code,
    ruleName: item.rule_name,
    matchedTerms: item.matched_terms,
    actionType: item.action_type,
    prompt: item.prompt,
    priority: item.priority,
  };
}

function mapScaleConfigSummary(
  item: AssessmentScaleConfigSummaryDto
): AssessmentScaleConfigSummary {
  return {
    id: String(item.id),
    scaleCode: item.scale_code,
    scaleName: item.scale_name,
    scaleType: item.scale_type,
    clinicalPurpose: item.clinical_purpose ?? undefined,
    status: item.status,
    versionId: String(item.version_id),
    versionCode: item.version_code,
    versionName: item.version_name,
    publishStatus: item.publish_status,
    sectionCount: item.section_count,
    questionCount: item.question_count,
    optionCount: item.option_count,
    ruleCount: item.rule_count,
    actionCount: item.action_count,
  };
}

function mapNursingPlan(item: NursingPlanDto): NursingPlan {
  return {
    id: Number(item.id),
    taskId: Number(item.task_id),
    planNo: item.plan_no,
    planStatus: item.plan_status,
    riskSummary: item.risk_summary,
    educationSummary: item.education_summary,
    handoverSummary: item.handover_summary,
    generatedBy: item.generated_by,
    confirmedBy:
      item.confirmed_by === null || item.confirmed_by === undefined
        ? null
        : Number(item.confirmed_by),
    confirmedAt: item.confirmed_at ?? null,
    profile: {
      id: Number(item.profile.id),
      profileNo: item.profile.profile_no,
      sourceSubmissionIds: item.profile.source_submission_ids.map(Number),
      cooperationLevel: item.profile.cooperation_level,
      cognitionLevel: item.profile.cognition_level,
      selfCareLevel: item.profile.self_care_level,
      fallRiskLevel: item.profile.fall_risk_level,
      pressureRiskLevel: item.profile.pressure_risk_level,
      nutritionRiskLevel: item.profile.nutrition_risk_level,
      communicationLevel: item.profile.communication_level,
      educationNeedLevel: item.profile.education_need_level,
      detail: item.profile.profile_detail,
      generatedBy: item.profile.generated_by,
      generatedAt: item.profile.generated_at,
    },
    items: item.items.map((planItem) => ({
      id: Number(planItem.id),
      itemType: planItem.item_type,
      itemCode: planItem.item_code,
      itemContent: planItem.item_content,
      sourceType: planItem.source_type,
      sourceId: planItem.source_id ?? null,
      priority:
        planItem.priority === 'high' || planItem.priority === 'low'
          ? planItem.priority
          : 'medium',
      nurseAction:
        planItem.nurse_action === 'accepted' ||
        planItem.nurse_action === 'modified' ||
        planItem.nurse_action === 'rejected'
          ? planItem.nurse_action
          : 'pending',
      nurseComment: planItem.nurse_comment ?? null,
    })),
  };
}

function mapStaffRef(item: StaffRefDto | null | undefined): StaffRef | null {
  if (!item) return null;
  return {
    staffId: Number(item.staff_id),
    name: item.staff_name,
    roleCode: item.role_code ?? null,
    staffNo: item.staff_no ?? null,
  };
}

function mapInterventionPlan(item: InterventionPlanDto): InterventionPlan {
  const idOrNull = (value: number | null | undefined) =>
    value === null || value === undefined ? null : Number(value);
  return {
    id: Number(item.id),
    planId: idOrNull(item.plan_id),
    planNo: item.plan_no,
    taskId: String(item.task_id),
    taskNo: item.task_no,
    patientId: Number(item.patient_id),
    patientName: item.patient_name,
    versionNo: Number(item.version_no),
    lockVersion: Number(item.lock_version),
    previousVersionId: idOrNull(item.previous_version_id),
    state: item.state,
    problems: (item.problems ?? []).map((problem) => ({
      description: problem.description,
      sourceType: problem.source_type ?? '',
      sourceRef: problem.source_ref ?? null,
    })),
    goals: (item.goals ?? []).map((goal) => ({
      description: goal.description,
      targetValue: goal.target_value ?? null,
      dueDate: goal.due_date ?? null,
      problemIndex: idOrNull(goal.problem_index),
    })),
    measures: (item.measures ?? []).map((measure) => ({
      description: measure.description,
      responsibleRole: measure.responsible_role ?? null,
      responsibleName: measure.responsible_name ?? null,
      frequency: measure.frequency ?? null,
      dueDate: measure.due_date ?? null,
      problemIndex: idOrNull(measure.problem_index),
    })),
    referrals: (item.referrals ?? []).map((referral) => ({
      department: referral.department,
      reason: referral.reason,
      appointmentDate: referral.appointment_date ?? null,
      problemIndex: idOrNull(referral.problem_index),
    })),
    reassessmentDate: item.reassessment_date ?? null,
    createdBy: mapStaffRef(item.created_by),
    revisionReason: item.revision_reason ?? null,
    submittedBy: mapStaffRef(item.submitted_by),
    submittedAt: item.submitted_at ?? null,
    confirmedBy: mapStaffRef(item.confirmed_by),
    confirmedAt: item.confirmed_at ?? null,
    decidedBy: mapStaffRef(item.decided_by),
    decidedAt: item.decided_at ?? null,
    decisionNote: item.decision_note ?? null,
    decisions: (item.decisions ?? []).map((decision) => ({
      state: decision.state,
      operator: mapStaffRef(decision.operator),
      at: decision.at,
      note: decision.note,
    })),
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    capabilities: {
      canEdit: Boolean(item.capabilities?.can_edit),
      canSubmit: Boolean(item.capabilities?.can_submit),
      canConfirm: Boolean(item.capabilities?.can_confirm),
      canCreateRevision: Boolean(item.capabilities?.can_create_revision),
    },
  };
}

function mapHistoricalResult(
  item: HistoricalResultDto | null | undefined
): HistoricalResult | null {
  if (!item) return null;
  return {
    submissionId: Number(item.submission_id),
    assessmentInstanceId: Number(item.assessment_instance_id),
    assessedAt: item.assessed_at,
    scaleVersionCode: item.scale_version_code ?? null,
    scaleVersionHash: item.scale_version_hash ?? null,
    result: (item.result ?? {}) as HistoricalResult['result'],
    missingFields: item.missing_fields ?? [],
  };
}

function mapReassessmentBatch(item: ReassessmentBatchDto): ReassessmentBatch {
  return {
    id: Number(item.id),
    batchNo: item.batch_no,
    patientId: Number(item.patient_id),
    patientName: item.patient_name,
    sourceTaskId: Number(item.source_task_id),
    sourceTaskNo: item.source_task_no,
    sourcePlanVersionId:
      item.source_plan_version_id === null || item.source_plan_version_id === undefined
        ? null
        : Number(item.source_plan_version_id),
    collectionTaskId: Number(item.collection_task_id),
    scheduledDate: item.scheduled_date,
    state: item.state as ReassessmentBatch['state'],
    toolCount: Number(item.tool_count ?? 0),
    completedCount: Number(item.completed_count ?? 0),
    createdBy: mapStaffRef(item.created_by),
    createdAt: item.created_at,
    tools: (item.tools ?? []).map((tool) => ({
      toolCode: tool.tool_code,
      toolName: tool.tool_name,
      state: tool.state as ReassessmentBatch['tools'][number]['state'],
      sourceInstanceId: Number(tool.source_instance_id),
      collectionInstanceId: Number(tool.collection_instance_id),
      previousResult: mapHistoricalResult(tool.previous_result),
      currentResult: mapHistoricalResult(tool.current_result),
    })),
    capabilities: {
      canCancel: Boolean(item.capabilities?.can_cancel),
      canCollect: Boolean(item.capabilities?.can_collect),
    },
  };
}

function mapReassessmentComparison(item: ReassessmentComparisonDto): ReassessmentComparison {
  return {
    batchId: Number(item.batch_id),
    items: (item.items ?? []).map((row) => ({
      toolCode: row.tool_code,
      toolName: row.tool_name,
      previous: mapHistoricalResult(row.previous),
      current: mapHistoricalResult(row.current),
      scoreChange: row.score_change === null || row.score_change === undefined
        ? null
        : Number(row.score_change),
      levelChange: row.level_change
        ? { from: row.level_change.from ?? null, to: row.level_change.to ?? null }
        : null,
      versionDiff: row.version_diff ?? null,
      missingFields: row.missing_fields ?? [],
    })),
  };
}

function buildTaskFallback(
  input: CreateTaskInput,
  response: CreateTaskResponse
): CareTask {
  return {
    id: String(response.task_id),
    taskNo: response.task_no,
    sessionId:
      response.session_id === undefined
        ? undefined
        : String(response.session_id),
    patientId: input.patient.id,
    encounterId: input.encounter.id,
    encounterNo: input.encounter.inpatientNo,
    patientName: input.patient.name,
    bedNo: input.encounter.bedNo,
    department: input.encounter.department,
    wardName: input.encounter.ward,
    taskType: input.assessmentScene === 'outpatient' ? '门诊评估任务' : '入院评估任务包',
    collectionMode: input.collectionMode,
    taskStatus: response.status ?? 'pending',
    assignedNurseId: input.nurseId,
    assignedNurseName: input.nurseName,
    scaleName: '入院评估任务包',
    scaleVersion: 'v1.0',
    scaleIds: input.scaleIds,
    scaleNames: input.scaleNames,
    participantType: input.participantType,
    participantName: input.participantName,
    relationshipToPatient: input.relationshipToPatient,
    assessmentScene: input.assessmentScene,
    consentRequired: input.consentRequired,
    educationTopics: input.educationTopics,
    plannedStartTime: input.plannedStartTime,
    notes: input.notes,
    createdAt: new Date().toISOString(),
    progress: { current: 0, total: input.scaleIds.length },
  };
}

export class ApiCareRepository implements CareRepository {
  async listScaleReleases(beforeId?: string, signal?: AbortSignal): Promise<ScaleRelease[]> {
    const query = beforeId ? `?${new URLSearchParams({ before_id: beforeId })}` : '';
    const dto = await apiRequest<ScaleReleaseDto[]>(`/api/scale-releases${query}`, { signal });
    return dto.map(mapScaleRelease);
  }

  async getScaleRelease(versionId: string, signal?: AbortSignal): Promise<ScaleRelease> {
    return mapScaleRelease(await apiRequest<ScaleReleaseDto>(`/api/scale-releases/${encodeURIComponent(versionId)}`, { signal }));
  }

  async uploadScaleRelease(rawJson: string): Promise<ScaleRelease> {
    return mapScaleRelease(await apiRequest<ScaleReleaseDto>('/api/scale-releases', { method: 'POST', rawJson }));
  }

  async changeScaleRelease(versionId: string, action: ReleaseAction, input: ReleaseCommand): Promise<ScaleRelease> {
    return mapScaleRelease(await apiRequest<ScaleReleaseDto>(`/api/scale-releases/${encodeURIComponent(versionId)}/${action}`, {
      method: 'POST', body: { expected_event_id: Number(input.expectedEventId), expected_content_hash: input.expectedContentHash,
        comment: input.comment, clinical_source_confirmed: input.clinicalSourceConfirmed },
    }));
  }

  async getPreconsultation(taskId: string, signal?: AbortSignal) {
    const result = await apiRequest<Omit<Preconsultation, 'task_id'> & { task_id: number }>(
      `/api/tasks/${encodeURIComponent(taskId)}/preconsultation`, { signal }
    );
    return { ...result, task_id: String(result.task_id) };
  }

  async savePreconsultation(taskId: string, input: IntakeWrite) {
    const result = await apiRequest<Omit<Preconsultation, 'task_id'> & { task_id: number }>(
      `/api/tasks/${encodeURIComponent(taskId)}/preconsultation`, { method: 'PUT', body: input }
    );
    return { ...result, task_id: String(result.task_id) };
  }

  async reviewPreconsultation(taskId: string, input: IntakeReview) {
    const result = await apiRequest<Omit<Preconsultation, 'task_id'> & { task_id: number }>(
      `/api/tasks/${encodeURIComponent(taskId)}/preconsultation/review`, { method: 'POST', body: input }
    );
    return { ...result, task_id: String(result.task_id) };
  }
  async getAssessmentConsent(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<AssessmentConsentDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/assessment-consent`, { signal }
    );
    return mapAssessmentConsent(response);
  }

  async decideAssessmentConsent(
    taskId: string, consent: AssessmentConsent, decision: 'agree' | 'decline'
  ) {
    const response = await apiRequest<AssessmentConsentDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/assessment-consent`,
      { method: 'PUT', body: { record_id: consent.recordId, version: consent.version, decision } }
    );
    return mapAssessmentConsent(response);
  }

  async getAssistanceAuthorization(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<AssistanceAuthorizationDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/assistance-authorization`, { signal }
    );
    return mapAssistanceAuthorization(response);
  }

  async authorizeAssistance(taskId: string, input: AssistanceAuthorizationInput) {
    const response = await apiRequest<AssistanceAuthorizationDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/assistance-authorization`,
      {
        method: 'PUT',
        body: {
          helper_name: input.helperName,
          helper_relation: input.helperRelation,
          helper_phone: input.helperPhone || null,
          scope: input.scope,
          confirmed_by_patient: true,
        },
      }
    );
    return mapAssistanceAuthorization(response);
  }

  async revokeAssistance(taskId: string, reason?: string) {
    const response = await apiRequest<AssistanceAuthorizationDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/assistance-authorization/revoke`,
      { method: 'POST', body: { reason: reason || null } }
    );
    return mapAssistanceAuthorization(response);
  }

  async listPatients(
    filters: PatientListFilters = {},
    signal?: AbortSignal
  ): Promise<PatientWithEncounter[]> {
    const query = new URLSearchParams();
    if (filters.patientId) query.set('patient_id', filters.patientId);
    if (filters.keyword) query.set('keyword', filters.keyword);
    if (filters.status !== undefined) query.set('status', filters.status);
    if (filters.departmentName) {
      query.set('department_name', filters.departmentName);
    }
    if (filters.wardName) query.set('ward_name', filters.wardName);
    const suffix = query.size ? `?${query.toString()}` : '';
    const response = await apiRequest<PatientRecordDto[]>(
      `/api/patients${suffix}`,
      { signal }
    );
    return response.map(mapPatientRecord);
  }

  async listInHospitalPatients(
    signal?: AbortSignal
  ): Promise<PatientWithEncounter[]> {
    const response = await apiRequest<InHospitalPatientDto[]>(
      '/api/patients/in-hospital',
      { signal }
    );
    return response.map(mapInHospitalPatient);
  }

  async getPatient(patientId: string, signal?: AbortSignal) {
    const response = await apiRequest<PatientRecordDto>(
      `/api/patients/${encodeURIComponent(patientId)}`,
      { signal }
    );
    return mapPatientRecord(response);
  }

  async registerOutpatient(patientId: string, departmentName: string) {
    const record = await apiRequest<PatientRecordDto>(
      `/api/patients/${encodeURIComponent(patientId)}/outpatient-encounters`,
      { method: 'POST', body: { department_name: departmentName } }
    );
    return mapPatientRecord(record);
  }

  async closeOutpatient(encounterId: string) {
    await apiRequest<null>(
      `/api/patients/outpatient-encounters/${encodeURIComponent(encounterId)}/close`,
      { method: 'POST' }
    );
  }

  async createPatient(input: PatientRecordInput, signal?: AbortSignal) {
    const response = await apiRequest<PatientRecordDto>('/api/patients', {
      method: 'POST',
      body: patientRecordBody(input, false),
      signal,
    });
    return mapPatientRecord(response);
  }

  async updatePatient(
    patientId: string,
    input: PatientRecordInput,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<PatientRecordDto>(
      `/api/patients/${encodeURIComponent(patientId)}`,
      {
        method: 'PUT',
        body: patientRecordBody(input, true),
        signal,
      }
    );
    return mapPatientRecord(response);
  }

  async listScales(signal?: AbortSignal, filters?: { keyword?: string }): Promise<AssessmentScale[]> {
    const keyword = filters?.keyword?.trim();
    const path = keyword ? `/api/scales?${new URLSearchParams({ keyword })}` : '/api/scales';
    const response = await apiRequest<AssessmentScaleDto[]>(path, {
      signal,
    });
    return response.map(mapAssessmentScale);
  }

  async previewScale(scaleId: string, versionCode: string, signal?: AbortSignal): Promise<ScalePreview> {
    const dto = await apiRequest<ScalePreviewDto>(
      `/api/scales/${encodeURIComponent(scaleId)}/preview?${new URLSearchParams({ version_code: versionCode })}`,
      { signal }
    );
    return {
      ...mapAssessmentScale(dto), versionId: String(dto.version_id),
      sections: dto.sections.map((section) => ({
        id: section.id === null ? null : String(section.id), name: section.name,
        conditional: section.conditional,
        questions: section.questions.map((question) => ({
          id: String(question.id), text: question.text, questionType: question.question_type,
          required: question.required, derived: question.derived, unit: question.unit ?? undefined,
          options: question.options,
        })),
      })),
    };
  }

  async listEducationMaterials(signal?: AbortSignal) {
    const response = await apiRequest<EducationMaterialConfigDto[]>(
      '/api/system-config/education-materials',
      { signal }
    );
    return response.map(mapEducationMaterial);
  }

  async updateEducationMaterial(
    materialId: string,
    input: Parameters<CareRepository['updateEducationMaterial']>[1],
    signal?: AbortSignal
  ) {
    const response = await apiRequest<EducationMaterialConfigDto>(
      `/api/system-config/education-materials/${encodeURIComponent(materialId)}`,
      {
        method: 'PUT',
        body: {
          title: input.title,
          document_version: input.documentVersion,
          original_content: input.originalContent,
          patient_content: input.patientContent,
          spoken_content: input.spokenContent,
          source_name: input.sourceName || null,
          priority: input.priority,
          requires_acknowledgement: input.requiresAcknowledgement,
          auto_play: input.autoPlay,
          enabled: input.enabled,
        },
        signal,
      }
    );
    return mapEducationMaterial(response);
  }

  async listInteractionRules(signal?: AbortSignal) {
    const response = await apiRequest<InteractionRuleConfigDto[]>(
      '/api/system-config/interaction-rules',
      { signal }
    );
    return response.map(mapInteractionRule);
  }

  async updateInteractionRule(
    ruleId: string,
    input: Parameters<CareRepository['updateInteractionRule']>[1],
    signal?: AbortSignal
  ) {
    const response = await apiRequest<InteractionRuleConfigDto>(
      `/api/system-config/interaction-rules/${encodeURIComponent(ruleId)}`,
      {
        method: 'PUT',
        body: {
          rule_name: input.ruleName,
          scope_type: input.scopeType,
          scope_id: input.scopeId ? Number(input.scopeId) : null,
          keywords: input.keywords,
          patterns: input.patterns,
          action_type: input.actionType,
          prompt: input.prompt,
          tags: input.tags,
          priority: input.priority,
          enabled: input.enabled,
        },
        signal,
      }
    );
    return mapInteractionRule(response);
  }

  async testInteractionRules(text: string, signal?: AbortSignal) {
    const response = await apiRequest<InteractionRuleMatchDto[]>(
      '/api/system-config/interaction-rules/test',
      { method: 'POST', body: { text }, signal }
    );
    return response.map(mapInteractionRuleMatch);
  }

  async listScaleConfigs(signal?: AbortSignal) {
    const response = await apiRequest<AssessmentScaleConfigSummaryDto[]>(
      '/api/system-config/scales',
      { signal }
    );
    return response.map(mapScaleConfigSummary);
  }

  async getScaleConfig(scaleId: string, signal?: AbortSignal) {
    return apiRequest<
      Awaited<ReturnType<CareRepository['getScaleConfig']>>
    >(`/api/system-config/scales/${encodeURIComponent(scaleId)}`, { signal });
  }

  async updateScaleConfig(
    scaleId: string,
    input: Parameters<CareRepository['updateScaleConfig']>[1],
    signal?: AbortSignal
  ) {
    return apiRequest<
      Awaited<ReturnType<CareRepository['updateScaleConfig']>>
    >(`/api/system-config/scales/${encodeURIComponent(scaleId)}`, {
      method: 'PUT',
      body: input,
      signal,
    });
  }

  async loginPatient(input: PatientLoginInput, signal?: AbortSignal) {
    const response = await apiRequest<PatientLoginResponse>(
      '/api/patients/login',
      {
        method: 'POST',
        body: {
          id_card_no: input.idCardNo,
          phone: input.phone,
          encounter_kind: input.encounterKind,
        },
        signal,
      }
    );
    return mapPatientPortal(response);
  }

  async verifyPatientTask(
    input: PatientTaskVerifyInput,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<PatientLoginResponse>(
      '/api/patients/verify-task',
      {
        method: 'POST',
        body: {
          task_no: input.taskNo,
          id_card_suffix: input.idCardSuffix,
        },
        signal,
      }
    );
    return mapPatientPortal(response);
  }

  async verifyPatientScanToken(token: string, signal?: AbortSignal) {
    const response = await apiRequest<PatientLoginResponse>(
      '/api/patients/scan/verify',
      {
        method: 'POST',
        body: { token },
        signal,
      }
    );
    return mapPatientPortal(response);
  }

  async listPatientNotifications(
    unreadOnly = false,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<{
      items: PatientNotificationDto[];
      unread_count: number;
    }>(
      `/api/patient-notifications?unread_only=${String(unreadOnly)}`,
      { signal }
    );
    return {
      items: response.items.map(mapPatientNotification),
      unreadCount: response.unread_count,
    };
  }

  async markPatientNotificationRead(
    notificationId: string,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<PatientNotificationDto>(
      `/api/patient-notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'POST', signal }
    );
    return mapPatientNotification(response);
  }

  async listPatientWardGuide(signal?: AbortSignal) {
    const response = await apiRequest<WardGuideDto[]>(
      '/api/patient-ward-guide',
      { signal }
    );
    return response.map(mapWardGuide);
  }

  async createPatientAssistantSession(
    channelType: 'text' | 'voice' = 'text',
    signal?: AbortSignal
  ) {
    const response = await apiRequest<PatientAssistantSessionDto>(
      '/api/patient-assistant/sessions',
      { method: 'POST', body: { channel_type: channelType }, signal }
    );
    return mapAssistantSession(response);
  }

  async getPatientAssistantSession(
    sessionNo: string,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<PatientAssistantSessionDto>(
      `/api/patient-assistant/sessions/${encodeURIComponent(sessionNo)}`,
      { signal }
    );
    return mapAssistantSession(response);
  }

  async sendPatientAssistantMessage(
    sessionNo: string,
    content: string,
    clientMessageId?: string,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<PatientAssistantSessionDto>(
      `/api/patient-assistant/sessions/${encodeURIComponent(sessionNo)}/messages`,
      {
        method: 'POST',
        body: { content, client_message_id: clientMessageId },
        signal,
      }
    );
    return mapAssistantSession(response);
  }

  async getConsentSnapshot(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<ConsentSnapshotDto>(
      `/api/consent-forms/${encodeURIComponent(taskId)}/snapshot`,
      { signal }
    );
    return mapConsentSnapshot(response);
  }

  async recordConsentPlayback(
    taskId: string,
    input: {
      clauseId: number;
      eventType: 'start' | 'pause' | 'resume' | 'complete' | 'replay';
      positionSeconds: number;
      clientInvocationId?: string;
    },
    signal?: AbortSignal
  ) {
    return apiRequest<Record<string, unknown>>(
      `/api/consent-forms/${encodeURIComponent(taskId)}/playback`,
      {
        method: 'POST',
        body: {
          clause_id: input.clauseId,
          event_type: input.eventType,
          position_seconds: input.positionSeconds,
          client_invocation_id: input.clientInvocationId,
        },
        signal,
      }
    );
  }

  async confirmConsentClause(
    taskId: string,
    clauseId: number,
    input: {
      confirmationResult: '已理解并确认' | '未理解' | '拒绝' | '不确定';
      patientReply?: string;
    },
    signal?: AbortSignal
  ) {
    return apiRequest<Record<string, unknown>>(
      `/api/consent-forms/${encodeURIComponent(taskId)}/clauses/${clauseId}/confirm`,
      {
        method: 'POST',
        body: {
          confirmation_result: input.confirmationResult,
          patient_reply: input.patientReply,
        },
        signal,
      }
    );
  }

  async loginStaff(input: StaffLoginInput, signal?: AbortSignal) {
    const response = await apiRequest<StaffLoginResponse>(
      '/api/auth/staff/login',
      {
        method: 'POST',
        body: {
          staff_no: input.staffNo,
          password: input.password,
        },
        signal,
      }
    );
    return mapStaffUser(response);
  }

  async getCurrentStaff(signal?: AbortSignal) {
    const response = await apiRequest<StaffLoginResponse>(
      '/api/auth/staff/me',
      { signal }
    );
    return mapStaffUser(response);
  }

  async logoutStaff(signal?: AbortSignal) {
    await apiRequest<void>('/api/auth/staff/logout', {
      method: 'POST',
      signal,
    });
  }

  async listPatientTasks(signal?: AbortSignal) {
    const response = await apiRequest<BackendTaskDto[]>(
      '/api/patients/me/tasks',
      { signal }
    );
    return response.map(mapTaskDto);
  }

  async listMyTasks(signal?: AbortSignal) {
    const response = await apiRequest<BackendTaskDto[]>(
      '/api/tasks',
      { signal }
    );
    return response.map(mapTaskDto);
  }

  async createTask(input: CreateTaskInput, signal?: AbortSignal) {
    const response = await apiRequest<CreateTaskResponse>('/api/tasks', {
      method: 'POST',
      body: mapCreateTaskRequest({
        patient_id: input.patient.id,
        encounter_id: input.encounter.id,
        assigned_nurse_id: input.nurseId,
        scale_ids: input.scaleIds,
        collection_mode: input.collectionMode,
        participant_type: input.participantType,
        assessment_scene: input.assessmentScene,
        planned_start_time: input.plannedStartTime,
      }),
      signal,
    });
    return response.task
      ? mapTaskDto(response.task)
      : buildTaskFallback(input, response);
  }

  async getTask(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<BackendTaskDto>(
      `/api/tasks/${encodeURIComponent(taskId)}`,
      { signal }
    );
    return mapTaskDto(response);
  }

  async retryTaskPreparation(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<BackendTaskDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/preparation/retry`,
      {
        method: 'POST',
        signal,
      }
    );
    return mapTaskDto(response);
  }

  async getNursingPlan(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<NursingPlanDto | null>(
      `/api/tasks/${encodeURIComponent(taskId)}/nursing-plan`,
      { signal }
    );
    return response ? mapNursingPlan(response) : null;
  }

  async generateNursingPlan(
    taskId: string,
    force = false,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<NursingPlanDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/nursing-plan/generate`,
      {
        method: 'POST',
        body: { force },
        signal,
        // 真实模型结构化生成通常需要几十秒，不能沿用普通接口的短超时。
        timeoutMs: 120_000,
      }
    );
    return mapNursingPlan(response);
  }

  async updateNursingPlan(
    taskId: string,
    input: NursingPlanUpdate,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<NursingPlanDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/nursing-plan`,
      {
        method: 'PUT',
        body: {
          risk_summary: input.riskSummary,
          education_summary: input.educationSummary,
          handover_summary: input.handoverSummary,
          items: input.items.map((item) => ({
            id: item.id,
            item_content: item.itemContent,
            priority: item.priority,
            nurse_action: item.nurseAction,
            nurse_comment: item.nurseComment ?? null,
          })),
        },
        signal,
      }
    );
    return mapNursingPlan(response);
  }

  async confirmNursingPlan(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<NursingPlanDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/nursing-plan/confirm`,
      { method: 'POST', signal }
    );
    return mapNursingPlan(response);
  }

  async listInterventionPlans(taskId: string, state?: string, signal?: AbortSignal) {
    const numericTaskId = Number(taskId);
    // B1 的列表接口 task_id 只接受数字 ID；非数字（mock 生成的任务键）直接返回空列表。
    if (!Number.isInteger(numericTaskId) || numericTaskId <= 0) return [];
    const query = new URLSearchParams({ task_id: String(numericTaskId) });
    if (state) query.set('state', state);
    const response = await apiRequest<InterventionPlanDto[]>(
      `/api/intervention-plans?${query.toString()}`,
      { signal }
    );
    return (response ?? []).map(mapInterventionPlan);
  }

  async getInterventionPlan(planId: number, signal?: AbortSignal) {
    const response = await apiRequest<InterventionPlanDto>(
      `/api/intervention-plans/${encodeURIComponent(String(planId))}`,
      { signal }
    );
    return mapInterventionPlan(response);
  }

  async listInterventionPlanHistory(planId: number, signal?: AbortSignal) {
    const response = await apiRequest<InterventionPlanDto[]>(
      `/api/intervention-plans/${encodeURIComponent(String(planId))}/revisions`,
      { signal }
    );
    return (response ?? []).map(mapInterventionPlan);
  }

  async createInterventionPlan(
    taskId: string,
    input: PlanContentInput,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<InterventionPlanDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/intervention-plans`,
      {
        method: 'POST',
        body: planContentToRequest(input),
        signal,
      }
    );
    return mapInterventionPlan(response);
  }

  async saveInterventionPlan(
    planId: number,
    input: PlanContentInput,
    expectedVersionNo: number,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<InterventionPlanDto>(
      `/api/intervention-plans/${encodeURIComponent(String(planId))}`,
      {
        method: 'PUT',
        body: {
          ...planContentToRequest(input),
          expected_version_no: expectedVersionNo,
        },
        signal,
      }
    );
    return mapInterventionPlan(response);
  }

  async submitInterventionPlan(
    planId: number,
    expectedVersionNo: number,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<InterventionPlanDto>(
      `/api/intervention-plans/${encodeURIComponent(String(planId))}/submit`,
      {
        method: 'POST',
        body: { expected_version_no: expectedVersionNo },
        signal,
      }
    );
    return mapInterventionPlan(response);
  }

  async decideInterventionPlan(
    planId: number,
    action: InterventionDecisionAction,
    note: string,
    expectedVersionNo: number,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<InterventionPlanDto>(
      `/api/intervention-plans/${encodeURIComponent(String(planId))}/decision/${action}`,
      {
        method: 'POST',
        body: { expected_version_no: expectedVersionNo, note: note.trim() },
        signal,
      }
    );
    return mapInterventionPlan(response);
  }

  async reviseInterventionPlan(
    planId: number,
    revisionReason: string,
    signal?: AbortSignal
  ) {
    const response = await apiRequest<InterventionPlanDto>(
      `/api/intervention-plans/${encodeURIComponent(String(planId))}/revisions`,
      {
        method: 'POST',
        body: { revision_reason: revisionReason.trim() },
        signal,
      }
    );
    return mapInterventionPlan(response);
  }

  async listReassessmentOptions(sourceTaskId: string, signal?: AbortSignal) {
    const numeric = Number(sourceTaskId);
    const empty: ReassessmentOptions = {
      sourceTaskId: 0,
      sourcePlanVersionId: null,
      scheduledDateMin: '',
      suggestedDate: null,
      tools: [],
    };
    if (!Number.isFinite(numeric) || numeric <= 0) return empty;
    const response = await apiRequest<ReassessmentOptionsDto>(
      `/api/reassessments/options?source_task_id=${encodeURIComponent(String(numeric))}`,
      { signal }
    );
    if (!response) return empty;
    return {
      sourceTaskId: Number(response.source_task_id),
      sourcePlanVersionId:
        response.source_plan_version_id === null || response.source_plan_version_id === undefined
          ? null
          : Number(response.source_plan_version_id),
      scheduledDateMin: response.scheduled_date_min,
      suggestedDate: response.suggested_date ?? null,
      tools: (response.tools ?? []).map((tool) => ({
        toolCode: tool.tool_code,
        toolName: tool.tool_name,
        scaleVersionCode: tool.scale_version_code ?? null,
        hasHistory: Boolean(tool.has_history),
      })),
    };
  }

  async createReassessment(input: ReassessmentCreateInput, signal?: AbortSignal) {
    const body: ReassessmentCreateRequest = {
      source_task_id: input.sourceTaskId,
      source_plan_version_id: input.sourcePlanVersionId,
      scheduled_date: input.scheduledDate,
      tool_codes: [...input.toolCodes].sort(),
    };
    const response = await apiRequest<ReassessmentBatchDto>('/api/reassessments', {
      method: 'POST',
      body,
      signal,
    });
    return mapReassessmentBatch(response);
  }

  async listReassessments(filters?: ReassessmentListFilters, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (filters?.patientId) params.set('patient_id', String(filters.patientId));
    if (filters?.state) params.set('state', filters.state);
    const query = params.toString();
    const response = await apiRequest<ReassessmentBatchDto[]>(
      `/api/reassessments${query ? `?${query}` : ''}`,
      { signal }
    );
    return (response ?? []).map(mapReassessmentBatch);
  }

  async getReassessment(batchId: number, signal?: AbortSignal) {
    const response = await apiRequest<ReassessmentBatchDto>(
      `/api/reassessments/${encodeURIComponent(String(batchId))}`,
      { signal }
    );
    return mapReassessmentBatch(response);
  }

  async getReassessmentComparison(batchId: number, signal?: AbortSignal) {
    const response = await apiRequest<ReassessmentComparisonDto>(
      `/api/reassessments/${encodeURIComponent(String(batchId))}/comparison`,
      { signal }
    );
    return mapReassessmentComparison(response);
  }

  async cancelReassessment(batchId: number, signal?: AbortSignal) {
    const response = await apiRequest<ReassessmentBatchDto>(
      `/api/reassessments/${encodeURIComponent(String(batchId))}/cancel`,
      { method: 'POST', signal }
    );
    return mapReassessmentBatch(response);
  }

  async getDialogueSnapshot(task: CareTask, signal?: AbortSignal) {
    const sessionId = task.sessionId ?? task.id;
    const [history, extraction, events] = await Promise.all([
      apiRequest<DialogHistoryResponse>(
        `/api/dialog/${encodeURIComponent(sessionId)}/history?limit=100&offset=0`,
        { signal }
      ),
      apiRequest<ExtractedFieldsResponse>(
        `/api/extraction/${encodeURIComponent(sessionId)}/fields`,
        { signal }
      ),
      apiRequest<SseEnvelope[]>(
        `/api/dialog/${encodeURIComponent(sessionId)}/events`,
        { signal }
      ),
    ]);
    return {
      session: mapDialogHistory(history, task),
      answers: extraction.fields.map(mapExtractedField),
      events,
      manualIntervention: extraction.manual_intervention ?? false,
      interventionReason: extraction.intervention_reason,
    };
  }

  async updateManualField(
    sessionId: string,
    input: Parameters<CareRepository['updateManualField']>[1],
    signal?: AbortSignal
  ) {
    const response = await apiRequest<ExtractedFieldsResponse>(
      `/api/extraction/${encodeURIComponent(sessionId)}/fields/${encodeURIComponent(input.questionId)}`,
      {
        method: 'PUT',
        body: {
          question_id: Number(input.questionId),
          answer_type: input.answerType,
          answer_text: input.answerText ?? null,
          answer_number: input.answerNumber ?? null,
          answer_boolean: input.answerBoolean ?? null,
          answer_date: input.answerDate ?? null,
          selected_option_codes: input.selectedOptionCodes ?? [],
          complete_manual: input.completeManual ?? false,
        },
        signal,
      }
    );
    const task = useTaskStore.getState().tasks.find((item) => item.sessionId === sessionId);
    if (!task) throw new Error('任务不存在，无法刷新对话快照');
    return {
      session: mapDialogHistory(
        await apiRequest<DialogHistoryResponse>(
          `/api/dialog/${encodeURIComponent(sessionId)}/history?limit=100&offset=0`,
          { signal }
        ),
        task
      ),
      answers: response.fields.map(mapExtractedField),
      events: await apiRequest<SseEnvelope[]>(
        `/api/dialog/${encodeURIComponent(sessionId)}/events`,
        { signal }
      ),
      manualIntervention: response.manual_intervention ?? false,
      interventionReason: response.intervention_reason,
    };
  }

  async sendDialogMessage(
    input: Parameters<CareRepository['sendDialogMessage']>[0],
    signal?: AbortSignal
  ) {
    await apiRequest<void>('/api/dialog/message', {
      method: 'POST',
      body: {
        session_id: input.sessionId,
        task_id: input.taskId,
        content: input.content,
        client_message_id: input.clientMessageId,
        input_mode: input.inputMode ?? 'text',
      },
      signal,
    });
  }

  async saveQuestionnaireDraft(
    taskId: string,
    answers: Parameters<CareRepository['saveQuestionnaireDraft']>[1],
    signal?: AbortSignal,
    answerSources?: Parameters<CareRepository['saveQuestionnaireDraft']>[3]
  ) {
    await apiRequest<void>(
      `/api/tasks/${encodeURIComponent(taskId)}/questionnaire/draft`,
      {
        method: 'PUT',
        body: { task_id: taskId, answers, answer_sources: answerSources ?? {} },
        signal,
      }
    );
  }

  async submitQuestionnaire(
    taskId: string,
    answers: Parameters<CareRepository['submitQuestionnaire']>[1],
    signal?: AbortSignal,
    answerSources?: Parameters<CareRepository['submitQuestionnaire']>[3]
  ) {
    await apiRequest<void>(
      `/api/tasks/${encodeURIComponent(taskId)}/questionnaire/submit`,
      {
        method: 'POST',
        body: { task_id: taskId, answers, answer_sources: answerSources ?? {} },
        signal,
      }
    );
  }

  async getQuestionnaire(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<QuestionnaireDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/questionnaire`,
      { signal }
    );
    return mapQuestionnaireDto(response);
  }

  async getAssessmentReport(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<AssessmentReportDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/assessment-report`,
      { signal }
    );
    return mapAssessmentReport(response);
  }

  async getEducationUnderstanding(taskId: string, signal?: AbortSignal) {
    const response = await apiRequest<EducationUnderstandingDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/education-understanding`,
      { signal }
    );
    return mapEducationUnderstanding(response);
  }

  async reviewEducationUnderstanding(
    taskId: string,
    materialId: string,
    input: EducationUnderstandingReviewInput,
    signal?: AbortSignal
  ): Promise<EducationUnderstandingBoard> {
    const body: EducationUnderstandingReviewRequest = {
      understanding: input.understanding,
      need_retell: input.needRetell,
      comment: input.comment,
    };
    const response = await apiRequest<EducationUnderstandingDto>(
      `/api/tasks/${encodeURIComponent(taskId)}/education-understanding/${encodeURIComponent(
        materialId
      )}/review`,
      { method: 'POST', body, signal }
    );
    return mapEducationUnderstanding(response);
  }

  async pauseDialogue(sessionId: string, signal?: AbortSignal) {
    await apiRequest<void>(
      `/api/dialog/${encodeURIComponent(sessionId)}/pause`,
      { method: 'POST', signal }
    );
  }

  async resumeDialogue(sessionId: string, signal?: AbortSignal) {
    await apiRequest<void>(
      `/api/dialog/${encodeURIComponent(sessionId)}/resume`,
      { method: 'POST', signal }
    );
  }

  async requestHandoff(
    taskId: string,
    reason: string,
    details?: {
      requestedAction?: string;
      urgency?: 'routine' | 'urgent';
      clientInvocationId?: string;
    },
    signal?: AbortSignal
  ) {
    return apiRequest<Record<string, unknown>>(
      `/api/tasks/${encodeURIComponent(taskId)}/handoff`,
      {
        method: 'POST',
        body: {
          task_id: taskId,
          reason,
          requested_action: details?.requestedAction ?? 'other',
          urgency: details?.urgency ?? 'routine',
          client_invocation_id: details?.clientInvocationId,
        },
        signal,
      }
    );
  }

  async resolveHandoff(
    taskId: string,
    requestId?: string,
    signal?: AbortSignal
  ) {
    return apiRequest<Record<string, unknown>>(
      `/api/tasks/${encodeURIComponent(taskId)}/handoff/resolve`,
      {
        method: 'POST',
        body: requestId ? { request_id: requestId } : {},
        signal,
      }
    );
  }

  async submitMessageFeedback(
    feedback: Parameters<CareRepository['submitMessageFeedback']>[0],
    signal?: AbortSignal
  ) {
    await apiRequest<void>('/api/rating', {
      method: 'POST',
      body: {
        task_id: feedback.taskId,
        message_id: feedback.messageId,
        reviewer_id: toReviewerId(feedback.reviewerId),
        rating: feedback.feedbackType,
        score: feedback.score,
        issue_tags: feedback.issueTags,
        comment: feedback.comment,
      },
      signal,
    });
  }

  async listMessageFeedback(
    taskId: string,
    reviewerId?: string,
    signal?: AbortSignal
  ) {
    const query = new URLSearchParams({
      task_id: taskId,
      reviewer_id: String(toReviewerId(reviewerId)),
    });
    const response = await apiRequest<MessageRatingListResponse>(
      `/api/rating?${query.toString()}`,
      { signal }
    );
    return response.items.map(mapMessageRating);
  }

  async submitConsent(
    consent: Parameters<CareRepository['submitConsent']>[0],
    signal?: AbortSignal
  ) {
    await apiRequest<void>(
      `/api/consent-forms/${encodeURIComponent(consent.taskId)}/sign`,
      {
        method: 'POST',
        body: {
          task_id: consent.taskId,
          form_id: consent.formId ?? '',
          document_version: consent.documentVersion,
          participant_name: consent.participantName,
          decision: consent.decision,
          signature_data: consent.signatureData,
          clauses: consent.clauses,
        },
        signal,
      }
    );
  }

  async acknowledgeEducation(
    taskId: string,
    eventId: string,
    materialId: string,
    signal?: AbortSignal
  ) {
    return apiRequest<Record<string, unknown>>(
      `/api/tasks/${encodeURIComponent(taskId)}/education/acknowledge`,
      {
        method: 'POST',
        body: {
          task_id: taskId,
          event_id: eventId,
          material_id: materialId,
        },
        signal,
      }
    );
  }

  async submitQualityReview(
    review: Parameters<CareRepository['submitQualityReview']>[0],
    signal?: AbortSignal
  ) {
    await apiRequest<void>('/api/quality-reviews', {
      method: 'POST',
      body: {
        task_id: review.taskId,
        reviewer_id: toReviewerId(review.reviewerId),
        dialogue_scores: review.dialogueScores,
        assessment_scores: review.assessmentScores,
        dialogue_comments: review.dialogueComments,
        assessment_comments: review.assessmentComments,
        evidence_message_ids: review.evidenceMessageIds,
        evidence_question_ids: review.evidenceQuestionIds,
        comment: review.comment,
      },
      signal,
    });
  }

  async getQualityReview(
    taskId: string,
    reviewerId?: string,
    signal?: AbortSignal
  ) {
    const query = new URLSearchParams({
      reviewer_id: String(toReviewerId(reviewerId)),
    });
    const response = await apiRequest<QualityReviewDto | null>(
      `/api/quality-reviews/${encodeURIComponent(taskId)}?${query.toString()}`,
      { signal }
    );
    return response ? mapQualityReview(response) : null;
  }

  async submitAssessmentReview(
    review: Parameters<CareRepository['submitAssessmentReview']>[0],
    signal?: AbortSignal
  ) {
    await apiRequest<void>(
      `/api/tasks/${encodeURIComponent(review.taskId)}/review`,
      {
        method: 'POST',
        body: {
          task_id: review.taskId,
          nurse_answers: review.nurseAnswers,
          final_answers: review.finalAnswers,
          correction_reasons: review.correctionReasons,
          supplementary_inquiry: review.supplementaryInquiry,
          return_reason: review.returnReason,
          expected_submission_id: review.expectedSubmissionId,
          status: review.status,
        },
        signal,
      }
    );
  }
}
