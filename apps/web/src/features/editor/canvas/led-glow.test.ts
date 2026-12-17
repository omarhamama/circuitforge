import { describe, expect, it } from 'vitest';
import type { ComponentInstance } from '@circuitforge/core-model';
import type { SimulationResultView } from '@circuitforge/schematic-engine';
import { LED_LIT_CURRENT, ledGlow, ledResults, type LedResults } from './led-glow';

const led = (color?: string): ComponentInstance => ({ id: 'd1', reference: 'D1', type: 'led', value: 'Red', position: { x: 0, y: 0 }, rotation: 0, mirror: false, properties: color ? { color } : {}, pins: [] });
/** A result whose anode current follows the given points. */
const results = (points: number[], cursorIndex: number | null = null): LedResults => ({
  view: { pinCurrent: (id: string, pin: string) => (id === 'd1' && pin === '1' ? points : null) } as unknown as SimulationResultView,
  cursor: { cursorIndex },
});

describe('LED glow from simulated current', () => {
  it('is dark up to 0.5 mA, lit above it, brighter with more current and full from about 10 mA', () => {
    expect(ledGlow(led(), results([LED_LIT_CURRENT]))).toBeNull();
    expect(ledGlow(led(), results([-0.02]))).toBeNull(); // reverse: no light
    const dim = ledGlow(led(), results([0.001]))!;
    const bright = ledGlow(led(), results([0.005]))!;
    expect(dim.intensity).toBeGreaterThan(0.35);
    expect(bright.intensity).toBeGreaterThan(dim.intensity);
    expect(ledGlow(led(), results([0.014]))!.intensity).toBe(1);
    expect(bright.current).toBe(0.005);
  });

  it('takes the LED colour, and follows the cursor of a transient', () => {
    expect(ledGlow(led('green'), results([0.01]))!.color).toBe('#34c759');
    expect(ledGlow(led(), results([0.01]))!.color).toBe('#ff3b30');
    expect(ledGlow(led(), results([0, 0.01, 0], 1))).not.toBeNull();
    expect(ledGlow(led(), results([0, 0.01, 0], 2))).toBeNull();
    expect(ledGlow(led(), results([0, 0.01, 0]))).toBeNull(); // no cursor: the last point
  });

  it('no result, a stale one, or a part that isn’t an LED: nothing is lit', () => {
    expect(ledGlow(led(), null)).toBeNull();
    expect(ledGlow({ ...led(), type: 'resistor' }, results([0.01]))).toBeNull();
    const idleLogic = { phase: 'idle', stale: false, values: null, build: null, analog: null } as never;
    expect(ledResults({ sim: { payload: null, bindings: null, stale: false, cursorIndex: null } as never, logic: idleLogic })).toBeNull();
    expect(ledResults({ sim: { payload: {}, bindings: {}, stale: true, cursorIndex: null } as never, logic: idleLogic })).toBeNull();
  });
});
