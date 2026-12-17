import { intlLocale, type Locale } from './config';

/** A message with plural forms, chosen by Intl.PluralRules (Arabic uses all six). */
export interface Plural {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export type Params = Record<string, string | number>;

/** Replaces `{name}` placeholders. Unknown placeholders are left as they are. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (all, key: string) => (key in params ? String(params[key]) : all));
}

const rules = new Map<Locale, Intl.PluralRules>();

/** The plural form for `count`; `{count}` is available as a placeholder. */
export function formatPlural(locale: Locale, message: Plural, count: number, params?: Params): string {
  let pr = rules.get(locale);
  if (!pr) rules.set(locale, (pr = new Intl.PluralRules(intlLocale(locale))));
  const form = pr.select(count) as keyof Plural;
  return format(message[form] ?? message.other, { count, ...params });
}

/** "just now", "5 minutes ago", … in the interface language; older dates as a date. */
export function formatRelativeTime(locale: Locale, date: string | Date, justNow: string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const s = Math.round((d.getTime() - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' });
  if (Math.abs(s) < 45) return justNow;
  if (Math.abs(s) < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (Math.abs(s) < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day');
  return d.toLocaleDateString(intlLocale(locale));
}
