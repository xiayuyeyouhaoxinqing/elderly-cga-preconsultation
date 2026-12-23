// 只读合成响应验收。禁止发送写入请求，不连接真实患者或签署服务。
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const directory=path.dirname(fileURLToPath(import.meta.url));
const out=process.env.BROWSER_OUTPUT||path.resolve(directory,'../../../docs/review/assets/report-reading');fs.mkdirSync(out,{recursive:true});
const stat={self_count:0,assistance_count:0,nurse_count:1,ai_count:0,other_count:0,unanswered_count:0,assistance_ratio:0};
const scales=Array.from({length:21},(_,i)=>({scale_id:i+1,scale_name:`合成工具${i+1}`,version_code:'synthetic-v1',version_source:'合成展示来源；'+('长来源文字和版本信息不应被截断。'.repeat(6)),total_score:i===8?0:null,
 result_summary:i===11?'由医务人员判断':i===12?'原标准判定重叠，待临床复核':i===16?'合成分级结果':i===17?'初筛全否，未触发终筛':null,
 answered_count:1,total_count:1,source_stat:stat,sections:[{section_name:'合成分组，非正式量表题目',items:[{question_code:'synthetic',question_text:'合成条目 '+('LongUnbrokenText'.repeat(8)),display_value:'0',value_source:'nurse',value_source_label:'职工采集',assist_allowed:false}]}]}));
const report={task_id:9001,task_no:'SYNTHETIC',report_title:'合成报告阅读验收（非临床记录）',status:'confirmed',collection_mode:'traditional_form',patient:{patient_name:'合成患者',encounter_no:'SYNTHETIC'},assistance:{status:'none',scope:[],scope_labels:[]},scales,overall_stat:stat,cautions:[],generated_at:'2026-12-24T00:00:00Z'};
const revision={id:9002,task_id:9001,report_no:'SYNTHETIC-REPORT',version_no:1,previous_revision_id:null,patient_name:'合成患者',state:'signed',created_at:report.generated_at,reviewer_staff_id:9003,signed_staff_no:'SYNTHETIC',signed_staff_name:'合成医生（非真实签署）',signed_at:report.generated_at,content_hash:'0'.repeat(64),limitations:'仅只读展示测试，不是真实临床报告或签署记录。',revision_reason:'',decision_note:'合成签署元数据，只验证显示',report};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(20000);const errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**',async route=>{
   const request=route.request();const pathname=new URL(request.url()).pathname;
   if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'http://127.0.0.1:3000','Access-Control-Allow-Credentials':'true','Access-Control-Allow-Methods':'GET','Access-Control-Allow-Headers':'content-type'}});return;}
   if(request.method()!=='GET'){writes.push(pathname);await route.abort();return;}
   const data=pathname==='/api/auth/staff/me'?{staff:{id:9003,staff_no:'SYNTHETIC',staff_name:'合成审阅用户',role_code:'doctor',permissions:['reports:sign']}}:pathname==='/api/report-versions/assigned'?[revision]:pathname==='/api/report-versions/9002'?revision:[];
   await route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'http://127.0.0.1:3000','Access-Control-Allow-Credentials':'true'},contentType:'application/json',body:JSON.stringify({code:'OK',message:'合成响应',data})});
  });
  await page.addInitScript(()=>sessionStorage.setItem('user-storage',JSON.stringify({state:{user:{id:'9003',role:'nurse',staffRole:'doctor',name:'合成审阅用户',permissions:['reports:sign']},isAuthenticated:true},version:0})));
  await page.goto('http://127.0.0.1:3000/nurse/report-reviews');await page.getByRole('button',{name:/合成患者 · 第1版/}).click();
  const controls=page.getByRole('region',{name:'报告阅读设置与工具目录'});await controls.waitFor();assert.equal(await controls.locator('option').count(),22);
  await controls.getByRole('button',{name:'大字模式',exact:true}).click();await controls.getByRole('button',{name:'高对比',exact:true}).click();
  const shell=page.locator('.report-shell');
  for(const [i,text] of [[9,'总分 0'],[12,'由医务人员判断'],[13,'待临床复核'],[17,'合成分级结果'],[18,'未触发']])assert.ok((await page.getByRole('region',{name:`合成工具${i}`,exact:true}).locator('.report-result').innerText()).includes(text));
  for(const [label,width,height] of [['phone',390,844],['tablet',820,1180],['desktop',1440,960],['kiosk',1080,1920],['small',320,640],['landscape',844,390]]){
   await page.setViewportSize({width,height});
   for(let i=0;i<21;i++){
    await page.getByLabel('报告工具目录',{exact:true}).selectOption(String(i));await controls.getByRole('button',{name:'前往工具',exact:true}).click();
    const selected=page.getByRole('region',{name:`合成工具${i+1}`,exact:true});
    assert.equal(await selected.evaluate(el=>document.activeElement===el),true);
    const top=await selected.evaluate(el=>el.getBoundingClientRect().top),nav=await page.locator('[data-staff-print-hide]').first().evaluate(el=>el.getBoundingClientRect().bottom);
    assert.ok(top>=nav-1,label+'焦点遮挡');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+'横向溢出');
   }
   assert.deepEqual(await controls.locator('button,select').evaluateAll(els=>els.filter(e=>{const b=e.getBoundingClientRect();return b.height<44||b.left<0||b.right>innerWidth+1;}).map(e=>e.tagName)),[]);
   await page.getByLabel('报告工具目录',{exact:true}).selectOption('11');await controls.getByRole('button',{name:'前往工具',exact:true}).click();
   if(!['small','landscape'].includes(label))await page.screenshot({path:path.join(out,label+'.png')});
  }
  await page.getByLabel('报告工具目录',{exact:true}).selectOption('0');
  await page.getByLabel('报告工具目录',{exact:true}).focus();await page.keyboard.press('Tab');
  assert.equal(await controls.getByRole('button',{name:'前往工具',exact:true}).evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('Enter');
  assert.equal(await page.getByRole('region',{name:'合成工具1',exact:true}).evaluate(el=>document.activeElement===el),true);
  const screenFont=await shell.locator('td').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));assert.ok(screenFont>=18);
  await controls.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'reading-controls.png')});
  assert.equal(await page.getByRole('button',{name:'签署此报告版本',exact:true}).count(),0);
  await page.emulateMedia({media:'print'});assert.equal(await controls.isVisible(),false);assert.equal(await page.getByRole('link',{name:'下载签署版 Word'}).isVisible(),false);
  assert.equal(await shell.locator('.report-result').count(),21);assert.ok((await shell.innerText()).includes('合成医生（非真实签署）'));
  await page.pdf({path:path.join(out,'report-print-large.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true});
  const printFont=await shell.locator('td').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  await page.emulateMedia({media:'screen'});
  await controls.getByRole('button',{name:'大字模式',exact:true}).click();await controls.getByRole('button',{name:'高对比',exact:true}).click();
  await page.emulateMedia({media:'print'});
  assert.equal(await shell.locator('td').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize)),printFont);
  await page.pdf({path:path.join(out,'report-print-default.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true});
  await page.emulateMedia({media:'screen'});
  await controls.getByRole('button',{name:'大字模式',exact:true}).click();await controls.getByRole('button',{name:'高对比',exact:true}).click();
  await page.reload();await page.getByRole('button',{name:/合成患者 · 第1版/}).click();await controls.waitFor();
  assert.equal(await shell.getAttribute('data-large-text'),'true');assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({synthetic_only:true,browser:browser.version(),viewports:[[390,844],[820,1180],[1440,960],[1080,1920],[320,640],[844,390]],directory_checks:126,keyboard_navigation:true,screen_font_px:screenFont,print_font_px:printFont,print_controls_hidden:true,reading_preferences_restored:true,write_requests:writes,page_errors:errors,pdf_files:['report-print-large.pdf','report-print-default.pdf']},null,2)+'\n');
  console.log('PASS: readonly synthetic 21-tool report; 126 directory/viewport checks; zero/non-score/conflict/untriggered; reading preferences; print controls hidden; no writes');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
