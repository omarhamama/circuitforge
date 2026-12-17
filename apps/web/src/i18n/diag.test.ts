import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { createEmptyDocument, mm, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import { checkParameterValue, convertKicadSymbolLibrary, library, libraryWithProjectParts } from '@circuitforge/component-library';
import { DigitalSimulator } from '@circuitforge/digital-simulator';
import { addTrackPath, addVia, buildBoardModel, buildPcbNetlist, getFootprint, PCB_EXAMPLES, runDrc, type DrcViolation } from '@circuitforge/pcb-engine';
import {
  addJunction,
  addLabel,
  addProbe,
  addWirePath,
  buildCircuitIR,
  buildConnectivity,
  buildDigitalCircuit,
  getExample,
  placeComponent,
  runErc,
  type Diagnostic,
} from '@circuitforge/schematic-engine';
import type { I18n } from './client';
import { diagnosticText } from './domain';
import { ar } from './messages/ar';
import { en } from './messages/en';
import { fr } from './messages/fr';

/**
 * The diag templates against the real engines: in English every template
 * gives exactly the engine's message (so English output is unchanged), and
 * French and Arabic have a template for every code and variant the engines
 * produce, with every placeholder filled.
 */

const make = (locale: I18n['locale'], t: unknown) => ({ locale, t }) as unknown as I18n;
const EN = make('en', en);
const LOCALES = [make('fr', fr), make('ar', ar)];
/** Stands in for the English message: if it comes back, the template was missing or incomplete. */
const FALLBACK = '\u0000fallback';

type Coded = Pick<Diagnostic, 'code' | 'message' | 'params'>;
const seen: { source: string; d: Coded }[] = [];

function check(source: string, list: Coded[]) {
  for (const d of list) {
    seen.push({ source, d });
    expect(diagnosticText(EN, { ...d, message: FALLBACK }), `${source} ${d.code} ${JSON.stringify(d.params)}`).toBe(d.message);
    for (const i of LOCALES) {
      const text = diagnosticText(i, { ...d, message: FALLBACK });
      expect(text, `${i.locale} ${source} ${d.code} ${JSON.stringify(d.params)}`).not.toBe(FALLBACK);
      expect(text).not.toMatch(/\{\w+\}/);
    }
  }
}

// ---------------------------------------------------------------------------
// Schematic helpers

class Circuit {
  doc: ProjectDocument = createEmptyDocument('Diagnostics');
  get sheetId() {
    return this.doc.schematic.activeSheetId;
  }
  part(type: string, x: number, y: number, options: { rotation?: Rotation; properties?: Record<string, string>; reference?: string } = {}): string {
    const r = placeComponent(this.doc, library, this.sheetId, type, { x, y }, options);
    this.doc = r.doc;
    return r.id;
  }
  /** Position of a pin ("R1", "2"). */
  pin(reference: string, number: string): Point {
    const c = this.doc.schematic.sheets.flatMap((s) => s.components).find((x) => x.reference === reference);
    const p = c?.pins.find((x) => x.number === number);
    if (!p) throw new Error(`no pin ${reference}.${number}`);
    return p.position;
  }
  wire(...points: Point[]) {
    const path = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
    this.doc = addWirePath(this.doc, this.sheetId, path).doc;
  }
  /** Wires two pins with a dog-leg through `via` (pick a free coordinate). */
  connect(a: [string, string], b: [string, string], viaY?: number) {
    const pa = this.pin(...a);
    const pb = this.pin(...b);
    if (viaY === undefined) this.wire(pa, { x: pb.x, y: pa.y }, pb);
    else this.wire(pa, { x: pa.x, y: viaY }, { x: pb.x, y: viaY }, pb);
  }
  sim(patch: (s: ProjectDocument['simulation']) => void) {
    this.doc = produce(this.doc, (d) => {
      patch(d.simulation);
    });
  }
  erc() {
    return runErc(this.doc, buildConnectivity(this.doc, library), library);
  }
  build(options?: Parameters<typeof buildCircuitIR>[3]) {
    return buildCircuitIR(this.doc, buildConnectivity(this.doc, library), library, options).diagnostics;
  }
  digital() {
    return buildDigitalCircuit(this.doc, buildConnectivity(this.doc, library), library);
  }
}

/** V1 across R1 with ground: a valid analog circuit to hang analysis settings on. */
function divider(resistance = '1k') {
  const c = new Circuit();
  c.part('dc_voltage_source', 0, 0);
  c.part('resistor', 100, 0, { rotation: 90, properties: { resistance } });
  c.part('ground', 0, 60);
  c.wire({ x: 0, y: -30 }, { x: 0, y: -60 }, { x: 100, y: -60 }, { x: 100, y: -30 });
  c.wire({ x: 0, y: 30 }, { x: 0, y: 60 }, { x: 100, y: 60 }, { x: 100, y: 30 });
  return c;
}

/** A NAND fed back to itself with zero delay, enabled by a 1 kHz clock: it cannot settle. */
function oscillator() {
  const c = new Circuit();
  c.part('nand_gate', 0, 0, { properties: { delay: '0' } });
  c.part('clock_source', -200, 100, { properties: { frequency: '1k' } });
  c.connect(['CLK1', 'Y'], ['U1', 'B']);
  c.connect(['U1', 'Y'], ['U1', 'A'], -100);
  return c;
}

const example = (id: string) => {
  const c = new Circuit();
  c.doc = getExample(id)!.build(library);
  return c;
};

describe('schematic diagnostics', () => {
  it('ERC', () => {
    const c = new Circuit();
    // Invalid parameter values, one reason each.
    const bad = ['-5', 'abc', '', '4q', '1e999', 'x'.repeat(70), '4k7Ω', '10 V'];
    bad.forEach((resistance, i) => c.part('resistor', 0, 200 + i * 40, { properties: { resistance } }));
    c.part('potentiometer', 200, 200, { properties: { position: '2' } });
    c.part('power_port', 300, 200, { properties: { net: 'bad net!' } });
    c.part('led', 400, 200, { properties: { color: 'purple' } });
    c.part('and_gate', 500, 200, { properties: { delay: '5' } });
    // Unconnected device pins (named and numbered) and an unconnected port.
    c.part('npn', 600, 200);
    c.part('ground', 700, 200);
    // Duplicate references.
    c.part('capacitor', 800, 200, { reference: 'C9' });
    c.part('capacitor', 800, 300, { reference: 'C9' });
    // A junction on nothing, probes on nothing.
    c.doc = addJunction(c.doc, c.sheetId, { x: 1000, y: 1000 }).doc;
    c.doc = addProbe(c.doc, c.sheetId, 'voltage', { x: 1100, y: 1000 }).doc;
    c.doc = addProbe(c.doc, c.sheetId, 'current', { x: 1200, y: 1000 }).doc;
    // A dangling wire on a single pin, and a net with two names.
    c.part('inductor', 0, 800);
    c.wire(c.pin('L1', '1'), { x: -100, y: 800 });
    c.wire({ x: 1300, y: 1000 }, { x: 1400, y: 1000 });
    c.doc = addLabel(c.doc, c.sheetId, 'ALPHA', { x: 1300, y: 1000 }).doc;
    c.doc = addLabel(c.doc, c.sheetId, 'BETA', { x: 1400, y: 1000 }).doc;
    c.doc = addLabel(c.doc, c.sheetId, 'GAMMA', { x: 1350, y: 1000 }).doc;
    // Unknown type and stored pins that do not match the symbol.
    c.doc = produce(c.doc, (d) => {
      const comps = d.schematic.sheets[0]!.components;
      comps.find((x) => x.reference === 'C9')!.pins[0]!.position.x += 10;
      comps.push({ ...comps[0]!, id: 'cmp_bogus', reference: 'X1', type: 'flux_capacitor' });
    });
    const list = c.erc();
    const codes = new Set(list.map((d) => d.code));
    for (const code of ['INVALID_PARAMETER', 'UNCONNECTED_PIN', 'DUPLICATE_REFERENCE', 'UNUSED_JUNCTION', 'PROBE_UNCONNECTED', 'DANGLING_WIRE', 'NET_NAME_CONFLICT', 'SINGLE_PIN_NET', 'UNKNOWN_COMPONENT', 'PIN_GEOMETRY_MISMATCH'])
      expect(codes, code).toContain(code);
    const variants = new Set(list.filter((d) => d.code === 'INVALID_PARAMETER').map((d) => d.params?.variant));
    for (const v of ['greaterThan', 'notNumber', 'required', 'unexpectedUnit', 'outOfRange', 'tooLong', 'atMost', 'netName', 'chooseOne']) expect(variants, v).toContain(v);
    check('erc', list);
  });

  it('netlist', () => {
    const lists: Diagnostic[][] = [];
    // Simulator parameter errors.
    for (const resistance of ['-5', 'abc', '', '4q', '1e999']) lists.push(divider(resistance).build());
    // Unknown type, missing / unconnected ground, floating node, voltage loop, no DC path.
    {
      const c = divider();
      c.doc = produce(c.doc, (d) => {
        d.schematic.sheets[0]!.components[1]!.type = 'flux_capacitor';
      });
      lists.push(c.build());
    }
    {
      const c = new Circuit();
      lists.push(c.build()); // empty
      c.part('dc_voltage_source', 0, 0);
      c.part('resistor', 100, 0, { rotation: 90 });
      c.wire({ x: 0, y: -30 }, { x: 0, y: -60 }, { x: 100, y: -60 }, { x: 100, y: -30 });
      c.wire({ x: 0, y: 30 }, { x: 0, y: 60 }, { x: 100, y: 60 }, { x: 100, y: 30 });
      lists.push(c.build()); // no ground
      c.part('ground', 300, 300);
      lists.push(c.build()); // ground not connected
    }
    {
      const c = new Circuit();
      c.part('dc_voltage_source', 0, 0);
      c.part('resistor', 100, 0, { rotation: 90 });
      c.part('ground', 0, 60);
      c.wire({ x: 0, y: -30 }, { x: 0, y: -60 }, { x: 100, y: -60 }, { x: 100, y: -30 });
      c.wire({ x: 0, y: 30 }, { x: 0, y: 60 });
      lists.push(c.build()); // floating node
    }
    {
      const c = new Circuit();
      c.part('dc_voltage_source', 0, 0);
      c.part('dc_voltage_source', 100, 0, { properties: { voltage: '3' } });
      c.part('ground', 0, 60);
      c.wire({ x: 0, y: -30 }, { x: 0, y: -60 }, { x: 100, y: -60 }, { x: 100, y: -30 });
      c.wire({ x: 0, y: 30 }, { x: 0, y: 60 }, { x: 100, y: 60 }, { x: 100, y: 30 });
      lists.push(c.build()); // voltage loop
    }
    for (const uic of [false, true]) {
      const c = new Circuit();
      c.part('dc_voltage_source', 0, 0);
      c.part('capacitor', 60, -60);
      c.part('capacitor', 140, 0, { rotation: 90 });
      c.part('ground', 0, 60);
      c.wire({ x: 0, y: -30 }, { x: 0, y: -60 }, { x: 40, y: -60 });
      c.wire({ x: 80, y: -60 }, { x: 140, y: -60 }, { x: 140, y: -20 });
      c.wire({ x: 140, y: 20 }, { x: 140, y: 60 }, { x: 0, y: 60 }, { x: 0, y: 30 });
      c.sim((s) => {
        s.activeAnalysis = 'tran';
        s.tran = { tstop: '1m', tstep: '1u', tstart: '', uic };
      });
      lists.push(c.build()); // no DC path (error, or a warning with initial conditions)
    }
    {
      // Two references that map to the same SPICE element name.
      const c = divider();
      c.part('resistor', 300, 0, { reference: 'r1' });
      lists.push(c.build());
    }
    // Analysis settings.
    const analyses: ((s: ProjectDocument['simulation']) => void)[] = [
      (s) => void (s.activeAnalysis = 'digital'),
      (s) => ((s.activeAnalysis = 'dc'), (s.dc = { source: 'R1', start: '0', stop: '1', step: '0.1' })),
      (s) => ((s.activeAnalysis = 'dc'), (s.dc = { source: '', start: '0', stop: '1', step: '0.1' })),
      (s) => ((s.activeAnalysis = 'dc'), (s.dc = { source: 'V1', start: 'abc', stop: '1x', step: '' })),
      (s) => ((s.activeAnalysis = 'dc'), (s.dc = { source: 'V1', start: '0', stop: '1', step: '-0.1' })),
      (s) => ((s.activeAnalysis = 'dc'), (s.dc = { source: 'V1', start: '0', stop: '1', step: '1n' })),
      (s) => ((s.activeAnalysis = 'tran'), (s.tran = { tstop: '0', tstep: '1u', tstart: '', uic: false })),
      (s) => ((s.activeAnalysis = 'tran'), (s.tran = { tstop: '1m', tstep: '1u', tstart: '2m', uic: false })),
      (s) => ((s.activeAnalysis = 'tran'), (s.tran = { tstop: '1', tstep: '1n', tstart: '', uic: false })),
      (s) => ((s.activeAnalysis = 'tran'), (s.tran = { tstop: 'soon', tstep: '1e999', tstart: '-', uic: false })),
    ];
    for (const patch of analyses) {
      const c = divider();
      c.sim(patch);
      lists.push(c.build());
    }
    const all = lists.flat();
    const codes = new Set(all.map((d) => d.code));
    for (const code of ['INVALID_PARAMETER', 'UNKNOWN_COMPONENT', 'EMPTY_CIRCUIT', 'MISSING_GROUND', 'FLOATING_NODE', 'VOLTAGE_LOOP', 'NO_DC_PATH', 'DUPLICATE_ELEMENT', 'INVALID_ANALYSIS'])
      expect(codes, code).toContain(code);
    const analysisVariants = new Set(all.filter((d) => d.code === 'INVALID_ANALYSIS').map((d) => d.params?.variant));
    for (const v of ['logicInNgspice', 'sweepSource', 'sweepSourceMissing', 'sweepStart.notNumber', 'sweepStop.unexpectedUnit', 'sweepStep.empty', 'sweepDirection', 'sweepPoints', 'tranPositive', 'tranStart', 'tranPoints', 'stopTime.notNumber', 'timeStep.outOfRange'])
      expect(analysisVariants, v).toContain(v);
    check('netlist', all);
  });

  it('logic and the digital → analog interface', () => {
    const lists: Diagnostic[][] = [];
    // Simulator parameter errors (ParameterError from the logic build).
    for (const properties of [{ delay: '-1' }, { delay: 'abc' }, { delay: '' }]) {
      const c = new Circuit();
      c.part('not_gate', 0, 0, { properties });
      lists.push(c.digital().diagnostics);
    }
    {
      const c = new Circuit();
      c.part('clock_source', 0, 0, { properties: { delay: '2000' } });
      c.part('d_flipflop', 200, 0, { properties: { initial: 'Q' } });
      lists.push(c.digital().diagnostics);
    }
    {
      // Undriven inputs (one and two), duplicate digital names, multiple drivers.
      const c = new Circuit();
      c.part('and_gate', 0, 0);
      c.part('not_gate', 200, 0, { reference: 'U9' });
      c.part('not_gate', 200, 200, { reference: 'U9' });
      lists.push(c.digital().diagnostics);
    }
    {
      // Two gate outputs on one net; a gate output on a power net.
      const c = new Circuit();
      c.part('not_gate', 0, 0);
      c.part('not_gate', 0, 200);
      c.part('logic_indicator', 300, 100);
      c.connect(['U1', 'Y'], ['L1', 'A']);
      c.connect(['U2', 'Y'], ['L1', 'A']);
      c.part('not_gate', 0, 400);
      c.part('power_port', 200, 400, { properties: { net: 'VCC' } });
      c.wire(c.pin('U3', 'Y'), { x: 200, y: 400 });
      lists.push(c.digital().diagnostics);
    }
    {
      // An input driven only by analog parts.
      const c = new Circuit();
      c.part('dc_voltage_source', 0, 0);
      c.part('ground', 0, 60);
      c.part('not_gate', 100, -60);
      c.wire({ x: 0, y: -30 }, { x: 0, y: -60 }, { x: 70, y: -60 });
      c.wire({ x: 0, y: 30 }, { x: 0, y: 60 });
      lists.push(c.digital().diagnostics);
    }
    {
      // A board supply pin tied to ground.
      const c = new Circuit();
      c.part('arduino_uno', 0, 0);
      const def = library.require('arduino_uno');
      const high = Object.entries(def.mcu!.rails).find(([, level]) => level === 'high')![0];
      const p = c.pin('U1', high);
      c.part('ground', p.x, p.y + 100);
      c.wire(p, { x: p.x, y: p.y + 100 });
      lists.push(c.digital().diagnostics);
    }
    {
      // Clock into analog parts needs .tran; a bridge that powers up unknown.
      const c = new Circuit();
      c.part('clock_source', 0, 0, { properties: { frequency: '1k' } });
      c.part('resistor', 60, 0);
      c.part('ground', 90, 0);
      lists.push(c.build());
    }
    for (const analysis of ['op', 'tran'] as const) {
      const c = new Circuit();
      c.part('d_flipflop', 0, 0, { properties: { initial: 'X' } });
      c.part('resistor', 70, -20);
      c.part('ground', 100, -20);
      c.sim((s) => {
        s.activeAnalysis = analysis;
        s.tran = { tstop: '1m', tstep: '1u', tstart: '', uic: false };
      });
      lists.push(c.build());
    }
    {
      // A digital-only schematic in an analog analysis; firmware pins into analog parts.
      const counter = example('binary-counter');
      counter.sim((s) => void (s.activeAnalysis = 'op'));
      lists.push(counter.build());
      const blink = example('arduino-blink');
      blink.sim((s) => void (s.activeAnalysis = 'op'));
      lists.push(blink.build());
    }
    {
      // Interface settings; live levels outside an operating point.
      const and = example('and-gate-led');
      and.sim((s) => {
        s.activeAnalysis = 'op';
        s.digital = { ...s.digital, vdd: '0', outputResistance: 'abc', edgeTime: '' };
      });
      lists.push(and.build());
      const live = example('and-gate-led');
      live.sim((s) => {
        s.activeAnalysis = 'tran';
        s.tran = { tstop: '0', tstep: '1u', tstart: '', uic: false };
      });
      lists.push(live.build());
      lists.push(live.build({ bridgeLevels: { 'net:nowhere': 1 } }));
    }
    {
      // A zero-delay loop that never settles, a clock too fast for the event budget, one too busy to bridge.
      const zeroDelay = oscillator();
      zeroDelay.part('resistor', 200, 0);
      zeroDelay.part('ground', 230, 0);
      zeroDelay.connect(['U1', 'Y'], ['R1', '1']);
      zeroDelay.sim((s) => {
        s.activeAnalysis = 'tran';
        s.tran = { tstop: '2m', tstep: '1u', tstart: '', uic: false };
      });
      lists.push(zeroDelay.build());
      for (const frequency of ['1G', '10Meg']) {
        const c = new Circuit();
        c.part('clock_source', 0, 0, { properties: { frequency } });
        c.part('resistor', 60, 0);
        c.part('ground', 90, 0);
        c.sim((s) => {
          s.activeAnalysis = 'tran';
          s.tran = { tstop: '10m', tstep: '1u', tstart: '', uic: false };
        });
        lists.push(c.build());
      }
      // Never static: a flip-flop that keeps presetting and clearing itself through two inverters.
      const c = new Circuit();
      c.part('d_flipflop', 0, 0, { properties: { initial: '1' } });
      c.part('not_gate', 200, -200, { properties: { delay: '1m' } });
      c.part('not_gate', 200, 200, { properties: { delay: '1m' } });
      c.connect(['U1', 'Q'], ['U2', 'A']);
      c.connect(['U1', 'QN'], ['U3', 'A']);
      c.wire(c.pin('U2', 'Y'), { x: 300, y: -200 }, { x: 300, y: 120 }, { x: 0, y: 120 }, c.pin('U1', 'CLR'));
      c.wire(c.pin('U3', 'Y'), { x: 320, y: 200 }, { x: 320, y: -120 }, { x: 0, y: -120 }, c.pin('U1', 'PRE'));
      c.part('resistor', 500, 0);
      c.part('ground', 530, 0);
      c.wire(c.pin('U2', 'Y'), { x: 300, y: -260 }, { x: 470, y: -260 }, c.pin('R1', '1'));
      c.sim((s) => void (s.activeAnalysis = 'op'));
      lists.push(c.build());
    }
    const all = lists.flat();
    const codes = new Set(all.map((d) => d.code));
    for (const code of [
      'INVALID_PARAMETER',
      'UNDRIVEN_INPUT',
      'DUPLICATE_REFERENCE',
      'MULTIPLE_DRIVERS',
      'ANALOG_TO_DIGITAL',
      'SUPPLY_SHORT',
      'CLOCK_NEEDS_TRAN',
      'BRIDGE_UNKNOWN',
      'EMPTY_CIRCUIT',
      'MCU_ANALOG',
      'INVALID_ANALYSIS',
      'BRIDGE_LEVEL_UNKNOWN',
      'BRIDGE_LEVEL_MISSING',
      'DIGITAL_OSCILLATION',
      'DIGITAL_EVENT_LIMIT',
      'DIGITAL_NOT_STATIC',
      'BRIDGE_TOO_BUSY',
    ])
      expect(codes, code).toContain(code);
    check('digital', all);
  });

  it('logic-simulator run errors on their own', () => {
    const fast = new Circuit();
    fast.part('clock_source', 0, 0, { properties: { frequency: '1G' } });
    fast.part('logic_indicator', 100, 0);
    fast.connect(['CLK1', 'Y'], ['L1', 'A']);
    for (const c of [oscillator(), fast]) {
      const sim = new DigitalSimulator(c.digital().spec!, { maxEventsPerRun: 10_000 });
      const run = sim.runUntil(1e9);
      expect(run.error).not.toBeNull();
      check('logic run', [{ code: run.error!.code, message: run.error!.message, params: run.error!.params }]);
    }
  });

  it('parameter values in the properties panel', () => {
    const list: Coded[] = [];
    for (const def of library.all()) {
      for (const param of def.parameters) {
        for (const raw of ['', 'abc', '-1e999', '1e999', '4q', 'x'.repeat(300), 'bad net!', '1e9', '-1']) {
          const issue = checkParameterValue(param, raw);
          if (issue) list.push({ code: 'PARAMETER_VALUE', message: issue.message, params: { ...issue.params, variant: issue.reason } });
        }
      }
    }
    expect(new Set(list.map((d) => d.params!.variant)).size).toBeGreaterThan(6);
    check('properties', list);
  });
});

// ---------------------------------------------------------------------------
// PCB

function drc(doc: ProjectDocument): DrcViolation[] {
  const conn = buildConnectivity(doc, library);
  const netlist = buildPcbNetlist(doc, conn, library, getFootprint, doc.pcb!.settings.logicSupplyNet);
  return runDrc(buildBoardModel(doc.pcb!, getFootprint, netlist.padNet));
}

describe('DRC', () => {
  const base = PCB_EXAMPLES[0]!.build(library);
  const pcb = (doc: ProjectDocument, patch: (p: NonNullable<ProjectDocument['pcb']>) => void) =>
    produce(doc, (d) => {
      patch(d.pcb!);
    });

  it('the routed example passes', () => {
    expect(drc(base)).toEqual([]);
  });

  it('every violation', () => {
    const lists: DrcViolation[][] = [];
    // Tight rules: clearance, edge, hole, track width, silkscreen.
    let doc = addVia(base, { x: mm(10), y: mm(10) }, 'VCC').doc;
    doc = addVia(doc, { x: mm(12), y: mm(3) }, '').doc;
    doc = addTrackPath(doc, [{ x: mm(3), y: mm(17) }, { x: mm(8), y: mm(17) }], 'F.Cu', mm(0.3), '').doc;
    lists.push(
      drc(
        pcb(doc, (p) => {
          Object.assign(p.rules, { clearance: mm(3), edgeClearance: mm(4), holeClearance: mm(20), minTrackWidth: mm(1), minViaDiameter: mm(2), minViaDrill: mm(1), minAnnularRing: mm(1), silkClearance: mm(3) });
        }),
      ),
    );
    // Shorts, and unconnected copper touching nets.
    {
      const m = buildBoardModel(base.pcb!, getFootprint, buildPcbNetlist(base, buildConnectivity(base, library), library, getFootprint, base.pcb!.settings.logicSupplyNet).padNet);
      const pad = (ref: string, n: string) => m.pads.find((x) => x.reference === ref && x.number === n)!.center;
      lists.push(drc(addTrackPath(base, [pad('J1', '1'), pad('D1', '1')], 'F.Cu', mm(0.3), 'VCC').doc)); // VCC track across GND copper
      lists.push(drc(addTrackPath(base, [pad('R1', '1'), pad('R1', '2')], 'F.Cu', mm(0.3), '').doc)); // bare track joining two nets
      lists.push(drc(addVia(base, pad('R1', '2'), 'GND').doc));
    }
    // Unrouted connections; a footprint off the board, overlapping courtyards; a hole outside; missing footprint.
    lists.push(drc(pcb(base, (p) => void (p.tracks = []))));
    lists.push(
      drc(
        pcb(base, (p) => {
          p.footprints.find((f) => f.reference === 'D1')!.position = { x: mm(30.5), y: mm(10) };
          p.footprints.find((f) => f.reference === 'R1')!.position = { x: mm(5), y: mm(11) };
          p.holes[0]!.position = { x: mm(40), y: mm(3) };
          p.holes.push({ id: 'mh_plated', position: { x: mm(-5), y: mm(5) }, drill: mm(1), plated: true, padDiameter: mm(2), net: '' });
          p.holes.push({ id: 'mh_net', position: { x: mm(45), y: mm(5) }, drill: mm(1), plated: true, padDiameter: mm(2), net: 'GND' });
        }),
      ),
    );
    lists.push(drc(pcb(base, (p) => void (p.footprints.find((f) => f.reference === 'R1')!.footprint = 'No_Such_Footprint'))));
    lists.push(drc(pcb(base, (p) => void (p.board.outline = [{ x: 0, y: 0 }, { x: mm(10), y: 0 }]))));
    const all = lists.flat();
    const codes = new Set(all.map((v) => v.code));
    for (const code of [
      'BOARD_OUTLINE',
      'MISSING_FOOTPRINT',
      'OUTSIDE_BOARD',
      'COURTYARD_OVERLAP',
      'TRACK_WIDTH',
      'VIA_DIAMETER',
      'VIA_DRILL',
      'ANNULAR_RING',
      'CLEARANCE',
      'SHORT',
      'HOLE_CLEARANCE',
      'COPPER_OUTSIDE',
      'EDGE_CLEARANCE',
      'UNROUTED',
      'DANGLING_TRACK',
      'SILK_OVER_PAD',
    ])
      expect(codes, code).toContain(code);
    check('drc', all);
  });
});

// ---------------------------------------------------------------------------
// Coverage: every code the engines can emit has a template in every language.

const PACKAGES = join(__dirname, '../../../../packages');

/** Codes passed to diagnostic(…) / violation(…) as string literals, plus the logic simulator's codes. */
function engineCodes(): string[] {
  const codes = new Set<string>();
  const scan = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__' && entry.name !== 'node_modules') scan(path);
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
        const text = readFileSync(path, 'utf8');
        for (const m of text.matchAll(/\b(?:diagnostic|violation)\(\s*(?:'(?:error|warning|info)'|[^,]+),\s*'([A-Z0-9_]+)'/g)) codes.add(m[1]!);
      }
    }
  };
  for (const pkg of ['schematic-engine', 'pcb-engine']) scan(join(PACKAGES, pkg, 'src'));
  const simulator = readFileSync(join(PACKAGES, 'digital-simulator/src/simulator.ts'), 'utf8');
  const simCodes = /export type SimulatorErrorCode = ([^;]+);/.exec(simulator)![1]!.match(/'([A-Z_]+)'/g)!.map((s) => s.slice(1, -1));
  for (const code of simCodes) {
    codes.add(code); // the simulator's own error
    codes.add(`DIGITAL_${code}`); // as a diagnostic (`DIGITAL_${run.error.code}`)
  }
  return [...codes].sort();
}

describe('imported parts', () => {
  it('an imported part is left out of the simulation with a warning', () => {
    const lib = `(kicad_symbol_lib (version 20241209)
      (symbol "Probe_Part" (property "Reference" "U" (at 0 5 0)) (property "Value" "Probe_Part" (at 0 -5 0))
        (symbol "Probe_Part_1_1" (rectangle (start -2.54 2.54) (end 2.54 -2.54) (fill (type background)))
          (pin passive line (at -5.08 0 0) (length 2.54) (name "A") (number "1"))
          (pin passive line (at 5.08 0 180) (length 2.54) (name "B") (number "2")))))`;
    const { symbols } = convertKicadSymbolLibrary(lib, 'probe.kicad_sym');
    let doc = produce(createEmptyDocument('imported'), (d) => void (d.library.symbols = symbols));
    const parts = libraryWithProjectParts(library, doc.library);
    doc = placeComponent(doc, parts, doc.schematic.activeSheetId, symbols[0]!.id, { x: 0, y: 0 }).doc;
    const diagnostics = buildCircuitIR(doc, buildConnectivity(doc, parts), parts).diagnostics.filter((d) => d.code === 'NOT_SIMULATED');
    expect(diagnostics).toHaveLength(1);
    check('imported part', diagnostics);
  });
});

describe('coverage', () => {
  const codes = engineCodes();

  it('finds the engine codes', () => {
    expect(codes.length).toBeGreaterThan(45);
    for (const code of ['UNCONNECTED_PIN', 'INVALID_ANALYSIS', 'MCU_ANALOG', 'CLEARANCE', 'UNROUTED', 'DIGITAL_OSCILLATION']) expect(codes).toContain(code);
  });

  it.each([
    ['en', en],
    ['fr', fr],
    ['ar', ar],
  ] as const)('%s has an entry for every engine code', (_, messages) => {
    const diag = messages.diag as Record<string, unknown>;
    const missing = codes.filter((code) => !(code in diag));
    expect(missing).toEqual([]);
  });

  it('no entry is left over from a removed code', () => {
    const extra = Object.keys(en.diag).filter((code) => !codes.includes(code) && code !== 'PARAMETER_VALUE');
    expect(extra).toEqual([]);
  });

  it('every code was checked against the engine message, except the few no test circuit reaches', () => {
    const checked = new Set(seen.map((s) => s.d.code));
    const unreached = codes.filter((code) => !checked.has(code));
    // UNSUPPORTED_COMPONENT: every device has a model; MODEL_CONFLICT: models are per instance;
    // TOO_LARGE: needs > 5000 SPICE elements.
    expect(unreached).toEqual(['MODEL_CONFLICT', 'TOO_LARGE', 'UNSUPPORTED_COMPONENT']);
  });
});
