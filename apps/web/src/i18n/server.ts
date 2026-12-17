import 'server-only';
import { cookies, headers } from 'next/headers';
import { isLocale, LOCALE_COOKIE, negotiateLocale, type Locale } from './config';
import { ar } from './messages/ar';
import { en, type Messages } from './messages/en';
import { fr } from './messages/fr';

const ALL: Record<Locale, Messages> = { en, fr, ar };

/** The visitor's interface language: the saved choice, else the browser's preference. */
export async function getLocale(): Promise<Locale> {
  const saved = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(saved)) return saved;
  return negotiateLocale((await headers()).get('accept-language'));
}

export async function getServerI18n(): Promise<{ locale: Locale; t: Messages }> {
  const locale = await getLocale();
  return { locale, t: ALL[locale] };
}

export const messagesFor = (locale: Locale): Messages => ALL[locale];
