'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
  EMPTY_INTERVENTION_ITEM,
  INTERVENTION_PERMISSIONS,
  canConfirmIntervention,
  canEditIntervention,
  canSubmitIntervention,
  interventionRevisionLabel,
  interventionStatusLabel,
  isInterventionDirty,
  reassessDateError,
  toInterventionInput,
  validateInterventionItems,
  type InterventionItemErrors,
} from '@/lib/interventionPlanForm';
import type {
  CareTask,
  InterventionPlan,
  InterventionPlanInput,
  InterventionPlanItemInput,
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

function statusVariant(status: string): 'success' | 'primary' | 'info' | 'warning' {
  if (status === 'confirmed') return 'success';
  if (status === 'pending_confirm') return 'info';
  if (status === 'draft') return 'warning';
  return 'primary';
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

export default function InterventionPlansPage() {
  const { id: taskId } = useParams<{ id: string }>();
  const router = useRouter();
  const user = useUserStore((state) => state.user);
  const storedTask = useTaskStore((state) =>
    state.tasks.find((item) => item.id === taskId)
  );
  const addTask = useTaskStore((state) => state.addTask);

  const canRead = hasStaffPermission(user, INTERVENTION_PERMISSIONS.read);
  const canWrite = hasStaffPermission(user, INTERVENTION_PERMISSIONS.write);
  const canConfirmPermission = hasStaffPermission(
    user,
    INTERVENTION_PERMISSIONS.confirm
  );

  const [task, setTask] = useState<CareTask | null>(
    storedTask ??
      (runtimeConfig.dataMode === 'mock' ? getTaskById(taskId) ?? null : null)
  );
  const [plans, setPlans] = useState<InterventionPlan[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draft, setDraft] = useState<InterventionPlanInput>({ items: [] });
  const [itemErrors, setItemErrors] = useState<Record<number, InterventionItemErrors>>({});
  const [confirmComment, setConfirmComment] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [pendingSwitchId, setPendingSwitchId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [today] = useState(() => localToday());

  const selected = useMemo(
    () => plans.find((plan) => plan.id === selectedId) ?? null,
    [plans, selectedId]
  );
  const dirty = useMemo(() => isInterventionDirty(selected, draft), [selected, draft]);
  const editable = selected ? (selected.canEdit ?? canEditIntervention({ canWrite }, selected.status)) : false;
  const submittable = selected ? (selected.canSubmit ?? canSubmitIntervention({ canWrite }, selected.status)) : false;
  const confirmable = selected
    ? (selected.canConfirm ?? canConfirmIntervention({ canConfirm: canConfirmPermission }, selected.status))
    : false;

  useEffect(() => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => {
      void Promise.all([
        runtimeConfig.dataMode === 'api'
          ? careRepository.getTask(taskId, controller.signal).catch(() => null)
          : Promise.resolve(null),
        careRepository.listInterventionPlans(taskId, controller.signal),
      ])
        .then(([loadedTask, loadedPlans]) => {
          if (loadedTask) {
            setTask(loadedTask);
            addTask(loadedTask);
          }
          setPlans(loadedPlans);
          const first = loadedPlans[0];
          if (first) {
            setSelectedId(first.id);
            setDraft(toInterventionInput(first.items));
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
  }, [addTask, taskId]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    globalThis.addEventListener('beforeunload', handler);
    return () => globalThis.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const selectPlan = (plan: InterventionPlan) => {
    setSelectedId(plan.id);
    setDraft(toInterventionInput(plan.items));
    setItemErrors({});
    setConfirmComment('');
    setPendingSwitchId(null);
    setError('');
    setNotice('');
  };

  const requestSelect = (plan: InterventionPlan) => {
    if (plan.id === selectedId) return;
    if (dirty) {
      setPendingSwitchId(plan.id);
      return;
    }
    selectPlan(plan);
  };

  const replacePlan = (next: InterventionPlan) => {
    setPlans((current) =>
      current.map((plan) => (plan.id === next.id ? next : plan))
    );
    setSelectedId(next.id);
    setDraft(toInterventionInput(next.items));
    setItemErrors({});
  };

  const updateItem = (index: number, patch: Partial<InterventionPlanItemInput>) => {
    setDraft((current) => ({
      items: current.items.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      ),
    }));
  };

  const addItem = () => {
    setDraft((current) => ({
      items: [...current.items, { ...EMPTY_INTERVENTION_ITEM }],
    }));
  };

  const removeItem = (index: number) => {
    setDraft((current) => ({
      items: current.items.filter((_item, itemIndex) => itemIndex !== index),
    }));
    setItemErrors((current) => {
      const next: Record<number, InterventionItemErrors> = {};
      Object.entries(current).forEach(([key, value]) => {
        const keyIndex = Number(key);
        if (keyIndex < index) next[keyIndex] = value;
        if (keyIndex > index) next[keyIndex - 1] = value;
      });
      return next;
    });
  };

  const validateDates = () => {
    const errors: Record<number, InterventionItemErrors> = {};
    draft.items.forEach((item, index) => {
      const message = reassessDateError(item.reassessDate, today);
      if (message) errors[index] = { reassessDate: message };
    });
    setItemErrors(errors);
    if (Object.keys(errors).length > 0) {
      setError('请检查复评日期');
      return false;
    }
    return true;
  };

  const save = async (): Promise<boolean> => {
    if (!selected) return false;
    if (!validateDates()) return false;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const next = await careRepository.saveInterventionPlan(selected.id, draft, undefined, selected.lockVersion);
      replacePlan(next);
      setNotice('草稿已保存');
      return true;
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '保存失败');
      return false;
    } finally {
      setWorking(false);
    }
  };

  const submit = async () => {
    if (!selected) return;
    const validation = editable ? validateInterventionItems(draft.items, today) : { errors: {}, ok: true, message: '' };
    setItemErrors(validation.errors);
    if (!validation.ok) {
      setError(validation.message || '请先完善干预措施');
      return;
    }
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const saved = dirty
        ? await careRepository.saveInterventionPlan(selected.id, draft, undefined, selected.lockVersion)
        : selected;
      const next = await careRepository.submitInterventionPlan(saved.id, undefined, saved.lockVersion);
      replacePlan(next);
      setNotice('已提交，等待医生确认');
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '提交失败');
    } finally {
      setWorking(false);
    }
  };

  const confirmPlan = async (action: 'confirm' | 'return' = 'confirm') => {
    if (!selected) return;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const next = await careRepository.confirmInterventionPlan(
        selected.id,
        confirmComment.trim(), undefined, selected.lockVersion, action
      );
      replacePlan(next);
      setConfirmComment('');
      setNotice(action === 'confirm' ? '已确认，干预计划生效' : '已退回修改');
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '确认失败');
    } finally {
      setWorking(false);
    }
  };

  const createPlan = async () => {
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const created = await careRepository.createInterventionPlan(taskId, {
        items: [{ ...EMPTY_INTERVENTION_ITEM, problem: newProblem.trim() }],
      });
      setPlans((current) => [created, ...current]);
      setSelectedId(created.id);
      setDraft(toInterventionInput(created.items));
      setItemErrors({});
      setPendingSwitchId(null);
      setNotice('已新建草稿，填写后可提交医生确认');
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '新建失败');
    } finally {
      setWorking(false);
    }
  };

  const saveThenSwitch = async () => {
    const target = plans.find((plan) => plan.id === pendingSwitchId);
    if (!target) return;
    const ok = await save();
    if (ok) selectPlan(target);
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
                当前账号缺少干预计划查看权限，请联系科室管理员开通后重试。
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

  const pendingSwitchPlan = plans.find((plan) => plan.id === pendingSwitchId) ?? null;

  return (
    <NurseLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-2 text-sm text-foreground-muted hover:text-foreground"
        >
          <ArrowLeftIcon className="h-4 w-4" /> 返回任务详情
        </button>

        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div>
            <p className="text-sm text-foreground-muted">
              {task?.patientName ?? '患者'} · {task?.bedNo ?? '床位未知'} ·{' '}
              {task?.taskNo ?? taskId}
            </p>
            <h1 className="mt-1 font-serif text-3xl font-medium">
              干预<span className="italic text-primary">计划</span>
            </h1>
            <p className="mt-2 text-sm text-foreground-muted">
              按问题、目标、措施、责任人、转诊与复评日期维护干预措施，护士提交后由医生确认生效，修订全程留痕。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="info">
              {runtimeConfig.dataMode === 'api' ? 'API 已连接' : 'Mock 演示'}
            </Badge>
            <Badge variant={canWrite ? 'success' : 'warning'}>
              {canWrite ? '可编辑' : '只读'}
            </Badge>
            {canConfirmPermission && <Badge variant="primary">具备医生确认权限</Badge>}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-700"
          >
            {notice}
          </div>
        )}

        {dirty && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            当前草稿有未保存的修改，离开页面或切换计划前请先保存。
          </div>
        )}

        {pendingSwitchPlan && (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <p>
              切换到 {pendingSwitchPlan.planNo} 会丢弃当前未保存的修改，请选择处理方式。
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" loading={working} onClick={() => void saveThenSwitch()}>
                保存后切换
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => selectPlan(pendingSwitchPlan)}
              >
                放弃修改并切换
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPendingSwitchId(null)}>
                取消
              </Button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr]">
          <Card padding="lg">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>计划列表</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              {plans.length === 0 ? (
                <div className="rounded-xl bg-surface-secondary p-4 text-center text-sm text-foreground-muted">
                  <ClipboardDocumentListIcon className="mx-auto mb-2 h-8 w-8 text-primary" />
                  尚未建立干预计划
                  {canWrite && (
                    <p className="mt-2">评估完成后可新建草稿，逐条补充干预措施。</p>
                  )}
                </div>
              ) : (
                <ul className="space-y-2">
                  {plans.map((plan) => {
                    const active = plan.id === selectedId;
                    return (
                      <li key={plan.id}>
                        <button
                          onClick={() => requestSelect(plan)}
                          aria-current={active ? 'true' : undefined}
                          className={`w-full rounded-xl border p-3 text-left transition ${
                            active
                              ? 'border-primary/40 bg-primary-tint'
                              : 'border-border bg-surface hover:bg-surface-secondary'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium">{plan.planNo}</span>
                            <Badge variant={statusVariant(plan.status)}>
                              {interventionStatusLabel(plan.status)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-xs text-foreground-muted">
                            V{plan.version} · {plan.items.length} 条措施 · 更新于{' '}
                            {formatTime(plan.updatedAt)}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {selected ? (
            <Card padding="lg">
              <CardHeader>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>{selected.planNo}</CardTitle>
                    <p className="mt-1 text-xs text-foreground-muted">
                      版本 V{selected.version} · 创建 {formatTime(selected.createdAt)} · 更新{' '}
                      {formatTime(selected.updatedAt)}
                    </p>
                  </div>
                  <Badge variant={statusVariant(selected.status)}>
                    {interventionStatusLabel(selected.status)}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                {selected.status === 'confirmed' && (
                  <div className="mb-4 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
                    已由 {selected.confirmedBy ?? '医生'} 于 {formatTime(selected.confirmedAt)} 确认，
                    内容锁定不可修改。
                  </div>
                )}
                {selected.status === 'pending_confirm' && (
                  <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
                    已提交，等待医生确认。确认前护士不可修改；如需调整请联系医生退回。
                  </div>
                )}
                {selected.status === 'draft' && !canWrite && (
                  <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                    当前账号只有查看权限，草稿需由具备编辑权限的护士修改。
                  </div>
                )}

                <div className="space-y-4">
                  {draft.items.map((item, index) => {
                    const errors = itemErrors[index] ?? {};
                    return (
                      <div
                        key={`item-${index}`}
                        className="space-y-3 rounded-xl border border-border p-4"
                      >
                        <div className="flex items-center justify-between">
                          <p className={cardTitleClass}>措施 {index + 1}</p>
                          {editable && draft.items.length > 1 && (
                            <button
                              onClick={() => removeItem(index)}
                              aria-label={`删除第 ${index + 1} 条措施`}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                            >
                              <TrashIcon className="h-4 w-4" /> 删除
                            </button>
                          )}
                        </div>

                        <Field label="问题" required error={errors.problem}>
                          <textarea
                            rows={2}
                            value={item.problem}
                            disabled={!editable}
                            placeholder="如：夜间起床头晕，跌倒风险偏高"
                            onChange={(event) =>
                              updateItem(index, { problem: event.target.value })
                            }
                            className={inputClass}
                          />
                        </Field>

                        <Field label="目标" required error={errors.goal}>
                          <textarea
                            rows={2}
                            value={item.goal}
                            disabled={!editable}
                            placeholder="如：住院期间不发生跌倒"
                            onChange={(event) =>
                              updateItem(index, { goal: event.target.value })
                            }
                            className={inputClass}
                          />
                        </Field>

                        <Field label="措施" required error={errors.action}>
                          <textarea
                            rows={3}
                            value={item.action}
                            disabled={!editable}
                            placeholder="如：床头悬挂防跌倒标识，夜间如厕按铃呼叫陪护"
                            onChange={(event) =>
                              updateItem(index, { action: event.target.value })
                            }
                            className={inputClass}
                          />
                        </Field>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <Field label="责任人" required={Boolean(item.action.trim())}>
                            <input
                              value={item.ownerName}
                              disabled={!editable}
                              placeholder="如：李护士"
                              onChange={(event) =>
                                updateItem(index, { ownerName: event.target.value })
                              }
                              className={inputClass}
                            />
                          </Field>
                          <Field label="转诊">
                            <input
                              value={item.referral}
                              disabled={!editable}
                              placeholder="如：转诊神经内科评估"
                              onChange={(event) =>
                                updateItem(index, { referral: event.target.value })
                              }
                              className={inputClass}
                            />
                          </Field>
                          <Field label="复评日期" error={errors.reassessDate}>
                            <input
                              type="date"
                              value={item.reassessDate}
                              disabled={!editable}
                              onChange={(event) =>
                                updateItem(index, { reassessDate: event.target.value })
                              }
                              className={inputClass}
                            />
                          </Field>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {draft.items.length === 0 && (
                  <div className="rounded-xl bg-surface-secondary p-4 text-center text-sm text-foreground-muted">
                    还没有措施，{editable ? '点击下方「添加措施」开始填写' : '等待护士补充'}。
                  </div>
                )}

                {editable && (
                  <Button
                    variant="outline"
                    className="mt-4 w-full"
                    onClick={addItem}
                            >
                    <PlusIcon className="mr-2 h-4 w-4" /> 添加措施
                  </Button>
                )}

                {confirmable && (
                  <div className="mt-5 space-y-2 rounded-xl border border-primary/20 bg-primary-tint p-4">
                    <Field label="医生审核意见" required>
                      <textarea
                        rows={2}
                        value={confirmComment}
                        placeholder="如：同意执行，复评日期按 14 天后安排"
                        onChange={(event) => setConfirmComment(event.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <p className="text-xs text-foreground-muted">
                      确认后将记录你的身份与时间，计划转为已确认并锁定编辑。
                    </p>
                  </div>
                )}

                <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
                  {editable && (
                    <Button loading={working} onClick={() => void save()}>
                      保存草稿
                    </Button>
                  )}
                  {submittable && (
                    <Button
                      variant="outline"
                      loading={working}
                      onClick={() => void submit()}
                    >
                      提交医生确认
                    </Button>
                  )}
                  {confirmable && (
                    <Button loading={working} disabled={!confirmComment.trim()} onClick={() => void confirmPlan()}>
                      确认干预计划
                    </Button>
                  )}
                  {confirmable && <Button variant="outline" loading={working} disabled={!confirmComment.trim()}
                    onClick={() => void confirmPlan('return')}>退回计划</Button>}
                </div>

                {selected.revisions.length > 0 && (
                  <div className="mt-6 border-t border-border pt-4">
                    <p className={cardTitleClass}>修订记录</p>
                    <ul className="mt-2 space-y-2">
                      {[...selected.revisions]
                        .reverse()
                        .map((revision) => (
                          <li
                            key={`${revision.id}-${revision.version}`}
                            className="rounded-xl bg-surface-secondary p-3 text-xs text-foreground-muted"
                          >
                            <span className="font-medium text-foreground">
                              V{revision.version} {interventionRevisionLabel(revision.action)}
                            </span>
                            {' · '}
                            {revision.operator}
                            {revision.operatorRole === 'doctor' ? '（医生）' : ''}
                            {' · '}
                            {formatTime(revision.createdAt)}
                            {revision.comment && (
                              <span className="mt-1 block text-foreground">
                                意见：{revision.comment}
                              </span>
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
                评估完成后可为该患者建立干预计划，填写问题、目标、措施、责任人、转诊与复评日期。
              </p>
              {canWrite && <div className="mt-4 text-left">
                <Field label="首个干预问题" required>
                  <input className={inputClass} maxLength={2000} value={newProblem}
                    onChange={event => setNewProblem(event.target.value)} />
                </Field>
                <Button className="mt-5" loading={working} disabled={!newProblem.trim()} onClick={() => void createPlan()}>
                  <PlusIcon className="mr-2 h-4 w-4" /> 新建干预计划
                </Button>
              </div>}
            </Card>
          )}
        </div>
      </div>
    </NurseLayout>
  );
}
