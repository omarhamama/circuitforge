import type { ProjectDocument } from '@circuitforge/core-model';
import { TestCircuit } from './helpers';

/**
 * Small schematics built with the analog-IC parts. Their netlists are the
 * shared fixtures tests/fixtures/simulation/{name}.ir.json (checked in
 * analog-ics.test.ts), which the simulation service's tests run through
 * ngspice and compare with closed-form results.
 */

type Sim = ProjectDocument['simulation'];

function withAnalysis(c: TestCircuit, name: string, sim: Partial<Sim>): TestCircuit {
  c.doc = { ...c.doc, meta: { ...c.doc.meta, name }, simulation: { ...c.doc.simulation, ...sim } };
  return c;
}

const dc = (source: string, start: string, stop: string, step: string): Partial<Sim> => ({ activeAnalysis: 'dc', dc: { source, start, stop, step } });

/** NMOS: V1 = 5 V on the drain, V2 swept on the gate, source to ground. */
function nmosDcSweep(): TestCircuit {
  const c = new TestCircuit();
  c.part('dc_voltage_source', 0, 0, 0, { voltage: '5' }); // V1: + (0,-30), - (0,30)
  c.part('dc_voltage_source', 40, 30, 0, { voltage: '3' }); // V2: + (40,0), - (40,60)
  c.part('nmos', 100, 0); // Q1: D (110,-30), G (70,0), S (110,30)
  c.part('ground', 0, 90);
  c.wire([0, -30], [0, -60], [110, -60], [110, -30]);
  c.wire([40, 0], [70, 0]);
  c.wire([0, 30], [0, 90]);
  c.wire([40, 60], [40, 90], [0, 90]);
  c.wire([110, 30], [110, 90], [40, 90]);
  return withAnalysis(c, 'NMOS DC sweep', dc('V2', '0', '5', '0.25'));
}

/** PMOS mirror of the NMOS sweep: source to ground; V1 (+ to ground) puts the drain at -5 V, V2 (+ to ground) the gate at -V2. */
function pmosDcSweep(): TestCircuit {
  const c = new TestCircuit();
  c.part('dc_voltage_source', 0, 0, 0, { voltage: '5' }); // V1: + (0,-30), - (0,30)
  c.part('dc_voltage_source', 40, -30, 0, { voltage: '3' }); // V2: + (40,-60), - (40,0)
  c.part('pmos', 100, 0); // Q1: S (110,-30), G (70,0), D (110,30)
  c.part('ground', 0, -90);
  c.wire([0, 30], [0, 60], [110, 60], [110, 30]);
  c.wire([40, -60], [40, -90], [0, -90]);
  c.wire([40, 0], [70, 0]);
  c.wire([0, -30], [0, -90]);
  c.wire([110, -30], [110, -90], [40, -90]);
  return withAnalysis(c, 'PMOS DC sweep', dc('V2', '0', '5', '0.25'));
}

/** Inverting amplifier on +-15 V: R1 = 1 k, R2 = 10 k, 2 k load, V3 swept -2..2 V. */
function opampInverting(): TestCircuit {
  const c = new TestCircuit();
  // U1 at (200,0): OUT (240,0), IN- (160,-10), IN+ (160,10), V+ (200,-30), V- (200,30)
  c.part('opamp', 200, 0);
  c.part('dc_voltage_source', 0, 0, 0, { voltage: '0.5' }); // V1 (input): + (0,-30), - (0,30)
  c.part('resistor', 100, -10, 0, { resistance: '1k' }); // R1: (70,-10) (130,-10)
  c.part('resistor', 200, -60, 0, { resistance: '10k' }); // R2: (170,-60) (230,-60)
  c.part('resistor', 280, 30, 90, { resistance: '2k' }); // R3 (load): (280,0) (280,60)
  c.part('dc_voltage_source', 320, -80, 0, { voltage: '15' }); // V2: + (320,-110), - (320,-50)
  c.part('dc_voltage_source', 320, 80, 0, { voltage: '15' }); // V3: + (320,50), - (320,110)
  c.part('ground', 0, 140);
  c.wire([0, -30], [0, -40], [70, -40], [70, -10]);
  c.wire([130, -10], [160, -10]);
  c.wire([150, -10], [150, -60], [170, -60]);
  c.junction(150, -10);
  c.wire([230, -60], [250, -60], [250, 0]);
  c.wire([240, 0], [280, 0]);
  c.junction(250, 0);
  c.wire([160, 10], [140, 10], [140, 140]);
  c.wire([0, 30], [0, 140], [140, 140]);
  c.wire([280, 60], [280, 140], [140, 140]);
  c.junction(140, 140);
  c.wire([200, -30], [200, -120], [320, -120], [320, -110]);
  c.wire([320, -50], [340, -50], [340, 140], [280, 140]);
  c.junction(280, 140);
  c.wire([320, 50], [340, 50]);
  c.junction(340, 50);
  c.wire([320, 110], [320, 130], [200, 130], [200, 30]);
  return withAnalysis(c, 'Op-amp inverting amplifier', dc('V1', '-2', '2', '0.25'));
}

/** Voltage follower on a single 5 V supply with a 10 k load, input swept 0..5 V. */
function opampFollower(): TestCircuit {
  const c = new TestCircuit();
  c.part('opamp', 200, 0); // OUT (240,0), IN- (160,-10), IN+ (160,10), V+ (200,-30), V- (200,30)
  c.part('dc_voltage_source', 0, 40, 0, { voltage: '2.5' }); // V1 (input): + (0,10), - (0,70)
  c.part('dc_voltage_source', 300, -60, 0, { voltage: '5' }); // V2 (supply): + (300,-90), - (300,-30)
  c.part('resistor', 280, 40, 90, { resistance: '10k' }); // R1 (load): (280,10) (280,70)
  c.part('ground', 0, 100);
  c.wire([0, 10], [160, 10]);
  c.wire([240, 0], [260, 0], [260, -50], [150, -50], [150, -10], [160, -10]);
  c.wire([260, 0], [280, 0], [280, 10]);
  c.junction(260, 0);
  c.wire([200, -30], [200, -90], [300, -90]);
  c.wire([0, 70], [0, 100], [200, 100]);
  c.wire([200, 30], [200, 100]);
  c.wire([280, 70], [280, 100], [200, 100]);
  c.junction(200, 100);
  c.wire([300, -30], [320, -30], [320, 100], [280, 100]);
  c.junction(280, 100);
  return withAnalysis(c, 'Op-amp voltage follower', dc('V1', '0', '5', '0.25'));
}

/** 7805 with a 50 ohm load (100 mA), input swept 0..12 V. */
function regulator7805(): TestCircuit {
  const c = new TestCircuit();
  c.part('regulator_78xx', 100, 0); // IN (50,0), GND (100,40), OUT (150,0)
  c.part('dc_voltage_source', 0, 30, 0, { voltage: '8' }); // V1: + (0,0), - (0,60)
  c.part('resistor', 200, 30, 90, { resistance: '50' }); // R1: (200,0) (200,60)
  c.part('ground', 0, 90);
  c.wire([0, 0], [50, 0]);
  c.wire([150, 0], [200, 0]);
  c.wire([0, 60], [0, 90], [100, 90], [100, 40]);
  c.wire([200, 60], [200, 90], [100, 90]);
  c.junction(100, 90);
  return withAnalysis(c, 'Regulator 7805', dc('V1', '0', '12', '0.25'));
}

export const analogCircuits: Record<string, () => TestCircuit> = {
  nmos_dc_sweep: nmosDcSweep,
  pmos_dc_sweep: pmosDcSweep,
  opamp_inverting: opampInverting,
  opamp_follower: opampFollower,
  regulator_7805: regulator7805,
};
