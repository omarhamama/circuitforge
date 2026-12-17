import { createEmptyDocument, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { buildConnectivity } from '../connectivity';
import { addJunction, addLabel, addWirePath, placeComponent } from '../operations';

export { library };

export class TestCircuit {
  doc: ProjectDocument = createEmptyDocument('Test circuit');
  get sheetId() {
    return this.doc.schematic.activeSheetId;
  }
  get sheet() {
    return this.doc.schematic.sheets.find((s) => s.id === this.sheetId)!;
  }
  part(type: string, x: number, y: number, rotation: Rotation = 0, properties: Record<string, string> = {}): string {
    const r = placeComponent(this.doc, library, this.sheetId, type, { x, y }, { rotation, properties });
    this.doc = r.doc;
    return r.id;
  }
  wire(...points: [number, number][]): string[] {
    const r = addWirePath(this.doc, this.sheetId, points.map(([x, y]): Point => ({ x, y })));
    this.doc = r.doc;
    return r.ids;
  }
  junction(x: number, y: number) {
    this.doc = addJunction(this.doc, this.sheetId, { x, y }).doc;
  }
  label(name: string, x: number, y: number, scope: 'local' | 'global' = 'local') {
    this.doc = addLabel(this.doc, this.sheetId, name, { x, y }, scope).doc;
  }
  ref(reference: string) {
    return this.doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.reference === reference)!;
  }
  connectivity() {
    return buildConnectivity(this.doc, library);
  }
  /** Net name of a pin, "R1.1" style. */
  net(pin: string): string {
    const [reference, number] = pin.split('.') as [string, string];
    const c = this.ref(reference);
    const p = c.pins.find((x) => x.number === number)!;
    const conn = this.connectivity();
    return conn.netById.get(conn.pinNet.get(p.id)!)!.name;
  }
}
