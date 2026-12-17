'use client';
import { useRouter } from 'next/navigation';
import { Direction } from 'radix-ui';
import { createContext, useCallback, useContext, useMemo, useState, useTransition, type ReactNode } from 'react';
import { intlLocale, LOCALE_COOKIE, localeDir, type Locale } from './config';
import { format, formatPlural, formatRelativeTime, type Params, type Plural } from './format';
import type { Messages } from './messages/en';

export interface I18n {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  /** The messages of the interface language. */
  t: Messages;
  /** Fills `{placeholders}`. */
  f: (template: string, params?: Params) => string;
  /** Picks the plural form for `count` (`{count}` is filled too). */
  p: (message: Plural, count: number, params?: Params) => string;
  /** "5 minutes ago" in the interface language. */
  ago: (date: string | Date) => string;
  /** A number with the locale's separators (Latin digits). */
  n: (value: number, options?: Intl.NumberFormatOptions) => string;
}

function makeI18n(locale: Locale, t: Messages): I18n {
  return {
    locale,
    dir: localeDir(locale),
    t,
    f: format,
    p: (message, count, params) => formatPlural(locale, message, count, params),
    ago: (date) => formatRelativeTime(locale, date, t.common.justNow),
    n: (value, options) => new Intl.NumberFormat(intlLocale(locale), options).format(value),
  };
}

const Ctx = createContext<{ i18n: I18n; setLocale: (locale: Locale) => Promise<void> } | null>(null);

/**
 * The interface language for non-React browser code (command modules that
 * write messages into stores). Components use `useI18n()`.
 */
let active: I18n | null = null;
export function i18n(): I18n {
  if (!active) throw new Error('i18n used before the provider rendered');
  return active;
}

function loadMessages(locale: Locale): Promise<Messages> {
  switch (locale) {
    case 'fr':
      return import('./messages/fr').then((m) => m.fr);
    case 'ar':
      return import('./messages/ar').then((m) => m.ar);
    default:
      return import('./messages/en').then((m) => m.en);
  }
}

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const [state, setState] = useState(() => makeI18n(locale, messages));
  // A server refresh can bring a different language (changed in another tab).
  const [fromServer, setFromServer] = useState(locale);
  if (locale !== fromServer) {
    setFromServer(locale);
    if (locale !== state.locale) setState(makeI18n(locale, messages));
  }
  if (typeof window !== 'undefined') active = state;

  const setLocale = useCallback(async (next: Locale) => {
    const t = await loadMessages(next);
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = next;
    document.documentElement.dir = localeDir(next);
    setState(makeI18n(next, t));
  }, []);

  const value = useMemo(() => ({ i18n: state, setLocale }), [state, setLocale]);
  return (
    <Ctx.Provider value={value}>
      <Direction.Provider dir={state.dir}>{children}</Direction.Provider>
    </Ctx.Provider>
  );
}

export function useI18n(): I18n {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useI18n outside I18nProvider');
  return ctx.i18n;
}

/** Switches the interface language; server-rendered text (page titles) follows on refresh. */
export function useSetLocale(): { setLocale: (locale: Locale) => void; pending: boolean } {
  const ctx = useContext(Ctx);
  const router = useRouter();
  const [pending, start] = useTransition();
  return {
    pending,
    setLocale: (locale) => {
      void ctx?.setLocale(locale).then(() => start(() => router.refresh()));
    },
  };
}
