'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Badge } from '@/components/shared/Badge';
import { Button } from '@/components/shared/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/shared/Card';
import { abortRequest, isRequestCancelled } from '@/lib/api/httpClient';
import { careRepository } from '@/lib/repositories';
import { runtimeConfig } from '@/lib/runtime/config';
import { getTaskById } from '@/lib/mock/data';
import { useTaskStore } from '@/lib/stores/useTaskStore';
import { useUserStore } from '@/lib/stores/useUserStore';
import { hasStaffPermission } from '@/lib/staffPermissions';
import {
  EMPTY_GOAL,
  EMPTY_MEASURE,
  EMPTY_PLAN_CONTENT,
  EMPTY_PROBLEM,
  EMPTY_REFERRAL,
  PLAN_PERMISSIONS,
  decisionNoteError,
  interventionDecisionLabel,
  interventionStatusLabel,
  isPlanDirty,
  planContentFromPlan,
  revisionReasonError,
  validatePlanContent,
  type FieldErrors,
  type PlanContentErrors,
} from '@/lib/interventionPlanForm';
import type {
  CareTask,
  InterventionPlan,
  PlanContentInput,
} from '@/lib/types';
import {
  ArrowLeftIcon,
  ClipboardDocumentListIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';

const inputClass =
  'w-full mt-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:bg-surface-secondary disabled:text-foreground-muted';

const cardTitleClass = 'text-xs font-medium text-foreground-muted';

const EMPTY_ERRORS: PlanContentErrors = {
  problems: {},
  goals: {},
  measures: {},
  referrals: {},
};

function pad(value: number) {
  return `${value}`.padStart(2, '0');
}

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function statusVariant(state: string): 'success' | 'primary' | 'info' | 'warning' | 'danger' {
  if (state === 'confirmed') return 'success';
  if (state === 'pending_confirm') return 'info';
  if (state === 'returned') return 'danger';
  return 'warning';
}

function staffName(ref: { name: string } | null | undefined) {
  return ref?.name ?? '—';
}

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block text-sm font-medium">
      <span>
        {label}
        {required && <span className="ml-0.5 text-red-600">*</span>}
      </span>
      {children}
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </label>
  );
}

function ProblemIndexSelect({
  value,
  options,
  disabled,
  error,
  onChange,
}: {
  value: string;
  options: string[];
  disabled: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="关联问题" error={error}>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
      >
        <option value="">不关联具体问题</option>
        {options.map((label, index) => (
          <option key={`problem-option-${index}`} value={String(index)}>
            问题 {index + 1}：{label || '未填写'}
          </option>
        ))}
      </select>
    </Field>
  );
}

export default function InterventionPlansPage() {
  const { id: taskId } = useParams<{ id: string }>();
  const router = useRouter();
  const user = useUserStore((state) => state.user);
  const storedTask = useTaskStore((state) =>
    state.tasks.find((item) => item.id === taskId)
  );
  const addTask = useTaskStore((state) => state.addTask);

  const canRead = hasStaffPermission(user, PLAN_PERMISSIONS.read);
  const canManage = hasStaffPermission(user, PLAN_PERMISSIONS.manage);
  const canConfirmPermission = hasStaffPermission(user, PLAN_PERMISSIONS.confirm);

  const [task, setTask] = useState<CareTask | null>(
    storedTask ??
      (runtimeConfig.dataMode === 'mock' ? getTaskById(taskId) ?? null : null)
  );
  const [versions, setVersions] = useState<InterventionPlan[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<PlanContentInput>(EMPTY_PLAN_CONTENT);
  const [errors, setErrors] = useState<PlanContentErrors>(EMPTY_ERRORS);
  const [decisionNote, setDecisionNote] = useState('');
  const [revisionReason, setRevisionReason] = useState('');
  const [actionError, setActionError] = useState('');
  const [pendingVersionId, setPendingVersionId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [today] = useState(() => localToday());

  const selected = useMemo(
    () => versions.find((version) => version.id === selectedId) ?? null,
    [versions, selectedId]
  );
  const latest = versions[0] ?? null;
  const dirty = useMemo(
    () => (creating ? isPlanDirty(null, draft) : isPlanDirty(selected, draft)),
    [creating, selected, draft]
  );
  const editable = creating || Boolean(selected?.capabilities.canEdit);
  const submittable = !creating && Boolean(selected?.capabilities.canSubmit);
  const confirmable = !creating && Boolean(selected?.capabilities.canConfirm);
  const revisable = !creating && Boolean(selected?.capabilities.canCreateRevision);
  const problemOptions = useMemo(
    () => draft.problems.map((item) => item.description.trim()),
    [draft.problems]
  );

  const loadVersions = useCallback(
    async (preferredId?: number) => {
      const list = await careRepository.listInterventionPlans(taskId);
      const current = list[0] ?? null;
      if (!current) {
        setVersions([]);
        setSelectedId(null);
        setCreating(false);
        setDraft(EMPTY_PLAN_CONTENT);
        return null;
      }
      const history = await careRepository.listInterventionPlanHistory(current.id);
      setVersions(history);
      const target =
        history.find((item) => item.id === preferredId) ??
        history.find((item) => item.id === current.id) ??
        history[0];
      setSelectedId(target.id);
      setDraft(planContentFromPlan(target));
      setErrors(EMPTY_ERRORS);
      return target;
    },
    [taskId]
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => {
      void Promise.all([
        runtimeConfig.dataMode === 'api'
          ? careRepository.getTask(taskId, controller.signal)
          : Promise.resolve(null),
        loadVersions(),
      ])
        .then(([loadedTask]) => {
          if (loadedTask) {
            setTask(loadedTask);
            addTask(loadedTask);
          }
          setError('');
        })
        .catch((loadError) => {
          if (controller.signal.aborted || isRequestCancelled(loadError)) return;
          setError(
            loadError instanceof Error ? loadError.message : '干预计划加载失败'
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 0);
    return () => {
      globalThis.clearTimeout(timer);
      abortRequest(controller);
    };
  }, [addTask, loadVersions, taskId]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    globalThis.addEventListener('beforeunload', handler);
    return () => globalThis.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const applyVersion = (version: InterventionPlan) => {
    setSelectedId(version.id);
    setCreating(false);
    setDraft(planContentFromPlan(version));
    setErrors(EMPTY_ERRORS);
    setDecisionNote('');
    setRevisionReason('');
    setPendingVersionId(null);
    setActionError('');
  };

  const requestSelect = (version: InterventionPlan) => {
    if (version.id === selectedId && !creating) return;
    if (dirty) {
      setPendingVersionId(version.id);
      return;
    }
    applyVersion(version);
  };

  const replaceVersion = (next: InterventionPlan) => {
    setVersions((current) => {
      const exists = current.some((item) => item.id === next.id);
      const merged = exists
        ? current.map((item) => (item.id === next.id ? next : item))
        : [next, ...current];
      return merged.sort((left, right) => right.versionNo - left.versionNo);
    });
    setSelectedId(next.id);
    setCreating(false);
    setDraft(planContentFromPlan(next));
    setErrors(EMPTY_ERRORS);
    setActionError('');
  };

  const patchDraft = (patch: Partial<PlanContentInput>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const updateProblem = (index: number, patch: Partial<PlanContentInput['problems'][number]>) => {
    setDraft((current) => ({
      ...current,
      problems: current.problems.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      ),
    }));
  };

  const updateGoal = (index: number, patch: Partial<PlanContentInput['goals'][number]>) => {
    setDraft((current) => ({
      ...current,
      goals: current.goals.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      ),
    }));
  };

  const updateMeasure = (index: number, patch: Partial<PlanContentInput['measures'][number]>) => {
    setDraft((current) => ({
      ...current,
      measures: current.measures.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      ),
    }));
  };

  const updateReferral = (index: number, patch: Partial<PlanContentInput['referrals'][number]>) => {
    setDraft((current) => ({
      ...current,
      referrals: current.referrals.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      ),
    }));
  };

  const shrinkErrors = (errors: PlanContentErrors, group: 'problems' | 'goals' | 'measures' | 'referrals', index: number) => {
    const current = errors[group];
    const next: Record<number, FieldErrors> = {};
    Object.entries(current).forEach(([key, value]) => {
      const keyIndex = Number(key);
      if (keyIndex < index) next[keyIndex] = value;
      if (keyIndex > index) next[keyIndex - 1] = value;
    });
    return { ...errors, [group]: next };
  };

  const removeProblem = (index: number) => {
    setDraft((current) => {
      const next: PlanContentInput = {
        ...current,
        problems: current.problems.filter((_item, itemIndex) => itemIndex !== index),
        goals: current.goals.map((item) => {
          if (item.problemIndex === '') return item;
          const linked = Number(item.problemIndex);
          if (linked === index) return { ...item, problemIndex: '' };
          if (linked > index) return { ...item, problemIndex: String(linked - 1) };
          return item;
        }),
        measures: current.measures.map((item) => {
          if (item.problemIndex === '') return item;
          const linked = Number(item.problemIndex);
          if (linked === index) return { ...item, problemIndex: '' };
          if (linked > index) return { ...item, problemIndex: String(linked - 1) };
          return item;
        }),
        referrals: current.referrals.map((item) => {
          if (item.problemIndex === '') return item;
          const linked = Number(item.problemIndex);
          if (linked === index) return { ...item, problemIndex: '' };
          if (linked > index) return { ...item, problemIndex: String(linked - 1) };
          return item;
        }),
      };
      return next;
    });
    setErrors((current) => shrinkErrors(current, 'problems', index));
  };

  const removeGoal = (index: number) => {
    setDraft((current) => ({
      ...current,
      goals: current.goals.filter((_item, itemIndex) => itemIndex !== index),
    }));
    setErrors((current) => shrinkErrors(current, 'goals', index));
  };

  const removeMeasure = (index: number) => {
    setDraft((current) => ({
      ...current,
      measures: current.measures.filter((_item, itemIndex) => itemIndex !== index),
    }));
    setErrors((current) => shrinkErrors(current, 'measures', index));
  };

  const removeReferral = (index: number) => {
    setDraft((current) => ({
      ...current,
      referrals: current.referrals.filter((_item, itemIndex) => itemIndex !== index),
    }));
    setErrors((current) => shrinkErrors(current, 'referrals', index));
  };

  const validate = () => {
    const validation = validatePlanContent(draft);
    setErrors(validation.errors);
    if (!validation.ok) {
      setActionError(validation.message || '请先完善计划内容');
      return false;
    }
    setActionError('');
    return true;
  };

  const saveContent = async (): Promise<InterventionPlan | null> => {
    if (!validate()) return null;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      if (creating) {
        const created = await careRepository.createInterventionPlan(taskId, draft);
        replaceVersion(created);
        setNotice('已创建计划草稿，可继续编辑或提交医生确认');
        return created;
      }
      if (!selected) return null;
      const saved = await careRepository.saveInterventionPlan(
        selected.id,
        draft,
        selected.lockVersion
      );
      replaceVersion(saved);
      setNotice('草稿已保存');
      return saved;
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '保存失败');
      return null;
    } finally {
      setWorking(false);
    }
  };

  const submitPlan = async () => {
    if (!selected) return;
    if (!validate()) return;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const saved = dirty
        ? await careRepository.saveInterventionPlan(selected.id, draft, selected.lockVersion)
        : selected;
      if (!saved) return;
      const next = await careRepository.submitInterventionPlan(saved.id, saved.lockVersion);
      replaceVersion(next);
      if (dirty) {
        // save 与 submit 串行：dirty 时先保存，再用服务端最新 lockVersion 提交
      }
      setNotice('已提交，等待医生确认');
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '提交失败');
    } finally {
      setWorking(false);
    }
  };

  const decide = async (action: 'confirm' | 'return') => {
    if (!selected) return;
    const noteError = decisionNoteError(decisionNote);
    if (noteError) {
      setActionError(noteError);
      return;
    }
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const next = await careRepository.decideInterventionPlan(
        selected.id,
        action,
        decisionNote,
        selected.lockVersion
      );
      replaceVersion(next);
      setDecisionNote('');
      setNotice(action === 'confirm' ? '已确认，干预计划生效' : '已退回，等待护士修改');
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '处理失败');
    } finally {
      setWorking(false);
    }
  };

  const createRevision = async () => {
    if (!selected) return;
    const reasonError = revisionReasonError(revisionReason);
    if (reasonError) {
      setActionError(reasonError);
      return;
    }
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const next = await careRepository.reviseInterventionPlan(selected.id, revisionReason);
      replaceVersion(next);
      setRevisionReason('');
      setNotice(`已创建 V${next.versionNo} 草稿，可修改后重新提交`);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '创建修订失败');
    } finally {
      setWorking(false);
    }
  };

  const startCreate = () => {
    setCreating(true);
    setSelectedId(null);
    setDraft(EMPTY_PLAN_CONTENT);
    setErrors(EMPTY_ERRORS);
    setDecisionNote('');
    setRevisionReason('');
    setError('');
    setNotice('填写问题后点击「创建计划」保存为草稿');
  };

  const abandonSwitch = () => {
    const target = versions.find((item) => item.id === pendingVersionId);
    setPendingVersionId(null);
    if (target) applyVersion(target);
  };

  if (!canRead) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-3xl py-16">
          <Card padding="lg">
            <CardHeader>
              <CardTitle>无权查看干预计划</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-foreground-muted">
                当前账号缺少干预计划查看权限（plans:read），请联系科室管理员开通后重试。
              </p>
            </CardContent>
          </Card>
        </div>
      </NurseLayout>
    );
  }

  if (loading) {
    return (
      <NurseLayout>
        <div className="py-20 text-center text-foreground-muted">
          正在加载干预计划...
        </div>
      </NurseLayout>
    );
  }

  const pendingVersion = versions.find((item) => item.id === pendingVersionId) ?? null;
  const showEditor = creating || Boolean(selected);

  return (
    <NurseLayout>
      <div className="mx-auto min-w-0 max-w-7xl space-y-5 [overflow-wrap:anywhere] [&_button]:min-h-11">
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-2 text-sm text-foreground-muted hover:text-foreground"
        >
          <ArrowLeftIcon className="h-4 w-4" /> 返回任务详情
        </button>

        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div>
            <p className="text-sm text-foreground-muted">
              {task?.patientName ?? latest?.patientName ?? '患者'} ·{' '}
              {task?.bedNo ?? '床位未知'} · {task?.taskNo ?? latest?.taskNo ?? taskId}
            </p>
            <h1 className="mt-1 font-serif text-3xl font-medium">
              干预<span className="italic text-primary">计划</span>
            </h1>
            <p className="mt-2 text-sm text-foreground-muted">
              按问题、目标、措施、转诊四段维护，目标与措施可关联到具体问题；护士提交后由医生确认，退回可修改，修订逐版留痕。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="info">
              {runtimeConfig.dataMode === 'api' ? 'API 已连接' : 'Mock 演示'}
            </Badge>
            <Badge variant={canManage ? 'success' : 'warning'}>
              {canManage ? '可维护计划' : '只读'}
            </Badge>
            {canConfirmPermission && <Badge variant="primary">具备医生确认权限</Badge>}
            {latest && (
              <Badge variant={statusVariant(latest.state)}>
                最新 V{latest.versionNo} · {interventionStatusLabel(latest.state)}
              </Badge>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-700">
            {notice}
          </div>
        )}
        {actionError && (
          <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            {actionError}
          </div>
        )}
        {dirty && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            当前内容有未保存的修改，离开页面或切换版本前请先保存。
          </div>
        )}

        {pendingVersion && (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <p>
              切换到 V{pendingVersion.versionNo} 会丢弃当前未保存的修改。
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" loading={working} onClick={() => void saveContent().then(() => applyVersion(pendingVersion))}>
                保存后切换
              </Button>
              <Button size="sm" variant="outline" onClick={abandonSwitch}>
                放弃修改并切换
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPendingVersionId(null)}>
                取消
              </Button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <Card padding="lg">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>版本历史</CardTitle>
                {canManage && !latest && (
                  <Button size="sm" variant="outline" loading={working} onClick={startCreate}>
                    <PlusIcon className="mr-1 h-4 w-4" /> 新建
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {versions.length === 0 ? (
                <div className="rounded-xl bg-surface-secondary p-4 text-center text-sm text-foreground-muted">
                  <ClipboardDocumentListIcon className="mx-auto mb-2 h-8 w-8 text-primary" />
                  尚未建立干预计划
                  {canManage && <p className="mt-2">填写问题后可创建首份草稿。</p>}
                </div>
              ) : (
                <ul className="space-y-2">
                  {versions.map((version) => {
                    const active = !creating && version.id === selectedId;
                    return (
                      <li key={version.id}>
                        <button
                          onClick={() => requestSelect(version)}
                          aria-current={active ? 'true' : undefined}
                          className={`w-full rounded-xl border p-3 text-left transition ${
                            active
                              ? 'border-primary/40 bg-primary-tint'
                              : 'border-border bg-surface hover:bg-surface-secondary'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium">V{version.versionNo}</span>
                            <Badge variant={statusVariant(version.state)}>
                              {interventionStatusLabel(version.state)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-xs text-foreground-muted">
                            {version.problems.length} 问题 · {version.measures.length} 措施 ·{' '}
                            {formatTime(version.updatedAt)}
                          </p>
                          {version.revisionReason && (
                            <p className="mt-1 truncate text-xs text-foreground-muted">
                              修订原因：{version.revisionReason}
                            </p>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {showEditor ? (
            <Card padding="lg">
              <CardHeader>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>
                      {creating ? '新建干预计划' : selected ? `${selected.planNo} · V${selected.versionNo}` : '干预计划'}
                    </CardTitle>
                    <p className="mt-1 text-xs text-foreground-muted">
                      {creating
                        ? '创建后为草稿状态，可继续编辑'
                        : selected
                          ? `版本 V${selected.versionNo} · 创建 ${formatTime(selected.createdAt)} · 更新 ${formatTime(selected.updatedAt)}`
                          : ''}
                    </p>
                  </div>
                  {!creating && selected && (
                    <Badge variant={statusVariant(selected.state)}>
                      {interventionStatusLabel(selected.state)}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {selected?.state === 'returned' && (
                  <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                    医生已退回（{staffName(selected.decidedBy)} · {formatTime(selected.decidedAt)}）：
                    {selected.decisionNote || '未填写意见'}。修改后可重新提交。
                  </div>
                )}
                {selected?.state === 'confirmed' && (
                  <div className="mb-4 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
                    已由 {staffName(selected.confirmedBy)} 于 {formatTime(selected.confirmedAt)} 确认，内容锁定。
                    {selected.decisionNote && <span> 意见：{selected.decisionNote}</span>}
                  </div>
                )}
                {selected?.state === 'pending_confirm' && (
                  <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
                    已由 {staffName(selected.submittedBy)} 于 {formatTime(selected.submittedAt)} 提交，等待医生确认。确认前不可修改。
                  </div>
                )}
                {!creating && selected?.state === 'draft' && !canManage && (
                  <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                    当前账号只有查看权限（缺少 plans:manage），草稿需由任务负责护士修改。
                  </div>
                )}

                <div className="space-y-4">
                  <div className="space-y-3 rounded-xl border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className={cardTitleClass}>问题</p>
                        <p className="mt-1 text-xs text-foreground-muted">
                          计划的核心，至少一条；目标与措施通过「关联问题」指回这里
                        </p>
                      </div>
                      {editable && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => patchDraft({ problems: [...draft.problems, { ...EMPTY_PROBLEM }] })}
                        >
                          <PlusIcon className="mr-1 h-4 w-4" /> 添加问题
                        </Button>
                      )}
                    </div>
                    {draft.problems.map((item, index) => (
                      <div key={`problem-${index}`} className="space-y-2 rounded-xl bg-surface-secondary p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">问题 {index + 1}</span>
                          {editable && draft.problems.length > 1 && (
                            <button
                              onClick={() => removeProblem(index)}
                              aria-label={`删除第 ${index + 1} 个问题`}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                            >
                              <TrashIcon className="h-4 w-4" /> 删除
                            </button>
                          )}
                        </div>
                        <Field label="问题描述" required error={errors.problems[index]?.description}>
                          <textarea
                            rows={2}
                            value={item.description}
                            disabled={!editable}
                            placeholder="如：近一周夜间起床头晕，跌倒风险偏高"
                            onChange={(event) => updateProblem(index, { description: event.target.value })}
                            className={inputClass}
                          />
                        </Field>
                        <Field label="来源说明" error={errors.problems[index]?.sourceRef}>
                          <input
                            value={item.sourceRef}
                            disabled={!editable}
                            placeholder="可选，如：护理记录 12-20"
                            onChange={(event) => updateProblem(index, { sourceRef: event.target.value })}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3 rounded-xl border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className={cardTitleClass}>目标</p>
                        <p className="mt-1 text-xs text-foreground-muted">可量化更好，可关联到某个问题</p>
                      </div>
                      {editable && (
                        <Button size="sm" variant="outline" onClick={() => patchDraft({ goals: [...draft.goals, { ...EMPTY_GOAL }] })}>
                          <PlusIcon className="mr-1 h-4 w-4" /> 添加目标
                        </Button>
                      )}
                    </div>
                    {draft.goals.length === 0 && (
                      <p className="rounded-xl bg-surface-secondary p-3 text-xs text-foreground-muted">暂未填写目标</p>
                    )}
                    {draft.goals.map((item, index) => (
                      <div key={`goal-${index}`} className="space-y-2 rounded-xl bg-surface-secondary p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">目标 {index + 1}</span>
                          {editable && (
                            <button
                              onClick={() => removeGoal(index)}
                              aria-label={`删除第 ${index + 1} 个目标`}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                            >
                              <TrashIcon className="h-4 w-4" /> 删除
                            </button>
                          )}
                        </div>
                        <Field label="目标描述" required error={errors.goals[index]?.description}>
                          <textarea
                            rows={2}
                            value={item.description}
                            disabled={!editable}
                            placeholder="如：住院期间不发生跌倒"
                            onChange={(event) => updateGoal(index, { description: event.target.value })}
                            className={inputClass}
                          />
                        </Field>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field label="目标值" error={errors.goals[index]?.targetValue}>
                            <input
                              value={item.targetValue}
                              disabled={!editable}
                              placeholder="如：跌倒 0 次"
                              onChange={(event) => updateGoal(index, { targetValue: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                          <Field label="完成日期" error={errors.goals[index]?.dueDate}>
                            <input
                              type="date"
                              value={item.dueDate}
                              disabled={!editable}
                              onChange={(event) => updateGoal(index, { dueDate: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                        </div>
                        <ProblemIndexSelect
                          value={item.problemIndex}
                          options={problemOptions}
                          disabled={!editable}
                          error={errors.goals[index]?.problemIndex}
                          onChange={(value) => updateGoal(index, { problemIndex: value })}
                        />
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3 rounded-xl border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className={cardTitleClass}>措施</p>
                        <p className="mt-1 text-xs text-foreground-muted">责任角色与责任人至少填一项</p>
                      </div>
                      {editable && (
                        <Button size="sm" variant="outline" onClick={() => patchDraft({ measures: [...draft.measures, { ...EMPTY_MEASURE }] })}>
                          <PlusIcon className="mr-1 h-4 w-4" /> 添加措施
                        </Button>
                      )}
                    </div>
                    {draft.measures.length === 0 && (
                      <p className="rounded-xl bg-surface-secondary p-3 text-xs text-foreground-muted">暂未填写措施</p>
                    )}
                    {draft.measures.map((item, index) => (
                      <div key={`measure-${index}`} className="space-y-2 rounded-xl bg-surface-secondary p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">措施 {index + 1}</span>
                          {editable && (
                            <button
                              onClick={() => removeMeasure(index)}
                              aria-label={`删除第 ${index + 1} 条措施`}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                            >
                              <TrashIcon className="h-4 w-4" /> 删除
                            </button>
                          )}
                        </div>
                        <Field label="措施描述" required error={errors.measures[index]?.description}>
                          <textarea
                            rows={3}
                            value={item.description}
                            disabled={!editable}
                            placeholder="如：床头悬挂防跌倒标识，夜间如厕按铃呼叫陪护"
                            onChange={(event) => updateMeasure(index, { description: event.target.value })}
                            className={inputClass}
                          />
                        </Field>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field label="责任角色" error={errors.measures[index]?.responsibleRole}>
                            <input
                              value={item.responsibleRole}
                              disabled={!editable}
                              placeholder="如：责任护士"
                              onChange={(event) => updateMeasure(index, { responsibleRole: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                          <Field label="责任人" error={errors.measures[index]?.responsibleName}>
                            <input
                              value={item.responsibleName}
                              disabled={!editable}
                              placeholder="如：李护士"
                              onChange={(event) => updateMeasure(index, { responsibleName: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                        </div>
                        {errors.measures[index]?.responsibility && (
                          <p className="text-xs text-red-600">{errors.measures[index]?.responsibility}</p>
                        )}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field label="频次" error={errors.measures[index]?.frequency}>
                            <input
                              value={item.frequency}
                              disabled={!editable}
                              placeholder="如：每班"
                              onChange={(event) => updateMeasure(index, { frequency: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                          <Field label="截止日期" error={errors.measures[index]?.dueDate}>
                            <input
                              type="date"
                              value={item.dueDate}
                              disabled={!editable}
                              onChange={(event) => updateMeasure(index, { dueDate: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                        </div>
                        <ProblemIndexSelect
                          value={item.problemIndex}
                          options={problemOptions}
                          disabled={!editable}
                          error={errors.measures[index]?.problemIndex}
                          onChange={(value) => updateMeasure(index, { problemIndex: value })}
                        />
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3 rounded-xl border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className={cardTitleClass}>转诊</p>
                        <p className="mt-1 text-xs text-foreground-muted">需要其他科室处理时填写</p>
                      </div>
                      {editable && (
                        <Button size="sm" variant="outline" onClick={() => patchDraft({ referrals: [...draft.referrals, { ...EMPTY_REFERRAL }] })}>
                          <PlusIcon className="mr-1 h-4 w-4" /> 添加转诊
                        </Button>
                      )}
                    </div>
                    {draft.referrals.length === 0 && (
                      <p className="rounded-xl bg-surface-secondary p-3 text-xs text-foreground-muted">暂未安排转诊</p>
                    )}
                    {draft.referrals.map((item, index) => (
                      <div key={`referral-${index}`} className="space-y-2 rounded-xl bg-surface-secondary p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">转诊 {index + 1}</span>
                          {editable && (
                            <button
                              onClick={() => removeReferral(index)}
                              aria-label={`删除第 ${index + 1} 条转诊`}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                            >
                              <TrashIcon className="h-4 w-4" /> 删除
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field label="转诊科室" required error={errors.referrals[index]?.department}>
                            <input
                              value={item.department}
                              disabled={!editable}
                              placeholder="如：神经内科"
                              onChange={(event) => updateReferral(index, { department: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                          <Field label="预约日期" error={errors.referrals[index]?.appointmentDate}>
                            <input
                              type="date"
                              value={item.appointmentDate}
                              disabled={!editable}
                              onChange={(event) => updateReferral(index, { appointmentDate: event.target.value })}
                              className={inputClass}
                            />
                          </Field>
                        </div>
                        <ProblemIndexSelect
                          value={item.problemIndex}
                          options={problemOptions}
                          disabled={!editable}
                          error={errors.referrals[index]?.problemIndex}
                          onChange={(value) => updateReferral(index, { problemIndex: value })}
                        />
                        <Field label="转诊原因" required error={errors.referrals[index]?.reason}>
                          <textarea
                            rows={2}
                            value={item.reason}
                            disabled={!editable}
                            placeholder="如：反复体位性头晕，需评估前庭功能"
                            onChange={(event) => updateReferral(index, { reason: event.target.value })}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl border border-border p-4">
                    <Field label="复评日期" error={errors.reassessmentDate}>
                      <input
                        type="date"
                        value={draft.reassessmentDate}
                        disabled={!editable}
                        onChange={(event) => patchDraft({ reassessmentDate: event.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <p className="mt-2 text-xs text-foreground-muted">
                      仅作为复评排期提示，确认计划不会自动创建复评批次；实际排期在复评页选择日期（不早于 {today}）。
                    </p>
                  </div>
                </div>

                {(editable || submittable) && (
                  <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
                    {editable && (
                      <Button loading={working} onClick={() => void saveContent()}>
                        {creating ? '创建计划' : '保存草稿'}
                      </Button>
                    )}
                    {submittable && (
                      <Button variant="outline" loading={working} onClick={() => void submitPlan()}>
                        提交医生确认
                      </Button>
                    )}
                  </div>
                )}

                {confirmable && (
                  <div className="mt-5 space-y-3 rounded-xl border border-primary/20 bg-primary-tint p-4">
                    <Field
                      label="医生处理意见"
                      required
                      error={actionError && decisionNoteError(decisionNote) ? actionError : undefined}
                    >
                      <textarea
                        rows={2}
                        value={decisionNote}
                        placeholder="如：同意执行，复评安排在 14 天后"
                        onChange={(event) => setDecisionNote(event.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <p className="text-xs text-foreground-muted">
                      确认或退回都会记录你的身份、时间与意见，退回后护士可修改并重新提交。
                    </p>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="outline" loading={working} onClick={() => void decide('return')}>
                        退回修改
                      </Button>
                      <Button loading={working} onClick={() => void decide('confirm')}>
                        确认干预计划
                      </Button>
                    </div>
                  </div>
                )}

                {revisable && (
                  <div className="mt-5 space-y-3 rounded-xl border border-border p-4">
                    <Field label="创建修订" error={actionError && revisionReasonError(revisionReason) ? actionError : undefined}>
                      <textarea
                        rows={2}
                        value={revisionReason}
                        placeholder="如：复诊前补充夜尿与用药核对措施"
                        onChange={(event) => setRevisionReason(event.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <p className="text-xs text-foreground-muted">
                      基于当前已确认版本生成下一版草稿，原版本保留可追溯。
                    </p>
                    <div className="flex justify-end">
                      <Button variant="outline" loading={working} onClick={() => void createRevision()}>
                        创建修订草稿
                      </Button>
                    </div>
                  </div>
                )}

                {!creating && selected && selected.decisions.length > 0 && (
                  <div className="mt-6 border-t border-border pt-4">
                    <p className={cardTitleClass}>处理记录</p>
                    <ul className="mt-2 space-y-2">
                      {[...selected.decisions].reverse().map((decision, index) => (
                        <li
                          key={`decision-${index}-${decision.at}`}
                          className="rounded-xl bg-surface-secondary p-3 text-xs text-foreground-muted"
                        >
                          <span className="font-medium text-foreground">
                            {interventionDecisionLabel(decision.state)}
                          </span>
                          {' · '}
                          {staffName(decision.operator)}
                          {' · '}
                          {formatTime(decision.at)}
                          {decision.note && (
                            <span className="mt-1 block text-foreground">意见：{decision.note}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card padding="lg" className="text-center">
              <ClipboardDocumentListIcon className="mx-auto mb-3 h-12 w-12 text-primary" />
              <h2 className="text-xl font-semibold">还没有干预计划</h2>
              <p className="mt-2 text-sm text-foreground-muted">
                评估完成后可为该患者建立干预计划，填写问题、目标、措施与转诊。
              </p>
              {canManage && (
                <Button className="mt-5" loading={working} onClick={startCreate}>
                  <PlusIcon className="mr-2 h-4 w-4" /> 新建干预计划
                </Button>
              )}
            </Card>
          )}
        </div>
      </div>
    </NurseLayout>
  );
}
