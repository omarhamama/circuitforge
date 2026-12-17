'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, History, RotateCcw, Save } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { migrateDocument, NetNameSchema, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { syncComponentGeometry } from '@circuitforge/schematic-engine';
import { Badge, Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { useI18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import type { Messages } from '@/i18n/messages/en';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { saveNow } from './autosave';
import { addLabelAt } from './commands';
import { derived, editor, useEditor } from './store';

export function EditorDialogs() {
  return (
    <>
      <LabelDialog />
      <VersionsDialog />
      <ShareDialog />
      <ShortcutsDialog />
    </>
  );
}

function LabelDialog() {
  const { t } = useI18n();
  const m = t.dialogs.netLabel;
  const pending = useEditor((s) => s.labelDialog);
  const doc = useEditor((s) => s.doc);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setError(null);
    useEditor.setState({ labelDialog: null });
  };
  const suggestion = (() => {
    if (!pending) return 'NET1';
    const net = derived(doc).connectivity.netAt(pending.sheetId, pending.position);
    const name = net ? derived(doc).connectivity.netById.get(net)?.name : undefined;
    return name && !name.startsWith('N_') ? name : 'NET1';
  })();
  return (
    <Dialog open={pending !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent title={m.title} description={m.description}>
        <form
          key={pending ? `${pending.position.x},${pending.position.y}` : 'none'}
          className="space-y-4"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const name = String(form.get('name') ?? '').trim();
            if (!NetNameSchema.safeParse(name).success) {
              setError(m.invalidName);
              return;
            }
            if (pending) addLabelAt(name, pending.position, form.get('scope') === 'global' ? 'global' : 'local');
            close();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="label-name">{m.name}</Label>
            <Input id="label-name" name="name" defaultValue={suggestion} autoFocus className="font-mono" dir="ltr" maxLength={48} onFocus={(e) => e.target.select()} />
            {error ? <p className="text-xs text-danger">{error}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="label-scope">{m.scope}</Label>
            <Select id="label-scope" name="scope" defaultValue="local">
              <option value="local">{m.local}</option>
              <option value="global">{m.global}</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close}>
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {m.add}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface VersionRow {
  id: string;
  number: number;
  message: string;
  createdAt: string;
  documentRevision: number;
  createdBy: string | null;
}

function VersionsDialog() {
  const i18n = useI18n();
  const m = i18n.t.dialogs.revisions;
  const open = useEditor((s) => s.versionsOpen);
  const projectId = useEditor((s) => s.projectId);
  const readOnly = useEditor((s) => s.readOnly);
  const qc = useQueryClient();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const versions = useQuery({ queryKey: ['versions', projectId], queryFn: () => api<{ versions: VersionRow[] }>(`/projects/${projectId}/versions`), enabled: open });

  const create = async () => {
    setBusy('create');
    setError(null);
    try {
      await saveNow();
      if (useEditor.getState().save.status !== 'saved') throw new Error(m.saveFirst);
      await api(`/projects/${projectId}/versions`, { body: { message } });
      setMessage('');
      await qc.invalidateQueries({ queryKey: ['versions', projectId] });
    } catch (err) {
      setError(errorText(i18n, err));
    } finally {
      setBusy(null);
    }
  };

  const restore = async (v: VersionRow) => {
    setBusy(v.id);
    setError(null);
    try {
      const res = await api<{ document: ProjectDocument }>(`/projects/${projectId}/versions/${v.id}`);
      const doc = syncComponentGeometry(migrateDocument(res.document), library);
      editor.commit({ ...doc, meta: useEditor.getState().doc.meta });
      useEditor.setState({ versionsOpen: false });
    } catch (err) {
      setError(errorText(i18n, err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => useEditor.setState({ versionsOpen: o })}>
      <DialogContent title={m.title} description={m.description} className="w-[min(94vw,560px)]">
        {!readOnly ? (
          <div className="mb-4 flex gap-2">
            <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder={m.messagePlaceholder} maxLength={500} dir={message ? 'auto' : undefined} />
            <Button variant="primary" onClick={() => void create()} disabled={busy !== null}>
              {busy === 'create' ? <Spinner /> : <Save />}
              {m.save}
            </Button>
          </div>
        ) : null}
        {error ? <p className="mb-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p> : null}
        <div className="scroll-thin max-h-80 overflow-y-auto rounded-md border border-border">
          {versions.isLoading ? (
            <div className="grid place-items-center py-8">
              <Spinner />
            </div>
          ) : (versions.data?.versions.length ?? 0) === 0 ? (
            <p className="flex items-center gap-2 px-3 py-6 text-xs text-fg-muted">
              <History className="size-4" /> {m.empty}
            </p>
          ) : (
            <ul>
              {versions.data!.versions.map((v) => (
                <li key={v.id} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-0">
                  <Badge tone="accent">r{v.number}</Badge>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px]">{v.message ? <bdi>{v.message}</bdi> : <span className="text-fg-subtle">{m.untitled}</span>}</div>
                    <div className="text-[11px] text-fg-subtle">
                      {i18n.ago(v.createdAt)}
                      {v.createdBy ? (
                        <>
                          {' · '}
                          <bdi>{v.createdBy}</bdi>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {!readOnly ? (
                    <Button size="sm" variant="ghost" onClick={() => void restore(v)} disabled={busy !== null}>
                      {busy === v.id ? <Spinner /> : <RotateCcw />}
                      {m.restore}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShareDialog() {
  const m = useI18n().t.dialogs.share;
  const open = useEditor((s) => s.shareOpen);
  const projectId = useEditor((s) => s.projectId);
  const project = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api<{ project: { visibility: 'PRIVATE' | 'SHARED' | 'PUBLIC' } }>(`/projects/${projectId}`),
    enabled: open,
  });
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const visibility = project.data?.project.visibility ?? 'PRIVATE';
  const link = typeof window !== 'undefined' ? `${window.location.origin}/projects/${projectId}` : '';
  return (
    <Dialog open={open} onOpenChange={(o) => useEditor.setState({ shareOpen: o })}>
      <DialogContent title={m.title}>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="share-visibility">{m.access}</Label>
            <Select
              id="share-visibility"
              value={visibility === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE'}
              disabled={saving || project.isLoading}
              onChange={async (e) => {
                setSaving(true);
                await api(`/projects/${projectId}`, { method: 'PATCH', body: { visibility: e.target.value } }).catch(() => undefined);
                await project.refetch();
                setSaving(false);
              }}
            >
              <option value="PRIVATE">{m.private}</option>
              <option value="PUBLIC">{m.public}</option>
            </Select>
            <p className="text-[11px] text-fg-subtle">{m.collaborators}</p>
          </div>
          {visibility === 'PUBLIC' ? (
            <div className="flex gap-2">
              <Input readOnly value={link} className="font-mono text-xs" dir="ltr" />
              <Button
                onClick={() => {
                  navigator.clipboard.writeText(link).then(
                    () => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    },
                    () => setCopyFailed(true),
                  );
                }}
              >
                <Copy /> {copied ? m.copied : m.copy}
              </Button>
            </div>
          ) : null}
          {visibility === 'PUBLIC' && copyFailed ? <p className="text-[11px] text-warning">{m.copyFailed}</p> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Rows of the shortcuts dialog: [keys, action, chip contains words]. Chips with only key names stay left-to-right. */
const shortcuts = ({ keys, actions: a }: Messages['dialogs']['shortcuts']): [string, string, boolean?][] => [
  ['V / Esc', a.select],
  ['W', a.wire],
  ['L', a.netLabel],
  ['J', a.junction],
  ['T', a.text],
  ['P', a.voltageProbe],
  ['I', a.currentProbe],
  ['A', a.search],
  ['R', a.rotate],
  ['X', a.mirror],
  ['Del', a.delete],
  ['Ctrl Z / Ctrl ⇧ Z', a.undoRedo],
  ['Ctrl C / X / V', a.clipboard],
  ['Ctrl D', a.duplicate],
  ['Ctrl A', a.selectAll],
  ['F', a.fit],
  [keys.zoom, a.zoom, true],
  [keys.pan, a.pan, true],
  [keys.boxSelect, a.boxSelect, true],
  [keys.run, a.run, true],
];

function ShortcutsDialog() {
  const m = useI18n().t.dialogs.shortcuts;
  const open = useEditor((s) => s.shortcutsOpen);
  return (
    <Dialog open={open} onOpenChange={(o) => useEditor.setState({ shortcutsOpen: o })}>
      <DialogContent title={m.title} className="w-[min(94vw,520px)]">
        <dl className="scroll-thin grid max-h-[min(72vh,640px)] grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 overflow-y-auto text-xs">
          {shortcuts(m).map(([k, v, words]) => (
            <div key={k} className="contents">
              <dt className="max-w-60">
                <kbd
                  className={cn('rounded border border-border-strong bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-fg', words && 'inline-block')}
                  dir={words ? undefined : 'ltr'}
                >
                  {k}
                </kbd>
              </dt>
              <dd className="text-fg-muted">{v}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
