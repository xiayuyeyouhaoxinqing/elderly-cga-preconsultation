import { describe, expect, it } from 'vitest';
import {
  EMPTY_INTERVENTION_ITEM,
  canConfirmIntervention,
  canEditIntervention,
  canSubmitIntervention,
  interventionRevisionLabel,
  interventionStatusLabel,
  isInterventionDirty,
  reassessDateError,
  toInterventionInput,
  validateInterventionItems,
} from '@/lib/interventionPlanForm';
import type { InterventionPlan, InterventionPlanItemInput } from '@/lib/types';

const TODAY = '2026-12-23';

function buildItem(patch: Partial<InterventionPlanItemInput> = {}): InterventionPlanItemInput {
  return {
    problem: '夜间起床头晕',
    goal: '住院期间不发生跌倒',
    action: '床头悬挂防跌倒标识；夜间如厕按铃呼叫陪护',
    ownerName: '李护士',
    referral: '转诊神经内科评估',
    reassessDate: '2027-01-06',
    ...patch,
  };
}

function buildPlan(patch: Partial<InterventionPlan> = {}): InterventionPlan {
  return {
    id: 1,
    taskId: 'T2026080001',
    planNo: 'IP-T2026080001-01',
    status: 'draft',
    version: 1,
    items: [
      {
        id: 1,
        ...buildItem(),
        ownerStaffId: null,
      },
    ],
    createdAt: '2026-12-20T02:00:00.000Z',
    updatedAt: '2026-12-20T02:00:00.000Z',
    confirmedBy: null,
    confirmedAt: null,
    revisions: [],
    ...patch,
  };
}

describe('interventionStatusLabel', () => {
  it('给出中文状态名', () => {
    expect(interventionStatusLabel('draft')).toBe('草稿');
    expect(interventionStatusLabel('pending_confirm')).toBe('待医生确认');
    expect(interventionStatusLabel('confirmed')).toBe('已确认');
    expect(interventionStatusLabel('returned')).toBe('已退回');
  });

  it('未知状态按原样回显', () => {
    expect(interventionStatusLabel('unknown')).toBe('unknown');
  });
});

describe('interventionRevisionLabel', () => {
  it('识别修订动作', () => {
    expect(interventionRevisionLabel('confirm')).toBe('医生确认');
    expect(interventionRevisionLabel('unknown_action')).toBe('unknown_action');
  });
});

describe('validateInterventionItems', () => {
  it('必填项齐全时通过', () => {
    const result = validateInterventionItems([buildItem()], TODAY);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual({});
    expect(result.message).toBe('');
  });

  it('缺少问题、目标、措施时按下标给出错误', () => {
    const result = validateInterventionItems(
      [buildItem({ problem: '  ', goal: '', action: '' })],
      TODAY
    );
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.problem).toBe('请填写问题');
    expect(result.errors[0]?.goal).toBe('请填写目标');
    expect(result.errors[0]?.action).toBe('请填写措施');
    expect(result.message).toContain('第 1 条');
  });

  it('只定位出错的条目', () => {
    const result = validateInterventionItems(
      [buildItem(), buildItem({ goal: '   ' })],
      TODAY
    );
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toBeUndefined();
    expect(result.errors[1]?.goal).toBe('请填写目标');
  });

  it('空列表不通过', () => {
    const result = validateInterventionItems([], TODAY);
    expect(result.ok).toBe(false);
    expect(result.message).toBe('至少需要一条干预措施');
  });

  it('责任人、转诊、复评日期可为空', () => {
    const result = validateInterventionItems(
      [buildItem({ ownerName: '', referral: '', reassessDate: '' })],
      TODAY
    );
    expect(result.ok).toBe(true);
  });
});

describe('reassessDateError', () => {
  it('空值合法', () => {
    expect(reassessDateError('', TODAY)).toBeNull();
    expect(reassessDateError('   ', TODAY)).toBeNull();
  });

  it('格式错误被拦截', () => {
    expect(reassessDateError('2027/01/06', TODAY)).toBe('请使用 YYYY-MM-DD 格式');
    expect(reassessDateError('2027-1-6', TODAY)).toBe('请使用 YYYY-MM-DD 格式');
  });

  it('不存在的日期被拦截', () => {
    expect(reassessDateError('2027-02-31', TODAY)).toBe('不是有效日期');
  });

  it('早于今天被拦截', () => {
    expect(reassessDateError('2026-12-22', TODAY)).toBe('不能早于今天');
  });

  it('今天与将来日期合法', () => {
    expect(reassessDateError(TODAY, TODAY)).toBeNull();
    expect(reassessDateError('2027-01-06', TODAY)).toBeNull();
  });
});

describe('干预计划状态与权限', () => {
  it('草稿和退回计划可编辑', () => {
    expect(canEditIntervention({ canWrite: true }, 'draft')).toBe(true);
    expect(canEditIntervention({ canWrite: true }, 'pending_confirm')).toBe(false);
    expect(canEditIntervention({ canWrite: true }, 'confirmed')).toBe(false);
    expect(canEditIntervention({ canWrite: true }, 'returned')).toBe(true);
    expect(canEditIntervention({ canWrite: false }, 'draft')).toBe(false);
  });

  it('草稿和退回计划可提交', () => {
    expect(canSubmitIntervention({ canWrite: true }, 'draft')).toBe(true);
    expect(canSubmitIntervention({ canWrite: true }, 'pending_confirm')).toBe(false);
    expect(canSubmitIntervention({ canWrite: false }, 'draft')).toBe(false);
    expect(canSubmitIntervention({ canWrite: true }, 'returned')).toBe(true);
  });

  it('只有待确认状态且具备确认权限才可确认', () => {
    expect(canConfirmIntervention({ canConfirm: true }, 'pending_confirm')).toBe(true);
    expect(canConfirmIntervention({ canConfirm: true }, 'draft')).toBe(false);
    expect(canConfirmIntervention({ canConfirm: true }, 'confirmed')).toBe(false);
    expect(canConfirmIntervention({ canConfirm: false }, 'pending_confirm')).toBe(false);
  });
});

describe('toInterventionInput', () => {
  it('丢弃 id 等服务端字段', () => {
    const input = toInterventionInput(buildPlan().items);
    expect(input.items).toHaveLength(1);
    expect(input.items[0]).toEqual(buildItem());
    expect(input.items[0]).not.toHaveProperty('id');
  });
});

describe('isInterventionDirty', () => {
  it('与服务端一致时不提示', () => {
    const plan = buildPlan();
    expect(isInterventionDirty(plan, toInterventionInput(plan.items))).toBe(false);
  });

  it('字段改动后提示', () => {
    const plan = buildPlan();
    const draft = toInterventionInput(plan.items);
    draft.items[0].action = '改成别的措施';
    expect(isInterventionDirty(plan, draft)).toBe(true);
  });

  it('首尾空格差异不算修改', () => {
    const plan = buildPlan();
    const draft = toInterventionInput(plan.items);
    draft.items[0].goal = `  ${draft.items[0].goal}  `;
    expect(isInterventionDirty(plan, draft)).toBe(false);
  });

  it('条目数量变化时提示', () => {
    const plan = buildPlan();
    const draft = toInterventionInput(plan.items);
    draft.items.push({ ...EMPTY_INTERVENTION_ITEM });
    expect(isInterventionDirty(plan, draft)).toBe(true);
  });

  it('没有服务端计划时，有草稿条目即提示', () => {
    expect(isInterventionDirty(null, { items: [] })).toBe(false);
    expect(isInterventionDirty(null, { items: [{ ...EMPTY_INTERVENTION_ITEM }] })).toBe(true);
  });
});
