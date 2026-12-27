import { afterEach, expect, it, vi } from 'vitest';
import { ApiCareRepository } from '@/lib/repositories/apiRepository';
import { planContentToRequest, planContentFromPlan } from '@/lib/interventionPlanForm';

afterEach(() => vi.unstubAllGlobals());

it('preserves real B1 operator names and referral links when editing a plan', async () => {
  const operator = { staff_id: 7, staff_no: 'SYN-D', staff_name: '合成医生' };
  const capabilities = { can_edit: false, can_confirm: false, can_submit: false, can_create_revision: false };
  const plan = { id: 1, task_id: 2, version_no: 1, lock_version: 4, state: 'confirmed',
    created_by: operator, confirmed_by: operator, capabilities,
    referrals: [{ department: '合成科室', reason: '合成原因', appointment_date: null, problem_index: 0 }],
    decisions: [{ state: 'confirmed', operator, at: '2027-01-01', note: '合成核对' }] };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'OK', data: [plan] }),
    { headers: { 'content-type': 'application/json' } })));
  const repo = new ApiCareRepository();
  const rows = await repo.listInterventionPlans('2');
  expect(rows[0].confirmedBy).toMatchObject({ staffId: 7, staffNo: 'SYN-D', name: '合成医生' });
  expect(rows[0].decisions[0].operator?.name).toBe('合成医生');
  expect(planContentToRequest(planContentFromPlan(rows[0])).referrals[0]).toMatchObject({ problem_index: 0 });
});

it('preserves the real B2 creator snapshot', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'OK', data: {
    id: 3, created_by: { staff_id: 8, staff_no: 'SYN-N', staff_name: '合成评估员' }, tools: [], capabilities: {},
  } }), { headers: { 'content-type': 'application/json' } })));
  expect((await new ApiCareRepository().getReassessment(3)).createdBy?.name).toBe('合成评估员');
});
