'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Copy, Download, FolderOpen, MoreHorizontal, Pencil, Plus, Search, Trash2, Upload, Cpu } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useRef, useState, type FormEvent } from 'react';
import { Logo } from '@/components/brand/logo';
import { Badge, Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UserMenu, type CurrentUser } from '@/features/common/UserMenu';
import { useI18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import { api, apiDownload } from '@/lib/api';
import { downloadBlob, safeFileName } from '@/lib/utils';
import { NewProjectDialog } from './NewProjectDialog';
import type { ProjectSummary } from './types';

/** Keeps user text (project names) in its own direction inside a right-to-left sentence. */
const isolate = (dir: 'ltr' | 'rtl', text: string) => (dir === 'rtl' ? `\u2068${text}\u2069` : text);

export function Dashboard({ user }: { user: CurrentUser }) {
  const i18n = useI18n();
  const { t, f, p: plural, ago, dir } = i18n;
  const d = t.dashboard;
  const router = useRouter();
  const qc = useQueryClient();
  const [view, setView] = useState<'active' | 'archived'>('active');
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const projects = useQuery({
    queryKey: ['projects', view, q],
    queryFn: () => api<{ total: number; projects: ProjectSummary[] }>(`/projects?archived=${view === 'archived'}&q=${encodeURIComponent(q)}`),
    placeholderData: keepPreviousData,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['projects'] });
  const fail = (err: unknown) => setNotice({ tone: 'danger', text: err instanceof Error ? errorText(i18n, err) : d.notices.requestFailed });

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/projects/${id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
    onError: fail,
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => api<{ project: ProjectSummary }>(`/projects/${id}/duplicate`, { method: 'POST', body: {} }),
    onSuccess: refresh,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/projects/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
      refresh();
    },
    onError: fail,
  });

  async function importFile(file: File) {
    setNotice(null);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error(d.notices.tooLarge);
      const document = JSON.parse(await file.text()) as unknown;
      const { project } = await api<{ project: ProjectSummary }>('/projects/import', { body: { document } });
      setNotice({ tone: 'success', text: f(d.notices.imported, { name: isolate(dir, project.name) }) });
      refresh();
    } catch (err) {
      fail(err instanceof SyntaxError ? new Error(d.notices.invalidJson) : err);
    }
  }

  async function exportProject(p: ProjectSummary) {
    try {
      const { blob } = await apiDownload(`/projects/${p.id}/export`, { format: 'json' });
      // Named here: the server's Content-Disposition name is ASCII-only, so it drops Arabic and accented letters.
      downloadBlob(blob, `${safeFileName(p.name)}.circuitforge.json`);
    } catch (err) {
      fail(err);
    }
  }

  const list = projects.data?.projects ?? [];

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-10 flex h-12 items-center gap-4 border-b border-border bg-panel/95 px-5 backdrop-blur">
        <Logo />
        <div className="relative ms-6 w-full max-w-sm">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={d.header.search} className="ps-8" aria-label={d.header.search} />
        </div>
        <div className="ms-auto flex items-center gap-2">
          <UserMenu user={user} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{d.title}</h1>
            <p className="mt-1 text-[13px] text-fg-muted">{d.subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
                e.target.value = '';
              }}
            />
            <Button onClick={() => fileInput.current?.click()}>
              <Upload />
              {d.import}
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus />
              {d.newProject}
            </Button>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between border-b border-border pb-2">
          <Tabs value={view} onValueChange={(v) => setView(v as 'active' | 'archived')}>
            <TabsList>
              <TabsTrigger value="active">{d.tabs.recent}</TabsTrigger>
              <TabsTrigger value="archived">{d.tabs.archived}</TabsTrigger>
            </TabsList>
          </Tabs>
          <span className="text-xs text-fg-subtle">{projects.data ? plural(d.projectCount, projects.data.total) : ''}</span>
        </div>

        {notice ? (
          <div className={`mt-4 rounded-md px-3 py-2 text-[13px] ${notice.tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}`} role="status">
            {notice.text}
          </div>
        ) : null}

        {projects.isLoading ? (
          <div className="grid place-items-center py-24 text-fg-muted">
            <Spinner />
          </div>
        ) : projects.isError ? (
          <p className="py-16 text-center text-danger">{errorText(i18n, projects.error)}</p>
        ) : list.length === 0 ? (
          <EmptyState archived={view === 'archived'} searching={q.length > 0} onCreate={() => setCreating(true)} />
        ) : (
          <ul className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4">
            {list.map((p) => (
              <li key={p.id} className="group overflow-hidden rounded-lg border border-border bg-panel transition-colors hover:border-border-strong">
                <Link href={`/projects/${p.id}`} className="block" data-testid="project-card">
                  <div className="grid aspect-[16/9] place-items-center border-b border-border bg-[radial-gradient(var(--panel-3)_1px,transparent_1px)] [background-size:12px_12px]">
                    {p.hasThumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/v1/projects/${p.id}/thumbnail?v=${encodeURIComponent(p.updatedAt)}`} alt="" className="max-h-full max-w-full p-3" />
                    ) : (
                      <Cpu className="size-7 text-fg-subtle" />
                    )}
                  </div>
                </Link>
                <div className="flex items-start gap-2 p-3">
                  <Link href={`/projects/${p.id}`} className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium" title={p.name}>
                      <bdi>{p.name}</bdi>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-fg-subtle">
                      <span>{f(d.card.edited, { time: ago(p.updatedAt) })}</span>
                      {p.access !== 'owner' ? <Badge>{d.card.access[p.access]}</Badge> : null}
                      {p.visibility === 'PUBLIC' ? <Badge tone="accent">{d.card.publicBadge}</Badge> : null}
                    </div>
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger className="rounded p-1 text-fg-subtle hover:bg-panel-3 hover:text-fg" aria-label={f(d.card.actionsFor, { name: p.name })}>
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => router.push(`/projects/${p.id}`)}>
                        <FolderOpen />
                        {d.menu.open}
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={p.access === 'viewer'} onSelect={() => setRenaming(p)}>
                        <Pencil />
                        {d.menu.rename}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => duplicate.mutate(p.id)}>
                        <Copy />
                        {d.menu.duplicate}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void exportProject(p)}>
                        <Download />
                        {d.menu.exportFile}
                      </DropdownMenuItem>
                      {p.access === 'owner' ? (
                        <>
                          <DropdownMenuItem onSelect={() => patch.mutate({ id: p.id, body: { archived: !p.archived } })}>
                            {p.archived ? <ArchiveRestore /> : <Archive />}
                            {p.archived ? d.menu.restore : d.menu.archive}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-danger [&_svg]:text-danger" onSelect={() => setDeleting(p)}>
                            <Trash2 />
                            {d.menu.delete}
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>

      <NewProjectDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(p) => {
          setCreating(false);
          router.push(`/projects/${p.id}`);
        }}
      />
      <RenameDialog
        project={renaming}
        onClose={() => setRenaming(null)}
        onSave={(name) => patch.mutate({ id: renaming!.id, body: { name } }, { onSuccess: () => setRenaming(null) })}
      />
      <Dialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent title={d.deleteDialog.title} description={f(d.deleteDialog.description, { name: isolate(dir, deleting?.name ?? '') })}>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t.common.cancel}
            </Button>
            <Button variant="danger" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
              {remove.isPending ? <Spinner /> : <Trash2 />}
              {d.deleteDialog.confirm}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RenameDialog({ project, onClose, onSave }: { project: ProjectSummary | null; onClose: () => void; onSave: (name: string) => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={project !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t.dashboard.renameDialog.title}>
        <form
          key={project?.id}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
            if (name) onSave(name);
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor="rename">{t.dashboard.renameDialog.name}</Label>
            <Input id="rename" name="name" defaultValue={project?.name} maxLength={120} autoFocus required dir="auto" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.common.save}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EmptyState({ archived, searching, onCreate }: { archived: boolean; searching: boolean; onCreate: () => void }) {
  const d = useI18n().t.dashboard;
  return (
    <div className="mt-5 grid place-items-center rounded-lg border border-dashed border-border-strong py-20 text-center">
      <Cpu className="size-8 text-fg-subtle" />
      <p className="mt-3 text-[13px] font-medium">{searching ? d.empty.noMatch : archived ? d.empty.noArchived : d.empty.none}</p>
      {!archived && !searching ? (
        <>
          <p className="mt-1 max-w-sm text-[13px] text-fg-muted">{d.empty.hint}</p>
          <Button variant="primary" className="mt-4" onClick={onCreate}>
            <Plus />
            {d.newProject}
          </Button>
        </>
      ) : null}
    </div>
  );
}
