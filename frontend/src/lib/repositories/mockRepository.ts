import {
  intakeFields, type IntakeReview, type IntakeWrite, type Preconsultation,
} from '@/lib/types/preconsultation';
import {
  mockEncounters,
  mockPatients,
  mockScales,
  mockTasks,
} from '@/lib/mock/data';

import { getVisibleQuestions, getScalePreviewQuestions } from '@/lib/mock/assessment';
import type { ScalePreview } from '@/lib/types/scalePreview';
import type {
  InterventionDecisionAction,
  InterventionPlan,
  PlanContentInput,
  StaffRef,
} from '@/lib/types/interventionPlan';
import type {
  HistoricalResult,
  LevelChange,
  ReassessmentBatch,
  ReassessmentComparison,
  ReassessmentCreateInput,
  ReassessmentListFilters,
  ReassessmentOptions,
} from '@/lib/types/reassessment';
import { planContentToRequest } from '@/lib/interventionPlanForm';
import type {
  AssessmentReport,
  AssessmentScaleConfigDetail,
  AssessmentScaleConfigSummary,
  AssistanceAuthorization,
  AssistanceAuthorizationInput,
  CareTask,
  EducationMaterialConfig,
  EducationGrade,
  EducationUnderstandingBoard,
  EducationUnderstandingItem,
  EducationUnderstandingReviewInput,
  EducationUnderstandingStatus,
  InteractionRuleConfig,
  InteractionSession,
  NursingPlan,
  NursingPlanUpdate,
  QuestionnaireSnapshot,
  User,
} from '@/lib/types';
import type {
  CareRepository,
  CreateTaskInput,
  DialogueSnapshot,
  PatientListFilters,
  PatientLoginInput,
  PatientTaskVerifyInput,
  PatientNotification,
  WardGuide,
  PatientAssistantSession,
  ConsentSnapshot,
  PatientRecordInput,
  PatientWithEncounter,
  SendMessageInput,
  StaffLoginInput,
} from '@/lib/repositories/types';

const MOCK_DELAY_MS = 180;

const mockEducationMaterials: EducationMaterialConfig[] = [
  {
    id: '1',
    versionId: '1',
    unitId: '1',
    category: 'tobacco',
    title: '住院期间戒烟与烟草危害宣教',
    documentVersion: '1.0',
    originalContent: '吸烟会增加心脑血管和呼吸系统疾病风险，住院病区属于无烟环境。',
    patientContent: '住院期间请不要吸烟，如烟瘾明显请告诉护士。',
    spokenContent: '跟您提醒一下，住院期间请不要吸烟，如有不适请及时告诉护士。',
    sourceName: '系统内置演示材料',
    priority: 'medium',
    requiresAcknowledgement: true,
    autoPlay: true,
    enabled: true,
  },
  {
    id: '2',
    versionId: '2',
    unitId: '2',
    category: 'allergy',
    title: '药物过敏安全宣教',
    documentVersion: '1.0',
    originalContent: '已知或疑似药物过敏者，应主动说明具体药物及既往反应。',
    patientContent: '每次用药前，请主动告诉医生和护士您对什么药过敏。',
    spokenContent: '请记住，每次用药前都要主动说明具体对什么药过敏。',
    sourceName: '系统内置演示材料',
    priority: 'high',
    requiresAcknowledgement: true,
    autoPlay: true,
    enabled: true,
  },
];

const educationUnderstandingLabels: Record<string, string> = {
  unconfirmed: '未复核',
  understood: '已掌握',
  partial: '部分掌握',
  not_understood: '未掌握',
};

// 演示材料：level 3 归医学常识宣教并需要 Teach-back，level 1 归常规宣教。
const mockEducationUnderstandingMaterials = [
  {
    materialId: 'EDU-ALLERGY-V1-L3',
    category: 'allergy',
    categoryLabel: '药物过敏',
    level: 3,
    title: '造影剂过敏史必须提前告知',
    acknowledged: false,
  },
  {
    materialId: 'EDU-TOBACCO-V1-L1',
    category: 'tobacco',
    categoryLabel: '吸烟',
    level: 1,
    title: '吸烟对伤口愈合的影响',
    acknowledged: true,
  },
] as const;

type MockEducationReview = {
  understanding: 'understood' | 'partial' | 'not_understood';
  needRetell: boolean;
  comment: string;
  reviewedAt: string;
};

const mockEducationReviews: Record<string, Record<string, MockEducationReview>> = {};

const mockInteractionRules: InteractionRuleConfig[] = [
  {
    id: '1',
    ruleCode: 'allergy_risk',
    ruleName: '药物过敏特征',
    scopeType: 'global',
    keywords: ['过敏', '青霉素'],
    patterns: ['对.+过敏'],
    actionType: 'constraint_prompt',
    prompt: '追问具体过敏药物和既往反应，并调用药物过敏宣教材料。',
    tags: ['过敏', '高风险'],
    priority: 100,
    enabled: true,
  },
  {
    id: '2',
    ruleCode: 'smoking_risk',
    ruleName: '吸烟特征',
    scopeType: 'global',
    keywords: ['吸烟', '抽烟'],
    patterns: ['每天.*支'],
    actionType: 'constraint_prompt',
    prompt: '追问吸烟量和年限，并调用戒烟宣教材料。',
    tags: ['烟草'],
    priority: 60,
    enabled: true,
  },
];

const mockScaleSummaries: AssessmentScaleConfigSummary[] = mockScales.map(
  (scale) => ({
    id: scale.id,
    scaleCode: scale.scaleCode,
    scaleName: scale.scaleName,
    scaleType: scale.scaleType,
    clinicalPurpose: scale.description,
    status: 'published',
    versionId: scale.id,
    versionCode: '1.0',
    versionName: '演示版本',
    publishStatus: 'published',
    sectionCount: 1,
    questionCount: 3,
    optionCount: 6,
    ruleCount: 1,
    actionCount: 1,
  })
);

const mockScaleDetails: AssessmentScaleConfigDetail[] = mockScales.map(
  (scale, index) => ({
    id: Number(scale.id),
    scale_code: scale.scaleCode,
    scale_name: scale.scaleName,
    scale_type: scale.scaleType,
    clinical_purpose: scale.description,
    applicable_scope: { departments: ['全院'] },
    source_file: 'Demo 内置量表',
    status: 'published',
    version_id: Number(scale.id),
    version_code: '1.0',
    version_name: '演示版本',
    publish_status: 'published',
    scale_snapshot: {},
    sections: [
      {
        id: index * 100 + 1,
        parent_section_id: null,
        section_code: `${scale.scaleCode}_MAIN`,
        section_name: '主要评估项',
        section_description: scale.description,
        display_condition: null,
        sort_no: 1,
      },
    ],
    questions: [],
    options: [],
    rules: [],
    actions: [],
  })
);

const mockPlanChains = new Map<string, InterventionPlan[]>();
let mockPlanVersionId = 5000;

const MOCK_NURSE: StaffRef = { staffId: 9001, name: '演示护士', roleCode: 'nurse', staffNo: 'N001' };
const MOCK_DOCTOR: StaffRef = { staffId: 9002, name: '王医生', roleCode: 'doctor', staffNo: 'D001' };

function planCapabilities(state: string) {
  const editable = state === 'draft' || state === 'returned';
  return {
    canEdit: editable,
    canSubmit: editable,
    canConfirm: state === 'pending_confirm',
    canCreateRevision: state === 'confirmed',
  };
}

function planFieldsFromInput(input: PlanContentInput) {
  const request = planContentToRequest(input);
  return {
    problems: request.problems.map((item) => ({
      description: item.description,
      sourceType: item.source_type ?? 'manual',
      sourceRef: item.source_ref ?? null,
    })),
    goals: request.goals.map((item) => ({
      description: item.description,
      targetValue: item.target_value ?? null,
      dueDate: item.due_date ?? null,
      problemIndex: item.problem_index ?? null,
    })),
    measures: request.measures.map((item) => ({
      description: item.description,
      responsibleRole: item.responsible_role ?? null,
      responsibleName: item.responsible_name ?? null,
      frequency: item.frequency ?? null,
      dueDate: item.due_date ?? null,
      problemIndex: item.problem_index ?? null,
    })),
    referrals: request.referrals.map((item) => ({
      department: item.department,
      reason: item.reason,
      appointmentDate: item.appointment_date ?? null,
      problemIndex: item.problem_index ?? null,
    })),
    reassessmentDate: request.reassessment_date ?? null,
  };
}

function buildMockPlanChain(taskId: string): InterventionPlan[] {
  const now = Date.now();
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
  const day = 24 * 3600 * 1000;
  const dateOnly = (offsetMs: number) => new Date(now + offsetMs).toISOString().slice(0, 10);
  const planNo = `IP-${taskId}-DEMO`;

  const confirmedAt = iso(-36 * 3600 * 1000);
  const first: InterventionPlan = {
    id: mockPlanVersionId++,
    planId: null,
    planNo,
    taskId,
    taskNo: `TASK-DEMO-${taskId}`,
    patientId: 1,
    patientName: '演示患者',
    versionNo: 1,
    lockVersion: 1,
    previousVersionId: null,
    state: 'confirmed',
    problems: [
      { description: '近一周夜间起床头晕，跌倒风险偏高', sourceType: 'manual', sourceRef: null },
      { description: '合并高血压、糖尿病，用药种类多', sourceType: 'manual', sourceRef: null },
    ],
    goals: [
      { description: '住院期间不发生跌倒', targetValue: '跌倒 0 次', dueDate: null, problemIndex: 0 },
      { description: '出院前能复述每日用药时间与剂量', targetValue: null, dueDate: null, problemIndex: 1 },
    ],
    measures: [
      {
        description: '床头悬挂防跌倒标识；夜间如厕按铃呼叫陪护',
        responsibleRole: '责任护士',
        responsibleName: '演示护士',
        frequency: '每班',
        dueDate: null,
        problemIndex: 0,
      },
      {
        description: '每日晨间交接复查步态与体位性血压',
        responsibleRole: '责任护士',
        responsibleName: null,
        frequency: '每日',
        dueDate: null,
        problemIndex: 0,
      },
      {
        description: '发放分格药盒，每日核对服药记录并请患者回述',
        responsibleRole: '责任护士',
        responsibleName: '演示护士',
        frequency: '每日',
        dueDate: null,
        problemIndex: 1,
      },
    ],
    referrals: [
      {
        department: '神经内科',
        reason: '如再次出现体位性头晕，需评估前庭与自主神经功能',
        appointmentDate: null,
        problemIndex: 0,
      },
    ],
    reassessmentDate: dateOnly(14 * day),
    createdBy: MOCK_NURSE,
    revisionReason: null,
    submittedBy: MOCK_NURSE,
    submittedAt: iso(-40 * 3600 * 1000),
    confirmedBy: MOCK_DOCTOR,
    confirmedAt,
    decidedBy: MOCK_DOCTOR,
    decidedAt: confirmedAt,
    decisionNote: '同意执行，复评日期按 14 天后安排。',
    decisions: [
      { state: 'confirmed', operator: MOCK_DOCTOR, at: confirmedAt, note: '同意执行，复评日期按 14 天后安排。' },
    ],
    createdAt: iso(-48 * 3600 * 1000),
    updatedAt: confirmedAt,
    capabilities: planCapabilities('confirmed'),
  };
  first.planId = first.id;

  const revisedFrom = first;
  const second: InterventionPlan = {
    ...structuredClone(revisedFrom),
    id: mockPlanVersionId++,
    planId: first.id,
    versionNo: 2,
    lockVersion: 1,
    previousVersionId: revisedFrom.id,
    state: 'draft',
    revisionReason: '复诊前补充夜尿与用药核对措施',
    submittedBy: null,
    submittedAt: null,
    confirmedBy: null,
    confirmedAt: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    decisions: [],
    createdAt: iso(-2 * 3600 * 1000),
    updatedAt: iso(-2 * 3600 * 1000),
    capabilities: planCapabilities('draft'),
  };
  second.measures = [
    ...second.measures,
    {
      description: '记录夜尿次数，超过 2 次/晚时联系医生调整利尿剂时间',
      responsibleRole: '责任护士',
      responsibleName: null,
      frequency: '每日',
      dueDate: null,
      problemIndex: 0,
    },
  ];

  return [first, second];
}

function planChainForTask(taskId: string): InterventionPlan[] {
  const existing = mockPlanChains.get(taskId);
  if (existing) return existing;
  const created = buildMockPlanChain(taskId);
  mockPlanChains.set(taskId, created);
  return created;
}

function findMockPlanVersion(planId: number):
  | { chain: InterventionPlan[]; index: number; plan: InterventionPlan }
  | null {
  for (const chain of mockPlanChains.values()) {
    const index = chain.findIndex((plan) => plan.id === planId);
    if (index >= 0) return { chain, index, plan: chain[index] };
  }
  return null;
}

function latestMockPlan(taskId: string): InterventionPlan | null {
  const chain = planChainForTask(taskId);
  return chain.length > 0 ? chain[chain.length - 1] : null;
}

const PLAN_CONFLICT = '计划状态或版本已变化，请刷新后重试';

// ============================================================
// 复评（B2）：内存批次表 + 演示数据
// ============================================================

const MOCK_REASSESS_TOOLS: Array<{ code: string; name: string; versionCode: string }> = [
  { code: 'cga_adl', name: 'ADL 日常生活能力', versionCode: 'ADL-2.0' },
  { code: 'cga_braden', name: 'Braden 压疮风险', versionCode: 'BRADEN-3.0' },
  { code: 'cga_fall', name: '跌倒/坠床风险', versionCode: 'FALL-1.0' },
];

const mockReassessmentBatches = new Map<number, ReassessmentBatch>();
let mockReassessmentBatchId = 6000;
let mockReassessmentSubmissionId = 7000;
let mockReassessmentSeeded = false;

function mockDateOffset(days: number): string {
  const target = new Date(Date.now() + days * 24 * 3600 * 1000);
  const year = target.getFullYear();
  const month = `${target.getMonth() + 1}`.padStart(2, '0');
  const day = `${target.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function mockIsoOffset(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

function mockHistoricalResult(input: {
  toolCode: string;
  versionCode: string;
  totalScore: number | null;
  riskLevel: string | null;
  assessedAt: string;
  extra?: Record<string, unknown>;
}): HistoricalResult {
  const missingFields: string[] = [];
  if (input.totalScore === null) missingFields.push('total_score');
  if (input.riskLevel === null) missingFields.push('risk_level');
  return {
    submissionId: mockReassessmentSubmissionId++,
    assessmentInstanceId: mockReassessmentSubmissionId,
    assessedAt: input.assessedAt,
    scaleVersionCode: input.versionCode,
    scaleVersionHash: `${input.toolCode}@${input.versionCode}`,
    result: {
      result_kind: 'score',
      total_score: input.totalScore,
      risk_level: input.riskLevel,
      scale_name: MOCK_REASSESS_TOOLS.find((item) => item.code === input.toolCode)?.name ?? input.toolCode,
      ...(input.extra ?? {}),
    },
    missingFields,
  };
}

function reassessmentCapabilities(state: ReassessmentBatch['state']) {
  return {
    canCancel: state === 'scheduled',
    canCollect: state === 'scheduled' || state === 'in_progress',
  };
}

function seedMockReassessments(): void {
  if (mockReassessmentSeeded) return;
  mockReassessmentSeeded = true;
  const task1 = mockTasks.find((task) => task.id === '1');
  const task2 = mockTasks.find((task) => task.id === '2');

  if (task1) {
    const adlBefore = mockHistoricalResult({
      toolCode: 'cga_adl',
      versionCode: 'ADL-1.0',
      totalScore: 62,
      riskLevel: '中度依赖',
      assessedAt: mockIsoOffset(-26 * 24),
    });
    const adlAfter = mockHistoricalResult({
      toolCode: 'cga_adl',
      versionCode: 'ADL-2.0',
      totalScore: 55,
      riskLevel: '中度依赖',
      assessedAt: mockIsoOffset(-5 * 24),
    });
    const bradenBefore = mockHistoricalResult({
      toolCode: 'cga_braden',
      versionCode: 'BRADEN-3.0',
      totalScore: 18,
      riskLevel: '低风险',
      assessedAt: mockIsoOffset(-26 * 24),
    });
    const bradenAfter = mockHistoricalResult({
      toolCode: 'cga_braden',
      versionCode: 'BRADEN-3.0',
      totalScore: 18,
      riskLevel: '低风险',
      assessedAt: mockIsoOffset(-5 * 24),
    });
    const fallBefore = mockHistoricalResult({
      toolCode: 'cga_fall',
      versionCode: 'FALL-1.0',
      totalScore: null,
      riskLevel: '中风险',
      assessedAt: mockIsoOffset(-26 * 24),
    });
    const fallAfter = mockHistoricalResult({
      toolCode: 'cga_fall',
      versionCode: 'FALL-1.0',
      totalScore: null,
      riskLevel: '高风险',
      assessedAt: mockIsoOffset(-5 * 24),
    });

    const completed: ReassessmentBatch = {
      id: 6001,
      batchNo: 'RA-4f2c1a9b7d3e4c5f8a1b2c3d4e5f6a7b',
      patientId: Number(task1.patientId),
      patientName: task1.patientName,
      sourceTaskId: Number(task1.id),
      sourceTaskNo: task1.taskNo,
      sourcePlanVersionId: null,
      // mock 未建独立复评子任务，采集任务指向来源任务，保证「去采集」跳转可达。
      collectionTaskId: Number(task1.id),
      scheduledDate: mockDateOffset(-6),
      state: 'completed',
      toolCount: 3,
      completedCount: 3,
      createdBy: MOCK_NURSE,
      createdAt: mockIsoOffset(-30 * 24),
      tools: [
        {
          toolCode: 'cga_adl',
          toolName: 'ADL 日常生活能力',
          state: 'collected',
          sourceInstanceId: 3101,
          collectionInstanceId: 4101,
          previousResult: adlBefore,
          currentResult: adlAfter,
        },
        {
          toolCode: 'cga_braden',
          toolName: 'Braden 压疮风险',
          state: 'collected',
          sourceInstanceId: 3102,
          collectionInstanceId: 4102,
          previousResult: bradenBefore,
          currentResult: bradenAfter,
        },
        {
          toolCode: 'cga_fall',
          toolName: '跌倒/坠床风险',
          state: 'collected',
          sourceInstanceId: 3103,
          collectionInstanceId: 4103,
          previousResult: fallBefore,
          currentResult: fallAfter,
        },
      ],
      capabilities: reassessmentCapabilities('completed'),
    };

    const inProgress: ReassessmentBatch = {
      id: 6002,
      batchNo: 'RA-9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d',
      patientId: Number(task1.patientId),
      patientName: task1.patientName,
      sourceTaskId: Number(task1.id),
      sourceTaskNo: task1.taskNo,
      sourcePlanVersionId: null,
      collectionTaskId: Number(task1.id),
      scheduledDate: mockDateOffset(-1),
      state: 'in_progress',
      toolCount: 2,
      completedCount: 1,
      createdBy: MOCK_NURSE,
      createdAt: mockIsoOffset(-72),
      tools: [
        {
          toolCode: 'cga_adl',
          toolName: 'ADL 日常生活能力',
          state: 'collected',
          sourceInstanceId: 3101,
          collectionInstanceId: 4104,
          previousResult: adlBefore,
          currentResult: mockHistoricalResult({
            toolCode: 'cga_adl',
            versionCode: 'ADL-2.0',
            totalScore: 58,
            riskLevel: '中度依赖',
            assessedAt: mockIsoOffset(-12),
          }),
        },
        {
          toolCode: 'cga_fall',
          toolName: '跌倒/坠床风险',
          state: 'pending',
          sourceInstanceId: 3103,
          collectionInstanceId: 4105,
          previousResult: fallBefore,
          currentResult: null,
        },
      ],
      capabilities: reassessmentCapabilities('in_progress'),
    };

    mockReassessmentBatches.set(completed.id, completed);
    mockReassessmentBatches.set(inProgress.id, inProgress);
  }

  if (task2) {
    const scheduled: ReassessmentBatch = {
      id: 6003,
      batchNo: 'RA-1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f',
      patientId: Number(task2.patientId),
      patientName: task2.patientName,
      sourceTaskId: Number(task2.id),
      sourceTaskNo: task2.taskNo,
      sourcePlanVersionId: null,
      collectionTaskId: Number(task2.id),
      scheduledDate: mockDateOffset(7),
      state: 'scheduled',
      toolCount: 2,
      completedCount: 0,
      createdBy: MOCK_NURSE,
      createdAt: mockIsoOffset(-24),
      tools: [
        {
          toolCode: 'cga_adl',
          toolName: 'ADL 日常生活能力',
          state: 'pending',
          sourceInstanceId: 3201,
          collectionInstanceId: 4201,
          previousResult: null,
          currentResult: null,
        },
        {
          toolCode: 'cga_braden',
          toolName: 'Braden 压疮风险',
          state: 'pending',
          sourceInstanceId: 3202,
          collectionInstanceId: 4202,
          previousResult: null,
          currentResult: null,
        },
      ],
      capabilities: reassessmentCapabilities('scheduled'),
    };
    mockReassessmentBatches.set(scheduled.id, scheduled);
  }
}

function mockReassessmentOptions(sourceTaskId: number): ReassessmentOptions {
  seedMockReassessments();
  const task = mockTasks.find((item) => item.id === String(sourceTaskId));
  const plan = task ? latestMockPlan(task.id) : null;
  const confirmedPlan = plan && plan.state === 'confirmed' ? plan : null;
  const history = new Set<string>();
  if (task) {
    for (const batch of mockReassessmentBatches.values()) {
      if (batch.sourceTaskId !== Number(task.id)) continue;
      for (const tool of batch.tools) {
        if (tool.currentResult) history.add(tool.toolCode);
      }
    }
  }
  return {
    sourceTaskId,
    sourcePlanVersionId: confirmedPlan ? confirmedPlan.id : null,
    scheduledDateMin: mockDateOffset(0),
    suggestedDate: confirmedPlan?.reassessmentDate ?? null,
    tools: task
      ? MOCK_REASSESS_TOOLS.map((tool) => ({
          toolCode: tool.code,
          toolName: tool.name,
          scaleVersionCode: tool.versionCode,
          hasHistory: history.has(tool.code),
        }))
      : [],
  };
}

function computeMockComparison(batch: ReassessmentBatch): ReassessmentComparison {
  const items = batch.tools.map((tool) => {
    const before = tool.previousResult;
    const after = tool.currentResult;
    const missingFields: string[] = [];
    if (!before) missingFields.push('previous_result');
    if (!after) missingFields.push('current_result');
    let scoreChange: number | null = null;
    let levelChange: LevelChange | null = null;
    let versionDiff: Record<string, LevelChange> | null = null;

    if (before && after) {
      const diffs: Record<string, LevelChange> = {};
      if (before.scaleVersionHash !== after.scaleVersionHash) {
        diffs.versionHash = { from: before.scaleVersionHash, to: after.scaleVersionHash };
      }
      if (before.scaleVersionCode !== after.scaleVersionCode) {
        diffs.versionCode = { from: before.scaleVersionCode, to: after.scaleVersionCode };
      }
      versionDiff = Object.keys(diffs).length > 0 ? diffs : null;
      missingFields.push(
        ...before.missingFields.map((field) => `previous.${field}`),
        ...after.missingFields.map((field) => `current.${field}`)
      );

      const beforeScore = before.result.total_score;
      const afterScore = after.result.total_score;
      const sameKind =
        before.result.result_kind === after.result.result_kind &&
        before.result.result_kind === 'score';
      if (
        !versionDiff &&
        sameKind &&
        typeof beforeScore === 'number' &&
        typeof afterScore === 'number'
      ) {
        scoreChange = afterScore - beforeScore;
      }

      const beforeRisk = before.result.risk_level;
      const afterRisk = after.result.risk_level;
      if (
        !versionDiff &&
        typeof beforeRisk === 'string' &&
        typeof afterRisk === 'string' &&
        beforeRisk !== afterRisk
      ) {
        levelChange = { from: beforeRisk, to: afterRisk };
      }
    }

    return {
      toolCode: tool.toolCode,
      toolName: tool.toolName,
      previous: before,
      current: after,
      scoreChange,
      levelChange,
      versionDiff,
      missingFields,
    };
  });
  return { batchId: batch.id, items };
}

const mockNursingPlans = new Map<string, NursingPlan>();

function buildMockNursingPlan(taskId: string): NursingPlan {
  const now = new Date().toISOString();
  return {
    id: 1,
    taskId: Number(taskId) || 1,
    planNo: `PLAN-DEMO-${taskId}`,
    planStatus: 'ai_draft',
    riskSummary: '当前为演示草案：建议重点关注跌倒风险、用药过敏信息和患者理解程度。',
    educationSummary: '用药前核对过敏史，采用短句和回教法确认患者理解。',
    handoverSummary: '交接班时说明患者配合度、认知状态及需要持续观察的风险点。',
    generatedBy: 'ai:demo',
    confirmedBy: null,
    confirmedAt: null,
    profile: {
      id: 1,
      profileNo: `PROFILE-DEMO-${taskId}`,
      sourceSubmissionIds: [1],
      cooperationLevel: 'partial',
      cognitionLevel: 'clear',
      selfCareLevel: 'partial_assistance',
      fallRiskLevel: 'medium',
      pressureRiskLevel: 'low',
      nutritionRiskLevel: 'medium',
      communicationLevel: 'good',
      educationNeedLevel: 'high',
      detail: {
        task_id: Number(taskId) || 1,
        summary: '患者可正常交流，但需要护士使用通俗语言并重复确认重点。',
        evidence: ['演示评估结果', '对话理解度观察'],
      },
      generatedBy: 'ai:demo',
      generatedAt: now,
    },
    items: [
      {
        id: 1,
        itemType: 'observation',
        itemCode: 'fall_risk_observation',
        itemContent: '首次下床及夜间活动时陪同，观察头晕、步态不稳等表现。',
        sourceType: 'assessment_score',
        sourceId: 'demo-fall-score',
        priority: 'high',
        nurseAction: 'pending',
        nurseComment: null,
      },
      {
        id: 2,
        itemType: 'education',
        itemCode: 'medication_allergy_education',
        itemContent: '用药前向患者复述过敏药物核对要点，并请患者回述。',
        sourceType: 'risk_event',
        sourceId: 'demo-allergy-event',
        priority: 'medium',
        nurseAction: 'pending',
        nurseComment: null,
      },
      {
        id: 3,
        itemType: 'nursing_measure',
        itemCode: 'nutrition_follow_up',
        itemContent: '观察进食量和食欲变化，必要时记录并反馈责任医生。',
        sourceType: 'assessment_answer',
        sourceId: 'demo-nutrition-answer',
        priority: 'low',
        nurseAction: 'pending',
        nurseComment: null,
      },
    ],
  };
}

const MOCK_STAFF_USERS: Record<
  string,
  { password: string; user: User }
> = {
  C001: { password: 'demo-config-only', user: { id: 'C001', username: 'C001', role: 'nurse', staffRole: 'config_admin', name: '演示配置员' } },
  D001: { password: 'demo-doctor-only', user: { id: 'D001', username: 'D001', role: 'nurse', staffRole: 'doctor', name: '演示医生' } },
  N001: {
    password: '123456',
    user: {
      id: 'N001',
      username: 'N001',
      role: 'nurse',
      name: '李护士',
      department: '心内科',
      avatar: '',
    },
  },
  N002: {
    password: '123456',
    user: {
      id: 'N002',
      username: 'N002',
      role: 'nurse',
      name: '王护士',
      department: '老年医学科',
      avatar: '',
    },
  },
  N003: {
    password: '123456',
    user: {
      id: 'N003',
      username: 'N003',
      role: 'nurse',
      name: '赵护士',
      department: '消化内科',
      avatar: '',
    },
  },
  N004: {
    password: '123456',
    user: {
      id: 'N004',
      username: 'N004',
      role: 'nurse',
      name: '陈护士',
      department: '呼吸与危重症医学科',
      avatar: '',
    },
  },
  N005: {
    password: '123456',
    user: {
      id: 'N005',
      username: 'N005',
      role: 'nurse',
      name: '刘护士',
      department: '骨科',
      avatar: '',
    },
  },
};

function wait(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(resolve, MOCK_DELAY_MS);
    const abort = () => {
      globalThis.clearTimeout(timeout);
      reject(new DOMException('请求已取消', 'AbortError'));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function buildMockTask(input: CreateTaskInput): CareTask {
  const timestamp = Date.now();
  const id = `T-${timestamp}`;
  return {
    id,
    taskNo: `TASK-${String(timestamp).slice(-8)}`,
    sessionId: `SESSION-${id}`,
    patientId: input.patient.id,
    encounterId: input.encounter.id,
    encounterNo: input.encounter.encounterNo,
    patientName: input.patient.name,
    bedNo: input.encounter.bedNo,
    department: input.encounter.department,
    wardName: input.encounter.ward,
    taskType: input.assessmentScene === 'outpatient' ? '门诊评估任务' : '入院评估任务包',
    collectionMode: input.collectionMode,
    taskStatus: 'pending',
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
    progress: { current: 0, total: 12 },
  };
}

function buildEmptySession(task: CareTask): InteractionSession {
  const sessionId = task.sessionId ?? `SESSION-${task.id}`;
  return {
    id: sessionId,
    sessionNo: sessionId,
    taskId: task.id,
    patientId: task.patientId,
    encounterId: task.encounterId,
    interactionType: 'assessment',
    channelType: 'mixed',
    sessionStatus: 'active',
    startedAt: new Date().toISOString(),
    currentCicareStage: 'connect',
    answeredQuestionCount: 0,
    totalQuestionCount: task.progress?.total ?? 7,
    messages: [],
  };
}

function calculateAge(birthday: string): number {
  const birth = new Date(birthday);
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  if (
    now.getMonth() < birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())
  ) {
    age -= 1;
  }
  return Math.max(age, 0);
}

function buildMockPatientRecord(
  patient: (typeof mockPatients)[number],
  encounter: (typeof mockEncounters)[number]
): PatientWithEncounter {
  const tasks = mockTasks.filter((task) => task.patientId === patient.id);
  return {
    patient: structuredClone(patient),
    encounter: structuredClone(encounter),
    taskSummary: {
      total: tasks.length,
      pendingReview: tasks.filter(
        (task) => task.taskStatus === 'pending_review'
      ).length,
      inProgress: tasks.filter(
        (task) => task.taskStatus === 'in_progress'
      ).length,
      handoffRequired: tasks.some((task) => task.handoffRequired),
    },
  };
}

function buildMockRecordFromInput(
  input: PatientRecordInput,
  patientId: string,
  encounterId: string,
  patientNo: string,
  encounterNo: string,
  maskedIdCard?: string
): PatientWithEncounter {
  const patient = {
    id: patientId,
    patientNo,
    hisPatientId: input.patient.hisPatientId,
    name: input.patient.name,
    gender: input.patient.gender,
    age: calculateAge(input.patient.birthday),
    birthday: input.patient.birthday,
    idCard: input.patient.idCardNo
      ? `${input.patient.idCardNo.slice(0, 3)}***********${input.patient.idCardNo.slice(-4)}`
      : maskedIdCard,
    phone: input.patient.phone,
    emergencyContactName: input.patient.emergencyContactName,
    emergencyContactRelation: input.patient.emergencyContactRelation,
    emergencyContactPhone: input.patient.emergencyContactPhone,
    address: input.patient.address,
  };
  const encounter = {
    id: encounterId,
    patientId,
    encounterNo,
    inpatientNo: input.encounter.inpatientNo,
    departmentCode: input.encounter.departmentCode,
    department: input.encounter.department,
    ward: input.encounter.ward,
    bedNo: input.encounter.bedNo,
    admissionDate: input.encounter.admissionDate,
    dischargeDate: input.encounter.dischargeDate,
    diagnosis: input.encounter.primaryDiagnosis,
    diagnosisSnapshot: {
      primary: input.encounter.primaryDiagnosis,
      secondary: input.encounter.secondaryDiagnoses,
      risk_note: input.encounter.riskNote ?? '',
    },
    encounterStatus: input.encounter.encounterStatus,
    admissionSource: input.encounter.admissionSource,
    nursingLevel: input.encounter.nursingLevel,
    insuranceType: input.encounter.insuranceType,
    allergySummary: input.encounter.allergySummary,
  };
  return { patient, encounter };
}

const mockAssistanceScopeOptions = [
  { code: 'history', label: '病史、主诉补充与就诊经过' },
  { code: 'medication', label: '用药、过敏及药盒等来源核对' },
  { code: 'care_need', label: '照护安排、居住与家庭支持' },
  { code: 'adl', label: 'B.1 基本日常生活活动能力（近况回忆）' },
  { code: 'iadl', label: 'B.2 工具性日常生活活动能力' },
  { code: 'environment', label: 'B.9 居家环境筛查' },
  { code: 'sensory', label: 'B.4 至 B.7 视力听力陈述与助听设备情况' },
  { code: 'continence', label: 'B.11 尿失禁问卷简表' },
  { code: 'sleep', label: 'B.13 阿森斯失眠量表' },
  { code: 'nutrition', label: 'B.18 与 B.19 营养风险及微营养评定' },
  { code: 'pain_self', label: 'B.14 慢性疼痛数字评分（他人仅可代为读出问题）' },
];

const mockNonAssistableOptions = [
  { code: 'cognitive', label: 'B.8 简易智力评估与画钟：必须本人现场完成' },
  { code: 'delirium', label: 'B.21 谵妄意识模糊评估：由医务人员观察判断' },
  { code: 'performance', label: 'B.3 简易体能状况：平衡、步速、起坐等现场测试' },
  { code: 'professional', label: 'B.12、B.15、B.16、B.17、B.20：需专业观察或现场操作' },
];

const mockRelationOptions = ['配偶', '子女', '父母', '兄弟姐妹', '其他亲属', '照护者'];

const mockAssistanceState: Record<string, AssistanceAuthorization> = {};

function blankAssistanceAuthorization(): AssistanceAuthorization {
  return {
    status: 'none',
    scope: [],
    scopeOptions: mockAssistanceScopeOptions,
    relationOptions: mockRelationOptions,
    nonAssistable: mockNonAssistableOptions,
  };
}

function maskDemoPhone(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const digits = value.replace(/\D/g, '');
  if (!digits) return undefined;
  return digits.length <= 4
    ? '*'.repeat(digits.length)
    : `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export class MockCareRepository implements CareRepository {
  async listScaleReleases(): Promise<import('@/lib/types/scaleRelease').ScaleRelease[]> {
    throw new Error('量表上传审核须连接API环境');
  }
  async getScaleRelease(): Promise<import('@/lib/types/scaleRelease').ScaleRelease> {
    throw new Error('量表上传审核须连接API环境');
  }
  async uploadScaleRelease(): Promise<import('@/lib/types/scaleRelease').ScaleRelease> {
    throw new Error('量表上传审核须连接API环境');
  }
  async changeScaleRelease(): Promise<import('@/lib/types/scaleRelease').ScaleRelease> {
    throw new Error('量表上传审核须连接API环境');
  }
  private readonly intakes = new Map<string, Preconsultation>();
  private readonly intakeRequests = new Map<string, string>();

  async getPreconsultation(taskId: string): Promise<Preconsultation> {
    await wait();
    return structuredClone(this.intakes.get(taskId) ?? {
      task_id: taskId, revision: 0, status: 'draft', content: {}, sources: {}, note: null, history: [],
    });
  }

  async savePreconsultation(taskId: string, request: IntakeWrite) {
    const current = await this.getPreconsultation(taskId);
    const key = `${taskId}:${request.request_id}`;
    if (this.intakeRequests.has(key)) {
      if (this.intakeRequests.get(key) !== JSON.stringify(request)) throw new Error('请求编号已用于其他内容');
      return current;
    }
    if (current.revision !== request.expected_revision) throw new Error('记录已更新，请重新读取后再保存');
    if (current.status === 'submitted' || current.status === 'confirmed') throw new Error('已提交的记录需退回后才能修改');
    const content = { ...current.content, ...request.content };
    if (request.action === 'submit' && !content.chief_complaint?.trim()) throw new Error('请填写本次就诊的主诉');
    const authorization = await this.getAssistanceAuthorization(taskId);
    const replay = this.intakeRequests.get(key);
    if (replay !== undefined) {
      if (replay !== JSON.stringify(request)) throw new Error('请求编号已用于其他内容');
      return this.getPreconsultation(taskId);
    }
    if ((this.intakes.get(taskId)?.revision ?? 0) !== current.revision) throw new Error('记录已更新，请重新读取后再保存');
    const sources = { ...current.sources };
    for (const field of intakeFields) {
      if (request.content[field.key] === undefined) continue;
      const source = request.sources[field.key] ?? 'patient';
      if (source === 'assistance' && (authorization.status !== 'active' || !authorization.scope.includes(field.scope))) {
        throw new Error('协助授权无效或未覆盖本次填写范围');
      }
      sources[field.key] = {
        source, recorded_at: new Date().toISOString(), authorization_id: null,
        helper_name: source === 'assistance' ? authorization.helperName ?? null : null,
        helper_relation: source === 'assistance' ? authorization.helperRelation ?? null : null,
      };
    }
    const revision = {
      revision: current.revision + 1, content, sources,
      status: request.action === 'submit' ? 'submitted' as const : 'draft' as const,
      note: request.action === 'draft' ? current.note : null,
      recorded_at: new Date().toISOString(), actor_name: '演示患者',
    };
    const result = { ...revision, task_id: taskId, history: [revision, ...current.history] };
    this.intakes.set(taskId, result);
    this.intakeRequests.set(key, JSON.stringify(request));
    return structuredClone(result);
  }

  async reviewPreconsultation(taskId: string, request: IntakeReview) {
    const current = await this.getPreconsultation(taskId);
    const key = `${taskId}:${request.request_id}`;
    if (this.intakeRequests.has(key)) {
      if (this.intakeRequests.get(key) !== JSON.stringify(request)) throw new Error('请求编号已用于其他内容');
      return current;
    }
    if (current.revision !== request.expected_revision || current.status !== 'submitted') throw new Error('请重新读取待核验记录');
    if (request.action === 'return' && !request.note.trim()) throw new Error('请填写给患者的补充要求');
    const revision = {
      revision: current.revision + 1, content: current.content, sources: current.sources,
      status: request.action === 'confirm' ? 'confirmed' as const : 'returned' as const,
      note: request.note.trim() || null, actor_name: '演示职工', recorded_at: new Date().toISOString(),
    };
    const result = { ...revision, task_id: taskId, history: [revision, ...current.history] };
    this.intakes.set(taskId, result);
    this.intakeRequests.set(key, JSON.stringify(request));
    return structuredClone(result);
  }
  async getAssessmentConsent(): ReturnType<CareRepository['getAssessmentConsent']> {
    throw new Error('当前演示任务未绑定同意文书');
  }

  async decideAssessmentConsent(): ReturnType<CareRepository['decideAssessmentConsent']> {
    throw new Error('当前演示任务未绑定同意文书');
  }

  async getAssistanceAuthorization(
    taskId: string,
    signal?: AbortSignal
  ): Promise<AssistanceAuthorization> {
    await wait(signal);
    return { ...(mockAssistanceState[taskId] ?? blankAssistanceAuthorization()) };
  }

  async authorizeAssistance(
    taskId: string,
    input: AssistanceAuthorizationInput
  ): Promise<AssistanceAuthorization> {
    const scope = mockAssistanceScopeOptions
      .filter((option) => input.scope.includes(option.code))
      .map((option) => option.code);
    if (scope.length === 0) throw new Error('请至少选择一项可以协助的内容');
    if (!mockRelationOptions.includes(input.helperRelation)) {
      throw new Error('请选择机构确认的协助人关系');
    }
    const previous = mockAssistanceState[taskId];
    const authorization: AssistanceAuthorization = {
      ...blankAssistanceAuthorization(),
      status: 'active',
      helperName: input.helperName.trim(),
      helperRelation: input.helperRelation,
      helperContactMasked: maskDemoPhone(input.helperPhone),
      scope,
      authorizedAt: new Date().toISOString(),
      revokedAt: previous?.revokedAt,
      revokeReason: previous?.revokeReason,
    };
    mockAssistanceState[taskId] = authorization;
    return { ...authorization };
  }

  async revokeAssistance(
    taskId: string,
    reason?: string
  ): Promise<AssistanceAuthorization> {
    const previous = mockAssistanceState[taskId];
    if (!previous || previous.status !== 'active') {
      throw new Error('当前就诊没有生效中的协助授权');
    }
    const authorization: AssistanceAuthorization = {
      ...previous,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
      revokeReason: reason || '本人撤销授权',
    };
    mockAssistanceState[taskId] = authorization;
    return { ...authorization };
  }

  async listPatients(
    filters: PatientListFilters = {},
    signal?: AbortSignal
  ): Promise<PatientWithEncounter[]> {
    await wait(signal);
    const normalizedKeyword = filters.keyword?.trim().toLowerCase() ?? '';
    const statusMap: Record<
      NonNullable<PatientListFilters['status']>,
      (typeof mockEncounters)[number]['encounterStatus'] | ''
    > = {
      '': '',
      待入院: 'pending_admission',
      在院: 'in_hospital',
      已出院: 'discharged',
      取消: 'cancelled',
      门诊评估中: 'outpatient_active',
      门诊评估结束: 'outpatient_closed',
    };
    return mockEncounters.flatMap((encounter) => {
      if (filters.patientId && encounter.patientId !== filters.patientId) return [];
      const patient = mockPatients.find((item) => item.id === encounter.patientId);
      if (!patient) return [];
      const searchable = [
        patient.name,
        patient.patientNo,
        patient.hisPatientId,
        encounter.inpatientNo,
        encounter.bedNo,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const expectedStatus = statusMap[filters.status ?? ''];
      if (normalizedKeyword && !searchable.includes(normalizedKeyword)) {
        return [];
      }
      if (expectedStatus && encounter.encounterStatus !== expectedStatus) {
        return [];
      }
      if (
        filters.departmentName &&
        encounter.department !== filters.departmentName
      ) {
        return [];
      }
      if (filters.wardName && encounter.ward !== filters.wardName) {
        return [];
      }
      return [buildMockPatientRecord(patient, encounter)];
    });
  }

  async listInHospitalPatients(
    signal?: AbortSignal
  ): Promise<PatientWithEncounter[]> {
    return this.listPatients({ status: '在院' }, signal);
  }

  async registerOutpatient(patientId: string, departmentName: string) {
    await wait();
    const patient = mockPatients.find((item) => item.id === patientId);
    if (!patient) throw new Error('患者不存在');
    if (mockEncounters.some((item) => item.patientId === patientId && item.encounterStatus === 'outpatient_active')) {
      throw new Error('已有进行中的门诊评估');
    }
    const encounter: PatientWithEncounter['encounter'] = {
      id: `OP-${crypto.randomUUID()}`,
      encounterNo: `OP-${Date.now()}`,
      patientId,
      inpatientNo: '',
      department: departmentName,
      ward: '',
      bedNo: '',
      admissionDate: new Date().toISOString(),
      diagnosis: '',
      encounterStatus: 'outpatient_active',
    };
    mockEncounters.push(encounter);
    return buildMockPatientRecord(patient, encounter);
  }

  async closeOutpatient(encounterId: string) {
    await wait();
    const encounter = mockEncounters.find((item) => item.id === encounterId);
    if (encounter?.encounterStatus === 'outpatient_closed') return;
    if (encounter?.encounterStatus !== 'outpatient_active') throw new Error('门诊评估不存在');
    encounter.encounterStatus = 'outpatient_closed';
    encounter.dischargeDate = new Date().toISOString();
  }

  async getPatient(
    patientId: string,
    signal?: AbortSignal
  ): Promise<PatientWithEncounter> {
    await wait(signal);
    const patient = mockPatients.find((item) => item.id === patientId);
    const encounter = mockEncounters.find(
      (item) => item.patientId === patientId
    );
    if (!patient || !encounter) throw new Error('患者住院记录不存在');
    return buildMockPatientRecord(patient, encounter);
  }

  async createPatient(
    input: PatientRecordInput,
    signal?: AbortSignal
  ): Promise<PatientWithEncounter> {
    await wait(signal);
    if (
      mockEncounters.some(
        (item) => item.inpatientNo === input.encounter.inpatientNo
      )
    ) {
      throw new Error('住院号已存在');
    }
    const sequence = String(Date.now()).slice(-8);
    const record = buildMockRecordFromInput(
      input,
      `P-${sequence}`,
      `E-${sequence}`,
      `P2026${sequence}`,
      `E2026${sequence}`
    );
    mockPatients.push(record.patient);
    mockEncounters.push(record.encounter);
    return buildMockPatientRecord(record.patient, record.encounter);
  }

  async updatePatient(
    patientId: string,
    input: PatientRecordInput,
    signal?: AbortSignal
  ): Promise<PatientWithEncounter> {
    await wait(signal);
    const patientIndex = mockPatients.findIndex((item) => item.id === patientId);
    const encounterIndex = mockEncounters.findIndex(
      (item) =>
        item.patientId === patientId &&
        (!input.encounter.id || item.id === input.encounter.id)
    );
    if (patientIndex < 0 || encounterIndex < 0) {
      throw new Error('患者住院记录不存在');
    }
    if (
      mockEncounters.some(
        (item, index) =>
          index !== encounterIndex &&
          item.inpatientNo === input.encounter.inpatientNo
      )
    ) {
      throw new Error('住院号已存在');
    }
    const currentPatient = mockPatients[patientIndex];
    const currentEncounter = mockEncounters[encounterIndex];
    const record = buildMockRecordFromInput(
      input,
      currentPatient.id,
      currentEncounter.id,
      currentPatient.patientNo,
      currentEncounter.encounterNo,
      currentPatient.idCard
    );
    mockPatients[patientIndex] = record.patient;
    mockEncounters[encounterIndex] = record.encounter;
    return buildMockPatientRecord(record.patient, record.encounter);
  }

  async listScales(signal?: AbortSignal, filters?: { keyword?: string }) {
    await wait(signal);
    const keyword = filters?.keyword?.trim().toLocaleLowerCase();
    const selected = keyword
      ? mockScales.filter((scale) => scale.scaleName.toLocaleLowerCase().includes(keyword))
      : mockScales;
    return structuredClone(selected.map((scale) => ({
      ...scale, versionCode: '1.0',
      questionCount: getScalePreviewQuestions(scale.id).filter((question) => !question.derived).length,
    })));
  }

  async previewScale(scaleId: string, versionCode: string, signal?: AbortSignal): Promise<ScalePreview> {
    await wait(signal);
    const scale = mockScales.find((item) => item.id === scaleId);
    if (!scale || versionCode !== '1.0') throw new Error('量表版本不存在或已失效，请返回列表重新选择');
    const questions = getScalePreviewQuestions(scaleId);
    return structuredClone({
      ...scale, versionCode: '1.0', versionId: scale.id,
      questionCount: questions.filter((question) => !question.derived).length,
      sections: [{ id: 'demo', name: '演示条目', conditional: false,
        questions: questions.map((question) => ({
          id: question.id, text: question.questionText, questionType: question.questionType,
          required: question.required, derived: question.derived, unit: question.unit,
          options: (question.options ?? []).map((option) => ({ label: option.optionLabel })),
        })),
      }],
    });
  }

  async listEducationMaterials(signal?: AbortSignal) {
    await wait(signal);
    return structuredClone(mockEducationMaterials);
  }

  async updateEducationMaterial(
    materialId: string,
    input: Parameters<CareRepository['updateEducationMaterial']>[1],
    signal?: AbortSignal
  ) {
    await wait(signal);
    const index = mockEducationMaterials.findIndex(
      (item) => item.id === materialId
    );
    if (index < 0) throw new Error('宣教材料不存在');
    mockEducationMaterials[index] = {
      ...mockEducationMaterials[index],
      ...input,
    };
    return structuredClone(mockEducationMaterials[index]);
  }

  async listInteractionRules(signal?: AbortSignal) {
    await wait(signal);
    return structuredClone(mockInteractionRules);
  }

  async updateInteractionRule(
    ruleId: string,
    input: Parameters<CareRepository['updateInteractionRule']>[1],
    signal?: AbortSignal
  ) {
    await wait(signal);
    const index = mockInteractionRules.findIndex((item) => item.id === ruleId);
    if (index < 0) throw new Error('拦截规则不存在');
    mockInteractionRules[index] = {
      ...mockInteractionRules[index],
      ...input,
    };
    return structuredClone(mockInteractionRules[index]);
  }

  async testInteractionRules(text: string, signal?: AbortSignal) {
    await wait(signal);
    return mockInteractionRules
      .filter((rule) => rule.enabled)
      .flatMap((rule) => {
        const matchedTerms = [
          ...rule.keywords.filter((keyword) => text.includes(keyword)),
          ...rule.patterns.flatMap((pattern) => {
            try {
              return text.match(new RegExp(pattern))?.slice(0, 1) ?? [];
            } catch {
              return [];
            }
          }),
        ];
        return matchedTerms.length
          ? [
              {
                ruleCode: rule.ruleCode,
                ruleName: rule.ruleName,
                matchedTerms,
                actionType: rule.actionType,
                prompt: rule.prompt,
                priority: rule.priority,
              },
            ]
          : [];
      })
      .sort((left, right) => right.priority - left.priority);
  }

  async listScaleConfigs(signal?: AbortSignal) {
    await wait(signal);
    return structuredClone(mockScaleSummaries);
  }

  async getScaleConfig(scaleId: string, signal?: AbortSignal) {
    await wait(signal);
    const detail = mockScaleDetails.find(
      (item) => String(item.id) === scaleId
    );
    if (!detail) throw new Error('评估量表不存在');
    return structuredClone(detail);
  }

  async updateScaleConfig(
    scaleId: string,
    input: Parameters<CareRepository['updateScaleConfig']>[1],
    signal?: AbortSignal
  ) {
    await wait(signal);
    const index = mockScaleDetails.findIndex(
      (item) => String(item.id) === scaleId
    );
    if (index < 0) throw new Error('评估量表不存在');
    mockScaleDetails[index] = structuredClone(input);
    return structuredClone(mockScaleDetails[index]);
  }

  async loginPatient(_input: PatientLoginInput, signal?: AbortSignal) {
    await wait(signal);
    return {
      patient: mockPatients[0],
      encounter: mockEncounters[0],
      tasks: mockTasks.filter((task) => task.patientId === mockPatients[0].id),
    };
  }

  async verifyPatientTask(
    _input: PatientTaskVerifyInput,
    signal?: AbortSignal
  ) {
    await wait(signal);
    return {
      patient: mockPatients[0],
      encounter: mockEncounters[0],
      tasks: mockTasks.filter((task) => task.patientId === mockPatients[0].id),
    };
  }

  async verifyPatientScanToken(_token: string, signal?: AbortSignal) {
    await wait(signal);
    return {
      patient: mockPatients[0],
      encounter: mockEncounters[0],
      tasks: mockTasks.filter((task) => task.patientId === mockPatients[0].id),
    };
  }

  async listPatientNotifications(
    _unreadOnly = false,
    signal?: AbortSignal
  ): Promise<{ items: PatientNotification[]; unreadCount: number }> {
    void _unreadOnly;
    await wait(signal);
    return { items: [], unreadCount: 0 };
  }

  async markPatientNotificationRead(
    notificationId: string,
    signal?: AbortSignal
  ): Promise<PatientNotification> {
    await wait(signal);
    return {
      id: notificationId,
      notificationNo: notificationId,
      notificationType: 'general',
      title: '',
      content: '',
      priority: 'normal',
      payload: {},
      readAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
  }

  async listPatientWardGuide(signal?: AbortSignal): Promise<WardGuide[]> {
    await wait(signal);
    return [];
  }

  async createPatientAssistantSession(
    channelType: 'text' | 'voice' = 'text',
    signal?: AbortSignal
  ): Promise<PatientAssistantSession> {
    await wait(signal);
    return {
      sessionNo: `MOCK-ASSISTANT-${Date.now()}`,
      channelType,
      sessionStatus: 'active',
      handoffRequired: false,
      messages: [],
    };
  }

  async getPatientAssistantSession(
    sessionNo: string,
    signal?: AbortSignal
  ): Promise<PatientAssistantSession> {
    await wait(signal);
    return {
      sessionNo,
      channelType: 'text',
      sessionStatus: 'active',
      handoffRequired: false,
      messages: [],
    };
  }

  async sendPatientAssistantMessage(
    sessionNo: string,
    content: string,
    _clientMessageId?: string,
    signal?: AbortSignal
  ): Promise<PatientAssistantSession> {
    await wait(signal);
    return {
      sessionNo,
      channelType: 'text',
      sessionStatus: 'active',
      handoffRequired: false,
      messages: [
        {
          messageNo: `MOCK-${Date.now()}-P`,
          role: 'patient',
          content,
          occurredAt: new Date().toISOString(),
        },
        {
          messageNo: `MOCK-${Date.now()}-A`,
          role: 'assistant',
          content: '请以病区实际通知为准，如需帮助请联系护士。',
          resultStatus: 'handoff_required',
          occurredAt: new Date().toISOString(),
        },
      ],
    };
  }

  async getConsentSnapshot(
    taskId: string,
    signal?: AbortSignal
  ): Promise<ConsentSnapshot> {
    await wait(signal);
    throw new Error(`Mock任务 ${taskId} 使用页面内置知情同意演示`);
  }

  async recordConsentPlayback(
    _taskId: string,
    _input: Parameters<CareRepository['recordConsentPlayback']>[1],
    signal?: AbortSignal
  ) {
    await wait(signal);
    return { status: 'mock' };
  }

  async confirmConsentClause(
    _taskId: string,
    _clauseId: number,
    _input: Parameters<CareRepository['confirmConsentClause']>[2],
    signal?: AbortSignal
  ) {
    await wait(signal);
    return { status: 'mock' };
  }

  async loginStaff(input: StaffLoginInput, signal?: AbortSignal) {
    await wait(signal);
    const account = MOCK_STAFF_USERS[input.staffNo.trim().toUpperCase()];
    if (!account || account.password !== input.password) {
      throw new Error('工号或密码错误');
    }
    return account.user;
  }

  async getCurrentStaff(signal?: AbortSignal) {
    await wait(signal);
    return MOCK_STAFF_USERS.N001.user;
  }

  async logoutStaff(signal?: AbortSignal) {
    await wait(signal);
  }

  async listPatientTasks(signal?: AbortSignal) {
    await wait(signal);
    return mockTasks;
  }

  async listMyTasks(signal?: AbortSignal) {
    await wait(signal);
    return mockTasks;
  }

  async createTask(input: CreateTaskInput, signal?: AbortSignal) {
    await wait(signal);
    if (mockEncounters.some((item) => item.id === input.encounter.id && item.encounterStatus === 'outpatient_closed')) {
      throw new Error('该门诊评估已结束');
    }
    return buildMockTask(input);
  }

  async getTask(
    taskId: string,
    signal?: AbortSignal
  ): Promise<CareTask> {
    await wait(signal);
    throw new Error(`Mock任务 ${taskId} 应从本地Store读取`);
  }

  async retryTaskPreparation(
    taskId: string,
    signal?: AbortSignal
  ): Promise<CareTask> {
    await wait(signal);
    const task = mockTasks.find((item) => item.id === taskId);
    if (!task) throw new Error(`Mock任务 ${taskId} 不存在`);
    return structuredClone(task);
  }

  async getNursingPlan(taskId: string, signal?: AbortSignal) {
    await wait(signal);
    const current = mockNursingPlans.get(taskId);
    return structuredClone(current ?? null);
  }

  async generateNursingPlan(
    taskId: string,
    force = false,
    signal?: AbortSignal
  ) {
    await wait(signal);
    if (!force && mockNursingPlans.has(taskId)) {
      return structuredClone(mockNursingPlans.get(taskId) as NursingPlan);
    }
    const plan = buildMockNursingPlan(taskId);
    mockNursingPlans.set(taskId, plan);
    return structuredClone(plan);
  }

  async updateNursingPlan(
    taskId: string,
    input: NursingPlanUpdate,
    signal?: AbortSignal
  ) {
    await wait(signal);
    const current =
      mockNursingPlans.get(taskId) ?? buildMockNursingPlan(taskId);
    const updated: NursingPlan = {
      ...current,
      planStatus: 'adjusted',
      riskSummary: input.riskSummary,
      educationSummary: input.educationSummary,
      handoverSummary: input.handoverSummary,
      items: current.items.map((item) => {
        const next = input.items.find((candidate) => candidate.id === item.id);
        return next
          ? {
              ...item,
              itemContent: next.itemContent,
              priority: next.priority,
              nurseAction: next.nurseAction,
              nurseComment: next.nurseComment ?? null,
            }
          : item;
      }),
    };
    mockNursingPlans.set(taskId, updated);
    return structuredClone(updated);
  }

  async confirmNursingPlan(taskId: string, signal?: AbortSignal) {
    await wait(signal);
    const current =
      mockNursingPlans.get(taskId) ?? buildMockNursingPlan(taskId);
    if (current.items.some((item) => item.nurseAction === 'pending')) {
      throw new Error('请先处理全部护理计划明细');
    }
    if (current.items.every((item) => item.nurseAction === 'rejected')) {
      throw new Error('护理计划至少需要保留一条有效建议');
    }
    const confirmed: NursingPlan = {
      ...current,
      planStatus: 'confirmed',
      confirmedBy: 1,
      confirmedAt: new Date().toISOString(),
    };
    mockNursingPlans.set(taskId, confirmed);
    return structuredClone(confirmed);
  }

  async listInterventionPlans(taskId: string, state?: string, signal?: AbortSignal) {
    await wait(signal);
    const latest = latestMockPlan(taskId);
    if (!latest) return [];
    if (state && latest.state !== state) return [];
    return [structuredClone(latest)];
  }

  async getInterventionPlan(planId: number, signal?: AbortSignal) {
    await wait(signal);
    const found = findMockPlanVersion(planId);
    if (!found) throw new Error('干预计划不存在');
    return structuredClone(found.plan);
  }

  async listInterventionPlanHistory(planId: number, signal?: AbortSignal) {
    await wait(signal);
    const found = findMockPlanVersion(planId);
    if (!found) throw new Error('干预计划不存在');
    return structuredClone([...found.chain].reverse());
  }

  async createInterventionPlan(
    taskId: string,
    input: PlanContentInput,
    signal?: AbortSignal
  ) {
    await wait(signal);
    const chain = planChainForTask(taskId);
    const latest = chain[chain.length - 1] ?? null;
    const fields = planFieldsFromInput(input);
    if (latest) {
      const sameContent =
        latest.versionNo === 1 &&
        latest.state === 'draft' &&
        JSON.stringify({
          problems: latest.problems,
          goals: latest.goals,
          measures: latest.measures,
          referrals: latest.referrals,
          reassessmentDate: latest.reassessmentDate,
        }) === JSON.stringify(fields);
      if (sameContent) return structuredClone(latest);
      throw new Error('任务已有干预计划');
    }
    const now = new Date().toISOString();
    const created: InterventionPlan = {
      id: mockPlanVersionId++,
      planId: null,
      planNo: `IP-${taskId}-${mockPlanVersionId}`,
      taskId,
      taskNo: `TASK-DEMO-${taskId}`,
      patientId: 1,
      patientName: '演示患者',
      versionNo: 1,
      lockVersion: 1,
      previousVersionId: null,
      state: 'draft',
      ...fields,
      createdBy: MOCK_NURSE,
      revisionReason: null,
      submittedBy: null,
      submittedAt: null,
      confirmedBy: null,
      confirmedAt: null,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      decisions: [],
      createdAt: now,
      updatedAt: now,
      capabilities: planCapabilities('draft'),
    };
    created.planId = created.id;
    chain.push(created);
    return structuredClone(created);
  }

  async saveInterventionPlan(
    planId: number,
    input: PlanContentInput,
    expectedVersionNo: number,
    signal?: AbortSignal
  ) {
    await wait(signal);
    const found = findMockPlanVersion(planId);
    if (!found) throw new Error('干预计划不存在');
    if (found.plan.lockVersion !== expectedVersionNo) throw new Error(PLAN_CONFLICT);
    if (found.plan.state !== 'draft' && found.plan.state !== 'returned') {
      throw new Error('当前状态不可编辑');
    }
    const updated: InterventionPlan = {
      ...found.plan,
      ...planFieldsFromInput(input),
      lockVersion: found.plan.lockVersion + 1,
      submittedBy: null,
      submittedAt: null,
      updatedAt: new Date().toISOString(),
      capabilities: planCapabilities(found.plan.state),
    };
    found.chain[found.index] = updated;
    return structuredClone(updated);
  }

  async submitInterventionPlan(
    planId: number,
    expectedVersionNo: number,
    signal?: AbortSignal
  ) {
    await wait(signal);
    const found = findMockPlanVersion(planId);
    if (!found) throw new Error('干预计划不存在');
    if (found.plan.lockVersion !== expectedVersionNo) throw new Error(PLAN_CONFLICT);
    if (found.plan.state !== 'draft' && found.plan.state !== 'returned') {
      throw new Error('当前状态不可提交');
    }
    if (found.plan.problems.length === 0) throw new Error('至少需要一条问题');
    const incomplete = found.plan.measures.some(
      (item) => !item.responsibleRole && !item.responsibleName
    );
    if (incomplete) throw new Error('干预措施须填写责任角色或责任人');
    const now = new Date().toISOString();
    const updated: InterventionPlan = {
      ...found.plan,
      state: 'pending_confirm',
      lockVersion: found.plan.lockVersion + 1,
      submittedBy: MOCK_NURSE,
      submittedAt: now,
      updatedAt: now,
      capabilities: planCapabilities('pending_confirm'),
    };
    found.chain[found.index] = updated;
    return structuredClone(updated);
  }

  async decideInterventionPlan(
    planId: number,
    action: InterventionDecisionAction,
    note: string,
    expectedVersionNo: number,
    signal?: AbortSignal
  ) {
    await wait(signal);
    const found = findMockPlanVersion(planId);
    if (!found) throw new Error('干预计划不存在');
    if (found.plan.lockVersion !== expectedVersionNo) throw new Error(PLAN_CONFLICT);
    if (found.plan.state !== 'pending_confirm') throw new Error('只有待确认的计划可以处理');
    const now = new Date().toISOString();
    const target = action === 'confirm' ? 'confirmed' : 'returned';
    const updated: InterventionPlan = {
      ...found.plan,
      state: target,
      lockVersion: found.plan.lockVersion + 1,
      decidedBy: MOCK_DOCTOR,
      decidedAt: now,
      decisionNote: note.trim(),
      decisions: [
        ...found.plan.decisions,
        { state: target, operator: MOCK_DOCTOR, at: now, note: note.trim() },
      ],
      ...(action === 'confirm'
        ? { confirmedBy: MOCK_DOCTOR, confirmedAt: now }
        : { confirmedBy: null, confirmedAt: null }),
      updatedAt: now,
      capabilities: planCapabilities(target),
    };
    found.chain[found.index] = updated;
    return structuredClone(updated);
  }

  async reviseInterventionPlan(
    planId: number,
    revisionReason: string,
    signal?: AbortSignal
  ) {
    await wait(signal);
    const found = findMockPlanVersion(planId);
    if (!found) throw new Error('干预计划不存在');
    const latest = found.chain[found.chain.length - 1];
    if (latest.id !== found.plan.id || latest.state !== 'confirmed') {
      throw new Error('仅当前已确认版本可创建修订');
    }
    const reason = revisionReason.trim();
    if (!reason) throw new Error('请填写修订原因');
    const now = new Date().toISOString();
    const created: InterventionPlan = {
      ...structuredClone(latest),
      id: mockPlanVersionId++,
      versionNo: latest.versionNo + 1,
      lockVersion: 1,
      previousVersionId: latest.id,
      state: 'draft',
      revisionReason: reason,
      submittedBy: null,
      submittedAt: null,
      confirmedBy: null,
      confirmedAt: null,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      decisions: [],
      createdAt: now,
      updatedAt: now,
      capabilities: planCapabilities('draft'),
    };
    found.chain.push(created);
    return structuredClone(created);
  }

  async listReassessmentOptions(sourceTaskId: string, signal?: AbortSignal) {
    await wait(signal);
    const numeric = Number(sourceTaskId);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      return {
        sourceTaskId: 0,
        sourcePlanVersionId: null,
        scheduledDateMin: mockDateOffset(0),
        suggestedDate: null,
        tools: [],
      };
    }
    return mockReassessmentOptions(numeric);
  }

  async createReassessment(input: ReassessmentCreateInput, signal?: AbortSignal) {
    await wait(signal);
    seedMockReassessments();
    const task = mockTasks.find((item) => item.id === String(input.sourceTaskId));
    if (!task) throw new Error('源任务不存在');
    if (input.scheduledDate < mockDateOffset(0)) throw new Error('排期不能早于今天');
    if (input.toolCodes.length === 0) throw new Error('请至少选择一个复评工具');
    const options = mockReassessmentOptions(input.sourceTaskId);
    const allowed = new Set(options.tools.map((tool) => tool.toolCode));
    if (!input.toolCodes.every((code) => allowed.has(code))) {
      throw new Error('仅可选择原任务中唯一绑定的标准工具');
    }

    const historical = new Map<string, HistoricalResult>();
    for (const batch of mockReassessmentBatches.values()) {
      if (batch.sourceTaskId !== Number(task.id)) continue;
      for (const tool of batch.tools) {
        if (tool.currentResult) historical.set(tool.toolCode, tool.currentResult);
      }
    }

    const id = mockReassessmentBatchId++;
    const now = new Date().toISOString();
    const batch: ReassessmentBatch = {
      id,
      batchNo: `RA-${id.toString(16).padStart(2, '0')}${Math.random()
        .toString(16)
        .slice(2)
        .padEnd(30, '0')
        .slice(0, 30)}`,
      patientId: Number(task.patientId),
      patientName: task.patientName,
      sourceTaskId: Number(task.id),
      sourceTaskNo: task.taskNo,
      sourcePlanVersionId: options.sourcePlanVersionId,
      collectionTaskId: Number(task.id),
      scheduledDate: input.scheduledDate,
      state: 'scheduled',
      toolCount: input.toolCodes.length,
      completedCount: 0,
      createdBy: MOCK_NURSE,
      createdAt: now,
      tools: input.toolCodes.map((code, index) => ({
        toolCode: code,
        toolName: MOCK_REASSESS_TOOLS.find((tool) => tool.code === code)?.name ?? code,
        state: 'pending',
        sourceInstanceId: 5000 + index,
        collectionInstanceId: 6000 + index,
        previousResult: historical.get(code) ?? null,
        currentResult: null,
      })),
      capabilities: reassessmentCapabilities('scheduled'),
    };
    mockReassessmentBatches.set(id, batch);
    return structuredClone(batch);
  }

  async listReassessments(filters?: ReassessmentListFilters, signal?: AbortSignal) {
    await wait(signal);
    seedMockReassessments();
    const rows = [...mockReassessmentBatches.values()]
      .filter((batch) => (filters?.patientId ? batch.patientId === filters.patientId : true))
      .filter((batch) => (filters?.state ? batch.state === filters.state : true))
      .sort((a, b) => b.id - a.id);
    return structuredClone(rows);
  }

  async getReassessment(batchId: number, signal?: AbortSignal) {
    await wait(signal);
    seedMockReassessments();
    const batch = mockReassessmentBatches.get(batchId);
    if (!batch) throw new Error('复评批次不存在');
    return structuredClone(batch);
  }

  async getReassessmentComparison(batchId: number, signal?: AbortSignal) {
    const batch = await this.getReassessment(batchId, signal);
    return computeMockComparison(batch);
  }

  async cancelReassessment(batchId: number, signal?: AbortSignal) {
    await wait(signal);
    seedMockReassessments();
    const batch = mockReassessmentBatches.get(batchId);
    if (!batch) throw new Error('复评批次不存在');
    if (batch.state !== 'scheduled') throw new Error('仅未开始的复评可取消');
    const updated: ReassessmentBatch = {
      ...batch,
      state: 'cancelled',
      capabilities: reassessmentCapabilities('cancelled'),
    };
    mockReassessmentBatches.set(batchId, updated);
    return structuredClone(updated);
  }

  async getDialogueSnapshot(
    task: CareTask,
    signal?: AbortSignal
  ): Promise<DialogueSnapshot> {
    await wait(signal);
    return { session: buildEmptySession(task), answers: [], events: [] };
  }

  async updateManualField(
    _sessionId: string,
    _input: Parameters<CareRepository['updateManualField']>[1],
    signal?: AbortSignal
  ): Promise<DialogueSnapshot> {
    await wait(signal);
    return { session: buildEmptySession({ id: _sessionId } as CareTask), answers: [], events: [] };
  }

  async sendDialogMessage(
    _input: SendMessageInput,
    signal?: AbortSignal
  ): Promise<void> {
    await wait(signal);
  }

  async saveQuestionnaireDraft(
    _taskId: string,
    _answers: Parameters<CareRepository['saveQuestionnaireDraft']>[1],
    signal?: AbortSignal,
    _answerSources?: Parameters<CareRepository['saveQuestionnaireDraft']>[3]
  ) {
    await wait(signal);
  }

  async submitQuestionnaire(
    _taskId: string,
    _answers: Parameters<CareRepository['submitQuestionnaire']>[1],
    signal?: AbortSignal,
    _answerSources?: Parameters<CareRepository['submitQuestionnaire']>[3]
  ) {
    await wait(signal);
  }

  async getQuestionnaire(
    taskId: string,
    signal?: AbortSignal
  ): Promise<QuestionnaireSnapshot> {
    await wait(signal);
    const task = mockTasks.find((item) => item.id === taskId);
    const questions = getVisibleQuestions({}, task?.scaleIds);
    return {
      taskId,
      taskNo: task?.taskNo ?? taskId,
      status: task?.taskStatus === 'completed' ? 'confirmed' : 'not_started',
      questions,
      answers: [],
      answerValues: {},
      scores: [],
    };
  }

  async getAssessmentReport(
    taskId: string,
    signal?: AbortSignal
  ): Promise<AssessmentReport> {
    await wait(signal);
    const task = mockTasks.find((item) => item.id === taskId);
    const snapshot = await this.getQuestionnaire(taskId, signal);
    const items = snapshot.questions.map((question) => ({
      questionCode: question.questionCode,
      questionText: question.questionText,
      displayValue: undefined,
      unit: question.unit,
      valueSource: undefined,
      valueSourceLabel: '未标注来源',
      assistAllowed: question.assistAllowed ?? false,
      abnormalFlag: false,
    }));
    const stat = {
      selfCount: 0,
      assistanceCount: 0,
      nurseCount: 0,
      aiCount: 0,
      otherCount: 0,
      unansweredCount: items.length,
      assistanceRatio: undefined,
    };
    return {
      taskId,
      taskNo: snapshot.taskNo,
      reportTitle: '门诊综合评估报告',
      status: snapshot.status,
      collectionMode: task?.collectionMode ?? 'traditional_form',
      patient: {
        patientName: task?.patientName,
        sex: task?.sex,
        age: task?.age,
        departmentName: task?.department,
        bedNo: task?.bedNo,
        inpatientNo: task?.inpatientNo,
        encounterNo: task?.encounterNo,
      },
      assistance: { status: 'none', scope: [], scopeLabels: [] },
      scales: [
        {
          scaleId: 'mock-scale',
          scaleName: '演示量表',
          answeredCount: 0,
          totalCount: items.length,
          sourceStat: stat,
          sections: [{ sectionName: '演示小节', items }],
        },
      ],
      overallStat: stat,
      cautions: [],
      generatedAt: new Date().toISOString(),
    };
  }

  async getEducationUnderstanding(
    taskId: string,
    signal?: AbortSignal
  ): Promise<EducationUnderstandingBoard> {
    await wait(signal);
    const task = mockTasks.find((item) => item.id === taskId);
    const reviews = mockEducationReviews[taskId] ?? {};
    const items: EducationUnderstandingItem[] =
      mockEducationUnderstandingMaterials.map((material) => {
        const grade: EducationGrade =
          material.level <= 1 ? 'routine' : 'medical';
        const review = reviews[material.materialId];
        const understanding: EducationUnderstandingStatus =
          review?.understanding ?? 'unconfirmed';
        return {
        eventId: `MOCK-${material.materialId}`,
        materialId: material.materialId,
        category: material.category,
        categoryLabel: material.categoryLabel,
        level: material.level,
        grade,
        gradeLabel: grade === 'medical' ? '医学常识宣教' : '常规宣教',
        title: material.title,
        priority: grade === 'medical' ? 'high' : 'low',
        teachbackRequired: grade === 'medical',
        patientAcknowledged: material.acknowledged,
        acknowledgedAt: material.acknowledged
          ? new Date().toISOString()
          : undefined,
        understanding,
        understandingLabel: educationUnderstandingLabels[understanding],
        needRetell: review?.needRetell ?? false,
        nurseComment: review?.comment ?? '',
        reviewedBy: review ? '演示护士' : undefined,
        reviewedAt: review?.reviewedAt,
        deliveredAt: new Date().toISOString(),
      };
    });
    const understoodCount = items.filter(
      (item) => item.understanding === 'understood'
    ).length;
    return {
      taskId,
      taskNo: task?.taskNo ?? taskId,
      patientName: task?.patientName,
      items,
      stat: {
        totalCount: items.length,
        routineCount: items.filter((item) => item.grade === 'routine').length,
        medicalCount: items.filter((item) => item.grade === 'medical').length,
        acknowledgedCount: items.filter((item) => item.patientAcknowledged)
          .length,
        understoodCount,
        partialCount: items.filter((item) => item.understanding === 'partial')
          .length,
        notUnderstoodCount: items.filter(
          (item) => item.understanding === 'not_understood'
        ).length,
        unconfirmedCount: items.filter(
          (item) => item.understanding === 'unconfirmed'
        ).length,
        needRetellCount: items.filter((item) => item.needRetell).length,
        understandingRatio: items.length
          ? understoodCount / items.length
          : undefined,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async reviewEducationUnderstanding(
    taskId: string,
    materialId: string,
    input: EducationUnderstandingReviewInput,
    signal?: AbortSignal
  ): Promise<EducationUnderstandingBoard> {
    await wait(signal);
    const bucket = (mockEducationReviews[taskId] ??= {});
    bucket[materialId] = {
      understanding: input.understanding,
      needRetell: input.needRetell,
      comment: input.comment,
      reviewedAt: new Date().toISOString(),
    };
    return this.getEducationUnderstanding(taskId, signal);
  }

  async pauseDialogue(_sessionId: string, signal?: AbortSignal) {
    await wait(signal);
  }

  async resumeDialogue(_sessionId: string, signal?: AbortSignal) {
    await wait(signal);
  }

  async requestHandoff(
    _taskId: string,
    _reason: string,
    _details?: {
      requestedAction?: string;
      urgency?: 'routine' | 'urgent';
      clientInvocationId?: string;
    },
    signal?: AbortSignal
  ) {
    await wait(signal);
    return {
      event_id: `HANDOFF-${Date.now()}`,
      event_type: 'handoff_requested',
      task_id: _taskId,
      request_id: `NURSE-${Date.now()}`,
      reason: _reason,
      requested_action: _details?.requestedAction ?? 'other',
      action_label: '人工护理协助',
      urgency: _details?.urgency ?? 'routine',
      request_source: 'patient',
      status: 'requested',
      timestamp: new Date().toISOString(),
    };
  }

  async resolveHandoff(
    _taskId: string,
    _requestId?: string,
    signal?: AbortSignal
  ) {
    await wait(signal);
    return {
      event_id: `HANDOFF-RESOLVED-${Date.now()}`,
      event_type: 'handoff_resolved',
      task_id: _taskId,
      request_id: _requestId,
      request_ids: _requestId ? [_requestId] : [],
      status: 'resolved',
      resolved_by_name: '演示护士',
      handled_at: new Date().toISOString(),
      remaining_pending: false,
      timestamp: new Date().toISOString(),
    };
  }

  async submitMessageFeedback(
    _feedback: Parameters<CareRepository['submitMessageFeedback']>[0],
    signal?: AbortSignal
  ) {
    await wait(signal);
  }

  async listMessageFeedback(
    _taskId: string,
    _reviewerId?: string,
    signal?: AbortSignal
  ) {
    await wait(signal);
    return [];
  }

  async submitConsent(
    _consent: Parameters<CareRepository['submitConsent']>[0],
    signal?: AbortSignal
  ) {
    await wait(signal);
  }

  async acknowledgeEducation(
    _taskId: string,
    _eventId: string,
    _materialId: string,
    signal?: AbortSignal
  ) {
    await wait(signal);
    return {
      event_id: `EDUCATION-STATUS-${Date.now()}`,
      event_type: 'education_status_updated',
      task_id: _taskId,
      source_event_id: _eventId,
      material_id: _materialId,
      status: 'acknowledged',
      acknowledged: true,
      acknowledged_at: new Date().toISOString(),
    };
  }

  async submitQualityReview(
    _review: Parameters<CareRepository['submitQualityReview']>[0],
    signal?: AbortSignal
  ) {
    await wait(signal);
  }

  async getQualityReview(
    _taskId: string,
    _reviewerId?: string,
    signal?: AbortSignal
  ) {
    await wait(signal);
    return null;
  }

  async submitAssessmentReview(
    _review: Parameters<CareRepository['submitAssessmentReview']>[0],
    signal?: AbortSignal
  ) {
    await wait(signal);
  }
}
