import { parseEngineering, type ProjectDocument } from '@circuitforge/core-model';
import { ParameterError, simulationDomain, type ComponentLibrary, type DigitalContext } from '@circuitforge/component-library';
import {
  DigitalSimulator,
  formatPs,
  HIGH,
  LOW,
  mapDeviceNets,
  toChar,
  type DigitalCircuitSpec,
  type DigitalDeviceSpec,
  type Logic,
} from '@circuitforge/digital-simulator';
import type { Connectivity, Net } from './connectivity';
import { diagnostic, type Diagnostic } from './diagnostics';
import { parameterErrorParams, parseErrorParams, readQuantity, readText } from './params';

/**
 * Builds the logic-simulator circuit from a schematic and classifies how
 * digital nets meet analog ones (docs/architecture §6a). Pure function of the
 * document; the same build runs in the browser worker and on the server.
 */

export interface DigitalNetRef {
  netId: string;
  name: string;
}

export interface DigitalBuild {
  hasDigitalParts: boolean;
  spec: DigitalCircuitSpec | null;
  diagnostics: Diagnostic[];
  /** Digital net index → schematic net. */
  nets: DigitalNetRef[];
  netIndex: Record<string, number>;
  /** Interactive parts: componentId → device name in the spec. */
  interactive: Record<string, string>;
  /** Nets driven by digital outputs that also touch analog parts (D→A interface). */
  bridges: { netId: string; index: number; name: string; mcuPins: string[] }[];
  hasClock: boolean;
  /** Microcontroller boards: each is an `external` device the AVR emulator drives. */
  mcus: { componentId: string; reference: string; device: string; board: string; target: string; gpio: string[] }[];
}

/** Recorded logic traces, keyed by schematic net (JSON-serializable). */
export interface DigitalTraceSet {
  endPs: number;
  nets: { netId: string; name: string; times: number[]; values: Logic[]; truncated: boolean }[];
}

export function buildDigitalCircuit(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary): DigitalBuild {
  const diagnostics: Diagnostic[] = [];
  const nets: DigitalNetRef[] = [];
  const netIndex: Record<string, number> = {};
  const interactive: Record<string, string> = {};
  const devices: DigitalDeviceSpec[] = [];
  const outputsOnNet = new Map<number, { componentId: string; label: string; tristate: boolean; mcu: boolean }[]>();
  const mcus: DigitalBuild['mcus'] = [];
  const inputsOnNet = new Map<number, { componentId: string; label: string }[]>();
  /** Board supply pins (a microcontroller board's 5V / GND): rails, not signal drivers. */
  const railsOnNet = new Map<number, { componentId: string; label: string; level: 'high' | 'low' }[]>();
  /**
   * Nets inside parts (composed ICs). While parts are built they get
   * placeholder indices −1, −2, …; afterwards they are numbered after every
   * schematic net, so `nets` (and everything indexed by it) never sees them.
   */
  const internalNets: string[] = [];
  let hasDigitalParts = false;
  let hasClock = false;

  const indexFor = (net: Net): number => {
    const existing = netIndex[net.id];
    if (existing !== undefined) return existing;
    const index = nets.length;
    nets.push({ netId: net.id, name: net.name });
    netIndex[net.id] = index;
    return index;
  };

  for (const sheet of doc.schematic.sheets) {
    for (const component of sheet.components) {
      const def = library.get(component.type);
      if (!def?.digital) continue;
      hasDigitalParts = true;
      const pinNet = (pinNumber: string): Net => {
        const pin = component.pins.find((p) => p.number === pinNumber);
        const net = pin ? connectivity.netById.get(connectivity.pinNet.get(pin.id) ?? '') : undefined;
        if (!net) throw new Error(`${component.reference} has no pin ${pinNumber}`);
        return net;
      };
      const isUnconnected = (net: Net) => net.pins.length === 1 && net.wireIds.length === 0 && net.labelIds.length === 0 && net.junctionIds.length === 0;
      const ownInternal = new Map<string, number>();
      const ctx: DigitalContext = {
        reference: component.reference,
        net: (pinNumber) => indexFor(pinNet(pinNumber)),
        optionalNet: (pinNumber) => {
          const net = pinNet(pinNumber);
          return isUnconnected(net) ? null : indexFor(net);
        },
        quantity: (key) => readQuantity(def, component, key),
        text: (key) => readText(def, component, key),
        picoseconds: (key) => {
          const seconds = readQuantity(def, component, key);
          const ps = Math.round(seconds * 1e12);
          if (ps > 1e15) throw new ParameterError(key, 'must be at most 1000 s', 'atMost', { max: '1000 s' });
          return ps;
        },
        internal: (name) => {
          const existing = ownInternal.get(name);
          if (existing !== undefined) return existing;
          internalNets.push(`${component.reference}:${name}`);
          const placeholder = -internalNets.length;
          ownInternal.set(name, placeholder);
          return placeholder;
        },
      };
      let built: DigitalDeviceSpec[];
      try {
        built = def.digital.build(ctx);
        devices.push(...built);
        if (built.some((d) => d.kind === 'clock')) hasClock = true;
        if (def.interaction && built[0]) interactive[component.id] = built[0].name;
        if (def.mcu) mcus.push({ componentId: component.id, reference: component.reference, device: component.reference, board: def.mcu.board, target: def.mcu.target, gpio: def.mcu.gpio });
      } catch (err) {
        if (err instanceof ParameterError) {
          const params = parameterErrorParams(def, component, err);
          diagnostics.push(diagnostic('error', 'INVALID_PARAMETER', `${component.reference}: ${params.label} ${err.message}`, { sheetId: sheet.id, componentIds: [component.id], params }));
          continue;
        }
        throw err;
      }
      // Outputs that come from a tri-state primitive may be released, so several can share a bus.
      const tristateNets = new Set(built.flatMap((d) => (d.kind === 'tristate' ? [d.output] : [])));
      for (const p of def.pins) {
        const net = pinNet(p.number);
        if (p.optional && isUnconnected(net) && p.electrical === 'input') continue;
        const index = indexFor(net);
        const label = `${component.reference}.${p.name}`;
        const rail = def.mcu?.rails[p.number];
        if (rail) {
          if (isUnconnected(net)) continue;
          const list = railsOnNet.get(index) ?? [];
          list.push({ componentId: component.id, label, level: rail });
          railsOnNet.set(index, list);
        } else if (def.digital.outputs.includes(p.number)) {
          const list = outputsOnNet.get(index) ?? [];
          // Tri-state and bidirectional (MCU GPIO) outputs may be released, so they don't count as fighting drivers.
          list.push({ componentId: component.id, label, tristate: tristateNets.has(index) || p.electrical === 'bidirectional', mcu: def.mcu !== undefined && p.electrical === 'bidirectional' });
          outputsOnNet.set(index, list);
        } else {
          const list = inputsOnNet.get(index) ?? [];
          list.push({ componentId: component.id, label });
          inputsOnNet.set(index, list);
        }
      }
    }
  }

  if (!hasDigitalParts) {
    return { hasDigitalParts, spec: null, diagnostics, nets, netIndex, interactive, bridges: [], hasClock, mcus };
  }

  const names = new Set<string>();
  const reported = new Set<string>();
  for (const d of devices) {
    // A composed part names its primitives "U1:…": report the part once, by its reference.
    const name = d.name.split(':')[0]!;
    if (names.has(d.name) && !reported.has(name)) {
      reported.add(name);
      diagnostics.push(diagnostic('error', 'DUPLICATE_REFERENCE', `Two digital parts are named ${name}`, { params: { variant: 'digital', name } }));
    }
    names.add(d.name);
  }

  // Supply rails: ground is a strong 0, power ports a strong 1.
  const bridges: DigitalBuild['bridges'] = [];
  for (let index = 0; index < nets.length; index++) {
    const ref = nets[index]!;
    const net = connectivity.netById.get(ref.netId)!;
    const hasPowerPort = net.pins.some((p) => library.get(p.componentType)?.kind === 'power');
    if (net.isGround) devices.push({ kind: 'constant', name: `#GND:${net.name}`, output: index, value: LOW, strength: 'strong' });
    else if (hasPowerPort) devices.push({ kind: 'constant', name: `#PWR:${net.name}`, output: index, value: HIGH, strength: 'strong' });

    const outputs = outputsOnNet.get(index) ?? [];
    const inputs = inputsOnNet.get(index) ?? [];
    const rails = railsOnNet.get(index) ?? [];
    const analog = net.pins.filter((p) => {
      const def = library.get(p.componentType);
      return def !== undefined && def.kind === 'device' && simulationDomain(def) === 'analog';
    });
    const supplied = net.isGround || hasPowerPort || rails.length > 0;
    const railLevels = new Set(rails.map((r) => r.level));
    if (net.isGround) railLevels.add('low');
    if (hasPowerPort) railLevels.add('high');
    if (railLevels.size > 1) {
      diagnostics.push(
        diagnostic('error', 'SUPPLY_SHORT', `Net ${net.name} connects ${rails.map((r) => r.label).join(', ')} to a supply at a different level: that is a short circuit`, {
          netId: net.id,
          componentIds: [...new Set(rails.map((r) => r.componentId))],
          params: { net: net.name, pins: rails.map((r) => r.label).join(', '), count: rails.length },
        }),
      );
    }
    if (analog.length > 0 && outputs.length > 0 && !supplied) {
      bridges.push({ netId: net.id, index, name: net.name, mcuPins: outputs.filter((o) => o.mcu).map((o) => o.label) });
    } else if (analog.length > 0 && outputs.length === 0 && inputs.length > 0 && !supplied) {
      diagnostics.push(
        diagnostic(
          'error',
          'ANALOG_TO_DIGITAL',
          `${inputs.map((i) => i.label).join(', ')} read${inputs.length === 1 ? 's' : ''} net ${net.name}, which only analog parts drive. Analog → digital interfaces are not supported yet; drive the input from a logic part.`,
          { netId: net.id, componentIds: [...new Set(inputs.map((i) => i.componentId))], params: { inputs: inputs.map((i) => i.label).join(', '), count: inputs.length, net: net.name } },
        ),
      );
    } else if (outputs.length === 0 && inputs.length > 0 && !supplied) {
      diagnostics.push(
        diagnostic('warning', 'UNDRIVEN_INPUT', `${inputs.map((i) => i.label).join(', ')} ${inputs.length === 1 ? 'is' : 'are'} not driven and will read X`, {
          netId: net.id,
          componentIds: [...new Set(inputs.map((i) => i.componentId))],
          params: { inputs: inputs.map((i) => i.label).join(', '), count: inputs.length },
        }),
      );
    }
    const strong = outputs.filter((o) => !o.tristate);
    if (strong.length > 1 || (strong.length > 0 && supplied)) {
      diagnostics.push(
        diagnostic('warning', 'MULTIPLE_DRIVERS', `Net ${net.name} is driven by ${[...strong.map((o) => o.label), ...(supplied ? ['a supply rail'] : [])].join(', ')}; disagreeing drivers resolve to X`, {
          netId: net.id,
          componentIds: [...new Set(strong.map((o) => o.componentId))],
          // With a supply, `drivers` lists the outputs and the message adds "a supply rail".
          params: { ...(supplied ? { variant: 'supply' } : {}), net: net.name, drivers: strong.map((o) => o.label).join(', '), count: strong.length },
        }),
      );
    }
  }

  const hasError = diagnostics.some((d) => d.severity === 'error');
  const offset = nets.length;
  const placed = internalNets.length === 0 ? devices : devices.map((d) => mapDeviceNets(d, (n) => (n < 0 ? offset - n - 1 : n)));
  return {
    hasDigitalParts,
    spec: hasError ? null : { nets: [...nets.map((n) => ({ name: n.name })), ...internalNets.map((name) => ({ name, internal: true }))], devices: placed },
    diagnostics,
    nets,
    netIndex,
    interactive,
    bridges,
    hasClock,
    mcus,
  };
}

/** Collects recorded histories for the given nets (all nets when omitted). */
export function collectTraces(sim: DigitalSimulator, build: DigitalBuild, endPs: number, indices?: number[]): DigitalTraceSet {
  const pick = indices ?? build.nets.map((_, i) => i);
  return {
    endPs,
    nets: pick.map((i) => {
      const h = sim.netHistory(i);
      return { netId: build.nets[i]!.netId, name: build.nets[i]!.name, times: [...h.times], values: [...h.values], truncated: h.truncated };
    }),
  };
}

// ---------------------------------------------------------------------------
// Digital → analog interface

export interface InterfaceSettings {
  vdd: number;
  outputResistance: number;
  edgeTime: number;
}

export function readInterfaceSettings(doc: ProjectDocument, diagnostics: Diagnostic[]): InterfaceSettings | null {
  const cfg = doc.simulation.digital;
  /** `field` names the setting in INVALID_ANALYSIS variants (`interface.<field>.<reason>`). */
  const read = (field: string, label: string, raw: string, unit: string, positive: boolean) => {
    const r = parseEngineering(raw, unit);
    if (!r.ok || (positive && r.value <= 0)) {
      diagnostics.push(
        diagnostic('error', 'INVALID_ANALYSIS', `Digital interface: ${label} ${r.ok ? 'must be greater than 0' : r.error}`, {
          params: r.ok ? { variant: `interface.${field}.positive` } : parseErrorParams(`interface.${field}.`, r.error),
        }),
      );
      return null;
    }
    return r.value;
  };
  const vdd = read('vdd', 'logic-high voltage', cfg.vdd, 'V', true);
  const outputResistance = read('outputResistance', 'output resistance', cfg.outputResistance, 'Ω', true);
  const edgeTime = read('edgeTime', 'edge time', cfg.edgeTime, 's', true);
  return vdd === null || outputResistance === null || edgeTime === null ? null : { vdd, outputResistance, edgeTime };
}

export type BridgeWaveform = { kind: 'dc'; volts: number } | { kind: 'pwl'; points: number[] };

export interface BridgeResult {
  waveforms: Map<string, BridgeWaveform>;
  traces: DigitalTraceSet;
  diagnostics: Diagnostic[];
}

const STATIC_LIMIT_PS = 1e12; // 1 s of simulated time to settle combinational and sequential logic
/**
 * ngspice scans PWL tables linearly each timestep, so dense bridges get slow
 * quadratically (measured: 20k pairs ≈ 2 s, 70k ≈ 20 s). 10k transitions keeps
 * a bridge at ≈ 20k pairs, well inside the default timeout.
 */
const MAX_BRIDGE_TRANSITIONS = 10_000;

/**
 * Runs the logic simulation needed by an analog analysis and turns every
 * bridged net into a source waveform: DC for .op/.dc (the circuit must settle),
 * PWL over [0, tstop] for .tran.
 */
export function simulateBridges(build: DigitalBuild, mode: { kind: 'static' } | { kind: 'transient'; tstop: number }, settings: InterfaceSettings): BridgeResult {
  const diagnostics: Diagnostic[] = [];
  const waveforms = new Map<string, BridgeWaveform>();
  if (!build.spec) return { waveforms, traces: { endPs: 0, nets: [] }, diagnostics };
  if (mode.kind === 'static' && build.hasClock) {
    diagnostics.push(diagnostic('error', 'CLOCK_NEEDS_TRAN', 'Clock generators drive analog parts here: use a transient analysis (an operating point needs a circuit that settles)'));
    return { waveforms, traces: { endPs: 0, nets: [] }, diagnostics };
  }
  const sim = new DigitalSimulator(build.spec, { maxEventsPerRun: 2_000_000 });
  const endPs = mode.kind === 'static' ? STATIC_LIMIT_PS : Math.round(mode.tstop * 1e12);
  const run = sim.runUntil(endPs);
  // A settled static run only needs to show the settling itself.
  const traceEnd = mode.kind === 'static' ? Math.max(1_000_000, Math.ceil(lastChange(sim, build) * 1.25)) : endPs;
  const traces = collectTraces(sim, build, traceEnd);
  if (run.error) {
    diagnostics.push(diagnostic('error', `DIGITAL_${run.error.code}`, `Logic simulation stopped: ${run.error.message}`, { params: { ...run.error.params } }));
    return { waveforms, traces, diagnostics };
  }
  if (mode.kind === 'static' && !run.quiescent) {
    diagnostics.push(diagnostic('error', 'DIGITAL_NOT_STATIC', 'The digital circuit keeps changing, so it has no DC operating point; use a transient analysis'));
    return { waveforms, traces, diagnostics };
  }
  const volts = (v: Logic) => (v === HIGH ? settings.vdd : 0);
  for (const bridge of build.bridges) {
    const h = sim.netHistory(bridge.index);
    const unknownAt = h.values.findIndex((v) => v !== LOW && v !== HIGH);
    if (mode.kind === 'static') {
      const v = sim.value(bridge.index);
      if (v !== LOW && v !== HIGH) {
        diagnostics.push(
          diagnostic('error', 'BRIDGE_UNKNOWN', `Digital output on net ${bridge.name} settles at ${toChar(v)}, which has no defined voltage`, {
            netId: bridge.netId,
            params: { variant: 'static', net: bridge.name, value: toChar(v) },
          }),
        );
        continue;
      }
      waveforms.set(bridge.netId, { kind: 'dc', volts: volts(v) });
      continue;
    }
    if (unknownAt >= 0) {
      diagnostics.push(
        diagnostic('error', 'BRIDGE_UNKNOWN', `Digital output on net ${bridge.name} is ${toChar(h.values[unknownAt]!)} at t = ${formatPs(h.times[unknownAt]!)}, which has no defined voltage (set a power-up state or reset)`, {
          netId: bridge.netId,
          params: { net: bridge.name, value: toChar(h.values[unknownAt]!), time: formatPs(h.times[unknownAt]!) },
        }),
      );
      continue;
    }
    if (h.truncated || h.times.length > MAX_BRIDGE_TRANSITIONS) {
      diagnostics.push(
        diagnostic('error', 'BRIDGE_TOO_BUSY', `Net ${bridge.name} switches too often to bridge into the analog simulation (shorten the analysis or slow the clock)`, {
          netId: bridge.netId,
          params: { net: bridge.name },
        }),
      );
      continue;
    }
    waveforms.set(bridge.netId, { kind: 'pwl', points: pwlPoints(h.times, h.values.map(volts), settings.edgeTime, mode.tstop) });
  }
  return { waveforms, traces, diagnostics };
}

function lastChange(sim: DigitalSimulator, build: DigitalBuild): number {
  let last = 0;
  for (let i = 0; i < build.nets.length; i++) {
    const h = sim.netHistory(i);
    last = Math.max(last, h.times[h.times.length - 1] ?? 0);
  }
  return last;
}

/**
 * PWL corner points from logic transitions: each change at t ramps linearly
 * from the old to the new level over `edge` seconds. Times stay strictly
 * increasing even when transitions come faster than the edge time.
 */
export function pwlPoints(timesPs: readonly number[], volts: readonly number[], edge: number, tstop: number): number[] {
  const out: number[] = [0, volts[0] ?? 0];
  let lastT = 0;
  let lastV = volts[0] ?? 0;
  const push = (t: number, v: number) => {
    const time = t <= lastT ? lastT + Math.max(edge * 1e-3, 1e-15) : t;
    out.push(time, v);
    lastT = time;
    lastV = v;
  };
  for (let i = 1; i < timesPs.length; i++) {
    const t = timesPs[i]! * 1e-12;
    if (t >= tstop) break;
    const v = volts[i]!;
    if (v === lastV) continue;
    if (t > lastT) push(t, lastV);
    push(t + edge, v);
  }
  if (tstop > lastT) push(tstop, lastV);
  return out;
}
