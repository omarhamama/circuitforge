import { describe, expect, it } from 'vitest';
import { addSheet, addLabel, deleteSelection, emptySelection, placeComponent, transformSelection } from '../operations';
import { buildConnectivity } from '../connectivity';
import { isOrthogonal } from '../geometry';
import { TestCircuit, library } from './helpers';

describe('connectivity', () => {
  it('a wire between two pins creates one net', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0); // pins (-30,0) (30,0)
    c.part('resistor', 120, 0); // pins (90,0) (150,0)
    c.wire([30, 0], [90, 0]);
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
    expect(c.net('R1.1')).not.toBe(c.net('R1.2'));
  });

  it('unconnected pins get their own nets', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    const conn = c.connectivity();
    expect(conn.nets).toHaveLength(2);
    expect(conn.nets.map((n) => n.name).sort()).toEqual(['N_R1_1', 'N_R1_2']);
  });

  it('crossing wires do not connect without a junction', () => {
    const c = new TestCircuit();
    c.part('resistor', -60, 0); // pins (-90,0) (-30,0)
    c.part('resistor', 60, 0); // pins (30,0) (90,0)
    c.part('resistor', 0, -90, 90); // pins (0,-120) (0,-60)
    c.part('resistor', 0, 90, 90); // pins (0,60) (0,120)
    c.wire([-30, 0], [30, 0]); // horizontal through (0,0)
    c.wire([0, -60], [0, 60]); // vertical through (0,0)
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
    expect(c.net('R3.2')).toBe(c.net('R4.1'));
    expect(c.net('R1.2')).not.toBe(c.net('R3.2'));
    expect(c.connectivity().junctionDots.get(c.sheetId)).toEqual([]);

    c.junction(0, 0);
    expect(c.net('R1.2')).toBe(c.net('R3.2'));
  });

  it('a wire ending on another wire interior connects (T) and draws a dot', () => {
    const c = new TestCircuit();
    c.part('resistor', -60, 0);
    c.part('resistor', 60, 0);
    c.part('resistor', 0, 90, 90); // pin1 at (0,60)
    c.wire([-30, 0], [30, 0]);
    c.wire([0, 0], [0, 60]);
    expect(c.net('R3.1')).toBe(c.net('R1.2'));
    expect(c.connectivity().junctionDots.get(c.sheetId)).toEqual([{ x: 0, y: 0 }]);
  });

  it('a pin on a wire interior connects', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 30, 90); // pin1 at (0,0)
    c.wire([-50, 0], [50, 0]);
    const conn = c.connectivity();
    const pin = c.ref('R1').pins[0]!;
    expect(conn.netById.get(conn.pinNet.get(pin.id)!)!.wireIds).toHaveLength(1);
  });

  it('touching pins connect directly', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    c.part('resistor', 60, 0); // pin1 at (30,0) == R1 pin2
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
  });

  it('splits a net when a wire is deleted', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    c.part('resistor', 200, 0);
    const ids = c.wire([30, 0], [100, 0], [100, 40], [170, 40], [170, 0]);
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
    c.doc = deleteSelection(c.doc, c.sheetId, { ...emptySelection(), wires: [ids[1]!] });
    expect(c.net('R1.2')).not.toBe(c.net('R2.1'));
  });

  it('same-named local labels connect on one sheet; global labels across sheets', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    c.part('resistor', 200, 0);
    c.wire([30, 0], [60, 0]);
    c.wire([140, 0], [170, 0]);
    c.label('SIG', 60, 0);
    c.label('SIG', 140, 0);
    expect(c.net('R1.2')).toBe('SIG');
    expect(c.net('R2.1')).toBe('SIG');

    // Another sheet: a local label of the same name is a different net, a global one joins.
    const firstSheet = c.sheetId;
    const s2 = addSheet(c.doc, 'Second');
    c.doc = placeComponent(s2.doc, library, s2.id, 'resistor', { x: 0, y: 0 }).doc;
    c.doc = addLabel(c.doc, s2.id, 'SIG', { x: 30, y: 0 }, 'local').doc;
    let conn = buildConnectivity(c.doc, library);
    const r3 = c.ref('R3');
    expect(conn.netById.get(conn.pinNet.get(r3.pins[1]!.id)!)!.name).toBe('SIG_2');

    c.doc = addLabel(c.doc, s2.id, 'BUS', { x: -30, y: 0 }, 'global').doc;
    c.doc = addLabel(c.doc, firstSheet, 'BUS', { x: -30, y: 0 }, 'global').doc;
    conn = buildConnectivity(c.doc, library);
    expect(conn.pinNet.get(r3.pins[0]!.id)).toBe(conn.pinNet.get(c.ref('R1').pins[0]!.id));
  });

  it('ground symbols join into GND; power ports join by name', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    c.part('resistor', 200, 0);
    c.part('ground', -30, 0); // on R1.1
    c.part('ground', 170, 0); // on R2.1
    c.part('power_port', 30, 0, 0, { net: '+5V' });
    c.part('power_port', 230, 0, 0, { net: '+5V' });
    expect(c.net('R1.1')).toBe('GND');
    expect(c.net('R2.1')).toBe('GND');
    expect(c.net('R1.2')).toBe('+5V');
    expect(c.net('R2.2')).toBe('+5V');
    const gnd = c.connectivity().nets.find((n) => n.isGround)!;
    expect(gnd.pins.map((p) => `${p.reference}.${p.pinNumber}`)).toEqual(['GND1.1', 'GND2.1', 'R1.1', 'R2.1']);
  });

  it('net names are deterministic and independent of insertion order', () => {
    const build = (order: number[]) => {
      const c = new TestCircuit();
      const steps = [
        () => c.part('resistor', 0, 0, 0),
        () => c.part('capacitor', 100, 0, 0),
        () => c.wire([30, 0], [80, 0]),
      ];
      for (const i of order) steps[i]!();
      return c
        .connectivity()
        .nets.map((n) => `${n.name}:${n.pins.map((p) => `${p.reference}.${p.pinNumber}`).join(',')}`)
        .sort();
    };
    expect(build([0, 1, 2])).toEqual(build([2, 1, 0]));
    expect(build([0, 1, 2])).toContain('N_C1_1:C1.1,R1.2');
  });

  it('moving a component drags attached wires and keeps them orthogonal and connected', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 0, 0);
    c.part('resistor', 200, 0);
    c.wire([30, 0], [170, 0]);
    const moved = transformSelection(c.doc, library, c.sheetId, { ...emptySelection(), components: [r1] }, { type: 'translate', dx: 0, dy: 50 });
    c.doc = moved;
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
    for (const w of c.sheet.wires) expect(isOrthogonal(w.start, w.end)).toBe(true);
    expect(c.ref('R1').pins[1]!.position).toEqual({ x: 30, y: 50 });
  });

  it('rotating a component keeps attached wires connected', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 0, 0);
    c.part('resistor', 200, 0);
    c.wire([30, 0], [170, 0]);
    c.doc = transformSelection(c.doc, library, c.sheetId, { ...emptySelection(), components: [r1] }, { type: 'rotate', center: { x: 0, y: 0 }, degrees: 90 });
    expect(c.ref('R1').rotation).toBe(90);
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
    for (const w of c.sheet.wires) expect(isOrthogonal(w.start, w.end)).toBe(true);
  });

  it('reports dangling wire ends', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    c.wire([30, 0], [80, 0]);
    expect(c.connectivity().danglingEnds.map((d) => d.point)).toEqual([{ x: 80, y: 0 }]);
  });
});
