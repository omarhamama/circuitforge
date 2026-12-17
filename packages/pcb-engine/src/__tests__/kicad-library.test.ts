import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createEmptyDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import { runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic } from '../edit';
import type { FootprintDef } from '../footprint-types';
import { getFootprint, KICAD_TWINS, registerFootprints } from '../footprints';
import { footprintTransform } from '../geometry';
import { applyMat4, kicadModelFile, modelWorldMatrix } from '../models3d';
import { buildPcbNetlist, canUseFootprint, footprintMapping } from '../nets';
import { buildScene3D, copperSurfaceY } from '../scene3d';

const def = (id: string) => library.require(id);

describe('using footprints from the KiCad library', () => {
  it('generic parts take any footprint whose numbered pads are exactly their pins', () => {
    expect(canUseFootprint(def('resistor'), 'Resistor_SMD:R_1206_3216Metric', ['1', '2'])).toBe(true);
    expect(canUseFootprint(def('resistor'), 'Resistor_THT:R_Axial_DIN0414_L11.9mm_D4.5mm_P15.24mm_Horizontal', ['1', '2'])).toBe(true);
    expect(canUseFootprint(def('resistor'), 'Package_TO_SOT_SMD:SOT-23', ['1', '2', '3'])).toBe(false);
    expect(canUseFootprint(def('connector_1x04'), 'Connector_JST:JST_XH_B4B-XH-A_1x04_P2.50mm_Vertical', ['1', '2', '3', '4'])).toBe(true);
    expect(canUseFootprint(def('capacitor_polarized'), 'Capacitor_THT:CP_Radial_D8.0mm_P3.50mm', ['1', '2'])).toBe(true);
  });

  it('parts whose pinout depends on the package only take a package they know', () => {
    // The NPN knows SOT-23 and TO-92_Inline: KiCad's footprints of those packages use its pinout for them.
    expect(canUseFootprint(def('npn'), 'Package_TO_SOT_SMD:SOT-23', ['1', '2', '3'])).toBe(true);
    expect(footprintMapping(def('npn'), 'Package_TO_SOT_SMD:SOT-23')).toEqual(footprintMapping(def('npn'), 'SOT-23'));
    expect(canUseFootprint(def('npn'), 'Package_TO_SOT_THT:TO-92_Inline', ['1', '2', '3'])).toBe(true);
    // Another 3-pad package: its pinout is unknown, so it isn't offered.
    expect(canUseFootprint(def('npn'), 'Package_TO_SOT_SMD:SOT-89-3', ['1', '2', '3'])).toBe(false);
    expect(canUseFootprint(def('led'), 'LED_SMD:LED_1206_3216Metric', ['1', '2'])).toBe(false);
    expect(canUseFootprint(def('counter_4bit'), 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm', Array.from({ length: 16 }, (_, i) => String(i + 1)))).toBe(true);
    expect(canUseFootprint(def('counter_4bit'), 'Package_SO:TSSOP-16_4.4x5mm_P0.65mm', Array.from({ length: 16 }, (_, i) => String(i + 1)))).toBe(false);
  });

  it('a registered KiCad footprint is placed with the pinout of the package it stands for', () => {
    const sot23 = getFootprint('SOT-23')!;
    registerFootprints([{ ...sot23, name: 'Package_TO_SOT_SMD:SOT-23', source: 'test copy' }]);
    expect(getFootprint('Package_TO_SOT_SMD:SOT-23')?.source).toBe('test copy');
    // Built-in names can't be replaced.
    registerFootprints([{ ...sot23, name: 'SOT-23', source: 'impostor' }]);
    expect(getFootprint('SOT-23')!.source).not.toBe('impostor');

    let doc = createEmptyDocument('kicad');
    doc = placeComponent(doc, library, doc.schematic.activeSheetId, 'npn', { x: 0, y: 0 }, { properties: { footprint: 'Package_TO_SOT_SMD:SOT-23' } }).doc;
    doc = createBoard(doc);
    const conn = buildConnectivity(doc, library);
    doc = { ...doc, pcb: syncPcbFromSchematic(doc, conn, library, getFootprint).pcb };
    expect(doc.pcb!.footprints.map((f) => f.footprint)).toEqual(['Package_TO_SOT_SMD:SOT-23']);
    const own = produce(doc, (d) => {
      d.schematic.sheets[0]!.components[0]!.properties.footprint = 'SOT-23';
      d.pcb!.footprints[0]!.footprint = 'SOT-23';
    });
    const nets = (d: typeof doc) => {
      const n = buildPcbNetlist(d, buildConnectivity(d, library), library, getFootprint, 'VCC');
      const id = d.schematic.sheets[0]!.components[0]!.id;
      return ['1', '2', '3'].map((pad) => n.padNet(id, pad));
    };
    expect(nets(doc)).toEqual(nets(own));
  });
});

/** Checks the converted library itself, when it has been generated (pnpm footprints:kicad). */
const DATA = join(import.meta.dirname, '../../../../apps/web/public/kicad-footprints/10.0.7');
const HAS_LIBRARY = existsSync(join(DATA, 'index.json'));
describe.skipIf(!HAS_LIBRARY)('the converted KiCad library', () => {
  // Read only when it exists: the suite's body is still collected when it is skipped.
  const index = (HAS_LIBRARY ? JSON.parse(readFileSync(join(DATA, 'index.json'), 'utf8')) : { libraries: [], footprints: [] }) as { libraries: string[]; footprints: [string, number, ...unknown[]][] };
  // Every 80th footprint across all libraries (about 180), so the check stays quick.
  const sample = index.footprints.filter((_, i) => i % 80 === 0).map(([name, lib]) => `${index.libraries[lib]}:${name}`);

  it('has thousands of footprints in every family, all with files', () => {
    expect(index.footprints.length).toBeGreaterThan(14_000);
    for (const lib of ['Resistor_SMD', 'Capacitor_THT', 'Package_SO', 'Package_DIP', 'Package_QFP', 'Connector_PinHeader_2.54mm', 'Connector_USB', 'Crystal', 'LED_THT']) expect(index.libraries).toContain(lib);
    expect(readdirSync(join(DATA, 'fp')).length).toBe(index.libraries.filter((l) => existsSync(join(DATA, 'fp', l))).length);
    expect(readFileSync(join(DATA, 'LICENSE.md'), 'utf8')).toMatch(/Creative Commons|CC-BY-SA/);
  });

  it('sampled footprints are well formed and build a board, DRC and 3D', { timeout: 60_000 }, () => {
    const defs: FootprintDef[] = sample.map((name) => {
      const colon = name.indexOf(':');
      return JSON.parse(readFileSync(join(DATA, 'fp', name.slice(0, colon), `${name.slice(colon + 1)}.json`), 'utf8'));
    });
    registerFootprints(defs);
    for (const d of defs) {
      expect(d.pads.length, d.name).toBeGreaterThan(0);
      expect(d.source, d.name).toMatch(/CC-BY-SA 4\.0/);
      for (const p of d.pads) {
        expect(p.size.w > 0 && p.size.h > 0, `${d.name} pad ${p.number}`).toBe(true);
        if (p.kind !== 'smd') expect(p.drill, `${d.name} pad ${p.number}`).toBeGreaterThan(0);
      }
      const c = d.courtyard;
      expect(c.w > 0 && c.h > 0, d.name).toBe(true);
    }
    // All of them on one big board: the model, DRC and the 3D scene build without errors.
    let doc = createBoard(createEmptyDocument('library'));
    doc = produce(doc, (b) => {
      const pcb = b.pcb!;
      const size = 3_000_000_000;
      pcb.board.outline = [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }];
      // Rows of courtyards, 5 mm apart.
      let x = 10_000_000;
      let y = 10_000_000;
      let row = 0;
      defs.forEach((d, i) => {
        const c = d.courtyard;
        if (x + c.w > size - 10_000_000) {
          x = 10_000_000;
          y += row + 5_000_000;
          row = 0;
        }
        pcb.footprints.push({ id: `fp${i}`, componentId: `c${i}`, reference: `U${i}`, footprint: d.name, position: { x: x - c.x, y: y - c.y }, rotation: 0, side: 'front', locked: false });
        x += c.w + 5_000_000;
        row = Math.max(row, c.h);
      });
    });
    const model = buildBoardModel(doc.pcb!, getFootprint, () => '');
    expect(model.missingFootprints).toEqual([]);
    const errors = runDrc(model).filter((v) => v.severity === 'error' && v.code !== 'UNROUTED' && v.code !== 'COURTYARD_OVERLAP');
    expect(errors.map((v) => `${v.code}: ${v.message}`).slice(0, 8)).toEqual([]);
    const scene = buildScene3D(model);
    expect(scene.withoutBody).toEqual([]);
  });
});

const readDef = (name: string): FootprintDef => {
  const colon = name.indexOf(':');
  return JSON.parse(readFileSync(join(DATA, 'fp', name.slice(0, colon), `${name.slice(colon + 1)}.json`), 'utf8'));
};
const numbered = (d: FootprintDef) => d.pads.filter((p) => p.number);
/** Centre of the box around a footprint's numbered pad centres (nm). */
const padsCentre = (d: FootprintDef) => {
  const xs = numbered(d).map((p) => p.at.x);
  const ys = numbered(d).map((p) => p.at.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
};

describe.skipIf(!HAS_LIBRARY)('built-in footprints and their KiCad twins', () => {
  it('each twin has the same pads (every KiCad pad centre on the built-in pad), the recorded origin shift and its model moved by it', () => {
    expect(Object.keys(KICAD_TWINS).length).toBeGreaterThan(20);
    for (const [name, twin] of Object.entries(KICAD_TWINS)) {
      const builtin = getFootprint(name)!;
      const kicad = readDef(twin.footprint);
      expect(numbered(kicad).map((p) => p.number).sort(), name).toEqual(numbered(builtin).map((p) => p.number).sort());
      const cb = padsCentre(builtin);
      const ck = padsCentre(kicad);
      expect(Math.round(cb.x - ck.x) / 1e6, name).toBeCloseTo(twin.shift[0], 6);
      expect(Math.round(cb.y - ck.y) / 1e6, name).toBeCloseTo(twin.shift[1], 6);
      for (const k of numbered(kicad)) {
        const b = numbered(builtin).find((p) => p.number === k.number)!;
        // The KiCad pad centre, moved by the shift, in the built-in pad's own (unrotated) frame.
        const dx = k.at.x + twin.shift[0] * 1e6 - b.at.x;
        const dy = k.at.y + twin.shift[1] * 1e6 - b.at.y;
        const r = (b.rotation * Math.PI) / 180;
        const lx = dx * Math.cos(r) - dy * Math.sin(r);
        const ly = dx * Math.sin(r) + dy * Math.cos(r);
        expect(Math.abs(lx) <= b.size.w / 2 + 1 && Math.abs(ly) <= b.size.h / 2 + 1, `${name} pad ${k.number}`).toBe(true);
      }
      const [model] = kicad.models!.filter((m) => !m.hidden);
      expect(builtin.models, name).toEqual([{ ...model, offset: [model!.offset[0] + twin.shift[0], model!.offset[1] - twin.shift[1], model!.offset[2]] }]);
    }
  });
});

/** The converted 3D model library, when it has been generated (pnpm models3d:kicad). */
const MODELS = join(import.meta.dirname, '../../../../apps/web/public/kicad-models3d/10.0.7');
const HAS_MODELS = existsSync(join(MODELS, 'index.json'));

/** A converted model's bounding box in millimetres, from its GLB's accessor bounds and node transforms. */
function modelBounds(file: string) {
  const bytes = readFileSync(join(MODELS, `${file}.glb`));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const node of json.nodes) {
    const t = node.translation ?? [0, 0, 0];
    const s = node.scale ?? [1, 1, 1];
    for (const prim of json.meshes[node.mesh].primitives) {
      const a = json.accessors[prim.attributes.POSITION];
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, a.min[k] * s[k] + t[k]);
        max[k] = Math.max(max[k]!, a.max[k] * s[k] + t[k]);
      }
    }
  }
  return { min, max };
}

describe.skipIf(!HAS_LIBRARY || !HAS_MODELS)('converted KiCad 3D models on their footprints', () => {
  const index = (HAS_MODELS ? JSON.parse(readFileSync(join(MODELS, 'index.json'), 'utf8')) : { libraries: {} }) as { count: number; libraries: Record<string, string[]> };
  const has = (file: string) => index.libraries[file.split('.3dshapes/')[0]!]?.includes(file.split('.3dshapes/')[1]!) ?? false;

  it('the library is all there, with its license, and has every model the built-in footprints use', () => {
    expect(index.count).toBeGreaterThan(7_000);
    expect(readFileSync(join(MODELS, 'LICENSE.md'), 'utf8')).toMatch(/Creative Commons|CC-BY-SA/);
    for (const name of Object.keys(KICAD_TWINS)) expect(has(kicadModelFile(getFootprint(name)!.models![0]!.path)!), name).toBe(true);
  });

  it('models land on their pads: every pad inside the model, SMD parts on the board surface, through-hole leads through it', () => {
    const smd = ['Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'Resistor_SMD:R_0805_2012Metric', 'Package_QFP:LQFP-100_14x14mm_P0.5mm', 'Package_TO_SOT_SMD:SOT-23'];
    const tht = ['LED_THT:LED_D5.0mm', 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', 'Package_DIP:DIP-8_W7.62mm', 'Package_TO_SOT_THT:TO-220-3_Vertical'];
    const thickness = 1.6;
    for (const name of [...smd, ...tht]) {
      const def = readDef(name);
      const [model] = def.models!.filter((m) => !m.hidden);
      const file = kicadModelFile(model!.path)!;
      expect(has(file), name).toBe(true);
      for (const side of ['front', 'back'] as const) {
        for (const rotation of [0, 90, 215]) {
          const fp = { position: { x: 50_000_000, y: 40_000_000 }, rotation, side };
          const transform = footprintTransform(fp);
          const s3 = side === 'front' ? 'top' : 'bottom';
          const surface = copperSurfaceY(thickness, s3);
          const m = modelWorldMatrix(transform, s3, surface, model!);
          const { min, max } = modelBounds(file);
          const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => applyMat4(m, [i & 1 ? max[0]! : min[0]!, i & 2 ? max[1]! : min[1]!, i & 4 ? max[2]! : min[2]!]));
          const lo = [0, 1, 2].map((k) => Math.min(...corners.map((c) => c[k]!)));
          const hi = [0, 1, 2].map((k) => Math.max(...corners.map((c) => c[k]!)));
          for (const pad of numbered(def)) {
            const at = transform(pad.at);
            const inside = at.x / 1e6 >= lo[0]! - 0.05 && at.x / 1e6 <= hi[0]! + 0.05 && at.y / 1e6 >= lo[2]! - 0.05 && at.y / 1e6 <= hi[2]! + 0.05;
            expect(inside, `${name} ${side} ${rotation}° pad ${pad.number}`).toBe(true);
          }
          // Height off the component side: positive away from the board.
          const up = side === 'front' ? 1 : -1;
          const near = up > 0 ? lo[1]! : -hi[1]!;
          const far = up > 0 ? hi[1]! : -lo[1]!;
          const s = up * surface;
          expect(far - s, `${name} ${side} height`).toBeGreaterThan(0.3);
          if (smd.includes(name)) expect(Math.abs(near - s), `${name} ${side} sits on the surface`).toBeLessThan(0.05);
          else expect(s - near, `${name} ${side} leads through the board`).toBeGreaterThan(thickness);
        }
      }
    }
  });
});
