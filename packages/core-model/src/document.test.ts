import { describe, expect, it } from 'vitest';
import { circuitChanged } from './document';
import { createEmptyDocument } from './factory';
import { createPcbDocument } from './pcb';

describe('circuitChanged', () => {
  const doc = { ...createEmptyDocument('c'), pcb: createPcbDocument() };

  it('an edit to the board layout alone leaves the circuit unchanged', () => {
    expect(circuitChanged(doc, { ...doc, pcb: { ...doc.pcb, board: { ...doc.pcb.board, thickness: 1_000_000 } } })).toBe(false);
    expect(circuitChanged(doc, { ...doc, pcb: null })).toBe(false);
  });

  it('schematic, simulation, firmware and library edits change it', () => {
    expect(circuitChanged(doc, { ...doc, schematic: { ...doc.schematic } })).toBe(true);
    expect(circuitChanged(doc, { ...doc, simulation: { ...doc.simulation } })).toBe(true);
    expect(circuitChanged(doc, { ...doc, firmware: [] })).toBe(true);
    expect(circuitChanged(doc, { ...doc, library: { footprints: [], symbols: [] } })).toBe(true);
  });
});
