'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import NurseLayout from '@/components/layout/NurseLayout';
import { ReportContent } from '@/components/ReportContent';
import { Button } from '@/components/shared/Button';
import { careRepository } from '@/lib/repositories';
import type { AssessmentReport } from '@/lib/types';
import {
  ArrowLeftIcon,
  PrinterIcon,
} from '@heroicons/react/24/outline';

export default function NurseAssessmentReportPage() {
  const { id: taskId } = useParams<{ id: string }>();
  const [report, setReport] = useState<AssessmentReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void careRepository
      .getAssessmentReport(taskId, controller.signal)
      .then((data) => {
        setReport(data);
        setError('');
      })
      .catch((fetchError: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          fetchError instanceof Error ? fetchError.message : '评估报告加载失败'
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
        <div className="assessment-report mx-auto max-w-4xl">
          <p className="text-foreground-muted">正在生成评估报告…</p>
        </div>
      </NurseLayout>
    );
  }

  if (error || !report) {
    return (
      <NurseLayout>
        <div className="assessment-report mx-auto max-w-4xl">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error || '评估报告不可用'}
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

  return (
    <NurseLayout>
      <div className="assessment-report mx-auto max-w-4xl">
        <div className="report-no-print mb-4 flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/nurse/tasks/${taskId}`}
            className="inline-flex items-center gap-2 text-sm text-foreground-muted"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            返回任务详情
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/nurse/tasks/${taskId}/review`}
              className="text-sm text-primary"
            >
              进入评估复核
            </Link>
            <Link href={`/nurse/tasks/${taskId}/report/versions`} className="min-h-11 rounded-xl border border-primary px-3 py-3 text-sm text-primary">
              报告版本与送审
            </Link>
            <Button onClick={() => window.print()}>
              <PrinterIcon className="mr-2 h-5 w-5" />
              打印 / 另存为 PDF
            </Button>
          </div>
        </div>

        <ReportContent key={report.taskId} report={report} />
      </div>
    </NurseLayout>
  );
}
