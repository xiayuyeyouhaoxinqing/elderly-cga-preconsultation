'use client';

import { useParams } from 'next/navigation';
import ReportVersionWorkspace from '@/components/ReportVersionWorkspace';

export default function TaskReportVersionsPage() {
  const { id } = useParams<{ id: string }>();
  return <ReportVersionWorkspace taskId={id} />;
}
