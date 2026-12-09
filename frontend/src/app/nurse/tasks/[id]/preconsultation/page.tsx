'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import NurseLayout from '@/components/layout/NurseLayout';
import { PreconsultationForm } from '@/components/assessment/PreconsultationForm';
import { useUserStore } from '@/lib/stores/useUserStore';

export default function StaffPreconsultationPage() {
  const { id } = useParams<{ id: string }>();
  const authenticated = useUserStore((state) => state.isAuthenticated);
  return (
    <NurseLayout>
      <div className="mx-auto max-w-4xl space-y-5">
        <Link href={`/nurse/tasks/${id}`} className="inline-flex min-h-11 items-center text-primary underline">返回任务详情</Link>
        <h1 className="text-3xl font-semibold">预问诊信息核验</h1>
        {authenticated && <PreconsultationForm key={id} taskId={id} staff />}
      </div>
    </NurseLayout>
  );
}
