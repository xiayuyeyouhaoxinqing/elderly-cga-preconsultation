// 合成响应验证UI快照协议；真实PG/Redis并发见后端独立验收。
import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const out=process.env.BROWSER_OUTPUT;assert.ok(out);await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const errors=[],results=[];
try {
 for(const width of [390,1440]) {
  const context=await browser.newContext({viewport:{width,height:900}});
  const staff={id:99,staff_name:'合成评估员',role_code:'assessor',permissions:['care:access']};
  await context.addInitScript(staff=>{if(location.protocol==='http:')sessionStorage.setItem('user-storage',JSON.stringify({state:{user:{id:'99',role:'nurse',staffRole:'assessor',name:staff.staff_name,permissions:staff.permissions},isAuthenticated:true},version:0}));},staff);
  let hash='a'.repeat(64),posts=0,history=0;
  const tool={instance_id:1,name:'合成核对工具',tool:'b13',version_hash:'0'.repeat(64),version_code:'synthetic',source:'合成测试，无临床效力',collector:'patient',conditions:{},
   sections:[{code:'s',name:'合成分组',questions:[{code:'q1',text:'合成数值',type:'integer',required:true,minimum:0,maximum:10}]}],
   answers:{},latest_submission_id:null,total_score:null,result_summary:null,clinical_note:'',submitted_at:null};
  await context.route('**/api/**',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;let data=[];
   if(path==='/api/auth/staff/me')data={staff};
   else if(path==='/api/tasks/1/outpatient-ai')data={session_no:'SYN',tools:[{instance_id:1,candidates:[{candidate_id:11,question_code:'q1',question_text:'合成数值',answer_type:'number',answer_number:0,confidence:.7,invalid:false,source_message_ids:['M'],review_hash:hash,review_sources:[{message_no:'M',content_text:hash[0]==='a'?'合成旧原话':'合成新原话',asr_text:null}]}]}]};
   else if(path.endsWith('/history')){history++;data={messages:[{message_no:'M',content_text:'不属于核对快照的历史文本'}]};}
   else if(path==='/api/tasks/1/standard-tools')data=[tool];
   else if(req.method()==='POST'){
    posts++;const body=req.postDataJSON();assert.equal(body.answers.q1,0);
    assert.equal(body.ai_candidate_hashes.q1,posts===1?'a'.repeat(64):'b'.repeat(64));
    if(posts===1){await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({code:'ERR_COMMON_003',message:'AI候选或原话已变化，请刷新候选后重新核对'})});return;}
    data={...tool,answers:{q1:0},latest_submission_id:88,total_score:0,submitted_at:'2027-01-01T00:00:00Z'};
   }
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({code:'OK',data})});
  });
  const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.goto('http://127.0.0.1:3000/nurse/tasks/1/standard-tools');
  await page.getByText('患者原话：合成旧原话',{exact:true}).waitFor();
  await page.getByRole('button',{name:'核对后采纳',exact:true}).click();hash='b'.repeat(64);
  await page.getByRole('button',{name:'追加提交本工具',exact:true}).click();
  await page.getByText(/AI候选或原话已变化/).waitFor();
  assert.equal(await page.getByRole('spinbutton').inputValue(),'0');
  await page.screenshot({path:`${out}/conflict-${width}.png`,fullPage:true});
  await page.reload();await page.getByText('患者原话：合成新原话',{exact:true}).waitFor();
  await page.getByRole('button',{name:'核对后采纳',exact:true}).click();
  await page.getByRole('button',{name:'追加提交本工具',exact:true}).click();
  await page.getByText('已追加保存，待临床复核。',{exact:true}).waitFor();
  assert.equal(history,0);assert.equal(posts,2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:`${out}/confirmed-${width}.png`,fullPage:true});
  results.push({width,posts,historyRequests:history,staleRejected:true,zeroPreserved:true,recheckedSuccessfully:true});
  await context.close();
 }
 assert.deepEqual(errors,[]);await writeFile(`${out}/results.json`,JSON.stringify({syntheticOnly:true,errors,results},null,2));
 console.log('PASS AI snapshot adoption/conflict/recheck, phone and desktop, zero preserved');
}finally{await browser.close();}
