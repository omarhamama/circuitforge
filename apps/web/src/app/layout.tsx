import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Noto_Sans_Arabic } from 'next/font/google';
import type { ReactNode } from 'react';
import { localeDir } from '@/i18n/config';
import { getServerI18n } from '@/i18n/server';
import { THEME_BOOTSTRAP } from '@/lib/theme';
import { Providers } from './providers';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const arabic = Noto_Sans_Arabic({ subsets: ['arabic'], variable: '--font-arabic', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerI18n();
  return {
    title: { default: 'CircuitForge', template: '%s · CircuitForge' },
    description: t.common.appTagline,
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale, t } = await getServerI18n();
  return (
    <html lang={locale} dir={localeDir(locale)} className={`dark ${inter.variable} ${arabic.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      {/* Browser extensions add attributes to <body> before hydration (e.g. location="localhost"); only its own attributes are exempt. */}
      <body suppressHydrationWarning>
        <Providers locale={locale} messages={t}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
