// 只拦截合成导出状态，验证浏览器异步显示；真实PG/Redis并发另由test_bc_concurrency_live.py验证。
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const web = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:3000';
const out = process.env.BROWSER_OUTPUT;
assert.ok(out, '需指定隔离合成截图目录BROWSER_OUTPUT');
await mkdir(out, { recursive: true });
const stat = { self_count: 0, assistance_count: 0, nurse_count: 1, ai_count: 0, other_count: 0, unanswered_count: 0, assistance_ratio: 0 };
const report = { task_id: 9001, task_no: 'SYN-PDF', report_title: '合成PDF进度验证', status: 'confirmed',
  collection_mode: 'traditional_form', patient: { patient_name: '合成患者' }, assistance: { status: 'none', scope: [], scope_labels: [] },
  scales: [{ scale_id: 1, scale_name: '合成零分', total_score: 0, result_summary: '合成结果', answered_count: 1,
    total_count: 1, source_stat: stat, sections: [] }], overall_stat: stat, cautions: [], generated_at: '2027-01-01T00:00:00Z' };
const revision = id => ({ id, task_id: 9001, report_no: 'SYN-CGA', version_no: id - 9001, state: 'signed',
  created_at: '2027-01-01T00:00:00Z', signed_at: '2027-01-01T00:00:00Z', signed_staff_name: '合成医生',
  signed_staff_no: 'SYN', reviewer_staff_id: 9003, content_hash: 'a'.repeat(64), limitations: '合成工程测试', report });
const job = (state, id = 20) => ({ id, state, error_message: state === 'failed' ? '合成受控导出失败' : null,
  capabilities: { can_download: state === 'succeeded', can_retry: state === 'failed' } });
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ??
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const errors = [], results = [];
try {
  for (const scenario of ['pending', 'create', 'failed', 'error', 'switch']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => {
      if (!['http:', 'https:'].includes(location.protocol)) return;
      sessionStorage.setItem('user-storage', JSON.stringify({ state: {
        user: { id: '9003', role: 'nurse', staffRole: 'doctor', name: '合成医生', permissions: ['reports:sign'] }, isAuthenticated: true }, version: 0 }));
    });
    let reads = 0, posts = 0, switched = false;
    await context.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      let data;
      if (path === '/api/auth/staff/me') data = { staff: { id: 9003, staff_name: '合成医生', role_code: 'doctor', permissions: ['reports:sign'] } };
      else if (path === '/api/report-versions/assigned') data = [revision(9002), revision(9003)];
      else if (/\/report-versions\/900[23]$/.test(path)) data = revision(Number(path.split('/').at(-1)));
      else if (path.endsWith('/exports/latest')) {
        reads++;
        if (path.includes('/9003/')) { switched = true; data = job('succeeded', 21); }
        else if (scenario === 'create' && posts === 0) data = null;
        else if (scenario === 'error' && reads === 2) {
          await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'ERR_TEST', message: '合成状态查询失败' }) }); return;
        } else data = job(reads < (scenario === 'create' ? 3 : 2) ? 'pending' : scenario === 'failed' ? 'failed' : 'succeeded');
      } else if (path.endsWith('/exports') && req.method() === 'POST') { posts++; data = job('pending'); }
      else if (path.endsWith('/retry') && req.method() === 'POST') { posts++; data = job('succeeded'); }
      else if (req.method() !== 'GET') throw new Error('未授权测试写请求: ' + path);
      else data = [];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 'OK', data }) }).catch(() => {});
    });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(`${web}/nurse/report-reviews`);
      await page.getByRole('button', { name: /第1版/ }).click();
      if (scenario === 'create') await page.getByRole('button', { name: '生成归档 PDF', exact: true }).click();
      const generating = page.getByRole('button', { name: '正在生成 PDF', exact: true });
      await generating.waitFor(); assert.ok(await generating.isDisabled());
      if (scenario === 'pending') await page.screenshot({ path: `${out}/pending-state.png`, fullPage: true });
      if (scenario === 'switch') {
        await page.getByRole('button', { name: /第2版/ }).click();
        await page.getByRole('link', { name: '下载归档 PDF' }).waitFor();
        assert.ok((await page.getByRole('link', { name: '下载归档 PDF' }).getAttribute('href')).includes('/21/'));
        assert.ok(switched);
      } else if (scenario === 'failed') {
        await page.getByText('合成受控导出失败', { exact: true }).waitFor();
        await page.getByRole('button', { name: '重试 PDF 导出' }).click();
        await page.getByRole('link', { name: '下载归档 PDF' }).waitFor();
      } else if (scenario === 'error') {
        await page.getByText('合成状态查询失败', { exact: false }).waitFor();
        await page.getByRole('button', { name: '刷新 PDF 状态' }).click();
        await page.getByRole('link', { name: '下载归档 PDF' }).waitFor();
      } else await page.getByRole('link', { name: '下载归档 PDF' }).waitFor();
      assert.equal(posts, scenario === 'create' || scenario === 'failed' ? 1 : 0);
      for (const [width,height] of [[390,844],[820,1180],[1440,960],[1080,1920],[320,640],[844,390]]) {
        await page.setViewportSize({ width, height });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => scrollTo(0,0));
      await page.screenshot({ path: `${out}/${scenario}.png`, fullPage: true });
      const beforeClose = reads;
      await page.goto('about:blank');
      await new Promise(resolve => setTimeout(resolve, 2200));
      assert.equal(reads, beforeClose, '离页后仍在轮询');
      results.push({ scenario, reads, posts, viewportChecks: 6, noPollingAfterLeave: true });
    } catch (error) {
      await page.screenshot({ path: `${out}/failure-${scenario}.png`, fullPage: true }); throw error;
    } finally { await context.close(); }
  }
  assert.deepEqual(errors, []);
  await writeFile(`${out}/results.json`, JSON.stringify({ syntheticOnly: true, errors, results }, null, 2));
  console.log('PASS PDF pending/create/failure/query-retry/version-switch, 30 viewport checks, no polling after leave');
} finally { await browser.close(); }
