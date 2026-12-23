'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import NurseLayout from '@/components/layout/NurseLayout';
import QuestionCard from '@/components/assessment/QuestionCard';
import { Button } from '@/components/shared/Button';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { runtimeConfig } from '@/lib/runtime/config';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';
import { standardToolRepository, activeAnswers, conditionActive, toStandardQuestion,
  type StandardAnswers, type StandardTool } from '@/lib/repositories/standardToolRepository';

function ToolForm({tool, taskId, onSaved}: {tool:StandardTool; taskId:string; onSaved:(value:StandardTool)=>void}) {
  const [answers,setAnswers]=useState<StandardAnswers>(tool.answers);
  const [note,setNote]=useState(tool.clinical_note);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  async function save() {
    setBusy(true);setError('');setMessage('');
    try {const saved=await standardToolRepository.save(taskId,tool,answers,note);onSaved(saved);setMessage('已追加保存，待临床复核。');}
    catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。');}
    finally{setBusy(false);}
  }
  return <details className="min-w-0 rounded-2xl border border-border bg-white p-4" open>
    <summary className="min-h-11 cursor-pointer break-words text-lg font-semibold">{tool.name}</summary>
    <p className="mt-2 break-words text-sm text-foreground-muted">{tool.source} · {tool.version_code}</p>
    <p className="mt-2 text-sm">{tool.collector==='staff'?'仅由责任职工采集，须核实适用性与操作条件。':'可由患者自述；此入口保存为职工独立采集来源。'}</p>
    {tool.submitted_at&&<p className="mt-2 text-sm">最近提交：{new Date(tool.submitted_at).toLocaleString('zh-CN')}</p>}
    {tool.result_summary&&<div className="mt-3 rounded-xl bg-primary-tint p-3" role="status">
      <p>{tool.total_score==null?'本工具不输出总分或未触发终筛':`总分：${tool.total_score}`}</p>
      <p className="mt-1 break-words">{tool.result_summary}</p></div>}
    <fieldset disabled={busy} className="mt-4 min-w-0 space-y-5">
      {tool.sections.map(section=><div key={section.code} className="min-w-0 space-y-4">
        <h2 className="break-words font-semibold">{section.name}</h2>
        {section.questions.filter(q=>conditionActive(tool.conditions[q.code],answers)).map(q=><div key={q.code} role="group" aria-label={q.text}><QuestionCard
          question={toStandardQuestion(q,Boolean(tool.conditions[q.code]))} value={answers[q.code]} animate={false}
          onChange={value=>{setAnswers(current=>activeAnswers(tool,{...current,[q.code]:value}));setMessage('');}} /></div>)}
      </div>)}
      <label className="block text-sm font-medium">医务人员补充判断（可选，不替代医生报告签署）
        <textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={2000}
          className="mt-2 min-h-24 w-full rounded-xl border border-border p-3" /></label>
      {error&&<p role="alert" className="break-words text-danger">{error} 请核对后重试；记录冲突时先刷新页面。</p>}
      {message&&<p role="status">{message}</p>}
      <Button loading={busy} onClick={()=>void save()} className="min-h-11 w-full whitespace-nowrap sm:w-auto">追加提交本工具</Button>
      <p className="text-xs text-foreground-muted">切换字段会清除不适用分支。修改需再次提交形成新记录；离开页面前请提交，未提交的内容仅保留在当前页面。</p>
    </fieldset>
  </details>;
}

export default function StandardToolsPage() {
  const {id}=useParams<{id:string}>();
  const user=useUserStore(state=>state.user);
  const canCare=hasStaffPermission(user,'care:access');
  const [rows,setRows]=useState<StandardTool[]>([]);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    if(runtimeConfig.dataMode!=='api'||!canCare)return;
    const controller=new AbortController();
    standardToolRepository.list(id,controller.signal).then(setRows).catch(e=>{
      if(!isRequestCancelled(e))setError(e instanceof Error?e.message:'读取失败');
    }).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>abortRequest(controller);
  },[id,canCare]);
  return <NurseLayout wide><div className="mx-auto max-w-4xl space-y-5">
    <Link href={`/nurse/tasks/${id}`} className="inline-flex min-h-11 items-center text-primary underline">返回任务详情</Link>
    <h1 className="text-2xl font-semibold">标准工具现场采集</h1>
    <p className="text-foreground-muted">按本次任务绑定的固定版本采集。画钟、耳语、饮水等测试须由具备相应能力的职工实施，系统提供记录与规则计算，结果待临床复核。</p>
    {!canCare?<p role="alert">当前角色无权采集。</p>:runtimeConfig.dataMode!=='api'?<p>请连接API环境，演示模式不生成现场记录。</p>:
      error?<p role="alert">{error} 请刷新重试。</p>:loading?<p role="status">正在读取工具…</p>:rows.length===0?<p>本任务未绑定新版标准工具。</p>:
      rows.map(tool=><ToolForm key={tool.instance_id} tool={tool} taskId={id}
        onSaved={saved=>setRows(current=>current.map(row=>row.instance_id===saved.instance_id?saved:row))} />)}
  </div></NurseLayout>;
}
