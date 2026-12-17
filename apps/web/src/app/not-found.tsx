import Link from 'next/link';
import { LogoMark } from '@/components/brand/logo';
import { getServerI18n } from '@/i18n/server';

export default async function NotFound() {
  const { t } = await getServerI18n();
  return (
    <main className="grid min-h-full place-items-center">
      <div className="text-center">
        <LogoMark className="mx-auto size-8" />
        <h1 className="mt-3 text-base font-semibold">{t.common.notFoundTitle}</h1>
        <p className="mt-1 text-[13px] text-fg-muted">{t.common.notFoundBody}</p>
        <Link href="/dashboard" className="mt-4 inline-block text-[13px] text-accent hover:underline">
          {t.common.backToProjects}
        </Link>
      </div>
    </main>
  );
}
