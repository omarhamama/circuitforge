import type { ComponentInstance, Point, ProjectDocument, Sheet } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import { pointInSegmentInterior, pointKey, pointOnSegment, rectFromPoints, type Rect } from './geometry';
import { SpatialHash } from './spatial';

/**
 * Deterministic connectivity extraction (see docs/architecture §5).
 *
 * Nodes of a union-find: pins, wire segments, net labels, explicit junctions,
 * plus virtual nodes for named nets. Connections are only made at
 * *connection points* — pins, wire endpoints, junctions and labels. Two wire
 * interiors crossing each other never connect unless a junction sits there.
 */

export const GROUND_NET_NAME = 'GND';
/** Net names that always mean ground. */
export const GROUND_ALIASES = new Set(['GND', '0']);

export interface NetPinRef {
  sheetId: string;
  componentId: string;
  pinId: string;
  pinNumber: string;
  pinName: string;
  reference: string;
  componentType: string;
  position: Point;
}

export type NetNameSource = 'ground' | 'power' | 'label' | 'auto';

export interface Net {
  id: string;
  name: string;
  nameSource: NetNameSource;
  isGround: boolean;
  pins: NetPinRef[];
  wireIds: string[];
  labelIds: string[];
  junctionIds: string[];
  sheetIds: string[];
  /** Other label/power names that were merged into this net (an ERC warning). */
  conflictingNames: string[];
}

export interface DanglingEnd {
  sheetId: string;
  wireId: string;
  point: Point;
}

export interface Connectivity {
  nets: Net[];
  netById: Map<string, Net>;
  pinNet: Map<string, string>;
  wireNet: Map<string, string>;
  labelNet: Map<string, string>;
  junctionNet: Map<string, string>;
  /** Automatic junction dots (3+ connections at a point), per sheet. */
  junctionDots: Map<string, Point[]>;
  danglingEnds: DanglingEnd[];
  /** Net at a point on a sheet (pin, wire or label), or null. */
  netAt(sheetId: string, point: Point): string | null;
}

class UnionFind {
  private readonly parent = new Map<string, string>();

  add(key: string): void {
    if (!this.parent.has(key)) this.parent.set(key, key);
  }

  find(key: string): string {
    let root = key;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    // Path compression
    let cur = key;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    // Deterministic: the lexicographically smaller root wins.
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }

  keys(): IterableIterator<string> {
    return this.parent.keys();
  }
}

const pinKey = (id: string) => `p|${id}`;
const wireKey = (id: string) => `w|${id}`;
const labelKey = (id: string) => `l|${id}`;
const junctionKey = (id: string) => `j|${id}`;
const namedKey = (name: string, sheetId: string | null) => (sheetId ? `n|${sheetId}|${name}` : `g|${name}`);

interface SheetIndex {
  wires: SpatialHash<number>;
  sheet: Sheet;
}

function indexSheet(sheet: Sheet): SheetIndex {
  const wires = new SpatialHash<number>(40);
  sheet.wires.forEach((w, i) => wires.insert(rectFromPoints(w.start, w.end), i));
  return { wires, sheet };
}

function wiresThrough(index: SheetIndex, p: Point): number[] {
  const out: number[] = [];
  for (const i of index.wires.queryPoint(p, 0.5)) {
    const w = index.sheet.wires[i]!;
    if (pointOnSegment(p, w.start, w.end)) out.push(i);
  }
  return out.sort((a, b) => a - b);
}

/** Natural compare so R2 < R10. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
}

export function buildConnectivity(doc: ProjectDocument, library: ComponentLibrary): Connectivity {
  const uf = new UnionFind();
  const pinRefs = new Map<string, NetPinRef>();
  const groundKeys = new Set<string>();
  const powerNames = new Map<string, string>(); // node key -> net name
  const labelNames = new Map<string, string>(); // node key -> label name
  const junctionDots = new Map<string, Point[]>();
  const danglingEnds: DanglingEnd[] = [];
  const indexes = new Map<string, SheetIndex>();
  const memberSheet = new Map<string, string>();

  for (const sheet of doc.schematic.sheets) {
    const index = indexSheet(sheet);
    indexes.set(sheet.id, index);

    // Items at each connection point.
    const at = new Map<string, { point: Point; keys: string[]; wireEnds: number; pins: number; others: number }>();
    const register = (p: Point, key: string, kind: 'wireEnd' | 'pin' | 'other') => {
      const k = pointKey(p);
      let entry = at.get(k);
      if (!entry) {
        entry = { point: p, keys: [], wireEnds: 0, pins: 0, others: 0 };
        at.set(k, entry);
      }
      entry.keys.push(key);
      memberSheet.set(key, sheet.id);
      if (kind === 'wireEnd') entry.wireEnds++;
      else if (kind === 'pin') entry.pins++;
      else entry.others++;
      uf.add(key);
    };

    for (const component of sheet.components) {
      const def = library.get(component.type);
      for (const pin of component.pins) {
        const key = pinKey(pin.id);
        pinRefs.set(key, {
          sheetId: sheet.id,
          componentId: component.id,
          pinId: pin.id,
          pinNumber: pin.number,
          pinName: pin.name,
          reference: component.reference,
          componentType: component.type,
          position: pin.position,
        });
        register(pin.position, key, 'pin');
        if (def?.kind === 'ground') groundKeys.add(key);
        if (def?.kind === 'power') {
          const name = powerNetName(component);
          if (GROUND_ALIASES.has(name)) groundKeys.add(key);
          else {
            powerNames.set(key, name);
            const virtual = namedKey(name, null);
            uf.add(virtual);
            uf.union(key, virtual);
          }
        }
      }
    }
    for (const wire of sheet.wires) {
      const key = wireKey(wire.id);
      register(wire.start, key, 'wireEnd');
      register(wire.end, key, 'wireEnd');
    }
    for (const junction of sheet.junctions) register(junction.position, junctionKey(junction.id), 'other');
    for (const label of sheet.labels) {
      const key = labelKey(label.id);
      register(label.position, key, 'other');
      if (GROUND_ALIASES.has(label.name)) {
        groundKeys.add(key);
      } else {
        labelNames.set(key, label.name);
        const virtual = namedKey(label.name, label.scope === 'local' ? sheet.id : null);
        uf.add(virtual);
        uf.union(key, virtual);
      }
    }

    const dots: Point[] = [];
    const explicitJunctions = new Set(sheet.junctions.map((j) => pointKey(j.position)));
    for (const entry of at.values()) {
      // Everything at the same point is connected.
      for (let i = 1; i < entry.keys.length; i++) uf.union(entry.keys[0]!, entry.keys[i]!);
      // Wires passing through this point's interior connect too ("T" junctions,
      // pins/labels/junctions placed on a wire).
      let interior = 0;
      for (const wi of wiresThrough(index, entry.point)) {
        const w = sheet.wires[wi]!;
        if (pointInSegmentInterior(entry.point, w.start, w.end)) {
          uf.union(entry.keys[0]!, wireKey(w.id));
          interior++;
        }
      }
      const degree = entry.wireEnds + entry.pins + 2 * interior;
      const k = pointKey(entry.point);
      if (degree >= 3 && entry.wireEnds + interior > 0 && !explicitJunctions.has(k)) dots.push(entry.point);
      if (entry.wireEnds === 1 && entry.pins === 0 && entry.others === 0 && interior === 0) {
        const wireId = entry.keys[0]!.slice(2);
        danglingEnds.push({ sheetId: sheet.id, wireId, point: entry.point });
      }
    }
    dots.sort((a, b) => a.x - b.x || a.y - b.y);
    junctionDots.set(sheet.id, dots);
  }

  // Ground: join every ground member through one virtual node.
  const groundVirtual = namedKey(GROUND_NET_NAME, null);
  uf.add(groundVirtual);
  for (const key of groundKeys) uf.union(key, groundVirtual);

  // Group members by root.
  const groups = new Map<string, string[]>();
  for (const key of uf.keys()) {
    const root = uf.find(key);
    const members = groups.get(root);
    if (members) members.push(key);
    else groups.set(root, [key]);
  }

  interface Draft {
    members: string[];
    isGround: boolean;
    pins: NetPinRef[];
    names: { power: string[]; label: string[] };
  }
  const drafts: Draft[] = [];
  for (const members of groups.values()) {
    const real = members.filter((m) => !m.startsWith('g|') && !m.startsWith('n|'));
    if (real.length === 0) continue; // virtual-only group (e.g. unused ground node)
    real.sort();
    const pins = real
      .filter((m) => m.startsWith('p|'))
      .map((m) => pinRefs.get(m)!)
      .sort((a, b) => naturalCompare(a.reference, b.reference) || naturalCompare(a.pinNumber, b.pinNumber));
    drafts.push({
      members: real,
      isGround: members.includes(groundVirtual),
      pins,
      names: {
        power: unique(real.map((m) => powerNames.get(m)).filter(isString)),
        label: unique(real.map((m) => labelNames.get(m)).filter(isString)),
      },
    });
  }

  // Deterministic processing order: ground first, then named, then by first pin / member.
  const sortKey = (d: Draft) =>
    d.isGround ? '0' : d.names.power[0] ? `1${d.names.power[0]}` : d.names.label[0] ? `2${d.names.label[0]}` : `3${d.pins[0] ? `${d.pins[0].reference}.${d.pins[0].pinNumber}` : d.members[0]}`;
  drafts.sort((a, b) => naturalCompare(sortKey(a), sortKey(b)));

  const usedNames = new Set<string>();
  const nets: Net[] = [];
  const pinNet = new Map<string, string>();
  const wireNet = new Map<string, string>();
  const labelNet = new Map<string, string>();
  const junctionNet = new Map<string, string>();

  for (const d of drafts) {
    let name: string;
    let nameSource: NetNameSource;
    const allNames = [...d.names.power, ...d.names.label];
    if (d.isGround) {
      name = GROUND_NET_NAME;
      nameSource = 'ground';
    } else if (d.names.power.length > 0) {
      name = d.names.power[0]!;
      nameSource = 'power';
    } else if (d.names.label.length > 0) {
      name = d.names.label[0]!;
      nameSource = 'label';
    } else {
      // A net driven by a logic output is named after its driver (N_U1_Q0), which reads
      // better in timing diagrams; otherwise after the first pin in reference order.
      const driver = d.pins.find((p) => library.get(p.componentType)?.pins.find((x) => x.number === p.pinNumber)?.electrical === 'output');
      const first = driver ?? d.pins[0];
      name = first ? `N_${first.reference}_${first.pinNumber}` : `N_${d.members[0]!.slice(2).replace(/[^A-Za-z0-9_]/g, '_')}`;
      nameSource = 'auto';
    }
    let unique_ = name;
    for (let n = 2; usedNames.has(unique_); n++) unique_ = `${name}_${n}`;
    usedNames.add(unique_);

    const net: Net = {
      id: `net:${unique_}`,
      name: unique_,
      nameSource,
      isGround: d.isGround,
      pins: d.pins,
      wireIds: d.members.filter((m) => m.startsWith('w|')).map((m) => m.slice(2)),
      labelIds: d.members.filter((m) => m.startsWith('l|')).map((m) => m.slice(2)),
      junctionIds: d.members.filter((m) => m.startsWith('j|')).map((m) => m.slice(2)),
      sheetIds: [],
      conflictingNames: allNames.filter((n) => n !== name),
    };
    const sheets = new Set<string>(d.pins.map((p) => p.sheetId));
    for (const m of d.members) {
      const sheetId = memberSheet.get(m);
      if (sheetId) sheets.add(sheetId);
    }
    net.sheetIds = [...sheets].sort();
    for (const p of net.pins) pinNet.set(p.pinId, net.id);
    for (const id of net.wireIds) wireNet.set(id, net.id);
    for (const id of net.labelIds) labelNet.set(id, net.id);
    for (const id of net.junctionIds) junctionNet.set(id, net.id);
    nets.push(net);
  }

  const netById = new Map(nets.map((n) => [n.id, n]));

  const netAt = (sheetId: string, point: Point): string | null => {
    const index = indexes.get(sheetId);
    if (!index) return null;
    const k = pointKey(point);
    for (const c of index.sheet.components) {
      for (const p of c.pins) if (pointKey(p.position) === k) return pinNet.get(p.id) ?? null;
    }
    for (const l of index.sheet.labels) if (pointKey(l.position) === k) return labelNet.get(l.id) ?? null;
    const through = wiresThrough(index, point);
    if (through.length > 0) return wireNet.get(index.sheet.wires[through[0]!]!.id) ?? null;
    return null;
  };

  return { nets, netById, pinNet, wireNet, labelNet, junctionNet, junctionDots, danglingEnds, netAt };
}

export function powerNetName(component: ComponentInstance): string {
  return (component.properties.net ?? component.value ?? '').trim() || 'VCC';
}

function unique(values: string[]): string[] {
  return [...new Set(values)].sort(naturalCompare);
}

function isString(v: string | undefined): v is string {
  return typeof v === 'string';
}

export type { Rect };
