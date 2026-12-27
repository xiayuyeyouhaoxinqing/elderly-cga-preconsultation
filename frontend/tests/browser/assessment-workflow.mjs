import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const web = 'http://127.0.0.1:3307';
const api = 'http://127.0.0.1:8317';
const { P1_TASK_ID: task, P1_DOCTOR_ID: doctorId, P1_STAFF_PASSWORD: password, P1_WORD_FILE: wordFile } = process.env;
assert.ok(task && doctorId && password && wordFile, '需要隔离的 P1 浏览器测试夹具');

const note = '合成现场限制：本次无法进行耳语测量';
const later = '签署之后新增的现场限制';
const today = process.env.P3_TODAY;
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const errors = [];

async function pageFor(staffNo, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const login = await context.request.post(`${api}/api/auth/staff/login`, {
    data: { staff_no: staffNo, password },
  });
  assert.equal(login.status(), 200, await login.text());
  const { data: { staff } } = await login.json();
  await context.addInitScript(staff => {
    sessionStorage.setItem('user-storage', JSON.stringify({
      state: {
        user: {
          id: String(staff.id), role: 'nurse', staffRole: staff.role_code, name: staff.staff_name,
          permissions: staff.permissions,
        },
        isAuthenticated: true,
      },
      version: 0,
    }));
  }, staff);
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

async function openWorkflow(page) {
  await page.goto(`${web}/nurse/tasks/${task}/assessment-workflow`);
  await page.getByRole('region', { name: '工具进度' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
}

async function submitField(page) {
  const sent = page.waitForResponse(response =>
    response.url().includes('/api/field-records/') && response.url().endsWith('/submit'));
  await page.getByRole('button', { name: '提交现场记录', exact: true }).click();
  assert.equal((await sent).status(), 200);
  await page.getByRole('button', { name: /待审核 · 第2版/ }).waitFor();
}

async function draftAndAssign(page, version) {
  await page.goto(`${web}/nurse/tasks/${task}/report/versions`);
  if (version > 1) await page.getByLabel('修订原因（必填）').fill('合成：核验现场记录后重新冻结');
  await page.getByLabel('数据限制', { exact: true }).fill('合成验收：存在未采集和待复核项目');
  const saved = page.waitForResponse(response =>
    response.url().endsWith(`/api/report-versions/task/${task}`) && response.request().method() === 'POST');
  await page.getByRole('button', { name: '保存报告草稿', exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 200, await response.text());
  const { data } = await response.json();
  const findings = page.getByRole('region', { name: '现场限制与例外' });
  await findings.getByText(note, { exact: true }).waitFor();
  await findings.getByText('合成：本次设备未就绪', { exact: true }).waitFor();
  await page.getByLabel('审核医生').selectOption(doctorId);
  const sent = page.waitForResponse(result =>
    result.url().endsWith(`/api/report-versions/${data.id}/submit`));
  await page.getByRole('button', { name: '提交医生审核', exact: true }).click();
  assert.equal((await sent).status(), 200);
  return data;
}

async function openReport(page, version) {
  await page.goto(`${web}/nurse/report-reviews`);
  await page.getByRole('button', { name: new RegExp(`合成患者 · 第${version}版`) }).click();
  await page.getByRole('region', { name: '现场限制与例外' }).getByText(note, { exact: true }).waitFor();
}

async function sign(page, id, expectedStatus) {
  await page.getByLabel(/审核与综合意见/).fill('合成验证：核对报告中的现场限制');
  await page.getByLabel(/我已核对本版本/).check();
  const signed = page.waitForResponse(response =>
    response.url().endsWith(`/api/report-versions/${id}/decision/sign`));
  await page.getByRole('button', { name: '签署此报告版本', exact: true }).click();
  const response = await signed;
  assert.equal(response.status(), expectedStatus, await response.text());
  return response.json();
}

async function data(response) {
  assert.equal(response.status(), 200, await response.text());
  return (await response.json()).data;
}

async function verifyFollowup(nurse, reviewer) {
  const path = `${web}/nurse/tasks/${task}/intervention-plans`;
  await nurse.goto(path);
  await nurse.getByRole('button', { name: '新建干预计划' }).click();
  await nurse.getByLabel('问题描述', { exact: false }).fill('合成浏览器干预问题');
  await nurse.getByRole('button', { name: '创建计划', exact: true }).click();
  await nurse.getByRole('button', { name: '添加目标', exact: false }).click();
  await nurse.getByLabel('目标描述', { exact: false }).fill('合成目标');
  await nurse.getByRole('button', { name: '添加措施', exact: false }).click();
  await nurse.getByLabel('措施描述', { exact: false }).fill('合成措施');
  await nurse.getByLabel('责任人', { exact: true }).fill('合成责任护士');
  await nurse.getByRole('button', { name: '提交医生确认' }).click();
  await nurse.getByText('已提交，等待医生确认', { exact: true }).waitFor();
  const plans = await data(await nurse.request.get(`${api}/api/tasks/${task}/intervention-plans`));
  assert.equal(plans[0].state, 'pending_confirm');
  await reviewer.goto(path);
  await reviewer.getByLabel('医生处理意见', { exact: false }).fill('合成医生同意');
  await reviewer.getByRole('button', { name: '确认干预计划' }).click();
  await reviewer.getByText('已确认，干预计划生效', { exact: true }).waitFor();
  const records = await data(await nurse.request.get(`${api}/api/intervention-plans/${plans[0].id}/activity`));
  assert.deepEqual(records.items.map(item => item.operation), ['confirm', 'submit', 'edit', 'create']);

  const options = await data(await nurse.request.get(`${api}/api/reassessments/options?source_task_id=${task}`));
  assert.equal(options.source_plan_version_id, plans[0].id);
  const batch = await data(await nurse.request.post(`${api}/api/reassessments`, { data: {
    source_task_id: Number(task), source_plan_version_id: plans[0].id,
    scheduled_date: today, tool_codes: ['cga_b13'], request_key: 'p3-browser',
  } }));
  const endpoint = `${api}/api/reassessments/${batch.id}`;
  assert.equal((await data(await nurse.request.get(`${endpoint}/comparison`))).items[0].previous.result.total_score, 0);
  assert.equal((await data(await nurse.request.post(`${endpoint}/cancel`))).state, 'cancelled');
  assert.deepEqual((await data(await nurse.request.get(`${endpoint}/activity`))).items.map(item => item.operation), ['cancel', 'create']);
}

async function verifyOutpatientFallback() {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await context.addInitScript(() => {
    sessionStorage.setItem('user-storage', JSON.stringify({
      state: { user: { id: '1', role: 'patient', name: '合成患者' }, isAuthenticated: true }, version: 0,
    }));
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${web}/patient/tasks/${task}`);
  await page.getByRole('button', { name: '开启 AI 辅助问诊' }).click();
  await page.getByText('对话暂不可用。').waitFor();
  await page.getByRole('button', { name: '重试对话' }).click();
  await page.getByRole('button', { name: '请医护人工协助' }).click();
  await page.getByText('已转人工，可以继续填写原问卷。').waitFor();
  await page.getByRole('button', { name: /开始评估|从上次位置继续/ }).click();
  await page.waitForURL(`**/patient/form/${task}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await context.close();
}

try {
  const nurse = await pageFor('N', 1440);
  const reviewer = await pageFor('D', 390);
  await openWorkflow(nurse);
  await nurse.getByRole('region', { name: '工具进度' }).getByText(/0 分/).waitFor();
  await nurse.getByLabel('步行或上楼困难').selectOption('false');
  await nurse.getByLabel('受失眠困扰').selectOption('true');
  await nurse.getByLabel('疼痛持续超过三个月').selectOption('true');
  await nurse.getByLabel('能够自行评定疼痛').selectOption('false');
  await nurse.getByLabel('听力工具', { exact: true }).selectOption('cga_b07');
  await nurse.getByLabel('听力工具改选或选择依据').fill('合成：采用耳语试验');
  await nurse.getByLabel('营养工具', { exact: true }).selectOption('cga_b18');
  await nurse.getByLabel('营养工具改选或选择依据').fill('合成：采用营养初筛');
  await nurse.getByRole('button', { name: '保存初筛', exact: true }).click();
  await nurse.getByRole('region', { name: '任务初筛' }).getByText(/路径版本 1/).waitFor();
  await nurse.getByRole('region', { name: '工具进度' }).getByText(/互选 cga_b07/).waitFor();
  await nurse.reload();
  assert.equal(await nurse.getByLabel('听力工具', { exact: true }).inputValue(), 'cga_b07');

  await nurse.getByLabel('新建现场记录工具').selectOption('cga_b07');
  await nurse.getByLabel('现场限制', { exact: true }).fill(note);
  await nurse.getByLabel('现场附件', { exact: true }).setInputFiles({
    name: 'synthetic-evidence.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 synthetic only'),
  });
  await nurse.getByRole('button', { name: '上传附件', exact: true }).click();
  await nurse.getByRole('link', { name: 'synthetic-evidence.pdf' }).waitFor();
  await nurse.getByRole('button', { name: '保存现场草稿', exact: true }).click();
  await submitField(nurse);
  const attachment = await nurse.getByRole('region', { name: '现场记录' })
    .getByRole('link', { name: 'synthetic-evidence.pdf' }).getAttribute('href');
  const download = await nurse.request.get(attachment);
  assert.equal(download.status(), 200);
  assert.equal(await download.text(), '%PDF-1.7 synthetic only');

  await nurse.getByLabel('处置工具').selectOption('cga_b07');
  await nurse.getByLabel('原因分类').selectOption('equipment_unavailable');
  await nurse.getByLabel('现场证据').selectOption({ index: 1 });
  await nurse.getByLabel('处置原因', { exact: true }).fill('合成：本次设备未就绪');
  await nurse.getByRole('button', { name: '记录处置', exact: true }).click();
  await nurse.getByRole('region', { name: '工具进度' }).getByText(/本次设备未就绪/).waitFor();

  const first = await draftAndAssign(nurse, 1);
  await openReport(reviewer, 1);
  await reviewer.getByRole('link', { name: '查看任务初筛与现场记录' }).click();
  await reviewer.getByRole('region', { name: '现场记录' }).getByRole('button', { name: /待审核 · 第2版/ }).click();
  await reviewer.getByLabel('现场审核意见').fill('合成：已核验现场限制');
  await reviewer.getByRole('button', { name: '确认现场记录', exact: true }).click();
  await reviewer.getByRole('button', { name: /已确认 · 第3版/ }).waitFor();
  assert.ok(await reviewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await openReport(reviewer, 1);
  await sign(reviewer, first.id, 409);
  await reviewer.getByRole('alert').getByText(/评估数据已更新/).waitFor();
  await reviewer.getByRole('button', { name: '填写意见并退回' }).click();
  await reviewer.getByText('报告已退回。', { exact: true }).waitFor();

  const second = await draftAndAssign(nurse, 2);
  await openReport(reviewer, 2);
  await reviewer.getByRole('region', { name: '现场限制与例外' }).getByText(/现场限制（已核验）/).waitFor();
  const { data: signed } = await sign(reviewer, second.id, 200);
  assert.equal(signed.state, 'signed');
  assert.notEqual(first.content_hash, signed.content_hash);
  await reviewer.getByRole('link', { name: '下载签署版 Word' }).waitFor();

  await openWorkflow(nurse);
  await nurse.getByLabel('新建现场记录工具').selectOption('cga_b18');
  await nurse.getByLabel('现场限制', { exact: true }).fill(later);
  await nurse.getByRole('button', { name: '保存现场草稿', exact: true }).click();
  await submitField(nurse);
  const preview = await nurse.request.get(`${api}/api/tasks/${task}/assessment-report`);
  assert.equal(preview.status(), 200);
  const live = (await preview.json()).data;
  assert.ok(live.workflow_findings.some(finding => finding.notes.includes(later)));
  const frozenResponse = await reviewer.request.get(`${api}/api/report-versions/${second.id}`);
  assert.equal(frozenResponse.status(), 200);
  const frozen = (await frozenResponse.json()).data;
  assert.equal(frozen.content_hash, signed.content_hash);
  assert.deepEqual(frozen.report.workflow_findings, signed.report.workflow_findings);
  const word = await reviewer.request.get(`${api}/api/report-versions/${second.id}/word`);
  assert.equal(word.status(), 200);
  await writeFile(wordFile, await word.body());
  await reviewer.getByRole('button', { name: '生成归档 PDF' }).click();
  const pdfLink = reviewer.getByRole('link', { name: '下载归档 PDF' });
  const pdfUrl = await pdfLink.getAttribute('href');
  const pdf = await reviewer.request.get(pdfUrl);
  assert.equal(pdf.status(), 200);
  assert.equal((await pdf.body()).subarray(0, 4).toString(), '%PDF');
  const activityUrl = pdfUrl.replace(/\/download$/, '/activity');
  assert.equal((await data(await reviewer.request.get(activityUrl))).items[0].operation, 'download');
  assert.equal((await data(await reviewer.request.get(`${api}/api/report-archives?keyword=SYN-T1`)))[0].signed_revision_id, second.id);
  if (today) await verifyFollowup(nurse, reviewer);
  if (today) await verifyOutpatientFallback();
  assert.deepEqual(errors, []);
  console.log('Edge desktop/mobile: P1 workflow, signed Word/PDF, archive, plan and reassessment contracts passed.');
} finally {
  await browser.close();
}
