'use client';
import { Tooltip as T } from 'radix-ui';
import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/client';

export const TooltipProvider = T.Provider;

const MIRROR = { left: 'right', right: 'left', top: 'top', bottom: 'bottom' } as const;

/** `side` is given for left-to-right layouts; it is mirrored in right-to-left ones. */
export function Tooltip({ content, shortcut, children, side = 'bottom' }: { content: ReactNode; shortcut?: string; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  const { dir } = useI18n();
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={dir === 'rtl' ? MIRROR[side] : side} sideOffset={6} className="z-50 flex items-center gap-2 rounded border border-border bg-panel-3 px-2 py-1 text-xs text-fg shadow-lg">
          {content}
          {shortcut ? <kbd className="rounded border border-border-strong bg-panel px-1 font-mono text-[10px] text-fg-muted" dir="ltr">{shortcut}</kbd> : null}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
