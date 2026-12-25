// 只读合成响应：验证共用导航，不执行真实采集、导出或签署。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const web = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:3000';
const out = process.env.BROWSER_OUTPUT ?? path.join(root, 'docs/review/assets/staff-navigation');
fs.mkdirSync(out, { recursive: true });
const batches = JSON.parse(fs.readFileSync(path.join(root, 'docs/api/samples/c-reassessment-synthetic.json'), 'utf8')).batches;
const archives = JSON.parse(fs.readFileSync(path.join(root, 'docs/api/samples/c-report-archive-synthetic.json'), 'utf8')).archives;
const permissions = ['care:access', 'scales:read', 'config:read', 'reports:sign', 'reports:export', 'reassessments:read'];
const tool = {
  instance_id: 9001, name: '合成采集工具（仅验证导航）', tool: 'b16', version_hash: '0'.repeat(64),
  version_code: 'synthetic', source: '合成字段，非临床量表', collector: 'staff', conditions: {},
  sections: [{ code: 'test', name: '合成分组', questions: [{ code: 'synthetic', text: '合成采集值', type: 'integer', required: true, minimum: 0, maximum: 10 }] }],
  answers: {}, latest_submission_id: null, total_score: null, result_summary: null, clinical_note: '', submitted_at: null,
};
const errors = [], writes = [], unknown = [];
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
});

async function session(role = 'doctor', granted = permissions) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const staff = { id: 9003, staff_no: 'SYN-NAV', staff_name: '合成导航验收用户', role_code: role, permissions: granted };
  await context.addInitScript(staff => sessionStorage.setItem('user-storage', JSON.stringify({
    state: { user: { id: String(staff.id), role: 'nurse', staffRole: staff.role_code, name: staff.staff_name, permissions: staff.permissions }, isAuthenticated: true }, version: 0,
  })), staff);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() !== 'GET') { writes.push(url.pathname); await route.abort(); return; }
    if (url.pathname.startsWith('/api/sse/')) {
      await route.fulfill({ contentType: 'text/event-stream', body: ': synthetic navigation test\n\n' }); return;
    }
    let data;
    if (url.pathname === '/api/auth/staff/me') data = { staff };
    else if (url.pathname === '/api/tasks') data = [];
    else if (url.pathname === '/api/reassessments') data = batches;
    else if (url.pathname === '/api/report-archives') data = archives;
    else if (url.pathname === '/api/tasks/9001/standard-tools') data = [tool];
    else if (url.pathname === '/api/scales' || url.pathname === '/api/report-versions/assigned') data = [];
    else { unknown.push(url.pathname); await route.abort(); return; }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 'OK', message: '合成导航验收', data }) });
  });
  return { page, context };
}

try {
  const { page, context } = await session();
  const sizes = [[320,640], [390,844], [820,1180], [844,390], [1024,768], [1440,960], [1080,1920]];
  let checkedLinks = 0;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto(`${web}/nurse/reassessments`);
    await page.getByRole('heading', { name: '复评管理', exact: true }).waitFor();
    const disclosure = page.locator('details').filter({ has: page.locator('summary', { hasText: '功能导航' }) });
    if (width < 1024) {
      assert.equal(await disclosure.getAttribute('open'), null);
      await disclosure.locator('summary').focus();
      await page.keyboard.press('Enter');
    }
    const nav = page.getByRole('navigation', { name: '职工功能导航', exact: true });
    await nav.waitFor();
    assert.deepEqual((await nav.getByRole('link').allTextContents()).map(s => s.trim()), ['工作台', '患者管理', '任务管理', '复评', '实时监控', 'AI质评', '已发布量表', '系统配置', '报告审核', '报告归档']);
    assert.equal(await nav.locator('[aria-current="page"]').innerText(), '复评');
    const bounds = await nav.getByRole('link').evaluateAll(links => links.map(link => {
      const r = link.getBoundingClientRect(); return { name: link.textContent, height: r.height, left: r.left, right: r.right };
    }));
    for (const b of bounds) assert.ok(b.height >= 44 && b.left >= 0 && b.right <= width + 1, `${width}: ${JSON.stringify(b)}`);
    checkedLinks += bounds.length;
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}: 横向溢出`);
    if ([390,820,1440,1080].includes(width)) await page.screenshot({ path: path.join(out, `navigation-${width}.png`) });
    if (width < 1024) {
      await nav.getByRole('link', { name: '报告归档', exact: true }).focus();
      await page.keyboard.press('Escape');
      assert.equal(await disclosure.getAttribute('open'), null);
      assert.equal(await disclosure.locator('summary').evaluate(el => document.activeElement === el), true);
      await page.keyboard.press('Space');
    }
    await nav.getByRole('link', { name: '报告归档', exact: true }).click();
    await page.getByRole('heading', { name: '报告归档', exact: true }).waitFor();
    if (width < 1024) assert.equal(await page.locator('details').filter({ has: page.locator('summary', { hasText: '功能导航' }) }).getAttribute('open'), null);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}: 归档溢出`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${web}/nurse/tasks/9001/standard-tools`);
  await page.locator('.standard-tool-workspace input[type="number"]').fill('1');
  await page.getByText('有 1 项工具尚未提交。', { exact: true }).waitFor();
  const disclosure = page.locator('details').filter({ has: page.locator('summary', { hasText: '功能导航' }) });
  await disclosure.locator('summary').click();
  const target = page.getByRole('navigation', { name: '职工功能导航' }).getByRole('link', { name: '复评', exact: true });
  const declined = page.waitForEvent('dialog');
  const firstClick = target.click();
  const cancel = await declined; assert.equal(cancel.type(), 'confirm'); await cancel.dismiss(); await firstClick;
  assert.ok(page.url().endsWith('/standard-tools'));
  assert.notEqual(await disclosure.getAttribute('open'), null);
  assert.equal(await page.locator('.standard-tool-workspace input[type="number"]').inputValue(), '1');
  const accepted = page.waitForEvent('dialog');
  const secondClick = target.click(); await (await accepted).accept(); await secondClick;
  await page.getByRole('heading', { name: '复评管理', exact: true }).waitFor();
  assert.equal(await page.locator('details').filter({ has: page.locator('summary', { hasText: '功能导航' }) }).getAttribute('open'), null);
  await context.close();
  const restricted = await session('config_admin', ['scales:read', 'config:read']);
  await restricted.page.goto(`${web}/nurse/scales`);
  await restricted.page.locator('summary', { hasText: '功能导航' }).click();
  const names = await restricted.page.getByRole('navigation', { name: '职工功能导航' }).getByRole('link').allTextContents();
  assert.deepEqual(names.map(s => s.trim()), ['已发布量表', '系统配置']);
  await restricted.context.close();
  assert.deepEqual(writes, []); assert.deepEqual(unknown, []); assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(out, 'browser-results.json'), JSON.stringify({ synthetic_only: true, browser: browser.version(), sizes, checkedLinks, keyboard: true, cancelled_navigation_preserves_draft: true, restricted_navigation: names, writes, unknown, errors }, null, 2) + '\n');
  console.log(`PASS: ${checkedLinks} navigation link bounds; 7 viewports; keyboard, route collapse, permission filter, unsaved guard; no API writes`);
} finally { await browser.close(); }
