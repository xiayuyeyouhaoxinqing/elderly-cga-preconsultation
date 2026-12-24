'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import NurseLayout from '@/components/layout/NurseLayout';
import QuestionCard from '@/components/assessment/QuestionCard';
import { Button } from '@/components/shared/Button';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { runtimeConfig } from '@/lib/runtime/config';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';
import { useQuestionnaireReadingStore } from '@/lib/stores/useQuestionnaireReadingStore';
import { draftSignature, prepareStandardDraft } from '@/lib/standardToolDraft';
import { standardToolRepository, activeAnswers, conditionActive, toStandardQuestion,
  type StandardAnswers, type StandardTool } from '@/lib/repositories/standardToolRepository';
import { outpatientAiRepository, type Candidate, type DialogueMessage } from '@/lib/repositories/outpatientAiRepository';
import '@/components/assessment/reading.css';

const toolId=(id:number)=>`standard-tool-${id}`;
const questionId=(id:number,code:string)=>`${toolId(id)}-${code}`;
function focusElement(id:string) {
  const element=document.getElementById(id);
  if(!element)return;
  const details=element.closest('details');
  if(details)details.open=true;
  const navigation=document.querySelector('[data-staff-print-hide]');
  element.style.scrollMarginTop=`${(navigation?.getBoundingClientRect().height ?? 64)+16}px`;
  element.focus({preventScroll:true});
  element.scrollIntoView({block:'start',behavior:'auto'});
}

function ToolForm({tool,taskId,onSaved,onPending,first,candidates,messages}: {
  tool:StandardTool;taskId:string;onSaved:(value:StandardTool)=>void;
  onPending:(id:number,value:boolean)=>void;first:boolean;
  candidates:Candidate[];messages:DialogueMessage[];
}) {
  const [answers,setAnswers]=useState<StandardAnswers>(tool.answers);
  const [note,setNote]=useState(tool.clinical_note);
  const [baseline,setBaseline]=useState(()=>draftSignature(tool,tool.answers,tool.clinical_note));
  const [busy,setBusy]=useState(false);
  const [open,setOpen]=useState(first);
  const [error,setError]=useState('');
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [message,setMessage]=useState('');
  const [reviewed,setReviewed]=useState<Record<string,number>>({});
  const draft=prepareStandardDraft(tool,answers);
  const dirty=draftSignature(tool,answers,note)!==baseline || Object.keys(reviewed).length>0;

  useEffect(()=>onPending(tool.instance_id,dirty||busy),[tool.instance_id,dirty,busy,onPending]);
  useEffect(()=>()=>onPending(tool.instance_id,false),[tool.instance_id,onPending]);

  function locateMissing() {
    setErrors(draft.errors);
    if(draft.missingCode)focusElement(questionId(tool.instance_id,draft.missingCode));
  }
  async function save() {
    if(busy)return;
    setError('');setMessage('');setErrors(draft.errors);
    if(draft.missingCode){setError('请先完成标记的必填项或核对数值。');locateMissing();return;}
    setBusy(true);
    try {
      const evidence=Object.fromEntries(Object.entries(reviewed).filter(([code])=>code in draft.answers));
      const saved=await standardToolRepository.save(taskId,tool,draft.answers,note,evidence);
      setAnswers(saved.answers);setNote(saved.clinical_note);
      setReviewed({});
      setBaseline(draftSignature(saved,saved.answers,saved.clinical_note));
      onSaved(saved);setMessage('已追加保存，待临床复核。');
    } catch(e) {setError(e instanceof Error?e.message:'保存失败，请重试。');}
    finally {setBusy(false);}
  }

  function adopt(candidate: Candidate) {
    const value = candidate.answer_type === 'single_choice' ? candidate.selected_options?.[0]
      : candidate.answer_type === 'multiple_choice' ? candidate.selected_options
      : candidate.answer_number ?? candidate.answer_boolean ?? candidate.answer_text;
    if (candidate.candidate_id === null || value == null) return;
    const {question_code:code, candidate_id:id} = candidate;
    setAnswers(current=>activeAnswers(tool,{...current,[code]:value}));
    setReviewed(current=>({...current,[code]:id}));
    setErrors(current=>({...current,[code]:''}));
    setMessage('');
  }
  return <details className="min-w-0 rounded-2xl border border-border bg-surface p-4" open={open}
    onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary id={toolId(tool.instance_id)} className="min-h-11 cursor-pointer break-words text-lg font-semibold">
      {tool.name}<span className="questionnaire-reading-note ml-2 text-sm font-normal">{dirty?'有未提交修改':tool.submitted_at?'已保存，待复核':'待采集'}</span>
    </summary>
    <p className="mt-2 break-words text-xs text-foreground-muted">{tool.source} · {tool.version_code}</p>
    <p className="questionnaire-reading-note mt-2 text-sm">{tool.collector==='staff'?'仅由责任职工采集，须核实适用性与操作条件。':'可由患者自述；此入口保存为职工独立采集来源。'}</p>
    {tool.submitted_at&&<p className="mt-2 text-xs text-foreground-muted">最近提交：{new Date(tool.submitted_at).toLocaleString('zh-CN')}</p>}
    {tool.result_summary&&<div className="mt-3 rounded-xl bg-primary-tint p-3" role="status">
      <p>{tool.total_score==null?'本工具不输出总分或未触发终筛':`总分：${tool.total_score}`}</p>
      <p className="mt-1 break-words">{tool.result_summary}</p></div>}
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <p className="questionnaire-reading-note text-sm">本分支必填：已答 {draft.answeredCount}/{draft.requiredCount}</p>
      {draft.missingCode&&<Button variant="outline" className="questionnaire-reading-action min-h-11" onClick={locateMissing}>定位首个未完成项</Button>}
      <Button variant="ghost" className="questionnaire-reading-action min-h-11" onClick={()=>focusElement('standard-tool-directory')}>返回工具目录</Button>
    </div>
    <fieldset disabled={busy} className="mt-4 min-w-0 space-y-5">
      {candidates.length>0&&<section aria-label="待核对的 AI 候选" className="space-y-2">
        <h2 className="font-semibold">待核对的 AI 候选</h2>
        {candidates.map(candidate=><div key={`${candidate.question_code}-${candidate.candidate_id}`} className="space-y-1 rounded-xl border border-border p-3">
          <p>{candidate.question_text} · {candidate.invalid?'待人工填写':candidate.display_value}
            {candidate.confidence!==null&&!candidate.invalid&&` · 置信度 ${Math.round(candidate.confidence*100)}%`}</p>
          {messages.filter(entry=>candidate.source_message_ids.includes(entry.message_no)).map(entry=>
            <blockquote className="break-words text-sm" key={entry.message_no}>患者原话：{entry.content_text||entry.asr_text}</blockquote>)}
          {!candidate.invalid&&candidate.candidate_id!==null&&conditionActive(tool.conditions[candidate.question_code],answers)&&
            <Button variant="outline" onClick={()=>adopt(candidate)}>
              {reviewed[candidate.question_code]===candidate.candidate_id?'已采纳':'核对后采纳'}
            </Button>}
        </div>)}
      </section>}
      {tool.sections.map(section=><div key={section.code} className="min-w-0 space-y-4">
        <h2 className="questionnaire-reading-note break-words font-semibold">{section.name}</h2>
        {section.questions.filter(q=>conditionActive(tool.conditions[q.code],answers)).map(q=><div key={q.code}
          id={questionId(tool.instance_id,q.code)} tabIndex={-1} role="group" aria-label={q.text}
          data-invalid={Boolean(errors[q.code])} className="questionnaire-question-anchor rounded-2xl">
          <QuestionCard question={toStandardQuestion(q,Boolean(tool.conditions[q.code]))}
            value={answers[q.code]} animate={false} error={errors[q.code]}
            onChange={value=>{
              setAnswers(current=>activeAnswers(tool,{...current,[q.code]:value}));
              setReviewed(current=>Object.fromEntries(Object.entries(current).filter(([code])=>code!==q.code)));
              setErrors(current=>({...current,[q.code]:''}));setMessage('');
            }} /></div>)}
      </div>)}
      <label className="questionnaire-reading-note block text-sm font-medium">医务人员补充判断（可选，不替代医生报告签署）
        <textarea value={note} onChange={event=>{setNote(event.target.value);setMessage('');}} maxLength={2000}
          className="mt-2 min-h-24 w-full rounded-xl border border-border bg-surface p-3" /></label>
      {error&&<p role="alert" className="questionnaire-reading-note break-words text-danger">{error} 页面保留当前输入，可核对后重试；记录冲突时需先重新读取并核对。</p>}
      {message&&<p role="status" className="questionnaire-reading-note">{message}</p>}
      {dirty&&<p role="status" className="questionnaire-reading-note">当前修改尚未提交，请提交后再离开。</p>}
      <Button loading={busy} disabled={!dirty&&Boolean(tool.submitted_at)} onClick={()=>void save()}
        className="questionnaire-reading-action min-h-11 w-full whitespace-nowrap sm:w-auto">追加提交本工具</Button>
      <p className="text-xs text-foreground-muted">切换字段会清除不适用分支。提交会形成新记录，未提交的答案仅保留在当前页面。</p>
    </fieldset>
  </details>;
}

export default function StandardToolWorkspace() {
  const {id}=useParams<{id:string}>();
  const user=useUserStore(state=>state.user);
  const canCare=hasStaffPermission(user,'care:access');
  const [rows,setRows]=useState<StandardTool[]>([]);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [selected,setSelected]=useState('');
  const [candidateTools,setCandidateTools]=useState<{instance_id:number;candidates:Candidate[]}[]>([]);
  const [candidateMessages,setCandidateMessages]=useState<DialogueMessage[]>([]);
  const [pending,setPending]=useState<Record<number,boolean>>({});
  const workspaceRef=useRef<HTMLDivElement>(null);
  const {largeText,highContrast,restorePreferences,togglePreference}=useQuestionnaireReadingStore();
  const pendingCount=Object.values(pending).filter(Boolean).length;
  const onPending=useCallback((key:number,value:boolean)=>setPending(current=>current[key]===value?current:{...current,[key]:value}),[]);
  const onSaved=useCallback((saved:StandardTool)=>setRows(current=>current.map(row=>row.instance_id===saved.instance_id?saved:row)),[]);
  const confirmNavigation=useCallback(()=>pendingCount===0||window.confirm(`有 ${pendingCount} 项工具尚未提交。离开会丢失本页修改，仍要离开吗？`),[pendingCount]);
  useEffect(()=>restorePreferences(),[restorePreferences]);
  useEffect(()=>{
    const revealInput=()=>{
      const target=document.activeElement;
      if(!(target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement)
          ||!workspaceRef.current?.contains(target)||!target.offsetParent)return;
      const bounds=target.getBoundingClientRect();
      const viewport=window.visualViewport;
      const top=Math.max((document.querySelector('[data-staff-print-hide]')?.getBoundingClientRect().bottom ?? 64)+12,(viewport?.offsetTop ?? 0)+12);
      const bottom=(viewport?.offsetTop ?? 0)+(viewport?.height ?? window.innerHeight)-12;
      if(bounds.top<top||bounds.bottom>bottom)target.scrollIntoView({block:'center',behavior:'auto'});
    };
    window.visualViewport?.addEventListener('resize',revealInput);
    window.addEventListener('resize',revealInput);
    return()=>{
      window.visualViewport?.removeEventListener('resize',revealInput);
      window.removeEventListener('resize',revealInput);
    };
  },[]);
  useEffect(()=>{
    if(!pendingCount)return;
    const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',protect);
    return()=>window.removeEventListener('beforeunload',protect);
  },[pendingCount]);
  useEffect(()=>{
    if(runtimeConfig.dataMode!=='api'||!canCare)return;
    const controller=new AbortController();
    standardToolRepository.list(id,controller.signal).then(setRows).catch(e=>{
      if(!isRequestCancelled(e))setError(e instanceof Error?e.message:'读取失败');
    }).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    void outpatientAiRepository.staffStatus(id,controller.signal).then(async status=>{
      if (status.session_no && status.tools.some(tool=>tool.candidates.length)) {
        const history=await outpatientAiRepository.history(status.session_no,controller.signal);
        if(!controller.signal.aborted){setCandidateTools(status.tools);setCandidateMessages(history.messages);}
      }
    }).catch(()=>{});
    return()=>abortRequest(controller);
  },[id,canCare]);
  return <NurseLayout wide confirmNavigation={confirmNavigation}><div ref={workspaceRef} className="standard-tool-workspace questionnaire-reading mx-auto max-w-4xl space-y-5"
    data-large-text={largeText} data-high-contrast={highContrast}>
    <Link href={`/nurse/tasks/${id}`} onNavigate={event=>{if(!confirmNavigation())event.preventDefault();}}
      className="inline-flex min-h-11 items-center text-primary underline">返回任务详情</Link>
    <h1 className="text-2xl font-semibold">标准工具现场采集</h1>
    <p className="questionnaire-reading-note text-foreground-muted">按任务绑定的固定版本采集。画钟、耳语、饮水等测试须由具备相应能力的职工实施，结果待临床复核。</p>
    <div role="group" aria-label="阅读设置" className="flex flex-wrap gap-3">
      <Button variant="outline" className="questionnaire-reading-toggle min-h-11" aria-pressed={largeText}
        onClick={()=>togglePreference('largeText')}>大字模式</Button>
      <Button variant="outline" className="questionnaire-reading-toggle min-h-11" aria-pressed={highContrast}
        onClick={()=>togglePreference('highContrast')}>高对比</Button>
    </div>
    {!canCare?<p role="alert">当前角色无权采集。</p>:runtimeConfig.dataMode!=='api'?<p>请连接API环境，演示模式不生成现场记录。</p>:
      error?<p role="alert">{error} 请刷新重试。</p>:loading?<p role="status">正在读取工具…</p>:rows.length===0?<p>本任务未绑定新版标准工具。</p>:<>
        <section id="standard-tool-directory" tabIndex={-1} aria-label="工具目录" className="rounded-2xl border border-border bg-surface p-4">
          <h2 className="text-lg font-semibold">工具目录</h2>
          <p className="questionnaire-reading-note mt-2 text-sm">已保存 {rows.filter(row=>row.submitted_at).length}/{rows.length} 项；保存后仍需临床复核。</p>
          {pendingCount>0&&<p role="status" className="questionnaire-reading-note mt-2">有 {pendingCount} 项工具尚未提交。</p>}
          <label htmlFor="standard-tool-select" className="questionnaire-reading-note mt-3 block text-sm font-medium">选择要填写的工具</label>
          <div className="mt-2 flex min-w-0 flex-wrap gap-3">
            <select id="standard-tool-select" value={selected} onChange={event=>setSelected(event.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2">
              <option value="">请选择工具</option>
              {rows.map(row=><option key={row.instance_id} value={row.instance_id}>{row.name}{pending[row.instance_id]?'（未提交）':row.submitted_at?'（已保存）':'（待采集）'}</option>)}
            </select>
            <Button className="questionnaire-reading-action min-h-11" disabled={!selected} onClick={()=>focusElement(toolId(Number(selected)))}>前往工具</Button>
          </div>
        </section>
        {rows.map((tool,index)=><ToolForm key={tool.instance_id} tool={tool} taskId={id} first={index===0} onSaved={onSaved} onPending={onPending}
          candidates={candidateTools.find(item=>item.instance_id===tool.instance_id)?.candidates??[]} messages={candidateMessages} />)}
      </>}
  </div></NurseLayout>;
}
