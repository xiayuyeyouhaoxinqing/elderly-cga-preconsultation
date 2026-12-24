// 依赖playwright-core及Edge；NODE_PATH可指向独立浏览器测试环境，见验收文档。
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const data = JSON.parse(process.env.STANDARD_BROWSER);
const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:3000';
const output = process.env.BROWSER_OUTPUT || path.resolve(__dirname, '../../../docs/review/assets/b16-devices');
fs.mkdirSync(output, { recursive: true });
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(25000);
    const errors = [];page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin+'/nurse/login');await page.getByLabel('工号').fill(data.staff);
    await page.getByLabel('密码').fill('release-synthetic-only');await page.getByRole('button', {name:'登录',exact:true}).click();
    await page.waitForURL('**/nurse/dashboard');
    const url=origin+`/nurse/tasks/${data.task}/standard-tools`;
    await page.goto(url);await page.getByLabel('选择要填写的工具',{exact:true}).waitFor();
    await page.getByRole('button',{name:'大字模式',exact:true}).click();
    await page.getByRole('button',{name:'高对比',exact:true}).click();
    async function formFor(tool) {
      await page.getByLabel('选择要填写的工具',{exact:true}).selectOption(String(tool.instance_id));
      await page.getByRole('button',{name:'前往工具',exact:true}).click();
      await page.waitForFunction(id=>document.activeElement?.id===id,`standard-tool-${tool.instance_id}`);
      const form=page.locator('details').filter({has:page.locator('summary').filter({hasText:tool.name})});
      await form.getByText('仅由责任职工采集，须核实适用性与操作条件。',{exact:true}).waitFor();
      return form;
    }
    for(const tool of data.tools) {
      const form=await formFor(tool);
      await form.getByRole('button',{name:'定位首个未完成项',exact:true}).click();
      for(const q of tool.sections.flatMap(s=>s.questions)) {
        const value=data.samples[tool.tool][q.code];if(value===undefined)continue;
        const group=form.getByRole('group',{name:q.text,exact:true});
        if(q.type==='boolean')await group.getByRole('button',{name:value?'是':'否',exact:true}).click();
        else if(q.type==='single_choice')await group.getByRole('button').nth(q.options.findIndex(o=>o.code===value)).click();
        else if(q.type==='integer'||q.type==='decimal')await group.locator('input').fill(String(value));
        else await group.locator('textarea').fill(String(value));
      }
      await form.getByLabel('医务人员补充判断（可选，不替代医生报告签署）').fill('合成设备验证：'+('长文本不应撑宽页面；'.repeat(30)));
      const route=`**/api/tasks/${data.task}/standard-tools/${tool.instance_id}`;
      let committed;
      if(tool.tool==='b16') {
        await page.route(route,async request=>{
          if(request.request().method()!=='POST'){await request.continue();return;}
          const response=await request.fetch();assert.equal(response.status(),200);
          committed=(await response.json()).data.latest_submission_id;
          await request.abort('failed');
        });
        await form.getByRole('button',{name:'追加提交本工具',exact:true}).click();
        await form.getByRole('alert').waitFor();await page.unroute(route);
        assert.equal(await form.getByRole('button',{name:'追加提交本工具',exact:true}).isEnabled(),true);
      }
      const responsePromise=page.waitForResponse(r=>r.url().endsWith(`/standard-tools/${tool.instance_id}`)&&r.request().method()==='POST');
      await form.getByRole('button',{name:'追加提交本工具',exact:true}).click();
      const response=await responsePromise;assert.equal(response.status(),200,await response.text());
      if(committed)assert.equal((await response.json()).data.latest_submission_id,committed,'响应丢失重试不得重复追加');
      await form.getByText('已追加保存，待临床复核。',{exact:true}).waitFor();
    }
    for(const [label,width,height] of [['phone',390,844],['tablet',820,1180],['desktop',1440,960],['kiosk',1080,1920],['small-phone',320,640],['landscape',844,390]]) {
      await page.setViewportSize({width,height});
      for(const tool of data.tools) {
        const form=await formFor(tool);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+'横向溢出');
        const bad=await form.locator('button,input,textarea').evaluateAll(elements=>elements.filter(el=>{
          const b=el.getBoundingClientRect();return b.width>0&&(b.height<44||b.left<0||b.right>innerWidth+1);
        }).map(el=>el.tagName+':'+el.textContent));
        assert.deepEqual(bad,[],label+'触控尺寸/边界');
      }
      if(!['small-phone','landscape'].includes(label)) {
        const tool=data.tools.find(t=>t.tool==='b16');await formFor(tool);
        await page.screenshot({path:path.join(output,label+'.png')});
      }
    }
    await page.setViewportSize({width:390,height:844});
    const physical=await formFor(data.tools.find(t=>t.tool==='b03'));
    const input=physical.locator('input').first();await input.focus();
    await page.setViewportSize({width:390,height:420});
    await page.waitForFunction(()=>{
      const box=document.activeElement?.getBoundingClientRect();
      const nav=document.querySelector('[data-staff-print-hide]')?.getBoundingClientRect().bottom||0;
      return box&&box.top>=nav&&box.bottom<=innerHeight;
    });
    await page.screenshot({path:path.join(output,'reduced-viewport.png')});
    await page.setViewportSize({width:390,height:844});
    const b16=await formFor(data.tools.find(t=>t.tool==='b16'));
    await b16.getByLabel('医务人员补充判断（可选，不替代医生报告签署）').fill('合成尚未提交修改');
    page.once('dialog',d=>d.dismiss());await page.getByRole('link',{name:'返回任务详情',exact:true}).click();
    assert.equal(page.url(),url);
    page.once('dialog',d=>d.accept());await page.getByRole('link',{name:'返回任务详情',exact:true}).click();
    await page.waitForURL(`**/nurse/tasks/${data.task}`);
    const staffRoutes=['/nurse/dashboard','/nurse/tasks','/nurse/patients','/nurse/scales',
      `/nurse/tasks/${data.task}`,`/nurse/tasks/${data.task}/preconsultation`,
      `/nurse/tasks/${data.task}/review`,`/nurse/tasks/${data.task}/report`,
      `/nurse/tasks/${data.task}/report/versions`,`/nurse/tasks/${data.task}/intervention-plans`,'/help'];
    for(const [width,height] of [[390,844],[820,1180],[1440,960],[1080,1920]]) {
      await page.setViewportSize({width,height});
      for(const route of staffRoutes) {
        await page.goto(origin+route);
        await page.getByRole('heading').first().waitFor();
        await page.waitForFunction(()=>!/加载中|正在加载/.test((document.querySelector('main')||document.body).innerText));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${route} ${width}px 横向溢出`);
        if(route.endsWith('/review')) {
          assert.ok(await page.getByText('职工现场采集答案',{exact:true}).count()>0);
          if(width===390)await page.screenshot({path:path.join(output,'review-phone.png')});
        }
      }
    }
    const context=await browser.newContext({viewport:{width:390,height:844}});
    await context.addCookies([{name:data.cookie_name,value:data.token,url:origin,httpOnly:true,sameSite:'Lax'}]);
    await context.addInitScript(({patient_id,encounter_id})=>sessionStorage.setItem('user-storage',JSON.stringify({state:{user:{id:patient_id,role:'patient',name:'合成多设备患者',patientId:patient_id,encounterId:encounter_id},isAuthenticated:true},version:0})),data);
    const patient=await context.newPage();patient.on('pageerror',e=>errors.push(e.message));
    await patient.goto(origin+`/patient/form/${data.patient_task}`);
    await patient.getByRole('button',{name:'大字模式',exact:true}).click();await patient.getByRole('button',{name:'高对比',exact:true}).click();
    const first=patient.locator('.questionnaire-question-option').first();await first.waitFor();
    for(const [width,height] of [[390,844],[820,1180],[1440,960],[1080,1920],[320,640],[844,390]]) {
      await patient.setViewportSize({width,height});
      assert.ok(await patient.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'患者问卷横向溢出');
      assert.equal(await patient.locator('.questionnaire-question').count(),data.patient_questions.length);
      const bad=await patient.locator('.questionnaire-question button').evaluateAll(els=>els.filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&(b.height<44||b.left<0||b.right>innerWidth+1);}).map(e=>e.textContent));
      assert.deepEqual(bad,[]);
    }
    await patient.setViewportSize({width:390,height:844});
    await first.click();await patient.getByText('草稿已保存，可退出后继续',{exact:true}).waitFor();
    const blocked=await patient.evaluate(async ({task,professional})=>{
      const response=await fetch(`http://127.0.0.1:8000/api/tasks/${task}/questionnaire/draft`,{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({task_id:task,answers:{[professional[0].id]:professional[0].options[0].option_code}})});
      return response.status;
    },data);
    assert.equal(blocked,403);
    await patient.screenshot({path:path.join(output,'patient-phone.png')});
    for(const [width,height] of [[390,844],[820,1180],[1440,960],[1080,1920]]) {
      await patient.setViewportSize({width,height});
      for(const route of ['/patient','/patient/tasks',`/patient/preconsultation/${data.patient_task}`,'/help']) {
        await patient.goto(origin+route);
        await patient.getByRole('heading').first().waitFor();
        await patient.waitForFunction(()=>!/加载中|正在加载/.test((document.querySelector('main')||document.body).innerText));
        assert.ok(await patient.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${route} ${width}px 横向溢出`);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: B16/B03 actual API, 6 viewports, large text/high contrast, >=44px controls, long text, shortened viewport, retry same revision, leave guard, mixed patient draft and B16 forbidden');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
