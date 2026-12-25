#!/usr/bin/env node
// C 方 B7/B8 消费样例离线校验：只读本目录合成样例，不访问后端、不写库。
// 用法：node docs/api/samples/validate-c-tool-progress.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const samplePath = join(here, 'c-tool-progress-synthetic.json');
const payload = JSON.parse(readFileSync(samplePath, 'utf8'));

const STAGES = ['collecting', 'pending_onsite', 'pending_review', 'completed'];
const APPLICABILITY = ['pending_rule', 'applicable', 'not_applicable'];
const COLLECTION_STATES = ['pending', 'in_progress', 'pending_onsite', 'pending_review', 'completed'];
const EVIDENCE_KINDS = ['screening_record', 'field_record', 'assessment_answer', 'assessment_submission', 'protected_file'];
const REASON_CODES = {
  not_applicable: ['screening_negative', 'alternative_selected', 'manual_not_applicable'],
  refused: ['declined'],
  cannot_complete: [
    'physical_limitation', 'communication_barrier', 'unable_to_understand', 'acute_safety_risk',
    'equipment_unavailable', 'cannot_obtain_measurement', 'left_before_completion', 'other',
  ],
};
const ALTERNATIVE_PAIRS = [
  ['cga_b06', 'cga_b07'],
  ['cga_b14', 'cga_b15'],
  ['cga_b18', 'cga_b19'],
];

const results = [];
const check = (name, fn) => {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
  }
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const data = payload?.data ?? {};
const tools = Array.isArray(data.tools) ? data.tools : [];
const dispositions = tools
  .map(item => ({ item, decision: item?.disposition }))
  .filter(entry => entry.decision != null);

check('信封与进度状态合法', () => {
  assert(payload.code === 'OK', 'code 必须为 OK');
  assert(STAGES.includes(data.progress_stage), `progress_stage 非法：${data.progress_stage}`);
});

check('工具项非空且 tool_code 唯一', () => {
  assert(tools.length >= 8, `工具项应覆盖 8 类用例，实际 ${tools.length}`);
  const codes = tools.map(item => item?.tool_code);
  assert(new Set(codes).size === codes.length, 'tool_code 存在重复');
});

check('覆盖有效 0 分结果', () => {
  const zero = tools.find(item => item?.collection_result?.total_score === 0);
  assert(zero, '缺少 total_score === 0 的有效结果');
  assert(zero.collection_result.result_kind === 'score', '0 分项 result_kind 必须为 score');
});

check('覆盖待临床复核（有分数但未确认）', () => {
  const review = tools.find(item => item?.collection_result?.result_kind === 'requires_clinical_review');
  assert(review, '缺少 requires_clinical_review 用例');
  assert(typeof review.collection_result.total_score === 'number', '待复核样例应保留真实分数');
});

check('覆盖未触发且分值保持 null', () => {
  const notTriggered = tools.filter(item => item?.collection_result?.result_kind === 'not_triggered');
  assert(notTriggered.length >= 1, '缺少 not_triggered 用例');
  for (const item of notTriggered) {
    assert(item.collection_result.total_score === null, '未触发时 total_score 必须为 null，不能写 0');
    const raw = item.collection_result.raw_values ?? {};
    const allFalse = Object.values(raw).every(value => value === false || value === 'false');
    assert(allFalse, '未触发须以原始筛查值全为 false 为依据');
  }
});

check('覆盖非评分结果且分值为 null', () => {
  const qualitative = tools.filter(item => item?.collection_result?.result_kind === 'qualitative');
  assert(qualitative.length >= 1, '缺少 qualitative 用例');
  for (const item of qualitative) {
    assert(item.collection_result.total_score === null, '非评分结果不得补造分值');
  }
});

check('覆盖未采集（collection_result 为 null）', () => {
  const missing = tools.filter(item => item.collection_result === null);
  assert(missing.length >= 1, '缺少未采集用例');
  for (const item of missing) {
    assert(item.collection_state !== 'completed', '未采集项不得标记 collection_state=completed');
  }
});

check('流程完成不等于已计分', () => {
  const completed = tools.filter(item => item.collection_state === 'completed');
  assert(completed.length >= 1, '缺少 completed 用例');
  assert(
    completed.some(item => item.collection_result && item.collection_result.result_kind !== 'score'),
    '应存在 completed 但非 score 的项，用于验证「完成≠已计分」',
  );
});

check('applicability 与 disposition 分离', () => {
  for (const item of tools) {
    assert(APPLICABILITY.includes(item.applicability), `${item.tool_code} applicability 非法`);
    assert(COLLECTION_STATES.includes(item.collection_state), `${item.tool_code} collection_state 非法`);
    if (item.disposition) {
      assert(
        COLLECTION_STATES.includes(item.collection_state),
        `${item.tool_code} 的例外枚举被混入 collection_state`,
      );
    }
    const expectsNotApplicable = item.disposition?.disposition === 'not_applicable';
    assert(
      (item.applicability === 'not_applicable') === expectsNotApplicable,
      `${item.tool_code} 的 applicability 与 not_applicable 处置不一致`,
    );
  }
});

check('三类例外均有用例（拒绝 / 不能完成 / 不适用）', () => {
  const kinds = new Set(dispositions.map(entry => entry.decision.disposition));
  for (const kind of ['refused', 'cannot_complete', 'not_applicable']) {
    assert(kinds.has(kind), `缺少 ${kind} 用例`);
  }
});

check('例外原因非空且原因码匹配词典', () => {
  for (const { item, decision } of dispositions) {
    assert(typeof decision.reason_text === 'string' && decision.reason_text.trim().length > 0,
      `${item.tool_code} reason_text 去除空白后为空`);
    const allowed = REASON_CODES[decision.disposition] ?? [];
    assert(allowed.includes(decision.reason_code),
      `${item.tool_code} reason_code 不在 ${decision.disposition} 词典内：${decision.reason_code}`);
  }
});

check('操作员快照与带时区时间由服务端字段承载', () => {
  for (const { item, decision } of dispositions) {
    const operator = decision.operator ?? {};
    assert(Number.isInteger(operator.staff_id), `${item.tool_code} operator.staff_id 必须为正整数`);
    assert(typeof operator.staff_no === 'string' && operator.staff_no.length > 0, `${item.tool_code} 缺工号`);
    assert(typeof operator.staff_name === 'string' && operator.staff_name.length > 0, `${item.tool_code} 缺姓名`);
    assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(decision.decided_at ?? ''),
      `${item.tool_code} decided_at 缺时区`);
  }
});

check('证据为类型化引用，未降级为 ID 数组', () => {
  for (const { item, decision } of dispositions) {
    const refs = decision.evidence_refs ?? [];
    assert(Array.isArray(refs), `${item.tool_code} evidence_refs 必须为数组`);
    for (const ref of refs) {
      assert(ref !== null && typeof ref === 'object' && !Array.isArray(ref),
        `${item.tool_code} evidence_refs 含非对象元素（疑似退化为 ID 数组）`);
      assert(EVIDENCE_KINDS.includes(ref.kind), `${item.tool_code} 证据类型非法：${ref.kind}`);
      assert(Number.isInteger(ref.id) && ref.id > 0, `${item.tool_code} 证据 ID 必须为正整数`);
    }
  }
});

check('不适用须有规则引用与至少一条证据', () => {
  const notApplicable = dispositions.filter(entry => entry.decision.disposition === 'not_applicable');
  for (const { item, decision } of notApplicable) {
    assert(typeof decision.rule_ref === 'string' && decision.rule_ref.trim().length > 0,
      `${item.tool_code} not_applicable 缺 rule_ref`);
    assert((decision.evidence_refs ?? []).length >= 1, `${item.tool_code} not_applicable 缺证据`);
  }
});

check('互选须在允许配对组内', () => {
  const alternatives = dispositions.filter(entry => entry.decision.reason_code === 'alternative_selected');
  for (const { item, decision } of alternatives) {
    const target = decision.alternative_tool_code;
    assert(typeof target === 'string' && target.length > 0, `${item.tool_code} alternative_selected 缺替代工具`);
    const legal = ALTERNATIVE_PAIRS.some(pair => pair.includes(item.tool_code) && pair.includes(target));
    assert(legal, `${item.tool_code} → ${target} 不在 B.6/B.7、B.14/B.15、B.18/B.19 允许组内`);
  }
});

check('结果内层 disposition 固定为 null', () => {
  for (const item of tools) {
    if (!item.collection_result) continue;
    assert(item.collection_result.disposition === null,
      `${item.tool_code} 结果内层 disposition 必须为 null，例外只读外层`);
  }
});

const failed = results.filter(result => !result.ok);
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.ok ? '' : ` — ${result.detail}`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} 项通过（样例：${samplePath}）`);
if (failed.length > 0) process.exitCode = 1;
