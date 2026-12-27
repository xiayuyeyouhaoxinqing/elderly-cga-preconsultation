import { describe, expect, it } from 'vitest';
import {
  EMPTY_GOAL,
  EMPTY_MEASURE,
  EMPTY_PLAN_CONTENT,
  EMPTY_PROBLEM,
  EMPTY_REFERRAL,
  decisionNoteError,
  interventionDecisionLabel,
  interventionStatusLabel,
  isPlanDirty,
  isPlanEditable,
  planContentFromPlan,
  planContentToRequest,
  planDateError,
  revisionReasonError,
  validatePlanContent,
} from '@/lib/interventionPlanForm';
import type { InterventionPlan, PlanContentInput } from '@/lib/types';

function buildPlan(patch: Partial<InterventionPlan> = {}): InterventionPlan {
  return {
    id: 501,
    planId: 501,
    planNo: 'IP-201-DEMO',
    taskId: '201',
    taskNo: 'TASK-2026-0201',
    patientId: 1,
    patientName: '张小华',
    versionNo: 2,
    lockVersion: 3,
    previousVersionId: 500,
    state: 'draft',
    problems: [
      { description: '夜间起床头晕，跌倒风险偏高', sourceType: 'manual', sourceRef: null },
      { description: '合并高血压、糖尿病，用药种类多', sourceType: 'manual', sourceRef: null },
    ],
    goals: [
      { description: '住院期间不发生跌倒', targetValue: '跌倒 0 次', dueDate: null, problemIndex: 0 },
    ],
    measures: [
      {
        description: '床头悬挂防跌倒标识',
        responsibleRole: '责任护士',
        responsibleName: null,
        frequency: '每班',
        dueDate: null,
        problemIndex: 0,
      },
    ],
    referrals: [],
    reassessmentDate: '2027-01-06',
    createdBy: { staffId: 9001, name: '李护士' },
    revisionReason: '复诊前补充措施',
    submittedBy: null,
    submittedAt: null,
    confirmedBy: null,
    confirmedAt: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    decisions: [],
    createdAt: '2026-12-23T09:00:00+08:00',
    updatedAt: '2026-12-23T09:00:00+08:00',
    capabilities: {
      canEdit: true,
      canSubmit: true,
      canConfirm: false,
      canCreateRevision: false,
    },
    ...patch,
  };
}

function buildContent(patch: Partial<PlanContentInput> = {}): PlanContentInput {
  return {
    problems: [{ description: '夜间起床头晕' }].map((item) => ({
      ...EMPTY_PROBLEM,
      ...item,
    })),
    goals: [{ ...EMPTY_GOAL, description: '住院期间不发生跌倒', problemIndex: '0' }],
    measures: [{ ...EMPTY_MEASURE, description: '床头悬挂防跌倒标识', responsibleRole: '责任护士' }],
    referrals: [],
    reassessmentDate: '2027-01-06',
    ...patch,
  };
}

describe('状态与文案', () => {
  it('四态中文标签', () => {
    expect(interventionStatusLabel('draft')).toBe('草稿');
    expect(interventionStatusLabel('pending_confirm')).toBe('待医生确认');
    expect(interventionStatusLabel('confirmed')).toBe('已确认');
    expect(interventionStatusLabel('returned')).toBe('已退回');
    expect(interventionStatusLabel('unknown_state')).toBe('unknown_state');
  });

  it('决策动作标签', () => {
    expect(interventionDecisionLabel('confirm')).toBe('医生确认');
    expect(interventionDecisionLabel('return')).toBe('退回修改');
  });

  it('只有草稿与已退回可编辑', () => {
    expect(isPlanEditable('draft')).toBe(true);
    expect(isPlanEditable('returned')).toBe(true);
    expect(isPlanEditable('pending_confirm')).toBe(false);
    expect(isPlanEditable('confirmed')).toBe(false);
  });
});

describe('validatePlanContent', () => {
  it('完整内容通过', () => {
    const result = validatePlanContent(buildContent());
    expect(result.ok).toBe(true);
    expect(result.message).toBe('');
  });

  it('问题为空拦截', () => {
    const result = validatePlanContent(buildContent({ problems: [] }));
    expect(result.ok).toBe(false);
    expect(result.errors.form).toContain('至少需要一条问题');
  });

  it('问题描述必填', () => {
    const result = validatePlanContent(
      buildContent({ problems: [{ ...EMPTY_PROBLEM, description: '   ' }] }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.problems[0]?.description).toBe('请填写问题');
  });

  it('措施缺责任角色与责任人被拦截', () => {
    const result = validatePlanContent(
      buildContent({
        measures: [{ ...EMPTY_MEASURE, description: '每日核对服药' }],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.measures[0]?.responsibility).toBe('请填写责任角色或责任人');
  });

  it('只填责任人可通过责任校验', () => {
    const result = validatePlanContent(
      buildContent({
        measures: [
          { ...EMPTY_MEASURE, description: '每日核对服药', responsibleName: '李护士' },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('关联问题越界被拦截', () => {
    const result = validatePlanContent(
      buildContent({
        goals: [{ ...EMPTY_GOAL, description: '目标', problemIndex: '5' }],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.goals[0]?.problemIndex).toBe('关联问题不在本计划范围内');
  });

  it('关联问题为非整数被拦截', () => {
    const result = validatePlanContent(
      buildContent({
        measures: [
          {
            ...EMPTY_MEASURE,
            description: '措施',
            responsibleRole: '护士',
            problemIndex: '1.5',
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.measures[0]?.problemIndex).toBeTruthy();
  });

  it('转诊科室与原因必填', () => {
    const result = validatePlanContent(
      buildContent({ referrals: [{ ...EMPTY_REFERRAL, department: '', reason: '' }] }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.referrals[0]?.department).toBe('请填写转诊科室');
    expect(result.errors.referrals[0]?.reason).toBe('请填写转诊原因');
  });

  it('描述超过 2000 字被拦截', () => {
    const result = validatePlanContent(
      buildContent({ problems: [{ ...EMPTY_PROBLEM, description: 'x'.repeat(2001) }] }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.problems[0]?.description).toContain('不能超过');
  });
});

describe('日期校验', () => {
  it('允许留空', () => {
    expect(planDateError('', '复评日期')).toBeNull();
  });

  it('格式错误提示', () => {
    expect(planDateError('2027/01/06', '复评日期')).toContain('YYYY-MM-DD');
  });

  it('不存在的日期提示', () => {
    expect(planDateError('2027-02-30', '复评日期')).toContain('不是有效日期');
  });

  it('合法日期通过，且不限制早于今天', () => {
    expect(planDateError('2026-01-01', '复评日期')).toBeNull();
  });
});

describe('意见与修订原因', () => {
  it('医生意见必填', () => {
    expect(decisionNoteError('')).toBe('请填写处理意见');
    expect(decisionNoteError('   ')).toBe('请填写处理意见');
    expect(decisionNoteError('同意执行')).toBeNull();
  });

  it('医生意见超长拦截', () => {
    expect(decisionNoteError('好'.repeat(2001))).toContain('不能超过');
  });

  it('修订原因必填', () => {
    expect(revisionReasonError('')).toBe('请填写修订原因');
    expect(revisionReasonError('补充措施')).toBeNull();
  });
});

describe('请求体转换', () => {
  it('转诊关联问题也校验范围，并保留有效的索引0', () => {
    const valid = buildContent({ referrals: [{ ...EMPTY_REFERRAL, department: '合成科室', reason: '合成原因', problemIndex: '0' }] });
    expect(validatePlanContent(valid).ok).toBe(true);
    expect(planContentToRequest(valid).referrals[0].problem_index).toBe(0);
    valid.referrals[0].problemIndex = '9';
    expect(validatePlanContent(valid).errors.referrals[0].problemIndex).toContain('不在本计划范围');
  });
  it('空串转 null，problemIndex 转数字', () => {
    const body = planContentToRequest(
      buildContent({
        goals: [{ ...EMPTY_GOAL, description: '目标', problemIndex: '1' }],
        reassessmentDate: '',
      }),
    );
    expect(body.problems[0].description).toBe('夜间起床头晕');
    expect(body.problems[0].source_ref).toBeNull();
    expect(body.goals[0].problem_index).toBe(1);
    expect(body.goals[0].target_value).toBeNull();
    expect(body.reassessment_date).toBeNull();
  });

  it('未填关联问题时 problem_index 为 null', () => {
    const body = planContentToRequest(
      buildContent({ goals: [{ ...EMPTY_GOAL, description: '目标' }] }),
    );
    expect(body.goals[0].problem_index).toBeNull();
  });

  it('trim 首尾空白', () => {
    const body = planContentToRequest(
      buildContent({ problems: [{ ...EMPTY_PROBLEM, description: '  头晕  ' }] }),
    );
    expect(body.problems[0].description).toBe('头晕');
  });
});

describe('服务端回填与脏检查', () => {
  it('planContentFromPlan 还原表单', () => {
    const content = planContentFromPlan(buildPlan());
    expect(content.problems).toHaveLength(2);
    expect(content.goals[0].problemIndex).toBe('0');
    expect(content.measures[0].responsibleRole).toBe('责任护士');
    expect(content.reassessmentDate).toBe('2027-01-06');
  });

  it('未修改时不算脏', () => {
    const plan = buildPlan();
    expect(isPlanDirty(plan, planContentFromPlan(plan))).toBe(false);
  });

  it('修改问题描述后变脏', () => {
    const plan = buildPlan();
    const content = planContentFromPlan(plan);
    content.problems[0].description = '改了描述';
    expect(isPlanDirty(plan, content)).toBe(true);
  });

  it('无计划时空白表单不算脏', () => {
    expect(isPlanDirty(null, EMPTY_PLAN_CONTENT)).toBe(false);
  });

  it('无计划时填写内容算脏', () => {
    expect(
      isPlanDirty(null, buildContent()),
    ).toBe(true);
  });
});
