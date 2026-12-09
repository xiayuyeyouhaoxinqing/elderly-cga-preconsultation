'use client';

import { useParams, useRouter } from 'next/navigation';
import PatientLayout from '@/components/layout/PatientLayout';
import { PreconsultationForm } from '@/components/assessment/PreconsultationForm';
import { useVerifiedPatientTasks } from '@/lib/patient/useVerifiedPatientTasks';

export default function PatientPreconsultationPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const router = useRouter();
  const { tasks, loading, loadError } = useVerifiedPatientTasks();
  const task = tasks.find((item) => item.id === taskId);
  return (
    <PatientLayout title="预问诊信息" showBack onBack={() => router.push(`/patient/tasks/${taskId}`)}>
      <div className="space-y-4 px-4 py-5">
        {loading ? <p role="status">正在核验任务…</p> : !task ? (
          <p role="alert">{loadError || '任务不存在或当前就诊已失效'}</p>
        ) : <PreconsultationForm key={task.id} taskId={task.id} assistanceScope={task.assistanceScope} />}
      </div>
    </PatientLayout>
  );
}
