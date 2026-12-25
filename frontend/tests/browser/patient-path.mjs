// 合成API页面验收：所有请求由本脚本处理，不访问实际患者或业务写入服务。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const web = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:3000';
const out = path.resolve(process.env.BROWSER_OUTPUT ?? '../../task-runtime/patient-path-browser');
fs.mkdirSync(out, { recursive: true });
const task = { task_id: 9001, task_no: 'SYN-PATH', patient_id: 9002, encounter_id: 9003,
  patient_name: '合成患者', task_type: 'assessment', task_status: 'in_progress', collection_mode: 'traditional_form',
  scale_ids: [1,2,3], scale_names: ['合成正常工具', '合成受限工具', '合成专业工具'],
  answered_question_count: 1, total_question_count: 2, created_at: '2026-12-25T00:00:00Z' };
const question = (id, text, extra = {}) => ({ id, scale_id: 1, scale_name: '合成正常工具', scale_version_id: 1,
  question_code: String(id), question_text: text, question_type: 'number', value_type: 'decimal', required: true,
  scored: false, derived: false, sort_no: id, section_name: '合成分组', validation_rule: { min: 0, max: 10 },
  staff_only: false, collection_blocked: false, options: [], ...extra });
function snapshot(excluded = false) {
  return { task_id: 9001, task_no: 'SYN-PATH', collection_mode: 'traditional_form', status: 'in_progress',
    questions: [question(90011, '合成可填写数值', { collection_blocked: excluded }),
      question(90012, '合成可填写布尔题', { question_type: 'boolean', value_type: 'boolean', collection_blocked: excluded }),
      question(90013, '合成受限条目不得填写', { scale_id: 2, collection_blocked: true, collection_block_reason: '当前路径标记该工具不适用' }),
      question(90014, '合成专业条目不得填写', { scale_id: 3, staff_only: true })],
    answers: [{ question_id: 90012, question_code: '90012', answer_type: 'boolean', answer_boolean: false, display_value: '否', selected_options: [] },
      { question_id: 90013, question_code: '90013', answer_type: 'number', answer_number: 0, display_value: '0', selected_options: [] }],
    scores: [], submission_id: null, assistance: { status: 'none', scope: [] } };
}
const errors = [], unknown = [], syntheticWrites = [];
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function session(conflict = false) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => sessionStorage.setItem('user-storage', JSON.stringify({
    state: { user: { id: '9002', role: 'patient', name: '合成患者' }, isAuthenticated: true }, version: 0,
  })));
  let excluded = false;
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    let data;
    if (request.method() === 'GET' && pathname === '/api/patients/me/tasks') data = [task];
    else if (request.method() === 'GET' && pathname === '/api/tasks/9001/questionnaire') data = snapshot(excluded);
    else if (request.method() === 'GET' && pathname === '/api/tasks/9001/assistance-authorization') data = { task_id: 9001, status: 'none', scope: [], helper_name: null };
    else if (request.method() === 'PUT' && pathname === '/api/tasks/9001/questionnaire/draft') {
      const body = request.postDataJSON(); syntheticWrites.push({ conflict, body });
      assert.deepEqual(Object.keys(body.answers), ['90011']); assert.equal(body.answer_sources['90011'], 'self');
      if (conflict) {
        excluded = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'ERR_COMMON_003', message: '当前路径标记该工具不适用', data: null }) }); return;
      }
      assert.equal(body.answers['90011'], '0'); data = snapshot();
    } else { unknown.push(`${request.method()} ${pathname}`); await route.abort(); return; }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 'OK', message: '合成页面验收', data }) });
  });
  return { page, context };
}
try {
  const { page, context } = await session();
  const sizes = [[320,640],[390,844],[820,1180],[1440,960],[1080,1920],[844,390]];
  for (const [width,height] of sizes) {
    await page.setViewportSize({ width,height }); await page.goto(`${web}/patient/form/9001`);
    await page.locator('input[type="number"]').waitFor();
    assert.equal(await page.locator('input[type="number"]').count(), 1);
    assert.equal(await page.getByText('合成受限条目不得填写', { exact: true }).count(), 0);
    assert.equal(await page.getByText('合成专业条目不得填写', { exact: true }).count(), 0);
    await page.getByText(/这不代表相关项目正常或已完成/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}: 页面溢出`);
    if ([390,820,1440,1080].includes(width)) await page.screenshot({ path: path.join(out, `patient-${width}.png`) });
  }
  await page.locator('input[type="number"]').fill('0');
  const saved = await page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/questionnaire/draft'));
  assert.equal(saved.status(), 200);
  await context.close();
  const conflicted = await session(true);
  await conflicted.page.goto(`${web}/patient/form/9001`);
  await conflicted.page.locator('input[type="number"]').fill('3');
  const alert = conflicted.page.getByRole('alert').filter({ hasText: '当前路径标记该工具不适用' }); await alert.waitFor();
  await alert.getByText('当前路径标记该工具不适用', { exact: true }).waitFor();
  await alert.scrollIntoViewIfNeeded(); await conflicted.page.screenshot({ path: path.join(out, 'conflict-390.png') });
  const reload = alert.getByRole('button', { name: '重新加载问卷' });
  const cancel = conflicted.page.waitForEvent('dialog'); const clicked = reload.click();
  await (await cancel).dismiss(); await clicked;
  assert.equal(await conflicted.page.locator('input[type="number"]').inputValue(), '3');
  const accept = conflicted.page.waitForEvent('dialog'); const again = reload.click();
  await (await accept).accept(); await again;
  await conflicted.page.getByText('当前没有需要您填写的题目，请联系医院职工确认后续安排。', { exact: true }).waitFor();
  assert.equal(await conflicted.page.locator('input').count(), 0);
  assert.equal(await conflicted.page.getByRole('button', { name: '检查并提交' }).count(), 0);
  await conflicted.page.screenshot({ path: path.join(out, 'excluded-390.png') });
  await conflicted.context.close();
  assert.deepEqual(errors, []); assert.deepEqual(unknown, []); assert.equal(syntheticWrites.length, 2);
  fs.writeFileSync(path.join(out, 'browser-results.json'), JSON.stringify({ synthetic_only: true, browser: browser.version(), sizes,
    blocked_and_staff_questions_hidden: true, no_horizontal_overflow: true, zero_saved: true,
    saved_payload_has_only_collectible_fields: true, conflict_displayed: true, cancelled_reload_preserves_unsaved_input: true,
    reload_applies_latest_scope: true, no_fake_completion_or_submit_when_empty: true, intercepted_synthetic_writes: syntheticWrites.length, errors, unknown }, null, 2) + '\n');
  console.log('PASS: six viewports; excluded/staff fields hidden; zero-only allowed payload; 409 recovery, cancelled reload retains edits, empty scope no submit; all API responses synthetic');
} finally { await browser.close(); }
