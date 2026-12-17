import { describe, expect, it } from 'vitest';
import { computePinPositions, toWorld, transformLocal, componentWorldBounds, pointOnSegment, rectContainsPoint } from '../geometry';
import { SheetIndex } from '../hit-test';
import { TestCircuit, library } from './helpers';

const resistor = library.require('resistor');

describe('canonical geometry', () => {
  it('rotates clockwise on screen (y down)', () => {
    const t = (rotation: 0 | 90 | 180 | 270, mirror = false) => {
      const p = transformLocal({ x: 1, y: 0 }, rotation, mirror);
      return [p.x + 0, p.y + 0];
    };
    expect(t(90)).toEqual([0, 1]); // right -> down
    expect(t(180)).toEqual([-1, 0]);
    expect(t(270)).toEqual([0, -1]);
    expect(t(0, true)).toEqual([-1, 0]);
    expect(toWorld({ x: -30, y: 0 }, { position: { x: 100, y: 50 }, rotation: 90, mirror: false })).toEqual({ x: 100, y: 20 });
  });

  it('places resistor pins on the grid for every rotation and mirror', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      for (const mirror of [false, true]) {
        const pins = computePinPositions(resistor, { id: 'c', position: { x: 200, y: 100 }, rotation, mirror });
        for (const p of pins) {
          expect(p.position.x % 10).toBe(0);
          expect(p.position.y % 10).toBe(0);
        }
        const [a, b] = pins as [(typeof pins)[0], (typeof pins)[0]];
        expect(Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y)).toBe(60);
      }
    }
  });

  it('pin ids derive from the component id', () => {
    const pins = computePinPositions(resistor, { id: 'cmp_x', position: { x: 0, y: 0 }, rotation: 0, mirror: false });
    expect(pins.map((p) => p.id)).toEqual(['cmp_x.1', 'cmp_x.2']);
  });

  it('component bounds contain all pins', () => {
    for (const def of library.all()) {
      for (const rotation of [0, 90, 180, 270] as const) {
        const instance = { id: 'c', position: { x: 50, y: 70 }, rotation, mirror: rotation === 90 };
        const bounds = componentWorldBounds(def, instance);
        for (const p of computePinPositions(def, instance)) expect(rectContainsPoint(bounds, p.position)).toBe(true);
      }
    }
  });

  it('every library pin lies on the 10-unit grid', () => {
    for (const def of library.all()) {
      for (const p of def.pins) {
        expect(Math.abs(p.position.x % 10), `${def.id}.${p.number}`).toBe(0);
        expect(Math.abs(p.position.y % 10), `${def.id}.${p.number}`).toBe(0);
      }
    }
  });

  it('pointOnSegment includes endpoints and excludes points off the line', () => {
    expect(pointOnSegment({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(true);
    expect(pointOnSegment({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(true);
    expect(pointOnSegment({ x: 11, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(false);
    expect(pointOnSegment({ x: 5, y: 1 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(false);
  });
});

describe('hit testing', () => {
  it('finds pins, components and wires', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 100, 100);
    const [w] = c.wire([130, 100], [200, 100]);
    const index = new SheetIndex(c.sheet, library);
    expect(index.pinAt({ x: 71, y: 101 }, 4)?.pin.number).toBe('1');
    expect(index.pinAt({ x: 80, y: 100 }, 4)).toBeNull();
    expect(index.hit({ x: 100, y: 102 }, 4)).toEqual({ kind: 'components', id: r1 });
    expect(index.hit({ x: 170, y: 102 }, 4)).toEqual({ kind: 'wires', id: w });
    expect(index.hit({ x: 170, y: 120 }, 4)).toBeNull();
  });

  it('box-selects contained and touched items', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 100, 100);
    const [w] = c.wire([130, 100], [200, 100]);
    const index = new SheetIndex(c.sheet, library);
    const contain = index.inRect({ x: 60, y: 80, w: 80, h: 40 }, 'contain');
    expect(contain.components).toEqual([r1]);
    expect(contain.wires).toEqual([]);
    const touch = index.inRect({ x: 60, y: 80, w: 80, h: 40 }, 'touch');
    expect(touch.wires).toEqual([w]);
  });
});
