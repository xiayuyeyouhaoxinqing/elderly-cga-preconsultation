'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import QuestionCard from '@/components/assessment/QuestionCard';
import { activeAnswers, conditionActive, toStandardQuestion } from '@/lib/repositories/standardToolRepository';
import {
  assessmentWorkflowRepository as repository, screeningQuestions,
  type Choice, type DispositionKind, type EvidenceFile, type EvidenceRef, type ExecutionContract,
  type FieldInput, type FieldRecord, type ScreeningAnswers, type ToolDefinition, type WorkflowProgress,
} from '@/lib/repositories/assessmentWorkflowRepository';
import { runtimeConfig } from '@/lib/runtime/config';
import { hasStaffPermission } from '@/lib/staffPermissions';
import { useUserStore } from '@/lib/stores/useUserStore';

const panel = 'space-y-3 rounded-xl border border-border bg-white p-4';
const inputClass = 'min-h-11 w-full min-w-0 rounded-lg border border-border bg-white px-3 py-2';
const buttonClass = 'min-h-11 rounded-lg border border-primary px-3 py-2 text-primary disabled:opacity-50';
const labels = {
  collecting: '采集中', pending_onsite: '待现场', pending_review: '待复核', completed: '已完成',
  pending: '待采集', in_progress: '采集中', applicable: '适用', not_applicable: '不适用', pending_rule: '待定',
  refused: '拒绝', cannot_complete: '不能完成', draft: '草稿', submitted: '待审核',
  confirmed: '已确认', returned: '已退回',
};
const time = (value: string) => new Date(value).toLocaleString();

type Execute = <T>(
  action: string, content: unknown, operation: (requestKey: string) => Promise<T>, apply: (result: T) => void,
) => void;

function ScreeningEditor({ progress, busy, save }: {
  progress: WorkflowProgress; busy: boolean;
  save: (answers: ScreeningAnswers, hearing: Choice | null, nutrition: Choice | null) => void;
}) {
  const [answers, setAnswers] = useState(progress.answers);
  const [hearing, setHearing] = useState(progress.hearingChoice);
  const [nutrition, setNutrition] = useState(progress.nutritionChoice);
  const pairs = [
    { title: '听力工具', codes: ['cga_b06', 'cga_b07'], choice: hearing, change: setHearing },
    { title: '营养工具', codes: ['cga_b18', 'cga_b19'], choice: nutrition, change: setNutrition },
  ];
  const incompleteChoice = pairs.some(({ choice }) => choice && !choice.reasonText.trim());
  return <section aria-label="任务初筛" className={panel}>
    <h2 className="text-lg font-semibold">任务初筛</h2>
    <p className="text-sm text-foreground-muted">路径版本 {progress.versionNo}。缺少资料的筛查项可保留待定。</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {(Object.keys(screeningQuestions) as (keyof ScreeningAnswers)[]).map(code => (
        <label key={code} className="grid gap-1 text-sm">{screeningQuestions[code]}
          <select className={inputClass} value={answers[code] === undefined ? '' : String(answers[code])} disabled={busy}
            onChange={e => {
              const value = e.target.value;
              setAnswers(previous => {
                const next = { ...previous };
                if (!value) delete next[code]; else next[code] = value === 'true';
                return next;
              });
            }}>
            <option value="">待定</option><option value="true">是</option><option value="false">否</option>
          </select>
        </label>
      ))}
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      {pairs.map(({ title, codes, choice, change }) => {
        const options = progress.tools.filter(tool => codes.includes(tool.code));
        return options.length > 0 && <div key={title} className="space-y-2">
          <label className="grid gap-1 text-sm">{title}
            <select aria-label={title} className={inputClass} disabled={busy} value={choice?.toolCode ?? ''} onChange={e =>
              change(e.target.value ? { toolCode: e.target.value, reasonText: '' } : null)}>
              <option value="">待选定</option>
              {options.map(tool => <option value={tool.code} key={tool.code}>{tool.name}</option>)}
            </select>
          </label>
          {choice && <label className="grid gap-1 text-sm">{title}改选或选择依据
            <input className={inputClass} value={choice.reasonText} maxLength={2000} disabled={busy}
              onChange={e => change({ ...choice, reasonText: e.target.value })} />
          </label>}
        </div>;
      })}
    </div>
    <button type="button" className={buttonClass} disabled={busy || incompleteChoice}
      onClick={() => save(answers, hearing, nutrition)}>保存初筛</button>
  </section>;
}

function DispositionEditor({ progress, definition, records, review, busy, execute, setProgress }: {
  progress: WorkflowProgress; definition: ExecutionContract; records: FieldRecord[];
  review: boolean; busy: boolean; execute: Execute; setProgress: (value: WorkflowProgress) => void;
}) {
  const [toolCode, setTool] = useState('');
  const [kind, setKind] = useState<DispositionKind>('cannot_complete');
  const [reasonCode, setReasonCode] = useState('');
  const [reason, setReason] = useState('');
  const [evidenceId, setEvidenceId] = useState(0);
  const reasons = Object.entries(definition.reasons[kind]).filter(([code]) =>
    kind !== 'not_applicable' || code === 'manual_not_applicable');
  const evidence = records.find(record => record.id === evidenceId && record.toolCode === toolCode);
  function selectTool(value: string) {
    setTool(value);
    setEvidenceId(0);
  }
  function save() {
    if (!toolCode || !reason.trim() || !reasonCode || (kind === 'not_applicable' && (!evidence || !progress.pathVersion))) return;
    const refs: EvidenceRef[] = evidence ? [{ kind: 'field_record', id: evidence.id }] : [];
    const rule = kind === 'not_applicable' ? `${progress.pathVersion}:manual:${toolCode}` : null;
    execute('disposition', [toolCode, progress.versionNo, kind, reasonCode, reason, refs, rule], requestKey =>
      repository.disposition(String(progress.taskId), toolCode,
        { request_key: requestKey, expected_version_no: progress.versionNo },
        kind, reasonCode, reason.trim(), refs, rule), updated => {
      setProgress(updated); setReason('');
    });
  }
  return <section aria-label="例外处置" className={panel}>
    <h2 className="text-lg font-semibold">例外处置</h2>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">处置工具
        <select className={inputClass} value={toolCode} onChange={e => selectTool(e.target.value)} disabled={busy}>
          <option value="">选择工具</option>
          {progress.tools.filter(tool => tool.applicability !== 'not_applicable').map(tool =>
            <option value={tool.code} key={tool.code}>{tool.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">处置类型
        <select className={inputClass} value={kind} disabled={busy}
          onChange={e => { setKind(e.target.value as DispositionKind); setReasonCode(''); }}>
          <option value="cannot_complete">不能完成</option><option value="refused">拒绝</option>
          {review && <option value="not_applicable">人工不适用</option>}
        </select>
      </label>
      <label className="grid gap-1 text-sm">原因分类
        <select className={inputClass} value={reasonCode} onChange={e => setReasonCode(e.target.value)} disabled={busy}>
          <option value="">选择原因</option>
          {reasons.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">现场证据
        <select className={inputClass} value={evidenceId} onChange={e => setEvidenceId(Number(e.target.value))} disabled={busy}>
          <option value={0}>未选</option>
          {records.filter(record => record.toolCode === toolCode && record.state !== 'draft').map(record => (
            <option value={record.id} key={record.id}>{labels[record.state]} · 第{record.versionNo}版 · {record.staffName}</option>
          ))}
        </select>
      </label>
    </div>
    <label className="grid gap-1 text-sm">处置原因
      <textarea className={inputClass} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} />
    </label>
    <button className={buttonClass} type="button"
      disabled={busy || !toolCode || !reasonCode || !reason.trim() || (kind === 'not_applicable' && !evidence)}
      onClick={save}>{review ? '确认处置' : '记录处置'}</button>
  </section>;
}

const emptyInput: FieldInput = { answers: {}, repeats: [], restrictions: [], evidence: [] };

function FieldEditor({ task, tool, record, allowed, busy, execute, onSave }: {
  task: WorkflowProgress; tool: ToolDefinition; record: FieldRecord | null; allowed: boolean;
  busy: boolean; execute: Execute; onSave: (record: FieldRecord) => void;
}) {
  const [input, setInput] = useState<FieldInput>(record ?? emptyInput);
  const [limitations, setLimitations] = useState(record?.restrictions.join('\n') ?? '');
  const [files, setFiles] = useState<EvidenceFile[]>(record?.files ?? []);
  const [file, setFile] = useState<File | null>(null);
  const editable = allowed && (!record || record.canEdit);
  const questions = tool.sections.flatMap(section => section.questions)
    .filter(question => conditionActive(tool.conditions[question.code], input.answers));
  const numeric = questions.filter(question => ['integer', 'decimal'].includes(question.type));
  const content = {
    ...input, answers: activeAnswers(tool, input.answers),
    restrictions: limitations.split('\n').map(value => value.trim()).filter(Boolean),
  };
  if (!editable) return null;
  return <section aria-label="现场记录编辑" className={panel}>
    <h3 className="font-semibold">{record ? '修订现场记录' : '新建现场记录'}</h3>
    <div className="grid gap-3 lg:grid-cols-2">
      {questions.map(question => (
        <QuestionCard key={question.code} question={toStandardQuestion(question, Boolean(tool.conditions[question.code]))}
          value={input.answers[question.code]} animate={false} onChange={value => setInput(previous => {
            const answers = { ...previous.answers };
            if (value == null || value === '') delete answers[question.code]; else answers[question.code] = value;
            return { ...previous, answers };
          })} />
      ))}
    </div>
    {input.repeats.map((repeat, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <label className="grid gap-1 text-sm">重复测量项
        <select className={inputClass} value={repeat.question_code} onChange={e => setInput(previous => ({
          ...previous, repeats: previous.repeats.map((row, i) => i === index ? { ...row, question_code: e.target.value } : row),
        }))}>{numeric.map(q => <option value={q.code} key={q.code}>{q.text}</option>)}</select>
      </label>
      <label className="grid gap-1 text-sm">重复测量值
        <input className={inputClass} type="number" step="any" value={repeat.value} onChange={e => setInput(previous => ({
          ...previous, repeats: previous.repeats.map((row, i) => i === index ? { ...row, value: e.target.value } : row),
        }))} />
      </label>
      <button type="button" className={buttonClass} onClick={() => setInput(previous => ({
        ...previous, repeats: previous.repeats.filter((_, i) => i !== index),
      }))}>移除重复测量</button>
    </div>)}
    {numeric.length > 0 && <button type="button" className={buttonClass} onClick={() => setInput(previous => ({
      ...previous, repeats: [...previous.repeats, { question_code: numeric[0].code, value: '' }],
    }))}>添加重复测量</button>}
    <label className="grid gap-1 text-sm">现场限制
      <textarea className={inputClass} value={limitations} onChange={e => setLimitations(e.target.value)} />
    </label>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 text-sm">现场附件
        <input className={inputClass} type="file" onChange={e => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <button type="button" className={buttonClass} disabled={!file || busy} onClick={() => {
        if (!file) return;
        execute('upload', [file.name, file.size, file.lastModified], key => repository.upload(task.taskId, file, key), uploaded => {
          setFiles(previous => [...previous.filter(item => item.id !== uploaded.id), uploaded]);
          setInput(previous => ({ ...previous, evidence: [
            ...previous.evidence.filter(item => item.kind !== 'protected_file' || item.id !== uploaded.id),
            { kind: 'protected_file', id: uploaded.id },
          ] }));
          setFile(null);
        });
      }}>上传附件</button>
    </div>
    {!!input.evidence.length && <ul className="text-sm">{input.evidence.map(ref => {
      const fileSummary = files.find(item => ref.kind === 'protected_file' && ref.id === item.id);
      return <li key={`${ref.kind}-${ref.id}`} className="break-all">
        {fileSummary ? <a href={repository.download(fileSummary.fileNo)} className="underline">{fileSummary.originalName}</a>
          : `${ref.kind} · ${ref.id}`}
        <button className="ml-2 min-h-11 text-primary underline" type="button"
          onClick={() => setInput(previous => ({ ...previous, evidence: previous.evidence.filter(item => item !== ref) }))}>
          移除引用
        </button>
      </li>;
    })}</ul>}
    <button type="button" className={buttonClass} disabled={busy || input.repeats.some(row => row.value === '')}
      onClick={() => execute('field-save', [tool.tool_code, record?.id, content], key => repository.save(
        String(task.taskId), record?.id, tool.tool_code,
        { request_key: key, expected_version_no: record?.versionNo ?? 0 }, content,
      ), onSave)}>保存现场草稿</button>
  </section>;
}

export default function AssessmentWorkflowWorkspace() {
  const { id: taskId } = useParams<{ id: string }>();
  const user = useUserStore(state => state.user);
  const allowed = hasStaffPermission(user, 'care:access');
  const canWrite = hasStaffPermission(user, 'field:record');
  const canReview = hasStaffPermission(user, 'scales:review');
  const [progress, setProgress] = useState<WorkflowProgress | null>(null);
  const [definition, setDefinition] = useState<ExecutionContract | null>(null);
  const [records, setRecords] = useState<FieldRecord[]>([]);
  const [selected, setSelected] = useState<FieldRecord | null>(null);
  const [toolCode, setToolCode] = useState('');
  const [history, setHistory] = useState<FieldRecord[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const writes = useRef(new Map<string, string>());
  const api = runtimeConfig.dataMode === 'api';

  useEffect(() => {
    if (!api || !allowed) return;
    const controller = new AbortController();
    void Promise.all([
      repository.progress(taskId, controller.signal), repository.definition(controller.signal),
      repository.records(taskId, controller.signal),
    ]).then(([value, contract, items]) => {
      setProgress(value); setDefinition(contract); setRecords(items);
    }).catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '读取失败'); });
    return () => controller.abort();
  }, [allowed, api, reload, taskId]);

  const execute: Execute = (action, content, operation, apply) => {
    const id = JSON.stringify([taskId, action, content]);
    const key = writes.current.get(id) ?? crypto.randomUUID();
    writes.current.set(id, key);
    setBusy(true); setError(''); setMessage('');
    void operation(key).then(result => {
      writes.current.delete(id);
      apply(result); setMessage(action === 'upload' ? '附件已上传' : '已保存');
    }).catch(err => setError(err instanceof Error ? err.message : '操作失败')).finally(() => setBusy(false));
  };

  function applyRecord(record: FieldRecord) {
    setRecords(values => [record, ...values.filter(item => item.recordNo !== record.recordNo)]);
    setSelected(record); setToolCode(record.toolCode); setHistory([]); setNote('');
    void repository.progress(taskId).then(setProgress).catch(err => setError(err.message));
  }

  function transition(action: 'submit' | 'confirm' | 'return') {
    if (!selected) return;
    execute(action, [selected.id, selected.versionNo, note], key => repository.transition(
      selected.id, { request_key: key, expected_version_no: selected.versionNo }, action, note.trim(),
    ), applyRecord);
  }

  const tool = definition?.tools.find(item => item.tool_code === toolCode);
  return <NurseLayout wide>
    <main className="mx-auto max-w-5xl space-y-5">
      <header className="space-y-2">
        <Link className="inline-flex min-h-11 items-center text-primary underline" href={`/nurse/tasks/${taskId}`}>返回任务</Link>
        <h1 className="text-3xl font-semibold">初筛与现场记录</h1>
        {progress && <p>{progress.taskNo} · {labels[progress.stage]}</p>}
      </header>
      {error && <p role="alert" className="break-words text-red-700">{error} <button type="button" className="underline"
        onClick={() => { setError(''); setSelected(null); setHistory([]); setReload(value => value + 1); }}>重新加载</button></p>}
      {message && <p role="status">{message}</p>}
      {!api ? <p>连接 API 环境后可处理初筛和现场记录。</p> : !allowed ? <p>需要医护访问权限。</p>
        : !progress || !definition ? <p role="status">正在读取任务…</p> : <>
          {canWrite && <ScreeningEditor key={`${taskId}:${progress.versionNo}`} progress={progress} busy={busy}
            save={(answers, hearing, nutrition) => execute('screening', [progress.versionNo, answers, hearing, nutrition],
              key => repository.screen(taskId, { request_key: key, expected_version_no: progress.versionNo },
                answers, hearing, nutrition), setProgress)} />}
          <section aria-label="工具进度" className={panel}>
            <h2 className="text-lg font-semibold">工具进度</h2>
            {progress.tools.length === 0 && <p>任务尚未绑定标准工具。</p>}
            <ul className="divide-y divide-border">
              {progress.tools.map(item => <li key={item.code} className="space-y-1 break-words py-2">
                <h3 className="font-medium">{item.name} <span className="text-sm">{item.code}</span></h3>
                <p className="text-sm">适用性 {labels[item.applicability]} · 采集 {labels[item.collectionState]}</p>
                <p className="text-sm">{item.result?.score != null ? `${item.result.score} 分`
                  : item.result?.kind === 'not_triggered' ? '终筛未触发' : item.result ? '无数值分' : '未采集'}
                  {item.result?.summary && ` · ${item.result.summary}`}</p>
                {item.disposition && <p className="text-sm">{labels[item.disposition.kind]} · {item.disposition.reason}
                  {item.disposition.alternative && ` · 互选 ${item.disposition.alternative}`}
                  {item.disposition.evidence.length > 0 && ` · ${item.disposition.evidence.length} 条证据`}</p>}
                {item.overrideReason && <p className="text-sm">改选依据 {item.overrideReason}</p>}
              </li>)}
            </ul>
          </section>
          <section aria-label="现场记录" className={panel}>
            <h2 className="text-lg font-semibold">现场记录</h2>
            <ul className="space-y-2">
              {records.map(record => <li key={record.recordNo}>
                <button className={buttonClass} type="button" disabled={busy}
                  onClick={() => { setSelected(record); setToolCode(record.toolCode); setHistory([]); setNote(''); }}>
                  {record.toolCode} · {labels[record.state]} · 第{record.versionNo}版
                </button>
              </li>)}
            </ul>
            {canWrite && <label className="grid gap-1 text-sm">新建现场记录工具
              <select className={inputClass} disabled={busy} value={selected ? '' : toolCode} onChange={e => {
                setSelected(null); setToolCode(e.target.value); setHistory([]);
              }}>
                <option value="">选择标准工具</option>
                {progress.tools.filter(item => item.applicability !== 'not_applicable').map(item =>
                  <option value={item.code} key={item.code}>{item.name}</option>)}
              </select>
            </label>}
            {selected && <div className="space-y-2">
              <p>{labels[selected.state]} · {selected.staffName} · {time(selected.recordedAt)}</p>
              {selected.restrictions.map((value, index) => <p key={index}>{value}</p>)}
              {selected.decisionNote && <p>审核意见 {selected.decisionNote}</p>}
              <dl className="space-y-1 text-sm">
                {Object.entries(selected.answers).map(([code, value]) => <div className="break-words" key={code}>
                  <dt className="inline font-medium">{code} </dt><dd className="inline">{String(value)}</dd>
                </div>)}
                {selected.repeats.map((item, index) => <div className="break-words" key={index}>
                  <dt className="inline">重复测量 {item.question_code} </dt><dd className="inline">{item.value}</dd>
                </div>)}
              </dl>
              {selected.files.map(file => <a key={file.id} className="block break-all underline"
                href={repository.download(file.fileNo)}>{file.originalName}</a>)}
              <div className="flex flex-wrap gap-2">
                {selected.canSubmit && <button type="button" className={buttonClass} disabled={busy}
                  onClick={() => transition('submit')}>提交现场记录</button>}
                <button type="button" className={buttonClass} disabled={busy} onClick={() => {
                  void repository.history(selected.id).then(setHistory).catch(err => setError(err.message));
                }}>查看历史版本</button>
              </div>
              {selected.canConfirm && <>
                <label className="grid gap-1 text-sm">现场审核意见
                  <textarea className={inputClass} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={buttonClass} disabled={busy || !note.trim()}
                    onClick={() => transition('confirm')}>确认现场记录</button>
                  <button type="button" className={buttonClass} disabled={busy || !note.trim()}
                    onClick={() => transition('return')}>退回现场记录</button>
                </div>
              </>}
              {!!history.length && <ol aria-label="现场记录历史" className="space-y-1">
                {history.map(record => <li key={record.id} className="break-words">
                  第{record.versionNo}版 · {labels[record.state]} · {record.staffName}
                  {record.decisionNote && ` · ${record.decisionNote}`}
                </li>)}
              </ol>}
            </div>}
          </section>
          {tool && <FieldEditor key={`${selected?.id ?? 'new'}:${tool.tool_code}`} task={progress} tool={tool}
            record={selected} allowed={canWrite} busy={busy} execute={execute} onSave={applyRecord} />}
          {progress.versionNo > 0 && (canWrite || canReview) && <DispositionEditor progress={progress}
            definition={definition} records={records} review={canReview} busy={busy} execute={execute} setProgress={setProgress} />}
        </>}
    </main>
  </NurseLayout>;
}
