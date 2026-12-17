'use client';
import { FlipHorizontal2, RotateCw, Trash2, Waypoints, ExternalLink, Cpu, Library } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatEngineering, ReferenceSchema, NetNameSchema, type ComponentInstance, type Rotation } from '@circuitforge/core-model';
import { checkParameterValue, library, type ComponentDefinition, type ParameterDefinition } from '@circuitforge/component-library';
import { selectionCount, updateComponent, updateLabel, updateText } from '@circuitforge/schematic-engine';
import { produce } from 'immer';
import { toChar } from '@circuitforge/digital-simulator';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label, Select, Textarea } from '@/components/ui/input';
import { useI18n, type I18n } from '@/i18n/client';
import { componentDescription, componentModel, componentName, diagnosticText, modelSourceText, optionLabel, paramDescription, paramLabel } from '@/i18n/domain';
import { resultView, pointValue } from '../canvas/renderer';
import * as cmd from '../commands';
import { activeSheet, derived, editor, useEditor } from '../store';
import { FootprintBrowser } from '../../pcb/FootprintBrowser';
import { CommitField } from './Field';
import { openFirmware } from '../../firmware/commands';
import { SimulationSettings } from './SimulationSettings';

export function PropertiesPanel() {
  const { t } = useI18n();
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const count = selectionCount(selection);
  const sheet = activeSheet(doc);

  let body: React.ReactNode;
  if (count === 0) body = <SimulationSettings />;
  else if (count > 1) body = <MultiSelection count={count} />;
  else if (selection.components[0]) {
    const c = sheet.components.find((x) => x.id === selection.components[0]);
    body = c ? <ComponentProperties component={c} /> : null;
  } else if (selection.wires[0]) body = <WireProperties wireId={selection.wires[0]} />;
  else if (selection.labels[0]) body = <LabelProperties labelId={selection.labels[0]} />;
  else if (selection.texts[0]) body = <TextProperties textId={selection.texts[0]} />;
  else if (selection.probes[0]) body = <ProbeProperties probeId={selection.probes[0]} />;
  else if (selection.junctions[0])
    body = (
      <Section title={t.editor.properties.junction}>
        <p className="text-xs text-fg-muted">{t.editor.properties.junctionBody}</p>
      </Section>
    );

  return <div className="scroll-thin h-full overflow-y-auto">{body}</div>;
}

export function Section({ title, children, aside }: { title: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-b border-border px-3 py-3">
      <div className="mb-2.5 flex items-center justify-between">
        <h3 className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{title}</h3>
        {aside}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function MultiSelection({ count }: { count: number }) {
  const { t, p } = useI18n();
  const m = t.editor.properties;
  const readOnly = useEditor((s) => s.readOnly);
  return (
    <Section title={m.selection}>
      <p className="text-xs text-fg-muted">{p(m.itemsSelected, count)}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" disabled={readOnly} onClick={() => cmd.rotateSelected(90)}>
          <RotateCw /> {m.rotate}
        </Button>
        <Button size="sm" disabled={readOnly} onClick={cmd.mirrorSelected}>
          <FlipHorizontal2 /> {m.mirror}
        </Button>
        <Button size="sm" variant="ghost" disabled={readOnly} onClick={cmd.deleteSelected}>
          <Trash2 /> {m.delete}
        </Button>
      </div>
    </Section>
  );
}

/** A parameter value's error in the interface language (the library's checkParameterValue, rendered like a diagnostic). */
function parameterError(i: I18n, def: ComponentDefinition, param: ParameterDefinition, value: string): string | null {
  const issue = checkParameterValue(param, value);
  if (!issue) return null;
  return diagnosticText(i, { code: 'PARAMETER_VALUE', message: issue.message, params: { ...issue.params, variant: issue.reason, componentType: def.id, paramKey: param.key } });
}

/** The reference's schema error: the schema's own (English) message in English, a translated one otherwise. */
function referenceError(i: I18n, value: string): string | null {
  const r = ReferenceSchema.safeParse(value);
  if (r.success) return null;
  const issue = r.error.issues[0];
  const m = i.t.editor.properties;
  if (i.locale === 'en') return issue?.message ?? m.invalidReference;
  if (issue?.code === 'too_small') return m.referenceRequired;
  if (issue?.code === 'too_big') return m.referenceTooLong;
  return issue ? m.referencePattern : m.invalidReference;
}

function ComponentProperties({ component: c }: { component: ComponentInstance }) {
  const i18n = useI18n();
  const { t, f } = i18n;
  const m = t.editor.properties;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const def = library.get(c.type);
  if (!def)
    return (
      <Section title={m.unknownPart}>
        <p className="text-xs text-danger">{f(m.unknownType, { type: c.type })}</p>
      </Section>
    );
  const conn = derived(doc).connectivity;
  const update = (patch: Parameters<typeof updateComponent>[3]) => editor.commit(updateComponent(useEditor.getState().doc, library, c.id, patch));
  const references = new Set(doc.schematic.sheets.flatMap((s) => s.components).filter((x) => x.id !== c.id).map((x) => x.reference.toUpperCase()));

  return (
    <>
      <Section
        title={componentName(i18n, def.id, def.name)}
        aside={
          def.simulation ? (
            <Badge tone="success">{m.spiceModel}</Badge>
          ) : def.digital ? (
            <Badge tone="accent">{m.logicModel}</Badge>
          ) : def.kind === 'device' ? (
            <Badge tone="warning">{m.noModel}</Badge>
          ) : (
            <Badge>{m.netSymbol}</Badge>
          )
        }
      >
        <p className="text-xs leading-relaxed text-fg-muted">{componentDescription(i18n, def.id, def.description)}</p>
        {def.kind === 'device' ? (
          <CommitField
            id="prop-reference"
            label={m.reference}
            focusKey="reference"
            mono
            value={c.reference}
            disabled={readOnly}
            validate={(v) => referenceError(i18n, v.trim()) ?? (references.has(v.trim().toUpperCase()) ? f(m.referenceUsed, { reference: v.trim() }) : null)}
            onCommit={(v) => update({ reference: v.trim() })}
          />
        ) : null}
        {def.parameters.map((p) =>
          p.kind === 'enum' ? (
            <div key={p.key} className="space-y-1">
              <Label htmlFor={`prop-${p.key}`}>{paramLabel(i18n, def.id, p.key, p.label)}</Label>
              <Select id={`prop-${p.key}`} value={c.properties[p.key] ?? p.default} disabled={readOnly} onChange={(e) => update({ properties: { [p.key]: e.target.value } })}>
                {p.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {optionLabel(i18n, def.id, p.key, o.value, o.label)}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <div key={p.key}>
              <CommitField
                id={`prop-${p.key}`}
                label={paramLabel(i18n, def.id, p.key, p.label)}
                focusKey={p.key}
                mono={p.kind === 'quantity'}
                value={c.properties[p.key] ?? p.default}
                suffix={p.unit}
                disabled={readOnly}
                validate={(v) => (p.key === 'net' ? (NetNameSchema.safeParse(v.trim()).success ? null : m.netNamePattern) : parameterError(i18n, def, p, v))}
                onCommit={(v) => update({ properties: { [p.key]: v.trim() } })}
              />
              {p.description ? <p className="mt-1 text-[11px] text-fg-subtle">{paramDescription(i18n, def.id, p.key, p.description)}</p> : null}
            </div>
          ),
        )}
        <div className="flex items-center gap-1.5">
          <div className="space-y-1">
            <Label htmlFor="prop-rotation">{m.rotation}</Label>
            <Select id="prop-rotation" className="w-24" dir="ltr" value={c.rotation} disabled={readOnly} onChange={(e) => update({ rotation: Number(e.target.value) as Rotation })}>
              {[0, 90, 180, 270].map((r) => (
                <option key={r} value={r}>
                  {r}°
                </option>
              ))}
            </Select>
          </div>
          <label className="mt-4 flex items-center gap-1.5 text-xs text-fg-muted">
            <input type="checkbox" checked={c.mirror} disabled={readOnly} onChange={(e) => update({ mirror: e.target.checked })} className="accent-[var(--accent)]" />
            {m.mirrored}
          </label>
        </div>
      </Section>
      {def.mcu ? (
        <Section title={m.firmware}>
          <p className="mb-2 text-xs text-fg-muted">{doc.firmware.some((fw) => fw.componentId === c.id) ? m.firmwareHas : m.firmwareNone}</p>
          <Button size="sm" variant="secondary" onClick={() => openFirmware(c.id)} data-testid="open-firmware">
            <Cpu /> {doc.firmware.some((fw) => fw.componentId === c.id) ? m.editFirmware : m.writeFirmware}
          </Button>
        </Section>
      ) : null}
      {def.mcu ? null : <Readout component={c} def={def} />}
      {def.digital ? <LogicReadout component={c} def={def} /> : null}
      <Section title={m.pins}>
        <table className="w-full text-xs">
          <tbody>
            {c.pins.map((pin) => {
              const net = conn.netById.get(conn.pinNet.get(pin.id) ?? '');
              const single = net && net.pins.length === 1 && net.wireIds.length === 0 && net.labelIds.length === 0;
              return (
                <tr key={pin.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1 pe-2 font-mono text-fg">{pin.number}</td>
                  <td className="py-1 pe-2 text-fg-muted">
                    <bdi>{pin.name}</bdi>
                  </td>
                  <td className="py-1 text-end">
                    {single ? (
                      <span className="text-warning">{m.unconnected}</span>
                    ) : (
                      <button type="button" className="font-mono text-fg hover:text-accent" dir="ltr" onClick={() => net && useEditor.setState({ highlightedNet: net.id })}>
                        {net?.name}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>
      {def.kind === 'device' ? (
        <Section title={m.model}>
          <dl className="space-y-1.5 text-xs">
            <div>
              <dt className="text-fg-subtle">{!def.simulation && def.digital ? m.logicSimulation : m.simulation}</dt>
              <dd className="text-fg-muted">
                {def.simulation
                  ? componentModel(i18n, def.id, 'simulationModel', def.simulation.description)
                  : def.digital
                    ? componentModel(i18n, def.id, 'logicModel', def.digital.description)
                    : def.category === 'imported'
                      ? m.notSimulatedImported
                      : m.notSimulated}
              </dd>
            </div>
            <div>
              <dt className="text-fg-subtle">{m.modelSource}</dt>
              <dd className="text-fg-muted">{modelSourceText(i18n, def.metadata.modelSource)}</dd>
            </div>
            {def.metadata.datasheetUrl ? (
              <div>
                <dt className="text-fg-subtle">{m.datasheet}</dt>
                <dd>
                  <a href={def.metadata.datasheetUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent hover:underline">
                    {m.open} <ExternalLink className="size-3" />
                  </a>
                </dd>
              </div>
            ) : null}
          </dl>
          {def.footprint ? <FootprintField c={c} def={def} readOnly={readOnly} onChange={(footprint) => update({ properties: { footprint } })} /> : null}
        </Section>
      ) : null}
    </>
  );
}

/**
 * A readout row label. The engine writes them in English ("I into 1",
 * "Power (absorbed)"); the other languages map those two phrasings and keep
 * anything else (V(…) is notation) as it is.
 */
function readoutLabel(i: I18n, label: string): string {
  if (i.locale === 'en') return label;
  const m = i.t.editor.properties;
  if (label === 'Power (absorbed)') return m.powerAbsorbed;
  const into = /^I into (.+)$/.exec(label);
  return into ? i.f(m.currentInto, { pin: into[1]! }) : label;
}

function Readout({ component, def }: { component: ComponentInstance; def: ComponentDefinition }) {
  const i18n = useI18n();
  const { t, f } = i18n;
  const m = t.editor.properties;
  const sim = useEditor((s) => s.sim);
  const view = resultView(sim);
  if (def.kind !== 'device' || !def.simulation) return null;
  if (!view) {
    return (
      <Section title={m.measurements}>
        <p className="text-xs text-fg-subtle">{f(m.runToMeasure, { reference: component.reference })}</p>
      </Section>
    );
  }
  const pinNames = Object.fromEntries(def.pins.map((p) => [p.number, p.name]));
  const quantities = view.componentReadout(component.id, pinNames);
  const isSweep = !view.isOperatingPoint;
  const x = view.independent();
  const idx = sim.cursorIndex ?? (x ? x.values.length - 1 : 0);
  return (
    <Section
      title={m.measurements}
      aside={
        sim.stale ? (
          <Badge tone="warning">{m.stale}</Badge>
        ) : isSweep && x ? (
          <span className="font-mono text-[11px] text-fg-subtle" dir="ltr">
            @ {formatEngineering(x.values[idx] ?? 0, x.unit)}
          </span>
        ) : null
      }
    >
      {quantities.length === 0 ? (
        <p className="text-xs text-fg-subtle">{f(m.notSimulatedLast, { reference: component.reference })}</p>
      ) : (
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs" data-testid="component-readout">
          {quantities.map((q) => {
            const v = pointValue(q.values, sim);
            return (
              <div key={q.label} className="contents">
                <dt className="text-fg-muted">{readoutLabel(i18n, q.label)}</dt>
                <dd className="text-end font-mono text-fg">
                  <span dir="ltr">{v === null ? '—' : formatEngineering(v, q.unit)}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </Section>
  );
}

function LogicReadout({ component, def }: { component: ComponentInstance; def: ComponentDefinition }) {
  const { t } = useI18n();
  const m = t.editor.properties;
  const logic = useEditor((s) => s.logic);
  const doc = useEditor((s) => s.doc);
  const conn = derived(doc).connectivity;
  const show = logic.values && logic.build && !logic.stale && (logic.phase === 'done' || logic.phase === 'live');
  return (
    <Section title={m.logicLevels} aside={logic.stale ? <Badge tone="warning">{m.stale}</Badge> : logic.phase === 'live' ? <Badge tone="accent">{m.live}</Badge> : null}>
      {!show ? (
        <p className="text-xs text-fg-subtle">
          {def.interaction && logic.phase !== 'live' ? m.liveLogicHint : ''}
          {m.runLogicHint}
        </p>
      ) : (
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs" data-testid="logic-readout">
          {component.pins.map((pin) => {
            const index = logic.build!.netIndex[conn.pinNet.get(pin.id) ?? ''];
            const v = index === undefined ? null : logic.values![index]!;
            return (
              <div key={pin.id} className="contents">
                <dt className="text-fg-muted">{pin.name}</dt>
                <dd className={`text-end font-mono ${v === 1 ? 'text-success' : v === 2 ? 'text-danger' : v === 3 ? 'text-info' : 'text-fg'}`}>
                  {v === null ? '—' : toChar(v as 0 | 1 | 2 | 3)}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </Section>
  );
}

function WireProperties({ wireId }: { wireId: string }) {
  const { t } = useI18n();
  const m = t.editor.properties;
  const doc = useEditor((s) => s.doc);
  const conn = derived(doc).connectivity;
  const net = conn.netById.get(conn.wireNet.get(wireId) ?? '');
  const wire = activeSheet(doc).wires.find((w) => w.id === wireId);
  if (!wire) return null;
  return (
    <Section title={m.wire}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-fg-subtle">{m.net}</dt>
        <dd className="font-mono text-fg">
          <span dir="ltr">{net?.name ?? '—'}</span>
        </dd>
        <dt className="text-fg-subtle">{m.from}</dt>
        <dd className="font-mono text-fg-muted">
          <span dir="ltr">
            {wire.start.x}, {wire.start.y}
          </span>
        </dd>
        <dt className="text-fg-subtle">{m.to}</dt>
        <dd className="font-mono text-fg-muted">
          <span dir="ltr">
            {wire.end.x}, {wire.end.y}
          </span>
        </dd>
      </dl>
      {net ? (
        <>
          <div>
            <Label>{m.connectedPins}</Label>
            {net.pins.length > 0 ? (
              <p className="mt-1 font-mono text-xs text-fg-muted" dir="ltr">
                {net.pins.map((p) => `${p.reference}.${p.pinNumber}`).join(', ')}
              </p>
            ) : (
              <p className="mt-1 font-mono text-xs text-fg-muted">{m.none}</p>
            )}
          </div>
          <Button size="sm" onClick={() => useEditor.setState({ highlightedNet: net.id })}>
            <Waypoints /> {m.highlightNet}
          </Button>
        </>
      ) : null}
    </Section>
  );
}

function LabelProperties({ labelId }: { labelId: string }) {
  const { t } = useI18n();
  const m = t.editor.properties;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const label = activeSheet(doc).labels.find((l) => l.id === labelId);
  if (!label) return null;
  return (
    <Section title={m.netLabel}>
      <CommitField
        id="prop-label"
        label={m.netName}
        focusKey="label"
        mono
        value={label.name}
        disabled={readOnly}
        validate={(v) => (NetNameSchema.safeParse(v.trim()).success ? null : m.netNameRule)}
        onCommit={(v) => editor.commit(updateLabel(useEditor.getState().doc, labelId, { name: v.trim() }))}
      />
      <div className="space-y-1">
        <Label htmlFor="prop-scope">{m.scope}</Label>
        <Select id="prop-scope" value={label.scope} disabled={readOnly} onChange={(e) => editor.commit(updateLabel(useEditor.getState().doc, labelId, { scope: e.target.value as 'local' | 'global' }))}>
          <option value="local">{m.scopeLocal}</option>
          <option value="global">{m.scopeGlobal}</option>
        </Select>
      </div>
      <p className="text-[11px] text-fg-subtle">{m.labelHelp}</p>
    </Section>
  );
}

function TextProperties({ textId }: { textId: string }) {
  const { t } = useI18n();
  const m = t.editor.properties;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const focus = useEditor((s) => s.focusProperty);
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = activeSheet(doc).texts.find((t) => t.id === textId);
  useEffect(() => {
    if (focus?.key === 'text') ref.current?.select();
  }, [focus]);
  if (!text) return null;
  return (
    <Section title={m.textNote}>
      <div className="space-y-1">
        <Label htmlFor="prop-text">{m.text}</Label>
        <Textarea
          key={text.id}
          ref={ref}
          id="prop-text"
          defaultValue={text.text}
          maxLength={2000}
          rows={4}
          dir="auto"
          disabled={readOnly}
          onBlur={(e) => e.target.value !== text.text && editor.commit(updateText(useEditor.getState().doc, textId, { text: e.target.value }))}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="prop-font">{m.size}</Label>
        <Select id="prop-font" value={text.fontSize} disabled={readOnly} onChange={(e) => editor.commit(updateText(useEditor.getState().doc, textId, { fontSize: Number(e.target.value) }))}>
          {[8, 10, 12, 14, 18, 24, 32].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </div>
    </Section>
  );
}

/** Probe binding errors are a fixed pair of English engine messages; mapped for the other languages. */
function probeError(i: I18n, error: string): string {
  if (i.locale === 'en') return error;
  const m = i.t.editor;
  if (error === 'Probe is not on a simulated net') return m.properties.probeNotOnNet;
  if (error === 'Current probes must be placed on a component pin') return m.canvas.currentProbeNeedsPin;
  return error;
}

function ProbeProperties({ probeId }: { probeId: string }) {
  const i18n = useI18n();
  const { t, f } = i18n;
  const m = t.editor.properties;
  const doc = useEditor((s) => s.doc);
  const sim = useEditor((s) => s.sim);
  const readOnly = useEditor((s) => s.readOnly);
  const probe = activeSheet(doc).probes.find((p) => p.id === probeId);
  if (!probe) return null;
  const binding = sim.bindings?.probes.find((b) => b.probeId === probeId);
  const view = resultView(sim);
  const values = view && binding ? view.probeValues(binding) : null;
  const v = pointValue(values, sim);
  const conn = derived(doc).connectivity;
  const netId = conn.netAt(activeSheet(doc).id, probe.position);
  const pinOwner = activeSheet(doc).components.find((c) => c.pins.some((p) => p.position.x === probe.position.x && p.position.y === probe.position.y));
  return (
    <Section title={probe.kind === 'voltage' ? m.voltageProbe : m.currentProbe}>
      <CommitField
        id="prop-probe-name"
        label={m.name}
        value={probe.name}
        disabled={readOnly}
        validate={(n) => (n.trim().length === 0 || n.length > 32 ? m.nameRule : null)}
        onCommit={(n) =>
          editor.commit(
            produce(useEditor.getState().doc, (d) => {
              for (const s of d.schematic.sheets) for (const p of s.probes) if (p.id === probeId) p.name = n.trim();
            }),
          )
        }
      />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-fg-subtle">{m.measures}</dt>
        <dd className="text-fg-muted">
          {probe.kind === 'voltage'
            ? f(m.voltageVsGround, { net: conn.netById.get(netId ?? '')?.name ?? '—' })
            : pinOwner
              ? f(m.probeCurrentInto, { reference: pinOwner.reference })
              : m.notOnPin}
        </dd>
        <dt className="text-fg-subtle">{m.value}</dt>
        <dd className="font-mono text-fg" data-testid="probe-value">
          {binding?.error ? <span className="text-warning">{probeError(i18n, binding.error)}</span> : <span dir="ltr">{v === null ? '—' : formatEngineering(v, binding?.unit ?? '')}</span>}
        </dd>
      </dl>
    </Section>
  );
}

/** The part's footprint: its own choices, or one from the KiCad library (browsed in a dialog). */
function FootprintField({ c, def, readOnly, onChange }: { c: ComponentInstance; def: ComponentDefinition; readOnly: boolean; onChange: (footprint: string) => void }) {
  const { t } = useI18n();
  const m = t.editor.properties;
  const [browsing, setBrowsing] = useState(false);
  const f = def.footprint!;
  const value = c.properties.footprint ?? (f.optional ? '' : f.default);
  const own = [f.default, ...f.alternatives].filter(Boolean);
  return (
    <div className="space-y-1">
      <Label htmlFor="prop-footprint">{m.footprint}</Label>
      <Select id="prop-footprint" dir="ltr" value={value} disabled={readOnly} onChange={(e) => onChange(e.target.value)}>
        {/* An imported part has no simulation: without a footprint it just waits for one. */}
        {f.optional ? <option value="">{def.category === 'imported' ? m.noFootprintYet : m.notOnBoard}</option> : null}
        {own.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
        {value && !own.includes(value) ? <option value={value}>{value}</option> : null}
      </Select>
      {!readOnly ? (
        <Button size="sm" variant="ghost" className="-ms-2 h-6 px-2 text-[11px]" onClick={() => setBrowsing(true)} data-testid="browse-footprints">
          <Library /> {t.editor.footprintBrowser.browse}
        </Button>
      ) : null}
      {browsing ? <FootprintBrowser def={def} open={browsing} onOpenChange={setBrowsing} onPick={onChange} /> : null}
    </div>
  );
}

