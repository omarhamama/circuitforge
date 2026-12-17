import { createEmptyDocument, mm, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { addWirePath, buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import type { FootprintDef } from '../footprint-types';

/** Minimal hand-made footprints so engine tests don't depend on the generated library. */
const chip = (name: string, pitch: number, pad: { w: number; h: number }): FootprintDef => ({
  name,
  description: 'test chip',
  keywords: [],
  pads: ['1', '2'].map((number, i) => ({ number, kind: 'smd', shape: 'rect', at: { x: (i === 0 ? -1 : 1) * (pitch / 2), y: 0 }, size: pad, rotation: 0 })),
  silk: [],
  fab: [],
  courtyard: { x: -pitch / 2 - pad.w / 2 - mm(0.25), y: -pad.h / 2 - mm(0.25), w: pitch + pad.w + mm(0.5), h: pad.h + mm(0.5) },
  body: [],
  referenceAt: { x: 0, y: -mm(1.5) },
  source: 'test',
});

const header = (pins: number): FootprintDef => ({
  name: `PinHeader_1x0${pins}_P2.54mm_Vertical`,
  description: 'test header',
  keywords: [],
  pads: Array.from({ length: pins }, (_, i) => ({
    number: String(i + 1),
    kind: 'tht' as const,
    shape: i === 0 ? ('rect' as const) : ('circle' as const),
    at: { x: 0, y: mm(2.54) * i - (mm(2.54) * (pins - 1)) / 2 },
    size: { w: mm(1.7), h: mm(1.7) },
    rotation: 0,
    drill: mm(1),
  })),
  silk: [],
  fab: [],
  courtyard: { x: -mm(1.35), y: -mm(1.35) - (mm(2.54) * (pins - 1)) / 2, w: mm(2.7), h: mm(2.7) + mm(2.54) * (pins - 1) },
  body: [],
  referenceAt: { x: 0, y: -mm(3) },
  source: 'test',
});

export const TEST_FOOTPRINTS = new Map<string, FootprintDef>(
  [chip('R_0805_2012Metric', mm(1.825), { w: mm(1.025), h: mm(1.4) }), chip('LED_0805_2012Metric', mm(1.825), { w: mm(1.025), h: mm(1.4) }), header(2)].map((f) => [f.name, f]),
);
export const resolve = (name: string) => TEST_FOOTPRINTS.get(name);

/** J1 (2-pin header: 1 = VCC, 2 = GND) → R1 → D1 (LED) → GND, plus V1 for simulation. */
export function ledSchematic(): ProjectDocument {
  let doc = createEmptyDocument('LED board');
  const sheet = doc.schematic.activeSheetId;
  const part = (type: string, x: number, y: number, rotation: Rotation = 0, properties: Record<string, string> = {}) => {
    doc = placeComponent(doc, library, sheet, type, { x, y }, { rotation, properties }).doc;
  };
  const wire = (...pts: [number, number][]) => {
    doc = addWirePath(doc, sheet, pts.map(([x, y]): Point => ({ x, y }))).doc;
  };
  part('connector_1x02', 0, 0); // pins 1 (-30,0) and 2 (-30,10)
  part('resistor', 60, -40); // pins (30,-40) (90,-40)
  part('led', 130, -10, 90, { footprint: 'LED_0805_2012Metric' }); // A (130,-40) K (130,20); the test footprints are chips
  part('power_port', -40, -40, 0, { net: 'VCC' });
  part('ground', -40, 30);
  wire([-30, 0], [-40, 0], [-40, -40]);
  wire([-40, -40], [30, -40]);
  wire([90, -40], [130, -40]);
  wire([-30, 10], [-40, 10], [-40, 30]);
  wire([130, 20], [130, 30], [-40, 30]);
  return doc;
}

export const connectivityOf = (doc: ProjectDocument) => buildConnectivity(doc, library);
