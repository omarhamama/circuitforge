'use client';
import { Check, Languages } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { useI18n, useSetLocale } from './client';
import { LOCALE_NAMES, LOCALES, type Locale } from './config';

/** Language choices inside a dropdown menu (account and editor settings menus). */
export function LanguageMenuItems() {
  const { locale, t } = useI18n();
  const { setLocale } = useSetLocale();
  return (
    <>
      <DropdownMenuLabel>{t.common.language}</DropdownMenuLabel>
      {LOCALES.map((l) => (
        <DropdownMenuItem key={l} lang={l} onSelect={() => setLocale(l)} data-testid={`locale-${l}`}>
          {l === locale ? <Check /> : <span className="size-4" />}
          {LOCALE_NAMES[l]}
        </DropdownMenuItem>
      ))}
    </>
  );
}

/** Compact language select for signed-out pages. */
export function LanguageSelect() {
  const { locale, t } = useI18n();
  const { setLocale } = useSetLocale();
  return (
    <label className="inline-flex items-center gap-1.5 text-[13px] text-fg-muted">
      <Languages className="size-4" aria-hidden />
      <span className="sr-only">{t.common.language}</span>
      <select
        className="rounded border border-border bg-panel px-1.5 py-1 text-[13px] text-fg outline-none focus:border-accent"
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        data-testid="locale-select"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {LOCALE_NAMES[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
