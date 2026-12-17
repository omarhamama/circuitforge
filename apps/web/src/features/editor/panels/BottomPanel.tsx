'use client';
import { AlertCircle, AlertTriangle, Info, Copy, Download, CheckCircle2, Activity, Binary, ListTree, Terminal, FileCode2, Table2, ShieldCheck, Hammer, Usb, Cpu } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatEngineering } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { emptySelection, naturalCompare, renderSpice, toCsv, type Diagnostic } from '@circuitforge/schematic-engine';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useI18n } from '@/i18n/client';
import { componentName, diagnosticText } from '@/i18n/domain';
import { cn, downloadBlob, safeFileName } from '@/lib/utils';
import { bindingPins } from '../bindings';
import { canvasController } from '../canvas/SchematicCanvas';
import { pointValue, resultView } from '../canvas/renderer';
import { revealSelection } from '../commands';
import { preflight, simErrorText } from '../simulation';
import { activeSheet, derived, editor, ercFor, useEditor, type BottomTab } from '../store';
import { LogicAnalyzer } from './LogicAnalyzer';
import { AskAboutProblem } from '../../assistant/AssistantPanel';
import { DrcPanel } from '../../pcb/PcbPanels';
import { BuildOutput, McuInspector, SerialMonitor } from '../../firmware/FirmwarePanels';
import { mcuParts } from '../../firmware/model';
import { fillNodes, Ltr, WaveformChart, type Series } from './WaveformChart';

export function BottomPanel() {
  const tab = useEditor((s) => s.bottomTab);
  const doc = useEditor((s) => s.doc);
  const sim = useEditor((s) => s.sim);
  const logic = useEditor((s) => s.logic);
  const erc = ercFor(doc);
  const problemCount =
    erc.filter((d) => d.severity === 'error').length +
    sim.diagnostics.filter((d) => d.severity === 'error').length +
    logic.diagnostics.filter((d) => d.severity === 'error').length +
    (sim.error ? 1 : 0) +
    (logic.error ? 1 : 0) +
    (logic.phase === 'live' && logic.analog?.status === 'failed' ? 1 : 0);
  const warnCount = erc.filter((d) => d.severity === 'warning').length;
  const hasMcu = useMemo(() => mcuParts(doc).length > 0, [doc]);
  const { t } = useI18n();
  const tabs = t.sim.tabs;

  return (
    <Tabs value={tab} onValueChange={(v) => useEditor.setState({ bottomTab: v as BottomTab })} className="flex h-full flex-col bg-panel">
      <div className="flex h-8 items-center border-b border-border px-2">
        {/* Longer labels (French) scroll sideways instead of wrapping inside the 32 px bar. */}
        <TabsList className="min-w-0 overflow-x-auto px-0.5 [scrollbar-width:none] [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          <TabsTrigger value="problems" data-testid="tab-problems">
            <ListTree />
            {tabs.problems}
            {problemCount > 0 ? <Badge tone="danger">{problemCount}</Badge> : warnCount > 0 ? <Badge tone="warning">{warnCount}</Badge> : null}
          </TabsTrigger>
          <TabsTrigger value="results" data-testid="tab-results">
            <Table2 />
            {tabs.results}
          </TabsTrigger>
          <TabsTrigger value="waveforms" data-testid="tab-waveforms">
            <Activity />
            {tabs.waveforms}
          </TabsTrigger>
          <TabsTrigger value="logic" data-testid="tab-logic">
            <Binary />
            {tabs.logic}
          </TabsTrigger>
          <TabsTrigger value="drc" data-testid="tab-drc">
            <ShieldCheck />
            {tabs.drc}
          </TabsTrigger>
          {hasMcu ? (
            <>
              <TabsTrigger value="build" data-testid="tab-build">
                <Hammer />
                {tabs.build}
              </TabsTrigger>
              <TabsTrigger value="serial" data-testid="tab-serial">
                <Usb />
                {tabs.serial}
              </TabsTrigger>
              <TabsTrigger value="mcu" data-testid="tab-mcu">
                <Cpu />
                {tabs.mcu}
              </TabsTrigger>
            </>
          ) : null}
          <TabsTrigger value="console">
            <Terminal />
            {tabs.console}
          </TabsTrigger>
          <TabsTrigger value="netlist">
            <FileCode2 />
            {tabs.netlist}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="problems" className="min-h-0 flex-1 overflow-auto scroll-thin">
        <Problems erc={erc} />
      </TabsContent>
      <TabsContent value="results" className="min-h-0 flex-1 overflow-auto scroll-thin">
        <Results />
      </TabsContent>
      <TabsContent value="waveforms" className="min-h-0 flex-1">
        <Waveforms />
      </TabsContent>
      <TabsContent value="logic" className="min-h-0 flex-1">
        <LogicAnalyzer />
      </TabsContent>
      <TabsContent value="build" className="min-h-0 flex-1">
        <BuildOutput />
      </TabsContent>
      <TabsContent value="serial" className="min-h-0 flex-1">
        <SerialMonitor />
      </TabsContent>
      <TabsContent value="mcu" className="min-h-0 flex-1">
        <McuInspector />
      </TabsContent>
      <TabsContent value="drc" className="min-h-0 flex-1 overflow-auto scroll-thin">
        <DrcPanel />
      </TabsContent>
      <TabsContent value="console" className="min-h-0 flex-1 overflow-auto scroll-thin">
        <Console />
      </TabsContent>
      <TabsContent value="netlist" className="min-h-0 flex-1 overflow-auto scroll-thin">
        <Netlist />
      </TabsContent>
    </Tabs>
  );
}

function SeverityIcon({ severity }: { severity: Diagnostic['severity'] }) {
  if (severity === 'error') return <AlertCircle className="size-3.5 shrink-0 text-danger" />;
  if (severity === 'warning') return <AlertTriangle className="size-3.5 shrink-0 text-warning" />;
  return <Info className="size-3.5 shrink-0 text-info" />;
}

function Problems({ erc }: { erc: Diagnostic[] }) {
  const sim = useEditor((s) => s.sim);
  const logic = useEditor((s) => s.logic);
  const i18n = useI18n();
  const t = i18n.t.sim.problems;
  const reveal = (d: Diagnostic) => {
    if (d.componentIds?.length) editor.select({ ...emptySelection(), components: d.componentIds });
    else if (d.wireIds?.length) editor.select({ ...emptySelection(), wires: d.wireIds });
    if (d.netId) useEditor.setState({ highlightedNet: d.netId });
    const ctl = canvasController();
    if (ctl && (d.componentIds?.length || d.wireIds?.length)) revealSelection(ctl.size);
  };
  const simDiagnostics = sim.diagnostics.filter((d) => !erc.some((e) => e.id === d.id));
  const logicDiagnostics = logic.diagnostics.filter((d) => !erc.some((e) => e.id === d.id) && !simDiagnostics.some((s) => s.id === d.id));
  const rows = [
    ...simDiagnostics.map((d) => ({ d, source: 'sim' as const })),
    ...logicDiagnostics.map((d) => ({ d, source: 'logic' as const })),
    ...erc.map((d) => ({ d, source: 'erc' as const })),
  ];
  return (
    <div className="text-xs" data-testid="problems">
      {logic.phase === 'live' && logic.analog?.status === 'failed' ? (
        <div className="flex items-start gap-2 border-b border-border bg-danger-soft/50 px-3 py-2" data-testid="live-analog-error">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-danger" />
          <div>
            <div className="font-medium text-danger">{t.liveAnalogFailed}</div>
            <div className="mt-0.5 text-fg-muted">{logic.analog.error}</div>
            {logic.analog.diagnostics.map((d) => (
              <div key={d.id} className="mt-0.5 text-fg-muted">
                · {diagnosticText(i18n, d)}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {sim.error ? (
        <div className="flex items-start gap-2 border-b border-border bg-danger-soft/50 px-3 py-2">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-danger" />
          <div className="min-w-0">
            <div className="font-medium text-danger">
              {sim.phase === 'timed_out' ? t.simTimedOut : sim.phase === 'cancelled' ? t.simCancelled : t.simFailed} · {sim.error.code}
            </div>
            <div className="mt-0.5 text-fg-muted">{simErrorText(i18n, sim.error)}</div>
            {sim.error.detail ? (
              <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-fg-subtle" dir="ltr">
                {sim.error.detail}
              </pre>
            ) : null}
            {sim.phase !== 'cancelled' ? <AskAboutProblem /> : null}
          </div>
        </div>
      ) : null}
      {logic.error ? (
        <div className="flex items-start gap-2 border-b border-border bg-danger-soft/50 px-3 py-2">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-danger" />
          <div>
            <div className="font-medium text-danger">{t.logicFailed}</div>
            <div className="mt-0.5 text-fg-muted">{logic.error}</div>
            <AskAboutProblem />
          </div>
        </div>
      ) : null}
      {rows.length === 0 && !sim.error && !logic.error ? (
        <div className="flex items-center gap-2 px-3 py-3 text-fg-muted">
          <CheckCircle2 className="size-3.5 text-success" /> {t.none}
        </div>
      ) : (
        <ul>
          {rows.map(({ d, source }) => (
            <li key={`${source}:${d.id}`}>
              <button type="button" onClick={() => reveal(d)} className="flex w-full items-start gap-2 border-b border-border/60 px-3 py-1.5 text-start hover:bg-panel-2">
                <SeverityIcon severity={d.severity} />
                <span className="flex-1 text-fg">{diagnosticText(i18n, d)}</span>
                <span className="font-mono text-[10px] text-fg-subtle">
                  <span className="rtl:font-sans">{t.sources[source]}</span> · {d.code}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EmptyResult() {
  const phase = useEditor((s) => s.sim.phase);
  const { t } = useI18n();
  return (
    <p className="px-3 py-3 text-xs text-fg-muted">{phase === 'running' || phase === 'queued' || phase === 'submitting' ? t.sim.results.inProgress : t.sim.results.empty}</p>
  );
}

function Results() {
  const sim = useEditor((s) => s.sim);
  const doc = useEditor((s) => s.doc);
  const i18n = useI18n();
  const { f, p } = i18n;
  const t = i18n.t.sim.results;
  const view = resultView(sim);
  if (!view || !sim.bindings) return <EmptyResult />;
  const conn = derived(doc).connectivity;
  const x = view.independent();
  const index = sim.cursorIndex ?? (x ? x.values.length - 1 : 0);
  const nodes = Object.entries(sim.bindings.nodeNets).sort(([, a], [, b]) => naturalCompare(a.name, b.name));
  const components = Object.values(sim.bindings.components).sort((a, b) => naturalCompare(a.reference, b.reference));
  // ngspice names its plots in English; the other languages name the analysis.
  const plotName = i18n.locale === 'en' ? view.payload.plotName : (t.analysisNames[view.payload.analysis] ?? view.payload.plotName);

  return (
    <div className="p-3 text-xs" data-testid="results">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-fg-muted">
        <span>
          {plotName} · {p(t.points, view.payload.pointCount)}
        </span>
        {x ? <span className="font-mono rtl:font-sans">{fillNodes(t.at, { value: <Ltr className="font-mono">{formatEngineering(x.values[index] ?? 0, x.unit)}</Ltr> })}</span> : null}
        {sim.stale ? <Badge tone="warning">{t.stale}</Badge> : null}
        {sim.restored && !sim.stale ? <Badge>{t.restored}</Badge> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <table className="w-full">
          <thead>
            <tr className="text-start text-[10px] uppercase tracking-wider text-fg-subtle rtl:tracking-normal">
              <th className="pb-1 text-start font-semibold">{t.net}</th>
              <th className="pb-1 text-end font-semibold">{t.voltage}</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map(([node, net]) => {
              const v = pointValue(view.nodeVoltage(node), sim);
              return (
                <tr key={node} className="border-t border-border/60">
                  <td className="py-1">
                    <button type="button" dir="ltr" className="font-mono text-fg hover:text-accent" onClick={() => conn.netById.has(net.netId) && useEditor.setState({ highlightedNet: net.netId })}>
                      {net.name}
                    </button>
                  </td>
                  <td className="py-1 text-end font-mono text-fg" data-testid={`net-voltage-${net.name}`}>
                    <Ltr>{v === null ? '—' : formatEngineering(v, 'V')}</Ltr>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <table className="w-full">
          <thead>
            <tr className="text-start text-[10px] uppercase tracking-wider text-fg-subtle rtl:tracking-normal">
              <th className="pb-1 text-start font-semibold">{t.part}</th>
              <th className="pb-1 text-end font-semibold">{t.voltage}</th>
              <th className="pb-1 text-end font-semibold">{t.current}</th>
              <th className="pb-1 text-end font-semibold">{t.power}</th>
            </tr>
          </thead>
          <tbody>
            {components.map((c) => {
              const inst = activeSheet(doc).components.find((x) => x.id === c.componentId) ?? doc.schematic.sheets.flatMap((s) => s.components).find((x) => x.id === c.componentId);
              const def = inst ? library.get(inst.type) : undefined;
              const pins = bindingPins(c, doc);
              const two = pins.length === 2;
              const va = two ? pointValue(view.pinVoltage(c.componentId, pins[0]!), sim) : null;
              const vb = two ? pointValue(view.pinVoltage(c.componentId, pins[1]!), sim) : null;
              const i = pointValue(view.pinCurrent(c.componentId, pins[0]!), sim);
              const pw = pointValue(view.power(c.componentId), sim);
              return (
                <tr key={c.componentId} className="border-t border-border/60" data-testid={`result-row-${c.reference}`}>
                  <td className="py-1">
                    <button
                      type="button"
                      dir="ltr"
                      className="font-mono text-fg hover:text-accent"
                      onClick={() => {
                        editor.select({ ...emptySelection(), components: [c.componentId] });
                        const ctl = canvasController();
                        if (ctl) revealSelection(ctl.size);
                      }}
                    >
                      {c.reference}
                    </button>
                    <span className="ms-2 text-fg-subtle">{inst && def ? componentName(i18n, inst.type, def.name) : def?.name}</span>
                  </td>
                  <td className="py-1 text-end font-mono text-fg">
                    <Ltr>{va !== null && vb !== null ? formatEngineering(va - vb, 'V') : '—'}</Ltr>
                  </td>
                  <td className="py-1 text-end font-mono text-fg" title={f(t.currentInto, { pin: pins[0] ?? '' })}>
                    <Ltr>{i === null ? '—' : formatEngineering(i, 'A')}</Ltr>
                  </td>
                  <td className="py-1 text-end font-mono text-fg">
                    <Ltr>{pw === null ? '—' : formatEngineering(pw, 'W')}</Ltr>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] text-fg-subtle">{f(t.footnote, { version: view.payload.engine.version })}</p>
    </div>
  );
}

const PALETTE = ['#60a5fa', '#34d399', '#f59e0b', '#f472b6', '#a78bfa', '#22d3ee', '#fb7185', '#a3e635'];

type Group = 'probes' | 'nodes' | 'currents';
const GROUPS: Group[] = ['probes', 'nodes', 'currents'];

function Waveforms() {
  const sim = useEditor((s) => s.sim);
  const doc = useEditor((s) => s.doc);
  const { t } = useI18n();
  const view = resultView(sim);
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  const candidates = useMemo(() => {
    if (!view || !sim.bindings) return [] as (Series & { group: Group; defaultOn: boolean })[];
    const out: (Series & { group: Group; defaultOn: boolean })[] = [];
    const probes = sim.bindings.probes.filter((p) => !p.error);
    probes.forEach((p) => {
      const values = view.probeValues(p);
      if (values) out.push({ id: `probe:${p.probeId}`, label: p.label, color: p.color, unit: p.unit, values, group: 'probes', defaultOn: true });
    });
    Object.entries(sim.bindings.nodeNets)
      .sort(([, a], [, b]) => naturalCompare(a.name, b.name))
      .forEach(([node, net], i) => {
        const values = view.nodeVoltage(node);
        if (values) out.push({ id: `v:${node}`, label: `V(${net.name})`, color: PALETTE[i % PALETTE.length]!, unit: 'V', values, group: 'nodes', defaultOn: probes.length === 0 });
      });
    Object.values(sim.bindings.components)
      .sort((a, b) => naturalCompare(a.reference, b.reference))
      .forEach((c, i) => {
        const pin = bindingPins(c, doc)[0]!;
        const values = view.pinCurrent(c.componentId, pin);
        if (values) out.push({ id: `i:${c.componentId}`, label: `I(${c.reference})`, color: PALETTE[(i + 3) % PALETTE.length]!, unit: 'A', values, group: 'currents', defaultOn: false });
      });
    return out;
  }, [view, sim.bindings]);

  if (!view || !sim.bindings) return <EmptyResult />;
  const x = view.independent();
  if (!x) {
    return <p className="px-3 py-3 text-xs text-fg-muted">{t.sim.waveforms.opOnly}</p>;
  }
  const isOn = (s: { id: string; defaultOn: boolean }) => picked[s.id] ?? s.defaultOn;
  const shown = candidates.filter(isOn);
  const xInfo = { values: x.values, unit: x.unit, label: x.kind === 'time' ? 't' : t.sim.waveforms.sweep };

  const exportCsv = () => {
    // Column headers stay in English: the file is data for other tools.
    const header = [x.kind === 'time' ? 'time (s)' : `${x.name} (${x.unit})`, ...shown.map((s) => `${s.label} (${s.unit})`)];
    const rows = x.values.map((xv, i) => [xv, ...shown.map((s) => s.values[i] ?? '')]);
    downloadBlob(new Blob([toCsv([header, ...rows])], { type: 'text/csv' }), `${safeFileName(doc.meta.name)}_${sim.analysis}.csv`);
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="scroll-thin w-52 shrink-0 overflow-y-auto border-e border-border p-2 text-xs">
        {GROUPS.map((group) => {
          const items = candidates.filter((c) => c.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group} className="mb-2">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle rtl:tracking-normal">{t.sim.waveforms.groups[group]}</div>
              {items.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-panel-2">
                  <input type="checkbox" checked={isOn(s)} onChange={(e) => setPicked((p) => ({ ...p, [s.id]: e.target.checked }))} className="accent-[var(--accent)]" />
                  <span className="inline-block size-2 rounded-full" style={{ background: s.color }} />
                  <Ltr className="truncate font-mono text-fg-muted">{s.label}</Ltr>
                </label>
              ))}
            </div>
          );
        })}
        <Button size="sm" className="mt-1 w-full" onClick={exportCsv} disabled={shown.length === 0}>
          <Download /> {t.sim.waveforms.exportCsv}
        </Button>
      </div>
      <div className="min-w-0 flex-1">
        {shown.length === 0 ? (
          <p className="px-3 py-3 text-xs text-fg-muted">{t.sim.waveforms.selectSignals}</p>
        ) : (
          <WaveformChart x={xInfo} series={shown} cursorIndex={sim.cursorIndex} onCursor={(i) => editor.setSim({ cursorIndex: i })} />
        )}
      </div>
    </div>
  );
}

function Console() {
  const sim = useEditor((s) => s.sim);
  const { t } = useI18n();
  const c = t.sim.console;
  return (
    <div className="p-3 font-mono text-[11px] leading-relaxed text-fg-muted">
      <div className="mb-2 flex flex-wrap gap-x-4 text-fg-subtle">
        <span>
          <span className="rtl:font-sans">{c.status}</span>{' '}
          <span className={cn('rtl:font-sans', sim.phase === 'succeeded' ? 'text-success' : sim.phase === 'failed' || sim.phase === 'timed_out' ? 'text-danger' : 'text-fg')}>{t.sim.phases[sim.phase]}</span>
        </span>
        {sim.jobId ? (
          <span>
            <span className="rtl:font-sans">{c.job}</span> <Ltr>{sim.jobId}</Ltr>
          </span>
        ) : null}
        {sim.analysis ? (
          <span>
            <span className="rtl:font-sans">{c.analysis}</span> <Ltr>.{sim.analysis}</Ltr>
          </span>
        ) : null}
        {sim.startedAt && sim.finishedAt ? (
          <span>
            <span className="rtl:font-sans">{c.engineTime}</span> <Ltr>{((sim.finishedAt - sim.startedAt) / 1000).toFixed(3)} s</Ltr>
          </span>
        ) : null}
        {sim.payload ? (
          <span>
            <span className="rtl:font-sans">{c.engine}</span> <Ltr>ngspice {sim.payload.engine.version}</Ltr>
          </span>
        ) : null}
      </div>
      {sim.payload?.warnings.length ? (
        <div className="mb-2 text-warning" dir="ltr">
          {sim.payload.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      ) : null}
      {sim.log ? (
        <pre className="whitespace-pre-wrap" dir="ltr">
          {sim.log}
        </pre>
      ) : (
        <pre className="whitespace-pre-wrap rtl:font-sans">{c.empty}</pre>
      )}
    </div>
  );
}

function Netlist() {
  const doc = useEditor((s) => s.doc);
  const i18n = useI18n();
  const t = i18n.t.sim.netlist;
  const build = useMemo(() => {
    void doc;
    return preflight();
  }, [doc]);
  const text = build.ir ? renderSpice(build.ir) : null;
  return (
    <div className="p-3">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs text-fg-muted">{t.description}</span>
        {text ? (
          <>
            <Button size="sm" variant="ghost" className="ms-auto" onClick={() => void navigator.clipboard.writeText(text)}>
              <Copy /> {t.copy}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => downloadBlob(new Blob([text], { type: 'text/plain' }), `${safeFileName(doc.meta.name)}.cir`)}>
              <Download /> <Ltr>.cir</Ltr>
            </Button>
          </>
        ) : null}
      </div>
      {text ? (
        <pre className="rounded-md border border-border bg-panel-2 p-3 font-mono text-[11px] leading-relaxed text-fg" data-testid="netlist-text" dir="ltr">
          {text}
        </pre>
      ) : (
        <div className="space-y-1 text-xs">
          <p className="text-warning">{t.cannotNetlist}</p>
          {build.diagnostics
            .filter((d) => d.severity === 'error')
            .map((d) => (
              <p key={d.id} className="flex items-center gap-2 text-fg-muted">
                <SeverityIcon severity={d.severity} /> {diagnosticText(i18n, d)}
              </p>
            ))}
        </div>
      )}
    </div>
  );
}
