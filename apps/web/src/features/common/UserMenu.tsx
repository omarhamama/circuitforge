'use client';
import { LogOut, Moon, Sun } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n/client';
import { LanguageMenuItems } from '@/i18n/LanguagePicker';
import { api } from '@/lib/api';
import { setTheme, useTheme } from '@/lib/theme';

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
}

export function UserMenu({ user }: { user: CurrentUser }) {
  const router = useRouter();
  const theme = useTheme();
  const { t } = useI18n();
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="grid size-7 place-items-center rounded-full bg-panel-3 text-[11px] font-semibold text-fg-muted ring-1 ring-border hover:text-fg"
        aria-label={t.common.accountMenu}
      >
        {initials || '?'}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="normal-case tracking-normal">
          <div className="text-[13px] font-medium text-fg">{user.name}</div>
          <div className="text-xs text-fg-subtle">{user.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
          {theme === 'dark' ? t.common.lightTheme : t.common.darkTheme}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <LanguageMenuItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await api('/auth/logout', { method: 'POST', body: {} });
            router.replace('/login');
            router.refresh();
          }}
        >
          <LogOut />
          {t.common.signOut}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
