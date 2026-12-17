'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Locale } from '@/i18n/config';
import { I18nProvider } from '@/i18n/client';
import type { Messages } from '@/i18n/messages/en';

export function Providers({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } },
      }),
  );
  return (
    <I18nProvider locale={locale} messages={messages}>
      <QueryClientProvider client={client}>
        <TooltipProvider delayDuration={350}>{children}</TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}
