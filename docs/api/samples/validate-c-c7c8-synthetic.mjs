// C7/C8 消费契约合成样例离线校验（无网络、无依赖）
// 用法: node docs/api/samples/validate-c-c7c8-synthetic.mjs
// 纪律: 本脚本只校验离线样例的消费口径，不代表真实 API 联调通过。

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const load = () => ({
  c7: JSON.parse(readFileSync(join(dir, 'c-reassessment-synthetic.json'), 'utf8')),
  c8: JSON.parse(readFileSync(join(dir, 'c-report-archive-synthetic.json'), 'utf8')),
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const allBatchTools = (c7) => c7.batches.flatMap((b) => b.tools);
const allHistories = (c7) => {
  const out = [];
  for (const b of c7.batches) {
    for (const t of b.tools) {
      if (t.previous_result) out.push(t.previous_result);
      if (t.current_result) out.push(t.current_result);
    }
  }
  for (const it of c7.comparison.items) {
    if (it.previous) out.push(it.previous);
    if (it.current) out.push(it.current);
  }
  return out;
};

const checks = [
  // ---------- C7 ----------
  { id: 'C7-01', desc: '可选工具字段完整且存在无历史项', fn: ({ c7 }) => {
    const ts = c7.options.tools;
    return ts.length >= 3 && ts.every((t) => t.tool_code && t.tool_name && typeof t.has_history === 'boolean') && ts.some((t) => t.has_history === false);
  } },
  { id: 'C7-02', desc: 'scheduled_date_min 为 YYYY-MM-DD', fn: ({ c7 }) => DATE_RE.test(c7.options.scheduled_date_min) },
  { id: 'C7-03', desc: '批次覆盖 scheduled/in_progress/completed/cancelled', fn: ({ c7 }) => {
    const s = new Set(c7.batches.map((b) => b.state));
    return ['scheduled', 'in_progress', 'completed', 'cancelled'].every((x) => s.has(x));
  } },
  { id: 'C7-04', desc: 'tool_count 等于 tools 长度', fn: ({ c7 }) => c7.batches.every((b) => b.tool_count === b.tools.length) },
  { id: 'C7-05', desc: 'completed_count 等于已处理工具数', fn: ({ c7 }) => c7.batches.every((b) => b.completed_count === b.tools.filter((t) => t.state === 'collected' || t.state === 'not_applicable').length) },
  { id: 'C7-06', desc: 'scheduled 批次可取消且未采集', fn: ({ c7 }) => c7.batches.filter((b) => b.state === 'scheduled').every((b) => b.capabilities.can_cancel === true && b.completed_count === 0) },
  { id: 'C7-07', desc: 'cancelled 批次不可取消', fn: ({ c7 }) => c7.batches.filter((b) => b.state === 'cancelled').every((b) => b.capabilities.can_cancel === false) },
  { id: 'C7-08', desc: '批次日期不早于预约下限', fn: ({ c7 }) => c7.batches.every((b) => b.scheduled_date >= c7.options.scheduled_date_min && DATE_RE.test(b.scheduled_date)) },
  { id: 'C7-09', desc: '存在 total_score=0 的计分结果（0 分不丢）', fn: ({ c7 }) => allHistories(c7).some((h) => h.result && h.result.result_kind === 'scored' && h.result.total_score === 0) },
  { id: 'C7-10', desc: '存在 missing_fields 非空的历史结果', fn: ({ c7 }) => allHistories(c7).some((h) => Array.isArray(h.missing_fields) && h.missing_fields.length > 0) },
  { id: 'C7-11', desc: '对比项 tool_code 均在可选范围内', fn: ({ c7 }) => {
    const allow = new Set(c7.options.tools.map((t) => t.tool_code));
    return c7.comparison.items.every((it) => allow.has(it.tool_code));
  } },
  { id: 'C7-12', desc: '对比存在 score_change=0（与 null 区分）', fn: ({ c7 }) => c7.comparison.items.some((it) => it.score_change === 0) },
  { id: 'C7-13', desc: '对比存在 score_change=null', fn: ({ c7 }) => c7.comparison.items.some((it) => it.score_change === null) },
  { id: 'C7-14', desc: 'version_diff 同时覆盖 null 与非 null', fn: ({ c7 }) => c7.comparison.items.some((it) => it.version_diff === null) && c7.comparison.items.some((it) => it.version_diff !== null) },
  { id: 'C7-15', desc: '无历史项 previous 保持 null 而非 0 分对象', fn: ({ c7 }) => c7.comparison.items.every((it) => it.previous === null || (it.previous.result && typeof it.previous.result.total_score !== 'undefined')) && c7.comparison.items.some((it) => it.previous === null) },
  { id: 'C7-16', desc: 'total_score=null 时 missing_fields 非空（缺失不当作 0）', fn: ({ c7 }) => allHistories(c7).every((h) => !(h.result && h.result.total_score === null) || h.missing_fields.length > 0) },

  // ---------- C8 ----------
  { id: 'C8-01', desc: '归档覆盖 signed 与 draft', fn: ({ c8 }) => {
    const s = new Set(c8.archives.map((a) => a.latest_state));
    return s.has('signed') && s.has('draft') && c8.archives.length >= 5;
  } },
  { id: 'C8-02', desc: '从未签署项不可导出且无导出任务', fn: ({ c8 }) => c8.archives.filter((a) => a.signed_revision_id === null).every((a) => a.capabilities.can_export_pdf === false && a.export.state === 'none' && a.export.job_id === null) },
  { id: 'C8-03', desc: '已签后出新草稿：签署版本与最新版本不同且仍可导出', fn: ({ c8 }) => c8.archives.some((a) => a.signed_revision_id !== null && a.latest_state === 'draft' && a.signed_revision_id !== a.latest_revision_id && a.capabilities.can_export_pdf === true) },
  { id: 'C8-04', desc: 'export.state 覆盖 none/failed/succeeded/running', fn: ({ c8 }) => {
    const s = new Set(c8.archives.map((a) => a.export.state));
    return ['none', 'failed', 'succeeded', 'running'].every((x) => s.has(x));
  } },
  { id: 'C8-05', desc: 'archive.export.job_id 均可解析', fn: ({ c8 }) => {
    const ids = new Set(c8.export_jobs.map((j) => j.id));
    return c8.archives.every((a) => a.export.job_id === null || ids.has(a.export.job_id));
  } },
  { id: 'C8-06', desc: 'can_retry 与 attempt_count<max_attempts 一致', fn: ({ c8 }) => c8.export_jobs.every((j) => j.capabilities.can_retry === (j.state === 'failed' && j.attempt_count < j.max_attempts)) },
  { id: 'C8-07', desc: 'succeeded 任务有合法 PDF 文件', fn: ({ c8 }) => c8.export_jobs.filter((j) => j.state === 'succeeded').every((j) => j.file && j.file.media_type === 'application/pdf' && j.file.sha256.length === 64 && j.file.byte_size > 0) },
  { id: 'C8-08', desc: '非 succeeded 任务无文件且不可下载', fn: ({ c8 }) => c8.export_jobs.filter((j) => j.state !== 'succeeded').every((j) => j.file === null && j.capabilities.can_download === false) },
  { id: 'C8-09', desc: 'failed 任务有错误码与错误说明', fn: ({ c8 }) => c8.export_jobs.filter((j) => j.state === 'failed').every((j) => j.error_code && j.error_message) },
  { id: 'C8-10', desc: 'signed_at 与 signed_revision_id 同 null 同非 null', fn: ({ c8 }) => c8.archives.every((a) => (a.signed_at === null) === (a.signed_revision_id === null)) },
  { id: 'C8-11', desc: '存在次数用尽不可重试的失败任务', fn: ({ c8 }) => c8.export_jobs.some((j) => j.state === 'failed' && j.attempt_count >= j.max_attempts && j.capabilities.can_retry === false) },
];

const failures = [];
for (const c of checks) {
  try {
    if (!c.fn(load())) failures.push(`${c.id} ${c.desc}`);
  } catch (e) {
    failures.push(`${c.id} ${c.desc} (异常: ${e.message})`);
  }
}

// 负向注入：证明上述断言不是空转
const mutations = [
  { name: 'C7 total_score 0 改成 null 且不清空 missing_fields', expect: 'C7-16', apply: (d) => { d.c7.batches[2].tools[0].current_result.result.total_score = null; } },
  { name: 'C7 cancelled 批次 can_cancel 改 true', expect: 'C7-07', apply: (d) => { d.c7.batches.find((b) => b.state === 'cancelled').capabilities.can_cancel = true; } },
  { name: 'C7 唯一的 score_change=0 改成 null', expect: 'C7-12', apply: (d) => { d.c7.comparison.items.find((it) => it.score_change === 0).score_change = null; } },
  { name: 'C7 无历史项 previous 伪造成 0 分对象', expect: 'C7-15', apply: (d) => { const it = d.c7.comparison.items.find((x) => x.previous === null); it.previous = { result: { total_score: 0 }, missing_fields: [] }; } },
  { name: 'C7 批次日期早于下限', expect: 'C7-08', apply: (d) => { d.c7.batches[0].scheduled_date = '2027-01-01'; } },
  { name: 'C8 从未签署项允许导出', expect: 'C8-02', apply: (d) => { d.c8.archives.find((a) => a.signed_revision_id === null).capabilities.can_export_pdf = true; } },
  { name: 'C8 失败任务次数用尽仍标记可重试', expect: 'C8-06', apply: (d) => { const j = d.c8.export_jobs.find((x) => x.attempt_count >= x.max_attempts); j.capabilities.can_retry = true; } },
  { name: 'C8 succeeded 任务文件置空', expect: 'C8-07', apply: (d) => { d.c8.export_jobs.find((j) => j.state === 'succeeded').file = null; } },
];

let negPass = 0;
for (const m of mutations) {
  const data = structuredClone(load());
  m.apply(data);
  const hit = checks.filter((c) => {
    try { return !c.fn(data); } catch { return false; }
  });
  const caught = hit.some((c) => c.id === m.expect);
  if (caught) {
    negPass += 1;
    console.log(`NEG OK  ${m.name} -> ${m.expect}`);
  } else {
    console.log(`NEG FAIL ${m.name} -> 期望 ${m.expect}，实际捕获 [${hit.map((c) => c.id).join(',') || '无'}]`);
  }
}

const total = checks.length;
const passed = total - failures.length;
console.log('');
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`正向 ${passed}/${total} 通过；负向 ${negPass}/${mutations.length} 生效`);
process.exit(failures.length === 0 && negPass === mutations.length ? 0 : 1);
