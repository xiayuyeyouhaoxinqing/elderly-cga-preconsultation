import type { Metadata } from 'next';
import Link from 'next/link';
import HelpCenter from '@/components/help/HelpCenter';

export const metadata: Metadata = {
  title: '使用帮助',
  description: '患者端与医护端的登录、保存、续填与报告下载常见问题。',
};

export default function HelpPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-10">
      <nav aria-label="返回">
        <Link href="/" className="text-sm text-primary hover:underline">
          返回身份选择
        </Link>
      </nav>
      <h1 className="mt-3 text-3xl font-semibold">使用帮助</h1>
      <p className="mt-2 text-foreground-muted">
        登录、保存、续填与下载的常见问题。找不到答案时，可请现场工作人员协助。
      </p>
      <div className="mt-6">
        <HelpCenter />
      </div>
    </main>
  );
}
