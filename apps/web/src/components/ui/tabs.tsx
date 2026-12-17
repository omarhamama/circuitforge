'use client';
import { Tabs as T } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Tabs = T.Root;
export const TabsContent = T.Content;

export function TabsList({ className, ...props }: ComponentProps<typeof T.List>) {
  return <T.List className={cn('flex items-center gap-0.5', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-fg-muted transition-colors hover:text-fg data-[state=active]:bg-panel-3 data-[state=active]:text-fg disabled:opacity-40 [&_svg]:size-3.5',
        className,
      )}
      {...props}
    />
  );
}
