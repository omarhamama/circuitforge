import { describe, expect, it } from 'vitest';
import type { Body3D } from '@circuitforge/pcb-engine';
import { haloPlacement } from './halo';

const body = (role: Body3D['role'], shape: Body3D['shape'], center: Body3D['center']): Body3D => ({ footprintId: 'f', reference: 'D1', role, shape, center, yaw: 0, color: '#d93a2e' });

describe('LED halo placement', () => {
  it('sits at the middle of the LED body and reaches twice its width', () => {
    // A 5 mm LED: a 5 mm cylinder 8.6 mm tall standing on the board; its leads don't count.
    const led = [body('body', { kind: 'cylinder', radius: 2.5, height: 8.6 }, { x: 10, y: 0.8 + 4.3, z: 20 }), body('lead', { kind: 'box', size: { x: 0.5, y: 10, z: 0.5 } }, { x: 8.73, y: 0, z: 20 })];
    expect(haloPlacement(led)).toEqual({ position: [10, 5.1, 20], size: 10 });
  });

  it('is at least 6 mm across, even for a chip LED', () => {
    const chip = [body('body', { kind: 'box', size: { x: 2, y: 0.8, z: 1.25 } }, { x: 0, y: 1.2, z: 0 })];
    const at = haloPlacement(chip)!;
    expect(at.size).toBe(6);
    expect(at.position.map((v) => Math.round(v * 100) / 100)).toEqual([0, 1.2, 0]);
  });

  it('a footprint without a body gets no halo', () => {
    expect(haloPlacement([])).toBeNull();
    expect(haloPlacement([body('lead', { kind: 'box', size: { x: 1, y: 1, z: 1 } }, { x: 0, y: 0, z: 0 })])).toBeNull();
  });
});
