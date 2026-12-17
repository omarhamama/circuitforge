'use client';
import { useQuery } from '@tanstack/react-query';
import { Check, FilePlus2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { Spinner } from '@/components/ui/badge';
import { useI18n } from '@/i18n/client';
import { errorText, exampleDescription, exampleExpected, exampleName } from '@/i18n/domain';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { ProjectSummary, TemplateSummary } from './types';

export function NewProjectDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (p: ProjectSummary) => void }) {
  const i18n = useI18n();
  const d = i18n.t.dashboard.newProjectDialog;
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api<{ templates: TemplateSummary[] }>('/templates'), enabled: open });
  const [template, setTemplate] = useState('blank');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Template texts in the interface language (the API sends English).
  const nameOf = (t: TemplateSummary) => exampleName(i18n, t.id, t.name);
  const descriptionOf = (t: TemplateSummary) => exampleDescription(i18n, t.id, t.description);
  const expectedOf = (t: TemplateSummary) => exampleExpected(i18n, t.id, t.expected);

  const pick = (t: TemplateSummary) => {
    setTemplate(t.id);
    if (!nameTouched) setName(t.id === 'blank' ? '' : nameOf(t));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { project } = await api<{ project: ProjectSummary }>('/projects', { body: { name: name.trim() || d.untitled, description, template } });
      onCreated(project);
    } catch (err) {
      setError(err instanceof Error ? errorText(i18n, err) : d.failed);
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.title} description={d.description} className="w-[min(94vw,640px)]">
        <form onSubmit={submit} className="space-y-4">
          <div className="scroll-thin -me-2 grid max-h-[min(52vh,440px)] grid-cols-2 gap-2 overflow-y-auto pe-2" data-testid="template-list">
            {(templates.data?.templates ?? [{ id: 'blank', name: 'Blank project', description: 'An empty schematic sheet.', expected: '' }]).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => pick(t)}
                className={cn(
                  'relative rounded-md border p-3 text-start transition-colors',
                  template === t.id ? 'border-accent bg-accent-soft/60' : 'border-border hover:border-border-strong hover:bg-panel-2',
                )}
              >
                {template === t.id ? <Check className="absolute end-2 top-2 size-4 text-accent" /> : null}
                <div className="pe-5 text-[13px] font-medium">{nameOf(t)}</div>
                <div className="mt-1 line-clamp-2 text-xs text-fg-muted">{descriptionOf(t)}</div>
                {t.expected ? <div className="mt-1.5 font-mono text-[11px] text-fg-subtle">{expectedOf(t)}</div> : null}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-name">{d.name}</Label>
            <Input
              id="project-name"
              value={name}
              placeholder={d.untitled}
              maxLength={120}
              // Typed names follow their own script; the empty field (placeholder) follows the page.
              dir={name ? 'auto' : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-description">{d.descriptionLabel}</Label>
            <Textarea id="project-description" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} rows={2} dir={description ? 'auto' : undefined} />
          </div>
          {error ? <p className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {i18n.t.common.cancel}
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? <Spinner /> : <FilePlus2 />}
              {d.create}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
