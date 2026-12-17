import type { ProjectDocument } from '@circuitforge/core-model';
import { CATEGORY_LABELS, type ComponentLibrary } from '@circuitforge/component-library';
import type { Connectivity } from './connectivity';
import type { Diagnostic } from './diagnostics';

/**
 * Plain-text context for the AI assistant: the component catalog (what can be
 * added, with exact ids, parameter keys and pins) and a description of the
 * circuit derived from the real connectivity — never from drawing positions.
 */

/** The component library as the assistant sees it. Deterministic, so it can be prompt-cached. */
export function componentCatalogForAi(library: ComponentLibrary): string {
  const lines: string[] = [];
  const byCategory = new Map<string, string[]>();
  for (const def of library.all()) {
    if (def.kind !== 'device' && def.id !== 'ground' && def.id !== 'power_port') continue;
    // A project's imported parts appear in its circuit description; the catalog (a cached prompt) stays the same for every project.
    if (def.category === 'imported') continue;
    const params = def.parameters.map((p) => {
      const choices = p.kind === 'enum' ? `: ${p.options?.map((o) => o.value).join('|')}` : p.unit ? ` ${p.unit}` : '';
      return `${p.key}${choices} = ${p.default || '""'}`;
    });
    const pins = def.pins.map((p) => (p.name && p.name !== p.number ? `${p.number} ${p.name}` : p.number));
    const domain = def.mcu ? 'microcontroller board (firmware via set_firmware)' : def.digital ? 'digital (logic simulator)' : def.simulation ? 'analog (ngspice)' : 'no simulation model';
    // The description says what the pins mean (active-low inputs, which pad is +, …).
    const entry = `- ${def.id} — ${def.name} [ref ${def.referencePrefix}; ${domain}] params: ${params.join(', ') || 'none'}; pins: ${pins.join(', ')}. ${def.description}`;
    const category = CATEGORY_LABELS[def.category] ?? def.category;
    byCategory.set(category, [...(byCategory.get(category) ?? []), entry]);
  }
  for (const [category, entries] of byCategory) lines.push(`${category}:`, ...entries);
  return lines.join('\n');
}

export interface CircuitContextExtras {
  /** ERC / simulation / logic diagnostics to include. */
  diagnostics?: Diagnostic[];
  /** Short summary of the latest results or error, prepared by the caller. */
  results?: string;
  /** PCB design-rule violations, already summarized. */
  drc?: string[];
}

/** The circuit as the assistant sees it: parts with parameter values and pin → net, nets, analysis, problems. */
export function describeCircuitForAi(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary, extras: CircuitContextExtras = {}): string {
  const out: string[] = [];
  const components = doc.schematic.sheets.flatMap((s) => s.components.map((c) => ({ c, sheet: s })));
  out.push(`Project: ${doc.meta.name || 'Untitled'}${doc.meta.description ? ` — ${doc.meta.description}` : ''}`);
  out.push(`Sheets: ${doc.schematic.sheets.map((s) => s.name).join(', ')}`);
  if (components.length === 0) out.push('Parts: none (the schematic is empty)');
  else {
    out.push('Parts:');
    for (const { c } of components) {
      const def = library.get(c.type);
      const params = Object.entries(c.properties)
        .filter(([k]) => def?.parameters.some((p) => p.key === k))
        .map(([k, v]) => `${k}=${v}`);
      const pins = c.pins.map((p) => {
        const net = connectivity.netById.get(connectivity.pinNet.get(p.id) ?? '');
        const single = net && net.pins.length === 1 && net.wireIds.length === 0 && net.labelIds.length === 0;
        return `${p.number}${p.name && p.name !== p.number ? `(${p.name})` : ''}→${single ? 'unconnected' : (net?.name ?? '?')}`;
      });
      out.push(`- ${c.reference}: ${c.type}${def ? ` (${def.name})` : ' (unknown type)'}${params.length ? ` ${params.join(' ')}` : ''} | pins ${pins.join(', ')}`);
    }
  }
  const nets = connectivity.nets.filter((n) => n.pins.length > 1 || n.labelIds.length > 0);
  if (nets.length > 0) {
    out.push('Nets:');
    for (const n of nets) out.push(`- ${n.name}${n.isGround ? ' (ground)' : ''}: ${n.pins.map((p) => `${p.reference}.${p.pinNumber}`).join(', ') || 'no pins'}`);
  }
  const sim = doc.simulation;
  const analysis =
    sim.activeAnalysis === 'op'
      ? 'DC operating point'
      : sim.activeAnalysis === 'dc'
        ? `DC sweep of ${sim.dc.source || '?'} from ${sim.dc.start} to ${sim.dc.stop} step ${sim.dc.step}`
        : sim.activeAnalysis === 'tran'
          ? `transient to ${sim.tran.tstop} (step ${sim.tran.tstep})`
          : `logic simulation for ${sim.digital.stopTime} s (logic high ${sim.digital.vdd} V)`;
  out.push(`Active analysis: ${analysis}`);
  for (const fw of doc.firmware) {
    const c = components.find((x) => x.c.id === fw.componentId)?.c;
    if (!c) continue;
    out.push(`Firmware for ${c.reference} (${fw.language === 'arduino' ? 'Arduino sketch' : 'AVR C'}):`);
    for (const f of fw.files) out.push(`--- ${f.name} ---`, f.content.length > 6000 ? `${f.content.slice(0, 6000)}\n[… ${f.content.length - 6000} more characters]` : f.content);
  }
  if (extras.diagnostics?.length) {
    out.push('Problems:');
    for (const d of extras.diagnostics.slice(0, 40)) out.push(`- ${d.severity} ${d.code}: ${d.message}`);
  }
  if (extras.results) out.push('Latest results:', extras.results);
  if (extras.drc?.length) out.push('PCB design-rule violations:', ...extras.drc.slice(0, 40).map((v) => `- ${v}`));
  return out.join('\n');
}
