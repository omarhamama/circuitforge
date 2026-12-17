'use client';
import { FileStack, Plus, Trash2, Waypoints, Box } from 'lucide-react';
import { library } from '@circuitforge/component-library';
import { addSheet, emptySelection, naturalCompare, removeSheet, renameSheet } from '@circuitforge/schematic-engine';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n/client';
import { componentName } from '@/i18n/domain';
import { cn } from '@/lib/utils';
import { canvasController } from '../canvas/SchematicCanvas';
import { revealSelection } from '../commands';
import { activeSheet, derived, editor, useEditor } from '../store';

export function DesignTree() {
  const i18n = useI18n();
  const { f, p } = i18n;
  const m = i18n.t.editor.designTree;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const selection = useEditor((s) => s.selection);
  const highlighted = useEditor((s) => s.highlightedNet);
  const sheet = activeSheet(doc);
  const conn = derived(doc).connectivity;
  const components = [...sheet.components].sort((a, b) => naturalCompare(a.reference, b.reference));
  const nets = conn.nets.filter((n) => n.sheetIds.includes(sheet.id) && n.pins.length > 0).sort((a, b) => (a.isGround ? -1 : b.isGround ? 1 : naturalCompare(a.name, b.name)));

  return (
    <div className="scroll-thin h-full overflow-y-auto pb-4 text-xs">
      <Section title={m.sheets} icon={<FileStack />} action={!readOnly ? <Button variant="ghost" size="icon-sm" aria-label={m.addSheet} onClick={() => editor.commit(addSheet(doc).doc)}><Plus /></Button> : null}>
        {doc.schematic.sheets.map((s) => (
          <div key={s.id} className={cn('group flex items-center gap-1 rounded px-2 py-1', s.id === sheet.id ? 'bg-panel-3 text-fg' : 'text-fg-muted hover:bg-panel-2')}>
            <button
              type="button"
              className="flex-1 truncate text-start"
              onClick={() => editor.switchSheet(s.id)}
              onDoubleClick={() => {
                if (readOnly) return;
                const name = window.prompt(m.sheetName, s.name)?.trim();
                if (name) editor.commit(renameSheet(doc, s.id, name.slice(0, 64)));
              }}
            >
              <bdi>{s.name}</bdi>
            </button>
            {!readOnly && doc.schematic.sheets.length > 1 ? (
              <button type="button" className="opacity-0 group-hover:opacity-100" aria-label={f(m.deleteSheetLabel, { name: s.name })} onClick={() => window.confirm(f(m.deleteSheetConfirm, { name: s.name })) && editor.commit(removeSheet(doc, s.id))}>
                <Trash2 className="size-3.5 text-fg-subtle hover:text-danger" />
              </button>
            ) : null}
          </div>
        ))}
      </Section>
      <Section title={f(m.components, { count: components.length })} icon={<Box />}>
        {components.length === 0 ? <p className="px-2 py-1 text-fg-subtle">{m.noComponents}</p> : null}
        {components.map((c) => {
          const def = library.get(c.type);
          return (
            <button
              key={c.id}
              type="button"
              className={cn('flex w-full items-center gap-2 rounded px-2 py-1 text-start', selection.components.includes(c.id) ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-panel-2')}
              onClick={() => {
                editor.select({ ...emptySelection(), components: [c.id] });
                const ctl = canvasController();
                if (ctl) revealSelection(ctl.size);
              }}
            >
              <span className="w-10 shrink-0 font-mono text-fg">{c.reference}</span>
              {/* The value is engineering notation; parts without one show their (translated) name. */}
              {c.value ? (
                <span className="truncate" dir="ltr">
                  {c.value}
                </span>
              ) : (
                <span className="truncate">{def ? componentName(i18n, def.id, def.name) : undefined}</span>
              )}
            </button>
          );
        })}
      </Section>
      <Section title={f(m.nets, { count: nets.length })} icon={<Waypoints />}>
        {nets.map((n) => (
          <button
            key={n.id}
            type="button"
            className={cn('flex w-full items-center gap-2 rounded px-2 py-1 text-start', highlighted === n.id ? 'bg-warning-soft text-warning' : 'text-fg-muted hover:bg-panel-2')}
            onClick={() => useEditor.setState({ highlightedNet: highlighted === n.id ? null : n.id })}
            title={n.pins.map((p) => `${p.reference}.${p.pinNumber}`).join(', ')}
          >
            <span className={cn('truncate font-mono', n.isGround ? 'text-success' : 'text-fg')} dir="ltr">
              {n.name}
            </span>
            <span className="ms-auto shrink-0 text-fg-subtle">{p(m.pins, n.pins.length)}</span>
          </button>
        ))}
      </Section>
    </div>
  );
}

function Section({ title, icon, action, children }: { title: string; icon: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="px-2 pt-3">
      <div className="flex items-center gap-1.5 px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle [&_svg]:size-3.5">
        {icon}
        <span className="flex-1">{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}
