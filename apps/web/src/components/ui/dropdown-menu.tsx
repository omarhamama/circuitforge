'use client';
import { DropdownMenu as M } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;

export function DropdownMenuContent({ className, align = 'start', sideOffset = 4, ...props }: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={sideOffset}
        className={cn('z-50 min-w-48 rounded-md border border-border bg-panel p-1 text-[13px] shadow-xl shadow-black/30', className)}
        {...props}
      />
    </M.Portal>
  );
}

export function DropdownMenuItem({ className, shortcut, children, ...props }: ComponentProps<typeof M.Item> & { shortcut?: string; children: ReactNode }) {
  return (
    <M.Item
      className={cn(
        'flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-fg outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-panel-3 [&_svg]:size-4 [&_svg]:text-fg-muted',
        className,
      )}
      {...props}
    >
      {children}
      {shortcut ? <span className="ms-auto ps-4 font-mono text-[11px] text-fg-subtle" dir="ltr">{shortcut}</span> : null}
    </M.Item>
  );
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof M.Label>) {
  return <M.Label className={cn('px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-fg-subtle', className)} {...props} />;
}

export function DropdownMenuSeparator() {
  return <M.Separator className="my-1 h-px bg-border" />;
}
