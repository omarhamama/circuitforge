import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { mm } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { buildCircuitIR, buildConnectivity } from '@circuitforge/schematic-engine';
import { computeRatsnest, copperIslands, runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { PCB_EXAMPLES } from '../examples';
import { getFootprint } from '../footprints';
import { buildPcbNetlist } from '../nets';

describe('component library ↔ footprint library', () => {
  for (const def of library.all()) {
    if (!def.footprint) continue;
    it(`${def.id}: every footprint, pin map and supply pad resolves`, () => {
      const f = def.footprint!;
      for (const name of [f.default, ...f.alternatives]) {
        const fp = getFootprint(name);
        expect(fp, `${def.id} → ${name}`).toBeDefined();
        const pads = new Set(fp!.pads.map((p) => p.number));
        const map = f.pinMap?.[name] ?? {};
        for (const [pin, pad] of Object.entries(map)) {
          expect(def.pins.some((p) => p.number === pin), `${def.id} pin ${pin}`).toBe(true);
          expect(pads.has(pad), `${name} pad ${pad}`).toBe(true);
        }
        for (const pad of Object.keys(f.supplyPads?.[name] ?? {})) expect(pads.has(pad), `${name} supply pad ${pad}`).toBe(true);
        // Every schematic pin lands on some pad.
        for (const pin of def.pins) {
          const pad = map[pin.number] ?? pin.number;
          expect(pads.has(pad), `${def.id} pin ${pin.number} → ${name} pad ${pad}`).toBe(true);
        }
        // No two pins share a pad.
        const used = def.pins.map((p) => map[p.number] ?? p.number);
        expect(new Set(used).size).toBe(used.length);
      }
    });
  }
});

describe('Example E — LED PCB', () => {
  const example = PCB_EXAMPLES[0]!;
  const doc = example.build(library);
  const model = () => {
    const netlist = buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, doc.pcb!.settings.logicSupplyNet);
    return buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
  };

  it('places one footprint per physical part (sources and symbols stay off the board)', () => {
    expect(doc.pcb!.footprints.map((f) => f.reference).sort()).toEqual(['D1', 'J1', 'R1']);
  });

  it('is fully routed and passes DRC with no violations', () => {
    const m = model();
    expect(computeRatsnest(m)).toEqual([]);
    expect(runDrc(m).map((v) => `${v.code}: ${v.message}`)).toEqual([]);
    expect(copperIslands(m).islands.filter((i) => i.some((c) => c.kind === 'track'))).toHaveLength(3);
  });

  it('wires the LED with the cathode on pad 1 and the supply on J1', () => {
    const pads = Object.fromEntries(model().pads.map((p) => [`${p.reference}.${p.number}`, p.net]));
    expect(pads['J1.1']).toBe('VCC');
    expect(pads['J1.2']).toBe('GND');
    expect(pads['D1.1']).toBe('GND');
    expect(pads['D1.2']).toBe(pads['R1.2']);
  });

  it('DRC catches a part pushed onto another and a track off the board', () => {
    const broken = produce(doc, (d) => {
      const r1 = d.pcb!.footprints.find((f) => f.reference === 'R1')!;
      const d1 = d.pcb!.footprints.find((f) => f.reference === 'D1')!;
      r1.position = { x: d1.position.x + mm(0.5), y: d1.position.y };
      d.pcb!.tracks[0]!.end = { x: mm(-2), y: d.pcb!.tracks[0]!.end.y };
    });
    const netlist = buildPcbNetlist(broken, buildConnectivity(broken, library), library, getFootprint, 'VCC');
    const codes = new Set(runDrc(buildBoardModel(broken.pcb!, getFootprint, netlist.padNet)).map((v) => v.code));
    for (const c of ['COURTYARD_OVERLAP', 'SHORT', 'COPPER_OUTSIDE', 'UNROUTED']) expect(codes, c).toContain(c);
  });

  it('the same project still simulates (V1 is simulation-only, J1 is just a connection)', () => {
    const { ir, diagnostics } = buildCircuitIR(doc, buildConnectivity(doc, library), library);
    expect(diagnostics).toEqual([]);
    expect(ir!.elements.map((e) => e.name).sort()).toEqual(['D1', 'R1', 'V1']);
  });
});
