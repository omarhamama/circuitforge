import { z } from 'zod';
import {
  defaultFirmware,
  FIRMWARE_FILE_NAME,
  FIRMWARE_LIMITS,
  NetNameSchema,
  parseEngineering,
  ReferenceSchema,
  type ComponentInstance,
  type Point,
  type ProjectDocument,
  type Sheet,
} from '@circuitforge/core-model';
import { validateParameterValue, type ComponentLibrary } from '@circuitforge/component-library';
import { produce } from 'immer';
import { buildConnectivity, GROUND_ALIASES, type Connectivity } from './connectivity';
import { componentWorldBounds, pinTowardWorld, pointKey, pointOnSegment, snapToGrid, unionRect, type Rect } from './geometry';
import { addLabel, addWirePath, deleteSelection, nextReference, placeComponent, updateComponent } from './operations';
import { pinOutward, routeWire } from './wire-router';

/**
 * Structured circuit edits proposed by the AI assistant (docs/architecture
 * §6e). The model never supplies coordinates: parts are laid out
 * automatically, pin-to-pin connections are drawn as orthogonal wires routed
 * around the parts (wire-router.ts: a route only ever touches its own net),
 * and ground, power and net-label connections get a short stub with the
 * symbol. Where no clean route exists, the pins get matching net labels
 * instead, so an edit can't connect anything by accident. Every operation is validated
 * against the component library; `applyAiOperations` reports per operation,
 * and `verification` checks the resulting connectivity against what the
 * operations asked for.
 */

export const AI_OPERATION_TYPES = ['add_component', 'remove_component', 'set_parameter', 'connect', 'set_analysis', 'set_firmware'] as const;
export type AiOperationType = (typeof AI_OPERATION_TYPES)[number];

const NameValue = z.object({ name: z.string().max(64), value: z.string().max(256) });

/**
 * One operation. The shape is flat — every field present, null when unused —
 * so the same JSON schema works with strict structured outputs on every
 * provider.
 */
export const AiOperationSchema = z.object({
  type: z.enum(AI_OPERATION_TYPES),
  /** add_component: library component id, e.g. "resistor". */
  component: z.string().max(64).nullable(),
  /** add_component: the reference later operations use (e.g. "R1"); remove / set_parameter / set_firmware: the target. */
  reference: z.string().max(32).nullable(),
  /** add_component: initial parameter values; set_analysis: analysis settings. */
  parameters: z.array(NameValue).max(32).nullable(),
  /** set_parameter: parameter key; set_firmware: file name. */
  name: z.string().max(80).nullable(),
  /** set_parameter: value as entered ("4k7"); set_firmware: file content. */
  value: z.string().max(FIRMWARE_LIMITS.fileBytes).nullable(),
  /** connect: a pin, "R1.1" or "U1.D13" (pin number or name). */
  from: z.string().max(48).nullable(),
  /** connect: another pin, "GND", "net:NAME" (net label) or "power:NAME" (power port). */
  to: z.string().max(64).nullable(),
  /** set_analysis: which analysis becomes active. */
  analysis: z.enum(['op', 'dc', 'tran', 'digital']).nullable(),
});
export type AiOperation = z.infer<typeof AiOperationSchema>;

export const AiReplySchema = z.object({
  /** Markdown explanation for the user. */
  message: z.string().max(20_000),
  operations: z.array(AiOperationSchema).max(100),
});
export type AiReply = z.infer<typeof AiReplySchema>;

/** An operation with only the fields it uses set (the rest null). */
export function aiOperation(op: Partial<AiOperation> & { type: AiOperationType }): AiOperation {
  return { component: null, reference: null, parameters: null, name: null, value: null, from: null, to: null, analysis: null, ...op };
}

export interface AiOperationResult {
  index: number;
  ok: boolean;
  /** What the operation did (or would do), in words. */
  summary: string;
  error: string | null;
}

export interface AiApplyResult {
  doc: ProjectDocument;
  results: AiOperationResult[];
  /** Requested reference → the reference actually used (they differ when the requested one was taken). */
  references: Record<string, string>;
  /** Components the operations added. */
  addedComponentIds: string[];
  /** Connectivity of the result checked against what the operations asked for. */
  verification: { ok: boolean; problems: string[] };
}

const ANALYSIS_SETTINGS: Record<NonNullable<AiOperation['analysis']>, Record<string, string>> = {
  op: {},
  dc: { source: '', start: '', stop: '', step: '' },
  tran: { tstop: 's', tstep: 's', tstart: 's' },
  digital: { stopTime: 's', liveSpeed: '' },
};

/** Stub lengths tried, in schematic units, before falling back to a label on the pin itself. */
const STUB_LENGTHS = [20, 30, 40, 60];
const LAYOUT_GAP = 60;
const COLUMN_GAP = 160;
const PER_COLUMN = 5;
/** Planned layout: room between columns and rows for wires and ground symbols. */
const PLAN_COLUMN_GAP = 100;
const PLAN_ROW_GAP = 70;

interface PinTarget {
  component: ComponentInstance;
  pinId: string;
  label: string;
}

type Endpoint = { kind: 'pin'; pin: PinTarget } | { kind: 'ground' } | { kind: 'label'; name: string } | { kind: 'power'; name: string };

class EditError extends Error {}

/**
 * Applies operations in order to the active sheet. Invalid operations are
 * skipped with an error; operations that depend on them (a connection to a
 * part that wasn't added) fail too. The document is never left half-edited
 * by one operation: each one either applies completely or not at all.
 */
export function applyAiOperations(doc: ProjectDocument, library: ComponentLibrary, operations: AiOperation[]): AiApplyResult {
  const before = buildConnectivity(doc, library);
  const sheetId = doc.schematic.activeSheetId;
  const references: Record<string, string> = {};
  const addedComponentIds: string[] = [];
  const results: AiOperationResult[] = [];
  /** Net name given to a pin by this batch. */
  const pinNames = new Map<string, string>();
  /** Pins of ground / power symbols this batch placed, with the named net they stand for. */
  const symbolPins = new Map<string, string>();
  /** Ground and power symbols added as parts, with the index of their result (removed if left unconnected). */
  const addedSymbols: { componentId: string; index: number }[] = [];
  /** Pin-to-pin connections to draw as wires once every part is placed, and the groups they form. */
  const wirePairs: { from: PinTarget; to: PinTarget }[] = [];
  const group = new Map<string, string>();
  const groupRoot = (id: string): string => {
    let r = id;
    while (group.get(r) !== undefined && group.get(r) !== r) r = group.get(r)!;
    return r;
  };
  const groupMembers = (id: string): string[] => {
    const root = groupRoot(id);
    return [...new Set([id, ...[...group.keys()].filter((k) => groupRoot(k) === root)])];
  };
  const usedNames = new Set<string>([...before.nets.filter((n) => n.nameSource !== 'auto').map((n) => n.name), ...doc.schematic.sheets.flatMap((s) => s.labels.map((l) => l.name))]);
  let generated = 0;
  let current = doc;
  let conn: Connectivity | null = before;
  const connectivity = () => (conn ??= buildConnectivity(current, library));

  // Layout cursor for added parts: columns to the right of what is already drawn.
  const layout = (() => {
    const sheet = current.schematic.sheets.find((s) => s.id === sheetId)!;
    const bounds = sheetBounds(sheet, library);
    return { x: bounds ? bounds.x + bounds.w + 120 : 0, top: bounds ? bounds.y : 0, y: bounds ? bounds.y : 0, inColumn: 0, columnWidth: 0 };
  })();
  const grid = doc.settings.gridSize;
  const planned = planLayout(operations, doc, library);

  const findComponent = (ref: string): ComponentInstance => {
    const actual = references[ref] ?? ref;
    for (const s of current.schematic.sheets) {
      const c = s.components.find((x) => x.reference.toLowerCase() === actual.toLowerCase());
      if (c) return c;
    }
    throw new EditError(`there is no part ${ref}`);
  };

  const resolvePin = (raw: string): PinTarget => {
    const dot = raw.lastIndexOf('.');
    if (dot <= 0 || dot === raw.length - 1) throw new EditError(`"${raw}" is not a pin (use REF.PIN, e.g. R1.1)`);
    const component = findComponent(raw.slice(0, dot).trim());
    const token = raw.slice(dot + 1).trim();
    const def = library.get(component.type);
    const pinDef = def?.pins.find((p) => p.number === token) ?? def?.pins.find((p) => p.name.toLowerCase() === token.toLowerCase());
    const pin = pinDef && component.pins.find((p) => p.number === pinDef.number);
    if (!def || !pinDef || !pin) {
      const pins = def?.pins.map((p) => (p.name && p.name !== p.number ? `${p.number} (${p.name})` : p.number)).join(', ');
      throw new EditError(`${component.reference} has no pin "${token}"${pins ? `; its pins are ${pins}` : ''}`);
    }
    return { component, pinId: pin.id, label: `${component.reference}.${pinDef.name || pinDef.number}` };
  };

  const resolveEndpoint = (raw: string): Endpoint => {
    const text = raw.trim();
    if (GROUND_ALIASES.has(text.toUpperCase()) || text.toLowerCase() === 'ground') return { kind: 'ground' };
    for (const [prefix, kind] of [['net:', 'label'], ['power:', 'power']] as const) {
      if (text.toLowerCase().startsWith(prefix)) {
        const name = text.slice(prefix.length).trim();
        if (!NetNameSchema.safeParse(name).success) throw new EditError(`"${name}" is not a valid net name`);
        if (GROUND_ALIASES.has(name.toUpperCase())) return { kind: 'ground' };
        // An automatic net name (N_R1_1, shown in the circuit description) isn't a label:
        // connecting to it means connecting to that net, through one of its pins.
        if (kind === 'label') {
          const auto = connectivity().nets.find((n) => n.nameSource === 'auto' && n.name === name && n.pins.length > 0);
          if (auto) return { kind: 'pin', pin: resolvePin(`${auto.pins[0]!.reference}.${auto.pins[0]!.pinNumber}`) };
        }
        return { kind, name };
      }
    }
    return { kind: 'pin', pin: resolvePin(text) };
  };

  /**
   * Name of the net a pin is on, when that net is named (label, power port,
   * ground) or was named by this batch — including through the pins it will
   * be wired to.
   */
  const namedNetOf = (pin: PinTarget): string | null => {
    for (const id of groupMembers(pin.pinId)) {
      const given = pinNames.get(id);
      if (given) return given;
      const net = connectivity().netById.get(connectivity().pinNet.get(id) ?? '');
      if (net && net.nameSource !== 'auto') return net.name;
    }
    return null;
  };

  /** The named net of this pin alone (not of the pins it will be wired to). */
  const ownNamedNet = (pin: PinTarget): string | null => {
    const given = pinNames.get(pin.pinId);
    if (given) return given;
    const net = connectivity().netById.get(connectivity().pinNet.get(pin.pinId) ?? '');
    return net && net.nameSource !== 'auto' ? net.name : null;
  };

  const freshName = () => {
    let name: string;
    do name = `N${++generated}`;
    while (usedNames.has(name));
    usedNames.add(name);
    return name;
  };

  /** Puts a pin on a named net: a stub wire from the pin with a label (or ground / power symbol) at its end. */
  const attach = (pin: PinTarget, name: string, symbol: 'label' | 'ground' | 'power') => {
    if (ownNamedNet(pin) === name) return;
    const sheet = current.schematic.sheets.find((s) => s.components.some((c) => c.id === pin.component.id))!;
    const end = stubEnd(sheet, pin, library);
    if (end.x !== pinPosition(pin).x || end.y !== pinPosition(pin).y) current = addWirePath(current, sheet.id, [pinPosition(pin), end]).doc;
    if (symbol === 'label') current = addLabel(current, sheet.id, name, end, labelScope(name, sheet.id)).doc;
    else {
      const placed = symbol === 'ground' ? placeComponent(current, library, sheet.id, 'ground', end) : placeComponent(current, library, sheet.id, 'power_port', end, { properties: { net: name } });
      current = placed.doc;
      const symbolPin = current.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === placed.id)!.pins[0]!;
      symbolPins.set(symbolPin.id, symbol === 'ground' ? 'GND' : name);
    }
    pinNames.set(pin.pinId, name);
    usedNames.add(name);
    conn = null;
  };

  /** Power ports and global labels share one global namespace; local labels are per sheet. Match what the net already uses. */
  const labelScope = (name: string, sheetId: string): 'local' | 'global' => {
    for (const s of current.schematic.sheets) {
      if (s.labels.some((l) => l.name === name && l.scope === 'global')) return 'global';
      if (s.components.some((c) => c.type === 'power_port' && c.properties.net === name)) return 'global';
    }
    return current.schematic.sheets.some((s) => s.id !== sheetId && s.labels.some((l) => l.name === name)) ? 'global' : 'local';
  };

  const pinPosition = (pin: PinTarget): Point => {
    for (const s of current.schematic.sheets) for (const c of s.components) for (const p of c.pins) if (p.id === pin.pinId) return p.position;
    throw new EditError(`${pin.label} disappeared`);
  };

  const connectOps: { from: PinTarget; to: Endpoint }[] = [];

  operations.forEach((op, index) => {
    const snapshot = {
      current,
      conn,
      generated,
      pinNames: new Map(pinNames),
      symbolPins: new Map(symbolPins),
      usedNames: new Set(usedNames),
      references: { ...references },
      added: addedComponentIds.length,
      pairs: wirePairs.length,
      group: new Map(group),
      symbols: addedSymbols.length,
    };
    try {
      const summary = applyOne(op);
      results.push({ index, ok: true, summary, error: null });
    } catch (err) {
      if (!(err instanceof EditError)) throw err;
      // Roll back anything this operation did.
      current = snapshot.current;
      conn = snapshot.conn;
      generated = snapshot.generated;
      pinNames.clear();
      snapshot.pinNames.forEach((v, k) => pinNames.set(k, v));
      symbolPins.clear();
      snapshot.symbolPins.forEach((v, k) => symbolPins.set(k, v));
      usedNames.clear();
      snapshot.usedNames.forEach((v) => usedNames.add(v));
      Object.keys(references).forEach((k) => delete references[k]);
      Object.assign(references, snapshot.references);
      addedComponentIds.length = snapshot.added;
      wirePairs.length = snapshot.pairs;
      addedSymbols.length = snapshot.symbols;
      group.clear();
      snapshot.group.forEach((v, k) => group.set(k, v));
      results.push({ index, ok: false, summary: describeOperation(op), error: err.message });
    }
  });

  function applyOne(op: AiOperation): string {
    switch (op.type) {
      case 'add_component': {
        const def = op.component ? library.get(op.component) : undefined;
        if (!def) throw new EditError(`"${op.component ?? ''}" is not in the component library`);
        if (def.kind !== 'device' && def.id !== 'ground' && def.id !== 'power_port') throw new EditError(`${def.name} can't be added this way`);
        const properties = readParameters(def, op.parameters ?? []);
        let reference: string | undefined;
        if (op.reference) {
          if (!ReferenceSchema.safeParse(op.reference).success) throw new EditError(`"${op.reference}" is not a valid reference`);
          const taken = current.schematic.sheets.some((s) => s.components.some((c) => c.reference.toLowerCase() === op.reference!.toLowerCase()));
          reference = taken ? nextReference(current, def.referencePrefix) : op.reference;
        }
        const b = componentWorldBounds(def, { position: { x: 0, y: 0 }, rotation: 0, mirror: false });
        const slot = planned.get(op);
        if (slot) {
          const mb = componentWorldBounds(def, { position: { x: 0, y: 0 }, rotation: 0, mirror: slot.mirror });
          const position = snapToGrid({ x: layout.x + slot.x - mb.x, y: layout.top + slot.y - mb.y }, grid);
          const placed = placeComponent(current, library, sheetId, def.id, position, { properties, mirror: slot.mirror, ...(reference ? { reference } : {}) });
          return finishAdd(placed, def, op);
        }
        if (layout.inColumn >= PER_COLUMN) {
          layout.x += layout.columnWidth + COLUMN_GAP;
          layout.y = layout.top;
          layout.inColumn = 0;
          layout.columnWidth = 0;
        }
        const position = snapToGrid({ x: layout.x - b.x, y: layout.y - b.y }, grid);
        layout.y = position.y + b.y + b.h + LAYOUT_GAP;
        layout.inColumn++;
        layout.columnWidth = Math.max(layout.columnWidth, b.w);
        const placed = placeComponent(current, library, sheetId, def.id, position, { properties, ...(reference ? { reference } : {}) });
        return finishAdd(placed, def, op);
      }
      case 'remove_component': {
        if (!op.reference) throw new EditError('which part? (reference is missing)');
        const c = findComponent(op.reference);
        const sheet = current.schematic.sheets.find((s) => s.components.some((x) => x.id === c.id))!;
        current = deleteSelection(current, sheet.id, { components: [c.id], wires: [], labels: [], junctions: [], texts: [], probes: [] });
        current = { ...current, firmware: current.firmware.filter((f) => f.componentId !== c.id) };
        conn = null;
        return `Remove ${c.reference}`;
      }
      case 'set_parameter': {
        if (!op.reference || !op.name || op.value === null) throw new EditError('set_parameter needs a reference, a parameter name and a value');
        const c = findComponent(op.reference);
        const def = library.get(c.type)!;
        const properties = readParameters(def, [{ name: op.name, value: op.value }]);
        current = updateComponent(current, library, c.id, { properties });
        conn = null;
        const param = def.parameters.find((p) => p.key === op.name)!;
        return `Set ${c.reference} ${param.label.toLowerCase()} to ${op.value}${param.unit && !/[A-Za-zΩ]$/.test(op.value) ? ` ${param.unit}` : ''}`;
      }
      case 'connect': {
        if (!op.from || !op.to) throw new EditError('connect needs "from" and "to"');
        const from = resolveEndpoint(op.from);
        const to = resolveEndpoint(op.to);
        if (from.kind !== 'pin') throw new EditError('"from" must be a pin (REF.PIN)');
        if (to.kind === 'pin' && to.pin.pinId === from.pin.pinId) throw new EditError(`can't connect ${from.pin.label} to itself`);
        const fromName = namedNetOf(from.pin);
        if (to.kind === 'ground') {
          if (fromName && !GROUND_ALIASES.has(fromName)) throw new EditError(`${from.pin.label} is on net ${fromName}, not ground`);
          attach(from.pin, 'GND', 'ground');
          connectOps.push({ from: from.pin, to });
          return `Connect ${from.pin.label} to ground`;
        }
        if (to.kind === 'label' || to.kind === 'power') {
          if (fromName && fromName !== to.name) throw new EditError(`${from.pin.label} is already on net ${fromName}`);
          attach(from.pin, to.name, to.kind === 'power' ? 'power' : 'label');
          connectOps.push({ from: from.pin, to });
          return `Connect ${from.pin.label} to ${to.kind === 'power' ? 'power net' : 'net'} ${to.name}`;
        }
        const toName = namedNetOf(to.pin);
        if (fromName && toName && fromName !== toName) throw new EditError(`${from.pin.label} and ${to.pin.label} are already on different nets (${fromName}, ${toName})`);
        // Drawn as a wire after every part is placed (see wireUp).
        wirePairs.push({ from: from.pin, to: to.pin });
        const a = groupRoot(from.pin.pinId);
        const b = groupRoot(to.pin.pinId);
        if (!group.has(a)) group.set(a, a);
        if (!group.has(b)) group.set(b, b);
        if (a !== b) group.set(a, b);
        connectOps.push({ from: from.pin, to });
        return `Connect ${from.pin.label} to ${to.pin.label}`;
      }
      case 'set_analysis': {
        if (!op.analysis) throw new EditError('which analysis? (op, dc, tran or digital)');
        const allowed = ANALYSIS_SETTINGS[op.analysis];
        const settings = op.parameters ?? [];
        for (const s of settings) {
          if (!(s.name in allowed)) throw new EditError(`${op.analysis} has no setting "${s.name}" (settings: ${Object.keys(allowed).join(', ') || 'none'})`);
          if (s.name === 'source') {
            if (!findComponent(s.value)) throw new EditError(`there is no source ${s.value}`);
          } else {
            const r = parseEngineering(s.value, allowed[s.name]!);
            if (!r.ok) throw new EditError(`${s.name}: ${r.error}`);
          }
        }
        if (op.analysis === 'dc') {
          const source = settings.find((x) => x.name === 'source')?.value ?? current.simulation.dc.source;
          if (!source) throw new EditError('a DC sweep needs the source to sweep (settings: source, start, stop, step); for steady-state values use "op"');
        }
        current = produce(current, (d) => {
          d.simulation.activeAnalysis = op.analysis!;
          const target = op.analysis === 'op' ? null : (d.simulation[op.analysis!] as Record<string, string | boolean>);
          for (const s of settings) if (target) target[s.name] = s.name === 'source' ? (references[s.value] ?? s.value) : s.value;
        });
        const label = { op: 'DC operating point', dc: 'DC sweep', tran: 'transient', digital: 'logic simulation' }[op.analysis];
        return `Use the ${label} analysis${settings.length ? ` (${settings.map((s) => `${s.name} = ${s.value}`).join(', ')})` : ''}`;
      }
      case 'set_firmware': {
        if (!op.reference || !op.name || op.value === null) throw new EditError('set_firmware needs the board reference, a file name and the code');
        const c = findComponent(op.reference);
        if (!library.get(c.type)?.mcu) throw new EditError(`${c.reference} is not a microcontroller board`);
        if (!FIRMWARE_FILE_NAME.test(op.name)) throw new EditError(`"${op.name}" is not a valid firmware file name`);
        const fw = current.firmware.find((f) => f.componentId === c.id) ?? defaultFirmware(c.id);
        let next = { ...fw, files: [...fw.files] };
        if (op.name.endsWith('.ino')) {
          if (fw.language !== 'arduino') throw new EditError(`${c.reference}'s firmware is AVR C; .ino sketches need the Arduino language`);
          // The sketch replaces the main sketch (two .ino files would both be compiled).
          next.files = next.files.filter((f) => f.name !== fw.mainFile && f.name !== op.name).concat({ name: op.name, content: op.value });
          next = { ...next, mainFile: op.name };
        } else {
          next.files = next.files.filter((f) => f.name !== op.name).concat({ name: op.name, content: op.value });
        }
        current = { ...current, firmware: [...current.firmware.filter((f) => f.componentId !== c.id), next] };
        return `Write ${c.reference} firmware ${op.name} (${op.value.split('\n').length} lines)`;
      }
    }
  }

  function finishAdd(placed: { doc: ProjectDocument; id: string }, def: NonNullable<ReturnType<ComponentLibrary['get']>>, op: AiOperation): string {
    current = placed.doc;
    conn = null;
    const instance = current.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === placed.id)!;
    if (op.reference) references[op.reference] = instance.reference;
    addedComponentIds.push(instance.id);
    if (def.id === 'ground' || def.id === 'power_port') addedSymbols.push({ componentId: instance.id, index: results.length });
    if (def.mcu) current = { ...current, firmware: [...current.firmware, defaultFirmware(instance.id)] };
    const renamed = op.reference && instance.reference !== op.reference ? ` (${op.reference} was taken)` : '';
    return `Add ${instance.reference} — ${def.name}${instance.value ? ` ${instance.value}` : ''}${renamed}`;
  }

  function readParameters(def: NonNullable<ReturnType<ComponentLibrary['get']>>, params: { name: string; value: string }[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const p of params) {
      const param = def.parameters.find((x) => x.key === p.name);
      if (!param) throw new EditError(`${def.name} has no parameter "${p.name}"${def.parameters.length ? ` (parameters: ${def.parameters.map((x) => x.key).join(', ')})` : ''}`);
      const problem = validateParameterValue(param, p.value);
      if (problem) throw new EditError(`${def.name} ${param.label.toLowerCase()} "${p.value}": ${problem}`);
      out[p.name] = p.value.trim();
    }
    return out;
  }

  wireUp();
  dropUnusedSymbols();
  return { doc: current, results, references, addedComponentIds, verification: verify(before, buildConnectivity(current, library), connectOps, symbolPins, current) };

  /**
   * A ground or power symbol the model added as a part but never connected
   * (each grounded pin gets its own symbol) is taken out again, and its result
   * says so.
   */
  function dropUnusedSymbols() {
    for (const { componentId, index } of addedSymbols) {
      const sheet = current.schematic.sheets.find((s) => s.components.some((x) => x.id === componentId));
      const symbol = sheet?.components.find((x) => x.id === componentId);
      if (!sheet || !symbol) continue;
      // Symbols of one name join by name, so "connected" means something touches its pin on the drawing.
      const at = symbol.pins[0]!.position;
      const touched =
        sheet.wires.some((w) => pointOnSegment(at, w.start, w.end)) ||
        sheet.labels.some((l) => pointKey(l.position) === pointKey(at)) ||
        sheet.components.some((x) => x.id !== componentId && x.pins.some((p) => pointKey(p.position) === pointKey(at)));
      if (touched) continue;
      current = deleteSelection(current, sheet.id, { components: [componentId], wires: [], labels: [], junctions: [], texts: [], probes: [] });
      conn = null;
      const k = addedComponentIds.indexOf(componentId);
      if (k >= 0) addedComponentIds.splice(k, 1);
      const result = results[index];
      if (result) result.summary = `Skip ${symbol.reference} — ${library.get(symbol.type)?.name ?? symbol.type}: not connected to anything (connected pins get their own symbol)`;
    }
  }

  /**
   * Draws the pin-to-pin connections. Each group of pins to join grows from
   * its first pin's net: the nearest remaining pin is routed to that net's
   * pins or wires, and the route is kept only if connectivity shows it joined
   * exactly the two nets it meant to. Otherwise (or with no route at all) the
   * two pins get matching net labels.
   */
  function wireUp() {
    // Pins of parts removed later in the batch have nothing left to wire.
    const exists = new Set(current.schematic.sheets.flatMap((sh) => sh.components.flatMap((c) => c.pins.map((p) => p.id))));
    const pinById = new Map<string, PinTarget>();
    for (const { from, to } of wirePairs) {
      if (exists.has(from.pinId)) pinById.set(from.pinId, from);
      if (exists.has(to.pinId)) pinById.set(to.pinId, to);
    }
    const roots = new Map<string, PinTarget[]>();
    for (const [id, pin] of pinById) roots.set(groupRoot(id), [...(roots.get(groupRoot(id)) ?? []), pin]);
    const location = (pinId: string) => {
      for (const sheet of current.schematic.sheets) for (const c of sheet.components) for (const p of c.pins) if (p.id === pinId) return { sheet, component: c, pin: p };
      return null;
    };
    const netOf = (pinId: string) => {
      const c = connectivity();
      return c.netById.get(c.pinNet.get(pinId) ?? '') ?? null;
    };
    for (const members of roots.values()) {
      const first = members[0]!;
      const remaining = members.slice(1);
      while (remaining.length > 0) {
        const tree = netOf(first.pinId);
        const treePins = new Set(tree?.pins.map((p) => p.pinId) ?? [first.pinId]);
        // Already on the net (wired before, or through another member): nothing to draw.
        for (let i = remaining.length - 1; i >= 0; i--) if (treePins.has(remaining[i]!.pinId)) remaining.splice(i, 1);
        if (remaining.length === 0) break;
        const here = location(first.pinId)!;
        const sheet = here.sheet;
        const treeWires = sheet.wires.filter((w) => tree?.wireIds.includes(w.id));
        const treePoints = [...[...treePins].map((id) => location(id)).filter((x) => x && x.sheet.id === sheet.id).map((x) => x!.pin.position), ...treeWires.flatMap((w) => [w.start, w.end])];
        // Nearest remaining pin on the same sheet.
        let best = -1;
        let bestDistance = Infinity;
        remaining.forEach((m, i) => {
          const at = location(m.pinId);
          if (!at || at.sheet.id !== sheet.id) return;
          for (const p of treePoints) {
            const d = Math.abs(p.x - at.pin.position.x) + Math.abs(p.y - at.pin.position.y);
            if (d < bestDistance) {
              bestDistance = d;
              best = i;
            }
          }
        });
        const member = remaining.splice(best < 0 ? 0 : best, 1)[0]!;
        const at = location(member.pinId);
        const memberNet = netOf(member.pinId);
        let wired = false;
        if (at && at.sheet.id === sheet.id) {
          const targetPins = [...treePins]
            .map((id) => location(id))
            .filter((x): x is NonNullable<typeof x> => !!x && x.sheet.id === sheet.id)
            .map((x) => ({ position: x.pin.position, outward: pinOutward(library, x.component, x.pin.number) }));
          const path = routeWire(sheet, library, grid, {
            from: { position: at.pin.position, outward: pinOutward(library, at.component, at.pin.number) },
            targetPins,
            targetWires: treeWires,
            netPinIds: new Set([...treePins, ...(memberNet?.pins.map((p) => p.pinId) ?? [member.pinId])]),
            netWireIds: new Set([...(tree?.wireIds ?? []), ...(memberNet?.wireIds ?? [])]),
            netLabelIds: new Set([...(tree?.labelIds ?? []), ...(memberNet?.labelIds ?? [])]),
          });
          if (path) {
            const saved = current;
            current = addWirePath(current, sheet.id, path).doc;
            conn = null;
            // Keep it only if it joined exactly the member's net to the tree's net.
            const allowed = new Set([...treePins, ...(memberNet?.pins.map((p) => p.pinId) ?? [member.pinId])]);
            const joined = netOf(member.pinId);
            const ok = joined && joined.id === netOf(first.pinId)?.id && joined.pins.every((p) => allowed.has(p.pinId));
            if (ok) wired = true;
            else {
              current = saved;
              conn = null;
            }
          }
        }
        if (!wired) {
          const name = namedNetOf(first) ?? freshName();
          const symbol = GROUND_ALIASES.has(name) ? 'ground' : 'label';
          attach(first, name, symbol);
          attach(member, name, symbol);
        }
      }
    }
  }
}

/** Plain-language description of an operation (for previews and failed operations). */
export function describeOperation(op: AiOperation): string {
  switch (op.type) {
    case 'add_component':
      return `Add ${op.reference ?? 'a part'} — ${op.component ?? '?'}${op.parameters?.length ? ` (${op.parameters.map((p) => `${p.name} = ${p.value}`).join(', ')})` : ''}`;
    case 'remove_component':
      return `Remove ${op.reference ?? '?'}`;
    case 'set_parameter':
      return `Set ${op.reference ?? '?'} ${op.name ?? '?'} to ${op.value ?? '?'}`;
    case 'connect':
      return `Connect ${op.from ?? '?'} to ${op.to ?? '?'}`;
    case 'set_analysis':
      return `Use the ${op.analysis ?? '?'} analysis`;
    case 'set_firmware':
      return `Write ${op.reference ?? '?'} firmware ${op.name ?? ''}`;
  }
}

/**
 * Where the batch's new parts go, relative to the top-left of the free area
 * right of the drawing: columns in signal-flow order. Sources (and parts wired
 * to what is already drawn) start the first column; each part goes one column
 * right of the part it connects from, so connected parts sit side by side and
 * their wires stay short. Parts stack down each column.
 */
function planLayout(operations: AiOperation[], doc: ProjectDocument, library: ComponentLibrary): Map<AiOperation, Point & { mirror: boolean }> {
  const adds = operations.filter((o) => o.type === 'add_component' && o.reference && o.component && library.get(o.component));
  const out = new Map<AiOperation, Point & { mirror: boolean }>();
  if (adds.length < 2) return out;
  const byRef = new Map(adds.map((o) => [o.reference!.toLowerCase(), o]));
  const existing = new Set(doc.schematic.sheets.flatMap((s) => s.components.map((c) => c.reference.toLowerCase())));
  const refOf = (endpoint: string | null) => {
    const dot = endpoint?.lastIndexOf('.') ?? -1;
    return dot > 0 ? endpoint!.slice(0, dot).trim().toLowerCase() : null;
  };
  const edges = new Map<string, Set<string>>();
  /** Per part: which of its pins connect to which other part. */
  const pinLinks: { ref: string; pin: string; other: string }[] = [];
  const pinOf = (endpoint: string) => endpoint.slice(endpoint.lastIndexOf('.') + 1).trim();
  for (const o of operations) {
    if (o.type !== 'connect') continue;
    const a = refOf(o.from);
    const b = refOf(o.to);
    if (!a || !b || a === b) continue;
    pinLinks.push({ ref: a, pin: pinOf(o.from!), other: b }, { ref: b, pin: pinOf(o.to!), other: a });
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const) {
      if (!edges.has(x)) edges.set(x, new Set());
      edges.get(x)!.add(y);
    }
  }
  const isSource = (o: AiOperation) => library.get(o.component!)!.category === 'sources';
  const layer = new Map<string, number>();
  const queue: string[] = [];
  const seed = (ref: string) => {
    if (layer.has(ref)) return;
    layer.set(ref, 0);
    queue.push(ref);
  };
  // Parts wired to the existing drawing, then sources, start column 0.
  for (const o of adds) if ([...(edges.get(o.reference!.toLowerCase()) ?? [])].some((r) => existing.has(r) && !byRef.has(r))) seed(o.reference!.toLowerCase());
  for (const o of adds) if (isSource(o)) seed(o.reference!.toLowerCase());
  const bfs = () => {
    while (queue.length > 0) {
      const ref = queue.shift()!;
      for (const next of edges.get(ref) ?? []) {
        if (!byRef.has(next) || layer.has(next)) continue;
        layer.set(next, layer.get(ref)! + 1);
        queue.push(next);
      }
    }
  };
  bfs();
  for (const o of adds) {
    seed(o.reference!.toLowerCase());
    bfs();
  }
  // Column widths and stacking.
  const columns = new Map<number, AiOperation[]>();
  for (const o of adds) {
    const l = layer.get(o.reference!.toLowerCase())!;
    columns.set(l, [...(columns.get(l) ?? []), o]);
  }
  let x = 0;
  for (const l of [...columns.keys()].sort((a, b) => a - b)) {
    const parts = columns.get(l)!;
    let y = 0;
    let width = 0;
    for (const o of parts) {
      const def = library.get(o.component!)!;
      const b = componentWorldBounds(def, { position: { x: 0, y: 0 }, rotation: 0, mirror: false });
      out.set(o, { x, y, mirror: faceBack(def, o.reference!.toLowerCase(), l) });
      y += b.h + PLAN_ROW_GAP;
      width = Math.max(width, b.w);
    }
    x += width + PLAN_COLUMN_GAP;
  }
  return out;

  /** A part with pins on its left and right faces the pin wired to an earlier column to the left. */
  function faceBack(def: NonNullable<ReturnType<ComponentLibrary['get']>>, ref: string, column: number): boolean {
    const sides = def.pins.filter((p) => p.position.x !== 0);
    if (sides.length === 0 || def.pins.some((p) => p.position.x === 0 && p.position.y !== 0)) return false;
    const pinX = (token: string) => (def.pins.find((p) => p.number === token) ?? def.pins.find((p) => p.name.toLowerCase() === token.toLowerCase()))?.position.x;
    const back = pinLinks.find((link) => link.ref === ref && (existing.has(link.other) && !byRef.has(link.other) ? true : (layer.get(link.other) ?? Infinity) < column));
    const x = back ? pinX(back.pin) : undefined;
    return x !== undefined && x > 0;
  }
}

function sheetBounds(sheet: Sheet, library: ComponentLibrary): Rect | null {
  let r: Rect | null = null;
  for (const c of sheet.components) {
    const def = library.get(c.type);
    if (def) r = unionRect(r, componentWorldBounds(def, c));
  }
  for (const w of sheet.wires) {
    r = unionRect(r, { x: Math.min(w.start.x, w.end.x), y: Math.min(w.start.y, w.end.y), w: Math.abs(w.end.x - w.start.x), h: Math.abs(w.end.y - w.start.y) });
  }
  for (const l of sheet.labels) r = unionRect(r, { x: l.position.x, y: l.position.y, w: 60, h: 10 });
  return r;
}

/** Where a pin's stub ends: outward from the body, clear of every existing connection point and wire. */
function stubEnd(sheet: Sheet, pin: PinTarget, library: ComponentLibrary): Point {
  const def = library.get(pin.component.type)!;
  const instance = pin.component.pins.find((p) => p.id === pin.pinId)!;
  const start = instance.position;
  const pinDef = def.pins.find((p) => p.number === instance.number)!;
  const toward = pinTowardWorld(pinDef, pin.component.rotation, pin.component.mirror);
  const points: Point[] = [];
  for (const c of sheet.components) for (const p of c.pins) if (p.id !== pin.pinId) points.push(p.position);
  for (const w of sheet.wires) points.push(w.start, w.end);
  for (const l of sheet.labels) points.push(l.position);
  for (const j of sheet.junctions) points.push(j.position);
  const occupied = new Set(points.map(pointKey));
  // Outward from the body first, then sideways.
  const directions = [
    { x: -toward.x, y: -toward.y },
    { x: toward.y, y: -toward.x },
    { x: -toward.y, y: toward.x },
  ];
  for (const d of directions) {
    for (const length of STUB_LENGTHS) {
      const end = { x: start.x + d.x * length, y: start.y + d.y * length };
      if (occupied.has(pointKey(end))) continue;
      if (points.some((p) => pointOnSegment(p, start, end))) continue;
      if (sheet.wires.some((w) => pointOnSegment(end, w.start, w.end) || pointOnSegment(start, w.start, w.end))) continue;
      return end;
    }
  }
  // No clear stub: the label sits on the pin itself (it only touches that pin).
  return start;
}

/**
 * Compares connectivity before and after with what was asked: every requested
 * connection must exist, and no two pins may have been joined that neither the
 * schematic nor the operations joined.
 */
function verify(
  before: Connectivity,
  after: Connectivity,
  connects: { from: PinTarget; to: Endpoint }[],
  symbolPins: Map<string, string>,
  doc: ProjectDocument,
): AiApplyResult['verification'] {
  const problems: string[] = [];
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const pinIds = new Set(doc.schematic.sheets.flatMap((s) => s.components.flatMap((c) => c.pins.map((p) => p.id))));
  // Pins that were already together stay together (named nets join by name).
  for (const net of before.nets) {
    const key = net.isGround ? 'name:GND' : net.nameSource !== 'auto' ? `name:${net.name}` : `net:${net.id}`;
    for (const p of net.pins) if (pinIds.has(p.pinId)) union(p.pinId, key);
  }
  for (const [pinId, name] of symbolPins) union(pinId, `name:${name}`);
  // Ground and power-port symbols — placed by this batch or added as parts — stand for their named net.
  for (const sheet of doc.schematic.sheets) {
    for (const c of sheet.components) {
      const name = c.type === 'ground' ? 'GND' : c.type === 'power_port' ? c.properties.net : undefined;
      if (name) for (const p of c.pins) union(p.id, `name:${GROUND_ALIASES.has(name.toUpperCase()) ? 'GND' : name}`);
    }
  }
  for (const c of connects) {
    const target = c.to.kind === 'pin' ? c.to.pin.pinId : c.to.kind === 'ground' ? 'name:GND' : `name:${c.to.name}`;
    union(c.from.pinId, target);
  }
  const label = new Map<string, string>();
  for (const net of after.nets) for (const p of net.pins) label.set(p.pinId, `${p.reference}.${p.pinName || p.pinNumber}`);
  for (const c of connects) {
    const a = after.pinNet.get(c.from.pinId);
    if (c.to.kind === 'pin') {
      if (a === undefined || a !== after.pinNet.get(c.to.pin.pinId)) problems.push(`${c.from.label} and ${c.to.pin.label} did not end up connected`);
    } else {
      const net = a ? after.netById.get(a) : undefined;
      const wanted = c.to.kind === 'ground' ? 'ground' : c.to.name;
      const ok = net && (c.to.kind === 'ground' ? net.isGround : net.name === c.to.name || net.conflictingNames.includes(c.to.name));
      if (!ok) problems.push(`${c.from.label} did not end up on ${wanted}`);
    }
  }
  for (const net of after.nets) {
    const groups = new Map<string, string[]>();
    for (const p of net.pins) {
      const root = find(p.pinId);
      groups.set(root, [...(groups.get(root) ?? []), label.get(p.pinId) ?? p.pinId]);
    }
    if (groups.size > 1) {
      const sides = [...groups.values()].map((g) => g.slice(0, 3).join(', '));
      problems.push(`Unintended connection on net ${net.name}: ${sides.join(' — ')}`);
    }
  }
  return { ok: problems.length === 0, problems };
}
