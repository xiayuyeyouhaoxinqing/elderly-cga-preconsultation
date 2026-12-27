import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// 完整应用真实 Cookie/PG/Redis，不拦截或合成业务 API 响应；fixture 仅创建隔离测试资料。
const { chromium } = createRequire(import.meta.url)('playwright-core');
const f = JSON.parse(process.env.BC_FIXTURE ?? '{}');
assert.ok(f.task && f.prefix && f.output, '需由 test_bc_business_live.py 提供隔离资料');
const web = 'http://127.0.0.1:3000', api = 'http://127.0.0.1:8317';
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ??
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const errors = [], layouts = [];
const contexts = [];
await mkdir(f.output, { recursive: true });

async function data(response) {
  assert.equal(response.status(), 200, await response.text());
  return (await response.json()).data;
}
async function staff(suffix, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  contexts.push(context);
  const { staff: account } = await data(await context.request.post(`${api}/api/auth/staff/login`, {
    data: { staff_no: f.prefix + suffix, password: 'release-synthetic-only' },
  }));
  await context.addInitScript(staff => {
    sessionStorage.setItem('user-storage', JSON.stringify({ state: {
      user: { id: String(staff.id), role: 'nurse', staffRole: staff.role_code,
        name: staff.staff_name, permissions: staff.permissions }, isAuthenticated: true }, version: 0 }));
  }, account);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  return page;
}
async function clickWrite(page, name, path, method = 'POST') {
  const pending = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === method);
  await page.getByRole('button', { name, exact: true }).click();
  return data(await pending);
}
async function layout(page, name, width, height) {
  await page.setViewportSize({ width, height });
  await page.locator('h1').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  const measured = await page.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth }));
  if (measured.content > width + 1) {
    const overflow = await page.locator('body *').evaluateAll(nodes => nodes.filter(n => {
      const r = n.getBoundingClientRect(); return r.right > innerWidth + 1;
    }).map(n => ({ tag: n.tagName, class: n.className, text: n.textContent?.slice(0,100) })).slice(0,20));
    console.log(JSON.stringify({ name, width, overflow }));
    await page.screenshot({ path: `${f.output}/overflow-${name}-${width}.png`, fullPage: true });
  }
  assert.ok(measured.content <= width + 1, `${name} ${width}: overflow ${measured.content}`);
  const clipped = await page.locator('input:visible, textarea:visible, select:visible').evaluateAll(nodes =>
    nodes.filter(n => { const r = n.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; }).length);
  assert.equal(clipped, 0, `${name} ${width}: input clipped`);
  const shortButtons = await page.locator('div[class*="overflow-wrap:anywhere"] button:visible').evaluateAll(nodes =>
    nodes.filter(n => n.getBoundingClientRect().height < 43.5).length);
  assert.equal(shortButtons, 0, `${name} ${width}: button below 44px`);
  layouts.push({ name, width, height, ...measured, clippedInputs: clipped, shortButtons });
  if (width === 390 || width === 1080) await page.screenshot({ path: `${f.output}/${name}-${width}.png`, fullPage: true });
}
const matrix = [[390,844],[820,1180],[1440,960],[1080,1920],[320,640],[844,390]];

try {
  const nurse = await staff('N'), doctor = await staff('D', 1440);
  const planPath = `/nurse/tasks/${f.task}/intervention-plans`;
  await nurse.goto(web + planPath);
  await nurse.getByRole('button', { name: '新建干预计划', exact: true }).click();
  await nurse.getByLabel('问题描述', { exact: false }).fill('合成浏览器问题：验证计划与报告来源');
  await nurse.getByRole('button', { name: /添加目标/ }).click();
  await nurse.getByLabel('目标描述', { exact: false }).fill('合成目标');
  await nurse.getByRole('button', { name: /添加措施/ }).click();
  await nurse.getByLabel('措施描述', { exact: false }).fill('合成措施');
  await nurse.getByLabel('责任角色', { exact: true }).fill('责任护士');
  await nurse.getByLabel('责任人', { exact: true }).fill('合成责任人');
  await nurse.getByLabel(/^关联问题/).first().selectOption('0');
  await nurse.getByLabel(/^关联问题/).nth(1).selectOption('0');
  await nurse.getByRole('button', { name: /添加转诊/ }).click();
  await nurse.getByLabel('转诊科室', { exact: false }).fill('合成科室');
  await nurse.getByLabel('转诊原因', { exact: false }).fill('合成：验证独立转诊关联');
  await nurse.getByLabel(/^关联问题/).nth(2).selectOption('0');
  await nurse.getByLabel('复评日期', { exact: true }).fill(f.today);
  const plan = await clickWrite(nurse, '创建计划', `/api/tasks/${f.task}/intervention-plans`);
  assert.equal(plan.problems.length, 1);
  assert.equal(plan.referrals[0].problem_index, 0);
  await clickWrite(nurse, '提交医生确认', `/api/intervention-plans/${plan.id}/submit`);
  await doctor.goto(web + planPath);
  await doctor.getByLabel('医生处理意见', { exact: false }).fill('合成：请补充频次');
  await clickWrite(doctor, '退回修改', `/api/intervention-plans/${plan.id}/decision/return`);
  await nurse.reload();
  await nurse.getByLabel('频次', { exact: true }).fill('每班');
  await clickWrite(nurse, '保存草稿', `/api/intervention-plans/${plan.id}`, 'PUT');
  await clickWrite(nurse, '提交医生确认', `/api/intervention-plans/${plan.id}/submit`);
  await doctor.reload();
  await doctor.getByLabel('医生处理意见', { exact: false }).fill('合成：核对后同意');
  const confirmed = await clickWrite(doctor, '确认干预计划', `/api/intervention-plans/${plan.id}/decision/confirm`);
  assert.equal(confirmed.referrals[0].problem_index, 0);
  await doctor.getByText(confirmed.confirmed_by.staff_name, { exact: false }).first().waitFor();
  await nurse.reload();
  for (const [w,h] of matrix) await layout(nurse, 'plan', w,h);
  await nurse.getByLabel('创建修订', { exact: true }).fill('合成：保留历史，创建下一版');
  const revised = await clickWrite(nurse, '创建修订草稿', `/api/intervention-plans/${plan.id}/revisions`);
  assert.equal(revised.version_no, 2);
  assert.equal((await data(await nurse.request.get(`${api}/api/intervention-plans/${plan.id}`))).state, 'confirmed');

  const newBatchPath = `/nurse/tasks/${f.task}/reassessments/new`;
  await nurse.goto(web + newBatchPath);
  await nurse.getByLabel('复评日期', { exact: true }).fill(f.today);
  await nurse.getByRole('button', { name: /cga_b13/ }).waitFor();
  for (const [w,h] of matrix) await layout(nurse, 'reassessment-new', w,h);
  // 默认是否选择由 UI 决定，确保当前工具为选中态。
  const toolButton = nurse.getByRole('button', { name: /cga_b13/ });
  if (!(await toolButton.getAttribute('class')).includes('bg-primary-tint')) await toolButton.click();
  const batch = await clickWrite(nurse, '创建复评批次', '/api/reassessments');
  assert.notEqual(batch.collection_task_id, Number(f.task));
  await nurse.waitForURL(`**/nurse/reassessments/${batch.id}`);
  for (const [w,h] of matrix) await layout(nurse, 'reassessment-detail', w,h);
  await nurse.getByRole('button', { name: '去采集', exact: true }).click();
  await nurse.waitForURL(`**/nurse/tasks/${batch.collection_task_id}`);
  // 固定计分由真实标准工具 HTTP 写入，前后端复评页读取独立任务结果。
  const tools = await data(await nurse.request.get(`${api}/api/tasks/${batch.collection_task_id}/standard-tools`));
  await data(await nurse.request.post(`${api}/api/tasks/${batch.collection_task_id}/standard-tools/${tools[0].instance_id}`, {
    data: { expected_version_hash: tools[0].version_hash, expected_submission_id: null,
      answers: Object.fromEntries(Array.from({ length: 8 }, (_,i) => [`q${i+1}`, 's0'])) },
  }));
  const compare = await data(await nurse.request.get(`${api}/api/reassessments/${batch.id}/comparison`));
  assert.equal(compare.items[0].score_change, 0);
  await nurse.goto(`${web}/nurse/reassessments/${batch.id}/comparison`);
  await nurse.getByRole('heading', { name: '前后对比', exact: true }).waitFor();
  for (const [w,h] of matrix) await layout(nurse, 'comparison', w,h);
  await nurse.goto(`${web}/nurse/reassessments`);
  await nurse.getByText(batch.batch_no.slice(0,10), { exact: false }).first().waitFor();
  for (const [w,h] of matrix) await layout(nurse, 'reassessment-list', w,h);

  await data(await doctor.request.post(`${api}/api/report-versions/${f.report.id}/decision/return`, {
    data: { expected_hash: f.report.content_hash, note: '合成：纳入已确认计划' },
  }));
  const report = await data(await nurse.request.post(`${api}/api/report-versions/task/${f.task}`, {
    data: { expected_previous_id: f.report.id, revision_reason: '合成：冻结业务来源', limitations: '合成工程验证' },
  }));
  await data(await nurse.request.post(`${api}/api/report-versions/${report.id}/submit`, {
    data: { reviewer_id: f.doctor, expected_hash: report.content_hash },
  }));
  await doctor.goto(`${web}/nurse/report-reviews`);
  await doctor.getByRole('button', { name: /第2版/ }).click();
  await doctor.getByLabel(/审核与综合意见/).fill('合成浏览器签署');
  await doctor.getByLabel(/我已核对本版本/).check();
  await clickWrite(doctor, '签署此报告版本', `/api/report-versions/${report.id}/decision/sign`);
  await nurse.goto(`${web}/nurse/report-archives`);
  await nurse.getByPlaceholder('如：张小华 / T2026080001-CGA').fill(report.report_no);
  await nurse.getByRole('button', { name: '导出 PDF', exact: true }).waitFor();
  const job = await clickWrite(nurse, '导出 PDF', `/api/report-versions/${report.id}/exports`);
  assert.equal(job.state, 'succeeded');
  const [downloaded] = await Promise.all([
    nurse.waitForEvent('download'),
    nurse.getByRole('button', { name: '下载 PDF', exact: true }).first().click(),
  ]);
  await downloaded.saveAs(`${f.output}/signed.pdf`);
  await nurse.getByText(job.file.original_name, { exact: false }).waitFor();
  for (const [w,h] of matrix) await layout(nurse, 'archive', w,h);
  const unsigned = await browser.newContext();
  assert.equal((await unsigned.request.get(`${api}/api/export-jobs/${job.id}/download`)).status(), 401);
  await unsigned.close();
  assert.deepEqual(errors, []);
  await writeFile(`${f.output}/results.json`, JSON.stringify({ errors, layouts,
    checks: ['real-cookie', 'plan-return-confirm-revise', 'independent-reassessment-zero', 'signed-PDF-download'],
    limitations: ['复评计分由真实HTTP提交，未模拟全部量表题目的浏览器录入', '浏览器视口验证，不等同真机认证'] }, null, 2));
  console.log(`B/C real Cookie + PG/Redis: lifecycle and ${layouts.length} viewport checks passed`);
} catch (error) {
  console.error(error);
  for (let i = 0; i < contexts.length; i++) {
    for (const page of contexts[i].pages()) await page.screenshot({ path: `${f.output}/failure-${i}.png`, fullPage: true }).catch(() => {});
  }
  throw error;
} finally {
  for (const context of contexts) {
    await context.request.post(`${api}/api/auth/staff/logout`).catch(() => {});
    await context.close();
  }
  await browser.close();
}
