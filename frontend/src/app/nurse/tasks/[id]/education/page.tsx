'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { Badge } from '@/components/shared/Badge';
import { Button } from '@/components/shared/Button';
import { careRepository } from '@/lib/repositories';
import type {
  EducationUnderstandingBoard,
  EducationUnderstandingItem,
  EducationUnderstandingStatus,
} from '@/lib/types';
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  CheckCircleIcon,
  ClipboardDocumentCheckIcon,
  MegaphoneIcon,
} from '@heroicons/react/24/outline';

const understandingOptions: Array<{
  value: Exclude<EducationUnderstandingStatus, 'unconfirmed'>;
  label: string;
}> = [
  { value: 'understood', label: '已掌握' },
  { value: 'partial', label: '部分掌握' },
  { value: 'not_understood', label: '未掌握' },
];

function understandingVariant(status: EducationUnderstandingStatus) {
  if (status === 'understood') return 'success' as const;
  if (status === 'partial') return 'warning' as const;
  if (status === 'not_understood') return 'danger' as const;
  return 'default' as const;
}

function ratioText(ratio?: number) {
  return ratio === undefined ? '—' : `${(ratio * 100).toFixed(1)}%`;
}

function formatTime(value?: string) {
  return value ? new Date(value).toLocaleString('zh-CN') : '—';
}

function MaterialReviewCard({
  taskId,
  item,
  onSaved,
}: {
  taskId: string;
  item: EducationUnderstandingItem;
  onSaved: (board: EducationUnderstandingBoard) => void;
}) {
  const [understanding, setUnderstanding] = useState<
    Exclude<EducationUnderstandingStatus, 'unconfirmed'>
  >(
    item.understanding === 'unconfirmed' ? 'understood' : item.understanding
  );
  const [needRetell, setNeedRetell] = useState(item.needRetell);
  const [comment, setComment] = useState(item.nurseComment);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const submit = async () => {
    setSaving(true);
    setMessage('');
    try {
      const board = await careRepository.reviewEducationUnderstanding(taskId, item.materialId, {
        understanding,
        needRetell,
        comment: comment.trim(),
      });
      onSaved(board);
      setMessage('复核已保存');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '复核保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-foreground">{item.title}</p>
          <p className="mt-1 text-xs text-foreground-muted">
            {item.categoryLabel} · 第 {item.level} 级 · 播报于 {formatTime(item.deliveredAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={item.grade === 'medical' ? 'info' : 'default'} size="sm">
            {item.gradeLabel}
          </Badge>
          <Badge variant={item.teachbackRequired ? 'warning' : 'default'} size="sm">
            {item.teachbackRequired ? '需 Teach-back' : '无需反问'}
          </Badge>
          <Badge
            variant={item.patientAcknowledged ? 'success' : 'default'}
            size="sm"
          >
            {item.patientAcknowledged ? '患者已确认阅读' : '患者未确认阅读'}
          </Badge>
          <Badge variant={understandingVariant(item.understanding)} size="sm">
            {item.understandingLabel}
          </Badge>
          {item.needRetell ? (
            <Badge variant="danger" size="sm">
              需重讲
            </Badge>
          ) : null}
        </div>
      </div>

      {item.reviewedBy ? (
        <p className="mt-3 rounded-lg bg-surface-secondary px-3 py-2 text-xs text-foreground-muted">
          最近复核：{item.reviewedBy} · {formatTime(item.reviewedAt)}
          {item.nurseComment ? ` · 备注：${item.nurseComment}` : ''}
        </p>
      ) : null}

      <div className="mt-4 grid gap-3 md:grid-cols-[160px_1fr]">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-foreground-muted">掌握度结论</span>
          <select
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            value={understanding}
            onChange={(event) =>
              setUnderstanding(
                event.target.value as Exclude<EducationUnderstandingStatus, 'unconfirmed'>
              )
            }
          >
            {understandingOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-foreground-muted">
            护士复核备注（可留空）
          </span>
          <input
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            value={comment}
            maxLength={500}
            placeholder="记录患者复述情况，例如“能说出要提前告知过敏史”"
            onChange={(event) => setComment(event.target.value)}
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-sm text-foreground-muted">
          <input
            type="checkbox"
            checked={needRetell}
            onChange={(event) => setNeedRetell(event.target.checked)}
          />
          需要再次宣教（重讲）
        </label>
        <div className="flex items-center gap-3">
          {message ? (
            <span className="text-xs text-foreground-muted">{message}</span>
          ) : null}
          <Button size="sm" loading={saving} onClick={() => void submit()}>
            保存复核
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function NurseEducationUnderstandingPage() {
  const { id: taskId } = useParams<{ id: string }>();
  const [board, setBoard] = useState<EducationUnderstandingBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void careRepository
      .getEducationUnderstanding(taskId, controller.signal)
      .then((data) => {
        setBoard(data);
        setError('');
      })
      .catch((fetchError: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          fetchError instanceof Error ? fetchError.message : '宣教掌握度加载失败'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [taskId]);

  if (loading) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-5xl">
          <p className="text-foreground-muted">正在汇总宣教掌握度…</p>
        </div>
      </NurseLayout>
    );
  }

  if (error || !board) {
    return (
      <NurseLayout>
        <div className="mx-auto max-w-5xl">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error || '宣教掌握度不可用'}
          </div>
          <Link
            href={`/nurse/tasks/${taskId}`}
            className="mt-4 inline-flex items-center gap-2 text-sm text-primary"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            返回任务详情
          </Link>
        </div>
      </NurseLayout>
    );
  }

  const medical = board.items.filter((item) => item.grade === 'medical');
  const routine = board.items.filter((item) => item.grade === 'routine');

  return (
    <NurseLayout>
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/nurse/tasks/${taskId}`}
            className="inline-flex items-center gap-2 text-sm text-foreground-muted"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            返回任务详情
          </Link>
          <span className="text-xs text-foreground-muted">
            生成时间 {formatTime(board.generatedAt)}
          </span>
        </div>

        <header>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-foreground">
            <ClipboardDocumentCheckIcon className="h-6 w-6 text-primary" />
            分级宣教掌握度
          </h1>
          <p className="mt-1 text-sm text-foreground-muted">
            任务号 {board.taskNo} · 患者 {board.patientName || '—'} ·
            掌握度由责任护士复核确认，不等于患者自评
          </p>
        </header>

        <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            { label: '宣教材料', value: board.stat.totalCount },
            { label: '常规宣教', value: board.stat.routineCount },
            { label: '医学常识宣教', value: board.stat.medicalCount },
            { label: '患者已确认', value: board.stat.acknowledgedCount },
            { label: '已掌握率', value: ratioText(board.stat.understandingRatio) },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-2xl border border-border bg-surface p-4 shadow-sm"
            >
              <p className="text-xs text-foreground-muted">{card.label}</p>
              <p className="mt-1 text-xl font-semibold text-foreground">{card.value}</p>
            </div>
          ))}
        </section>

        {board.stat.needRetellCount > 0 ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <ArrowPathIcon className="mr-2 inline h-4 w-4" />
            有 {board.stat.needRetellCount} 条宣教材料标记为需要重讲，请在下次沟通中重新宣教。
          </div>
        ) : null}

        {board.items.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-6 text-sm text-foreground-muted">
            <MegaphoneIcon className="mr-2 inline h-5 w-5" />
            本任务还没有产生宣教记录。患者在对话中触发宣教后，这里会按分级展示。
          </div>
        ) : null}

        {medical.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-foreground">医学常识宣教</h2>
              <Badge variant="warning" size="sm">
                需 Teach-back 反问
              </Badge>
            </div>
            <p className="text-xs text-foreground-muted">
              宣讲后请让患者用自己的话复述关键提醒，再在下方面板记录掌握度。
            </p>
            {medical.map((item) => (
              <MaterialReviewCard
                key={item.materialId}
                taskId={taskId}
                item={item}
                onSaved={setBoard}
              />
            ))}
          </section>
        ) : null}

        {routine.length > 0 ? (
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
              常规宣教
              <CheckCircleIcon className="h-5 w-5 text-green-600" />
            </h2>
            {routine.map((item) => (
              <MaterialReviewCard
                key={item.materialId}
                taskId={taskId}
                item={item}
                onSaved={setBoard}
              />
            ))}
          </section>
        ) : null}
      </div>
    </NurseLayout>
  );
}
