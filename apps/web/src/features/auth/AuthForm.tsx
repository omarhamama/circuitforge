'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Spinner } from '@/components/ui/badge';
import { useI18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import { LanguageSelect } from '@/i18n/LanguagePicker';
import { api, ClientApiError } from '@/lib/api';

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const i18n = useI18n();
  const { t } = i18n;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Field errors from the server's validation, in the interface language. */
  function authErrorText(err: unknown): string {
    if (err instanceof ClientApiError && err.code === 'VALIDATION_ERROR' && Array.isArray(err.details)) {
      const details = err.details as { path?: string; message: string }[];
      if (i18n.locale === 'en') return details.map((d) => d.message).join('. ');
      const byField: Record<string, string> = { email: t.auth.invalidEmail, password: t.auth.passwordTooShort, name: t.auth.nameRequired };
      return [...new Set(details.map((d) => byField[(d.path ?? '').split('.')[0]!] ?? t.errors.VALIDATION_ERROR))].join('. ');
    }
    if (err instanceof ClientApiError && err.code === 'CONFLICT' && mode === 'register') return i18n.locale === 'en' ? err.message : t.auth.emailTaken;
    return errorText(i18n, err);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, {
        body: {
          email: String(form.get('email') ?? ''),
          password: String(form.get('password') ?? ''),
          ...(mode === 'register' ? { name: String(form.get('name') ?? '') } : {}),
        },
      });
      router.replace('/dashboard');
      router.refresh();
    } catch (err) {
      setError(authErrorText(err));
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-full place-items-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <div className="rounded-lg border border-border bg-panel p-6 shadow-xl shadow-black/20">
          <h1 className="text-lg font-semibold">{mode === 'login' ? t.auth.signInTitle : t.auth.registerTitle}</h1>
          <p className="mt-1 text-[13px] text-fg-muted">
            {mode === 'login' ? t.auth.signInSubtitle : t.auth.registerSubtitle}
          </p>
          <form className="mt-5 space-y-4" onSubmit={onSubmit}>
            {mode === 'register' ? (
              <div className="space-y-1.5">
                <Label htmlFor="name">{t.auth.name}</Label>
                <Input id="name" name="name" autoComplete="name" required maxLength={80} />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="email">{t.auth.email}</Label>
              <Input id="email" name="email" type="email" autoComplete="email" required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">{t.auth.password}</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={mode === 'register' ? 10 : undefined}
              />
              {mode === 'register' ? <p className="text-xs text-fg-subtle">{t.auth.passwordHint}</p> : null}
            </div>
            {error ? (
              <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">
                {error}
              </p>
            ) : null}
            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
              {busy ? <Spinner /> : null}
              {mode === 'login' ? t.auth.signIn : t.auth.createAccount}
            </Button>
          </form>
        </div>
        <p className="mt-5 text-center text-[13px] text-fg-muted">
          {mode === 'login' ? (
            <>
              {t.auth.newHere}{' '}
              <Link href="/register" className="font-medium text-accent hover:underline">
                {t.auth.createAnAccount}
              </Link>
            </>
          ) : (
            <>
              {t.auth.haveAccount}{' '}
              <Link href="/login" className="font-medium text-accent hover:underline">
                {t.auth.signIn}
              </Link>
            </>
          )}
        </p>
        <div className="mt-4 flex justify-center">
          <LanguageSelect />
        </div>
      </div>
    </main>
  );
}
