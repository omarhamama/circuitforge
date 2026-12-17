import { parseEngineering, type ComponentInstance, type ProjectDocument } from '@circuitforge/core-model';
import {
  ParameterError,
  type ComponentLibrary,
  type PinCurrentMapping,
  type SpiceContext,
} from '@circuitforge/component-library';
import {
  ELEMENT_NAME_PATTERN,
  GROUND_NODE,
  IR_VERSION,
  MAX_DC_POINTS,
  MAX_ELEMENTS,
  MAX_TRAN_POINTS,
  NODE_NAME_PATTERN,
  type AnalysisSpec,
  type CircuitElement,
  type CircuitIR,
  type ModelCard,
  type SaveRequest,
} from '@circuitforge/shared-types';
import type { Connectivity, Net } from './connectivity';
import type { Diagnostic } from './diagnostics';
import { diagnostic } from './diagnostics';
import { parameterErrorParams, parseErrorParams, readOptionalQuantity, readQuantity, readText } from './params';
import { buildDigitalCircuit, readInterfaceSettings, simulateBridges, type BridgeWaveform, type DigitalBuild, type DigitalTraceSet } from './digital';

/**
 * Converts a schematic into the typed circuit IR sent to the simulation
 * service, plus the bindings needed to map results back onto nets, pins and
 * probes. Nothing here invents values: any problem becomes a diagnostic and
 * `ir` is null when an error prevents simulation.
 */

export interface ComponentBinding {
  componentId: string;
  reference: string;
  sheetId: string;
  elementNames: string[];
  /** SPICE node per pin number. */
  pinNodes: Record<string, string>;
  pinCurrents: Record<string, PinCurrentMapping>;
}

export interface ProbeBinding {
  probeId: string;
  name: string;
  kind: 'voltage' | 'current';
  color: string;
  /** Vector to plot; null when the probe is on ground (constant 0 V). */
  vector: string | null;
  scale: 1 | -1;
  unit: 'V' | 'A';
  label: string;
  error: string | null;
}

/** JSON-serializable mapping from simulation vectors back to the schematic. */
export interface SimulationBindings {
  /** SPICE node name per net id ("0" for ground). */
  netNodes: Record<string, string>;
  /** Net display name per SPICE node. */
  nodeNets: Record<string, { netId: string; name: string }>;
  components: Record<string, ComponentBinding>;
  probes: ProbeBinding[];
  /** Logic traces from the digital half of a mixed simulation. */
  digital?: DigitalTraceSet;
  /** Bridged nets (digital output → analog), by net id → SPICE source name. */
  bridges?: Record<string, string>;
  /** Set when the bridges were given live logic levels (a quasi-static readback of a running simulation). */
  liveLevels?: Record<string, 0 | 1>;
}

export interface NetlistBuild {
  ir: CircuitIR | null;
  diagnostics: Diagnostic[];
  bindings: SimulationBindings;
}

/**
 * Terminals (indices into `nodes`) joined by a DC path through the element.
 * Capacitors and current sources have none; a MOSFET's gate is insulated; a
 * controlled source's control nodes draw no current.
 */
const DC_TERMINALS: Record<CircuitElement['kind'], readonly number[]> = {
  R: [0, 1],
  C: [],
  L: [0, 1],
  V: [0, 1],
  I: [],
  D: [0, 1],
  Q: [0, 1, 2],
  M: [0, 2, 3],
  E: [0, 1],
};

/** Elements that force a voltage between their first two nodes (a loop of them is singular). */
const VOLTAGE_DEFINING: ReadonlySet<CircuitElement['kind']> = new Set(['V', 'L', 'E']);

export function sanitizeTitle(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9 _\-.(),/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return cleaned || 'CircuitForge circuit';
}

function nodeNameForNet(net: Net, used: Set<string>): string {
  if (net.isGround) return GROUND_NODE;
  let base = net.name.replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z]/.test(base)) base = `N_${base}`;
  base = base.slice(0, 60);
  let candidate = base;
  // ngspice is case-insensitive: "Vout" and "VOUT" would collide.
  for (let i = 2; used.has(candidate.toLowerCase()) || !NODE_NAME_PATTERN.test(candidate); i++) {
    candidate = `${base}_${i}`;
    if (i > 10_000) throw new Error('Unable to allocate a node name');
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function elementNameFor(kind: CircuitElement['kind'], reference: string, suffix?: string): string {
  const safe = reference.replace(/[^A-Za-z0-9_]/g, '_');
  const base = safe.toUpperCase().startsWith(kind) ? safe : `${kind}_${safe}`;
  return (suffix ? `${base}_${suffix}` : base).slice(0, 32);
}

export interface CircuitBuildOptions {
  /**
   * Quasi-static readback of a running logic / firmware simulation: the logic
   * level of every bridged net (by net id), applied as DC sources for an
   * operating-point analysis instead of running the logic simulator.
   */
  bridgeLevels?: Record<string, 0 | 1>;
}

export function buildCircuitIR(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary, options: CircuitBuildOptions = {}): NetlistBuild {
  const diagnostics: Diagnostic[] = [];
  const bindings: SimulationBindings = { netNodes: {}, nodeNets: {}, components: {}, probes: [] };
  const usedNodes = new Set<string>(['0']);
  const netNode = (netId: string): string => {
    const existing = bindings.netNodes[netId];
    if (existing) return existing;
    const net = connectivity.netById.get(netId);
    if (!net) throw new Error(`Unknown net ${netId}`);
    const node = nodeNameForNet(net, usedNodes);
    bindings.netNodes[netId] = node;
    bindings.nodeNets[node] = { netId, name: net.name };
    return node;
  };

  const elements: CircuitElement[] = [];
  const models = new Map<string, ModelCard>();
  const saves: SaveRequest[] = [];
  const elementOwner = new Map<string, ComponentInstance>(); // lower-case element name -> component
  const nodeTerminals = new Map<string, { count: number; refs: string[] }>();
  let simulatedCount = 0;

  for (const sheet of doc.schematic.sheets) {
    for (const component of sheet.components) {
      const def = library.get(component.type);
      if (!def) {
        diagnostics.push(
          diagnostic('error', 'UNKNOWN_COMPONENT', `${component.reference}: unknown component type "${component.type}"`, {
            sheetId: sheet.id,
            componentIds: [component.id],
            params: { ref: component.reference, type: component.type },
          }),
        );
        continue;
      }
      if (def.kind !== 'device') continue;
      // Digital parts are simulated by the logic simulator (see the bridge below); boards that are
      // both (a microcontroller board's supply pins) contribute their analog half here.
      if (def.digital && !def.simulation) continue;
      // Imported parts have no model: the simulation runs without them (what they connect is reported if it floats).
      if (!def.simulation && def.category === 'imported') {
        diagnostics.push(
          diagnostic('warning', 'NOT_SIMULATED', `${component.reference} (${def.name}) is an imported part without a simulation model: it is left out of the simulation`, {
            sheetId: sheet.id,
            componentIds: [component.id],
            params: { ref: component.reference, name: def.name },
          }),
        );
        continue;
      }
      if (!def.simulation) {
        diagnostics.push(
          diagnostic('error', 'UNSUPPORTED_COMPONENT', `${component.reference} (${def.name}) has no simulation model`, {
            sheetId: sheet.id,
            componentIds: [component.id],
            params: { ref: component.reference, name: def.name, componentType: def.id },
          }),
        );
        continue;
      }
      const pinNodes: Record<string, string> = {};
      const pinNetIds: Record<string, string> = {};
      for (const pin of component.pins) {
        const netId = connectivity.pinNet.get(pin.id);
        if (!netId) throw new Error(`Pin ${pin.id} has no net`);
        pinNetIds[pin.number] = netId;
        // Mixed parts only get nodes for the pins their analog half uses.
        if (!def.digital) pinNodes[pin.number] = netNode(netId);
      }
      const internalNodes: string[] = [];
      const ctx: SpiceContext = {
        reference: component.reference,
        node(pinNumber) {
          const node = pinNodes[pinNumber] ?? (pinNetIds[pinNumber] ? (pinNodes[pinNumber] = netNode(pinNetIds[pinNumber]!)) : undefined);
          if (!node) throw new Error(`${component.reference} has no pin ${pinNumber}`);
          return node;
        },
        connected(pinNumber) {
          const net = connectivity.netById.get(pinNetIds[pinNumber] ?? '');
          return net !== undefined && (net.pins.length > 1 || net.wireIds.length > 0 || net.labelIds.length > 0 || net.isGround);
        },
        quantity: (key) => readQuantity(def, component, key),
        optionalQuantity: (key) => readOptionalQuantity(def, component, key),
        text: (key) => readText(def, component, key),
        elementName: (kind, suffix) => elementNameFor(kind, component.reference, suffix),
        instanceModelName: (prefix) => `${prefix}_${component.reference.replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 32),
        internalNode(suffix) {
          const node = `X_${component.reference}_${suffix}`.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
          if (usedNodes.has(node.toLowerCase())) throw new Error(`Internal node ${node} collides`);
          usedNodes.add(node.toLowerCase());
          internalNodes.push(node);
          return node;
        },
      };
      let contribution;
      try {
        contribution = def.simulation.build(ctx);
      } catch (err) {
        if (err instanceof ParameterError) {
          const label = def.parameters.find((p) => p.key === err.key)?.label ?? err.key;
          diagnostics.push(
            diagnostic('error', 'INVALID_PARAMETER', `${component.reference}: ${label} ${err.message}`, {
              sheetId: sheet.id,
              componentIds: [component.id],
              params: parameterErrorParams(def, component, err),
            }),
          );
          continue;
        }
        throw err;
      }
      if (contribution.elements.length > 0) simulatedCount++;
      for (const e of contribution.elements) {
        const key = e.name.toLowerCase();
        const owner = elementOwner.get(key);
        if (owner || !ELEMENT_NAME_PATTERN.test(e.name)) {
          diagnostics.push(
            diagnostic(
              'error',
              'DUPLICATE_ELEMENT',
              owner
                ? `${component.reference} and ${owner.reference} map to the same SPICE element name "${e.name}" (references must differ case-insensitively)`
                : `${component.reference}: "${e.name}" is not a valid SPICE element name`,
              {
                sheetId: sheet.id,
                componentIds: owner ? [component.id, owner.id] : [component.id],
                params: owner ? { variant: 'shared', ref: component.reference, other: owner.reference, element: e.name } : { variant: 'invalid', ref: component.reference, element: e.name },
              },
            ),
          );
          continue;
        }
        elementOwner.set(key, component);
        elements.push(e);
        // Each element counts once per node (a MOSFET's bulk tied to its source is one terminal there).
        for (const node of new Set(e.nodes)) {
          const t = nodeTerminals.get(node) ?? { count: 0, refs: [] };
          t.count++;
          if (!t.refs.includes(component.reference)) t.refs.push(component.reference);
          nodeTerminals.set(node, t);
        }
      }
      for (const m of contribution.models) {
        const existing = models.get(m.name);
        if (existing && JSON.stringify(existing) !== JSON.stringify(m)) {
          diagnostics.push(diagnostic('error', 'MODEL_CONFLICT', `Two different models are named ${m.name}`, { componentIds: [component.id], params: { model: m.name } }));
        } else models.set(m.name, m);
      }
      saves.push(...contribution.saves);
      bindings.components[component.id] = {
        componentId: component.id,
        reference: component.reference,
        sheetId: sheet.id,
        elementNames: contribution.elements.map((e) => e.name),
        pinNodes,
        pinCurrents: contribution.pinCurrents,
      };
    }
  }

  // Digital parts: digital → analog bridges become sources behind an output resistance.
  const digital = buildDigitalCircuit(doc, connectivity, library);
  if (digital.hasDigitalParts) {
    diagnostics.push(...digital.diagnostics.filter((d) => d.severity === 'error' || d.code === 'UNDRIVEN_INPUT'));
    if (digital.bridges.length > 0 && !diagnostics.some((d) => d.severity === 'error')) {
      const settings = readInterfaceSettings(doc, diagnostics);
      const mode = options.bridgeLevels ? null : bridgeMode(doc, diagnostics);
      const mcuBridges = digital.bridges.filter((b) => b.mcuPins.length > 0);
      let result: { waveforms: Map<string, BridgeWaveform>; diagnostics: Diagnostic[]; traces?: DigitalTraceSet } | null = null;
      if (settings && options.bridgeLevels) {
        result = levelBridges(digital.bridges, options.bridgeLevels, settings.vdd, doc.simulation.activeAnalysis);
        bindings.liveLevels = options.bridgeLevels;
      } else if (settings && mode && mcuBridges.length > 0) {
        const pins = mcuBridges.flatMap((b) => b.mcuPins);
        diagnostics.push(
          diagnostic(
            'error',
            'MCU_ANALOG',
            `${pins.join(', ')} drive${mcuBridges.length === 1 && mcuBridges[0]!.mcuPins.length === 1 ? 's' : ''} analog parts. Firmware-driven pins can't feed an analog analysis yet: run the firmware live instead — the analog parts then follow it through DC operating points.`,
            { netId: mcuBridges[0]!.netId, params: { pins: pins.join(', '), count: pins.length } },
          ),
        );
      } else if (settings && mode) {
        result = simulateBridges(digital, mode, settings);
      }
      if (result && settings) {
        diagnostics.push(...result.diagnostics);
        if (result.traces) bindings.digital = result.traces;
        bindings.bridges = {};
        digital.bridges.forEach((bridge, i) => {
          const wave = result.waveforms.get(bridge.netId);
          if (!wave) return;
          let base = `DA${i + 1}`;
          while (elementOwner.has(`v_${base}`.toLowerCase()) || elementOwner.has(`r_${base}`.toLowerCase())) base += '_';
          const internal = `X_${base}`;
          usedNodes.add(internal.toLowerCase());
          const node = netNode(bridge.netId);
          const source: CircuitElement =
            wave.kind === 'dc'
              ? { kind: 'V', name: `V_${base}`, nodes: [internal, GROUND_NODE], dc: wave.volts }
              : { kind: 'V', name: `V_${base}`, nodes: [internal, GROUND_NODE], dc: wave.points[1] ?? 0, waveform: { type: 'pwl', points: wave.points } };
          const resistor: CircuitElement = { kind: 'R', name: `R_${base}`, nodes: [internal, node], resistance: settings.outputResistance };
          for (const e of [source, resistor]) {
            elements.push(e);
            for (const n of new Set(e.nodes)) {
              const t = nodeTerminals.get(n) ?? { count: 0, refs: [] };
              t.count++;
              t.refs.push(`${bridge.name} (digital output)`);
              nodeTerminals.set(n, t);
            }
          }
          bindings.bridges![bridge.netId] = source.name;
          simulatedCount++;
        });
      }
    }
  }

  if (simulatedCount === 0 && !diagnostics.some((d) => d.severity === 'error')) {
    diagnostics.push(
      digital.hasDigitalParts
        ? diagnostic('error', 'EMPTY_CIRCUIT', 'This circuit is digital only: choose the Logic analysis (analog analyses need analog parts)', { params: { variant: 'digitalOnly' } })
        : diagnostic('error', 'EMPTY_CIRCUIT', 'The schematic has no simulatable components'),
    );
  }

  // Ground reference
  const groundNet = connectivity.nets.find((n) => n.isGround);
  const groundUsed = (nodeTerminals.get(GROUND_NODE)?.count ?? 0) > 0;
  if (simulatedCount > 0 && !groundUsed) {
    diagnostics.push(
      diagnostic(
        'error',
        'MISSING_GROUND',
        groundNet
          ? 'The ground symbol is not connected to any simulated component'
          : 'No ground reference: place a Ground symbol and connect it to the circuit',
        groundNet ? { netId: groundNet.id, params: { variant: 'unconnected' } } : {},
      ),
    );
  }

  // Topology checks are only meaningful when every component produced its
  // elements; otherwise a skipped part would show up as false floating nodes.
  const topologyValid = !diagnostics.some((d) => d.severity === 'error');

  // Floating nodes: a node touched by a single element.
  for (const [node, t] of topologyValid ? nodeTerminals : []) {
    if (node === GROUND_NODE || t.count > 1) continue;
    const netInfo = bindings.nodeNets[node];
    const net = netInfo ? connectivity.netById.get(netInfo.netId) : undefined;
    const pinText = net?.pins.map((p) => `${p.reference}.${p.pinNumber}`).join(', ') ?? t.refs.join(', ');
    diagnostics.push(
      diagnostic('error', 'FLOATING_NODE', `Floating node: net ${netInfo?.name ?? node} connects to only one terminal (${pinText})`, {
        netId: netInfo?.netId,
        componentIds: net ? unique(net.pins.map((p) => p.componentId)) : [],
        params: { net: netInfo?.name ?? node, pins: pinText },
      }),
    );
  }

  // Loops of voltage sources / inductors (and controlled-source outputs) make the DC matrix singular.
  if (topologyValid) {
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      while (parent.has(x) && parent.get(x) !== x) x = parent.get(x)!;
      return x;
    };
    for (const e of elements) {
      if (!VOLTAGE_DEFINING.has(e.kind)) continue;
      const [a, b] = e.nodes as [string, string, ...string[]];
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) {
        const owner = elementOwner.get(e.name.toLowerCase());
        diagnostics.push(
          diagnostic('error', 'VOLTAGE_LOOP', `${owner?.reference ?? e.name} closes a loop of voltage sources and/or inductors (singular circuit)`, {
            componentIds: owner ? [owner.id] : [],
            params: { ref: owner?.reference ?? e.name },
          }),
        );
      } else parent.set(ra, rb);
    }
  }

  // Analysis
  const analysis = buildAnalysis(doc, bindings, diagnostics, library);

  // DC path to ground (required unless transient with initial conditions).
  if (groundUsed && topologyValid) {
    const adjacency = new Map<string, Set<string>>();
    const link = (a: string, b: string) => {
      if (!adjacency.has(a)) adjacency.set(a, new Set());
      if (!adjacency.has(b)) adjacency.set(b, new Set());
      adjacency.get(a)!.add(b);
      adjacency.get(b)!.add(a);
    };
    for (const e of elements) {
      const terminals = DC_TERMINALS[e.kind].map((i) => e.nodes[i]!);
      for (let i = 1; i < terminals.length; i++) link(terminals[0]!, terminals[i]!);
    }
    const reached = new Set<string>([GROUND_NODE]);
    const queue = [GROUND_NODE];
    while (queue.length > 0) {
      const cur = queue.pop()!;
      for (const next of adjacency.get(cur) ?? []) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    const uic = analysis?.type === 'tran' && analysis.uic === true;
    for (const node of nodeTerminals.keys()) {
      if (reached.has(node)) continue;
      const netInfo = bindings.nodeNets[node];
      if ((nodeTerminals.get(node)?.count ?? 0) <= 1) continue; // already reported as floating
      diagnostics.push(
        diagnostic(
          uic ? 'warning' : 'error',
          'NO_DC_PATH',
          `Net ${netInfo?.name ?? node} has no DC path to ground (only capacitors or current sources connect it)${uic ? '' : '. Add a path to ground or use initial conditions in transient analysis'}`,
          { netId: netInfo?.netId, params: uic ? { variant: 'initialConditions', net: netInfo?.name ?? node } : { net: netInfo?.name ?? node } },
        ),
      );
    }
  }

  if (elements.length > MAX_ELEMENTS) {
    diagnostics.push(diagnostic('error', 'TOO_LARGE', `The circuit has ${elements.length} SPICE elements (limit ${MAX_ELEMENTS})`, { params: { count: elements.length, limit: MAX_ELEMENTS } }));
  }

  bindings.probes = bindProbes(doc, connectivity, bindings);

  const hasError = diagnostics.some((d) => d.severity === 'error');
  const ir: CircuitIR | null =
    hasError || !analysis
      ? null
      : {
          irVersion: IR_VERSION,
          title: sanitizeTitle(doc.meta.name),
          elements,
          models: [...models.values()],
          analysis,
          saves: dedupeSaves(saves),
        };
  return { ir, diagnostics: dedupeDiagnostics(diagnostics), bindings };
}

function buildAnalysis(doc: ProjectDocument, bindings: SimulationBindings, diagnostics: Diagnostic[], library: ComponentLibrary): AnalysisSpec | null {
  const cfg = doc.simulation;
  /** `field` names the setting in INVALID_ANALYSIS variants (`<field>.<parse reason>`). */
  const num = (field: string, label: string, raw: string, unit: string): number | null => {
    const parsed = parseEngineering(raw, unit);
    if (!parsed.ok) {
      diagnostics.push(diagnostic('error', 'INVALID_ANALYSIS', `${label}: ${parsed.error}`, { params: parseErrorParams(`${field}.`, parsed.error) }));
      return null;
    }
    return parsed.value;
  };
  switch (cfg.activeAnalysis) {
    case 'digital':
      diagnostics.push(diagnostic('error', 'INVALID_ANALYSIS', 'Logic simulation runs in the logic simulator, not ngspice', { params: { variant: 'logicInNgspice' } }));
      return null;
    case 'op':
      return { type: 'op' };
    case 'dc': {
      const sourceRef = cfg.dc.source.trim();
      const binding = Object.values(bindings.components).find((c) => c.reference === sourceRef);
      // Only source parts can be swept: other parts' V elements are internal (0 V current senses, references).
      const isSource = binding !== undefined && library.get(findComponent(doc, binding.componentId)?.type ?? '')?.category === 'sources';
      const element = isSource ? binding.elementNames.find((name) => /^[VI]/i.test(name)) : undefined;
      if (!sourceRef || !element) {
        diagnostics.push(
          sourceRef
            ? diagnostic('error', 'INVALID_ANALYSIS', `DC sweep source "${sourceRef}" is not a voltage or current source in this circuit`, { params: { variant: 'sweepSource', source: sourceRef } })
            : diagnostic('error', 'INVALID_ANALYSIS', 'Choose a source to sweep for the DC sweep analysis', { params: { variant: 'sweepSourceMissing' } }),
        );
        return null;
      }
      const unit = element.toUpperCase().startsWith('I') ? 'A' : 'V';
      const start = num('sweepStart', 'Sweep start', cfg.dc.start, unit);
      const stop = num('sweepStop', 'Sweep stop', cfg.dc.stop, unit);
      const step = num('sweepStep', 'Sweep step', cfg.dc.step, unit);
      if (start === null || stop === null || step === null) return null;
      if (step === 0 || (stop - start) * step < 0) {
        diagnostics.push(diagnostic('error', 'INVALID_ANALYSIS', 'Sweep step must be non-zero and point from start toward stop', { params: { variant: 'sweepDirection' } }));
        return null;
      }
      const points = Math.floor(Math.abs((stop - start) / step)) + 1;
      if (points > MAX_DC_POINTS) {
        diagnostics.push(
          diagnostic('error', 'INVALID_ANALYSIS', `DC sweep has ${points} points (limit ${MAX_DC_POINTS}); increase the step`, { params: { variant: 'sweepPoints', count: points, limit: MAX_DC_POINTS } }),
        );
        return null;
      }
      return { type: 'dc', source: element, start, stop, step };
    }
    case 'tran': {
      const tstop = num('stopTime', 'Stop time', cfg.tran.tstop, 's');
      const tstep = num('timeStep', 'Time step', cfg.tran.tstep, 's');
      const tstart = cfg.tran.tstart.trim() === '' ? 0 : num('startTime', 'Start time', cfg.tran.tstart, 's');
      if (tstop === null || tstep === null || tstart === null) return null;
      if (tstop <= 0 || tstep <= 0) {
        diagnostics.push(diagnostic('error', 'INVALID_ANALYSIS', 'Stop time and time step must be greater than zero', { params: { variant: 'tranPositive' } }));
        return null;
      }
      if (tstart < 0 || tstart >= tstop) {
        diagnostics.push(diagnostic('error', 'INVALID_ANALYSIS', 'Start time must be between 0 and the stop time', { params: { variant: 'tranStart' } }));
        return null;
      }
      if (tstop / tstep > MAX_TRAN_POINTS) {
        diagnostics.push(
          diagnostic('error', 'INVALID_ANALYSIS', `Transient analysis would produce ${Math.round(tstop / tstep)} points (limit ${MAX_TRAN_POINTS}); increase the time step`, {
            params: { variant: 'tranPoints', count: Math.round(tstop / tstep), limit: MAX_TRAN_POINTS },
          }),
        );
        return null;
      }
      // tmax = tstep bounds the internal timestep so the output resolves the requested grid.
      return { type: 'tran', tstep, tstop, tstart, tmax: tstep, uic: cfg.tran.uic };
    }
  }
}

function bindProbes(doc: ProjectDocument, connectivity: Connectivity, bindings: SimulationBindings): ProbeBinding[] {
  const out: ProbeBinding[] = [];
  for (const sheet of doc.schematic.sheets) {
    for (const probe of sheet.probes) {
      const base = { probeId: probe.id, name: probe.name, kind: probe.kind, color: probe.color } as const;
      if (probe.kind === 'voltage') {
        const netId = connectivity.netAt(sheet.id, probe.position);
        const net = netId ? connectivity.netById.get(netId) : undefined;
        const node = netId ? bindings.netNodes[netId] : undefined;
        if (!net || node === undefined) {
          out.push({ ...base, vector: null, scale: 1, unit: 'V', label: `${probe.name}`, error: 'Probe is not on a simulated net' });
        } else {
          out.push({
            ...base,
            vector: node === GROUND_NODE ? null : `v(${node.toLowerCase()})`,
            scale: 1,
            unit: 'V',
            label: `${probe.name}: V(${net.name})`,
            error: null,
          });
        }
        continue;
      }
      const hit = findPinAt(sheet.components, probe.position);
      const binding = hit ? bindings.components[hit.component.id] : undefined;
      const mapping = hit && binding ? binding.pinCurrents[hit.pinNumber] : undefined;
      if (!hit) {
        out.push({ ...base, vector: null, scale: 1, unit: 'A', label: probe.name, error: 'Current probes must be placed on a component pin' });
      } else if (!mapping) {
        out.push({ ...base, vector: null, scale: 1, unit: 'A', label: probe.name, error: `Current into ${hit.component.reference}.${hit.pinNumber} is not available` });
      } else {
        out.push({ ...base, vector: mapping.vector, scale: mapping.scale, unit: 'A', label: `${probe.name}: I(${hit.component.reference}.${hit.pinNumber})`, error: null });
      }
    }
  }
  return out;
}

function findComponent(doc: ProjectDocument, componentId: string): ComponentInstance | undefined {
  for (const sheet of doc.schematic.sheets) {
    const found = sheet.components.find((c) => c.id === componentId);
    if (found) return found;
  }
  return undefined;
}

function findPinAt(components: ComponentInstance[], p: { x: number; y: number }) {
  for (const component of components) {
    for (const pin of component.pins) {
      if (pin.position.x === p.x && pin.position.y === p.y) return { component, pinNumber: pin.number };
    }
  }
  return null;
}

function dedupeSaves(saves: SaveRequest[]): SaveRequest[] {
  const seen = new Set<string>();
  return saves.filter((s) => {
    const key = `${s.device.toLowerCase()}[${s.quantity}]`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** DC bridge sources from given logic levels (live readback); every bridge needs a level. */
function levelBridges(bridges: DigitalBuild['bridges'], levels: Record<string, 0 | 1>, vdd: number, analysis: ProjectDocument['simulation']['activeAnalysis']) {
  const diagnostics: Diagnostic[] = [];
  const waveforms = new Map<string, BridgeWaveform>();
  if (analysis !== 'op') diagnostics.push(diagnostic('error', 'INVALID_ANALYSIS', 'Live bridge levels can only be solved as a DC operating point', { params: { variant: 'liveLevels' } }));
  const known = new Set(bridges.map((b) => b.netId));
  for (const netId of Object.keys(levels)) {
    if (!known.has(netId)) diagnostics.push(diagnostic('error', 'BRIDGE_LEVEL_UNKNOWN', `Net ${netId} is not a digital → analog interface in this circuit`, { params: { net: netId } }));
  }
  for (const b of bridges) {
    const level = levels[b.netId];
    if (level === undefined) diagnostics.push(diagnostic('error', 'BRIDGE_LEVEL_MISSING', `No logic level given for net ${b.name}`, { netId: b.netId, params: { net: b.name } }));
    else waveforms.set(b.netId, { kind: 'dc', volts: level === 1 ? vdd : 0 });
  }
  return { waveforms, diagnostics };
}

/** Bridges are DC for .op/.dc and PWL over the window for .tran. */
function bridgeMode(doc: ProjectDocument, diagnostics: Diagnostic[]): { kind: 'static' } | { kind: 'transient'; tstop: number } | null {
  if (doc.simulation.activeAnalysis !== 'tran') return { kind: 'static' };
  const parsed = parseEngineering(doc.simulation.tran.tstop, 's');
  if (!parsed.ok || parsed.value <= 0) {
    diagnostics.push(
      diagnostic('error', 'INVALID_ANALYSIS', `Stop time: ${parsed.ok ? 'must be greater than zero' : parsed.error}`, {
        params: parsed.ok ? { variant: 'stopTime.positive' } : parseErrorParams('stopTime.', parsed.error),
      }),
    );
    return null;
  }
  return { kind: 'transient', tstop: parsed.value };
}

function dedupeDiagnostics(list: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return list.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)));
}
