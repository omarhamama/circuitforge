import { produce, type Draft } from 'immer';
import {
  createSheet,
  newId,
  type ComponentInstance,
  type Junction,
  type NetLabel,
  type Point,
  type Probe,
  type ProjectDocument,
  type Rotation,
  type Sheet,
  type TextNote,
  type Wire,
} from '@circuitforge/core-model';
import { defaultProperties, displayValue, type ComponentLibrary } from '@circuitforge/component-library';
import {
  addRotation,
  componentWorldBounds,
  computePinPositions,
  isOrthogonal,
  mirrorPointX,
  pointKey,
  pointOnSegment,
  pointsEqual,
  rectFromPoints,
  rotatePoint,
  snapToGrid,
  unionRect,
  type Rect,
} from './geometry';

/**
 * Pure editing operations. Each takes a document and returns a new one
 * (immer structural sharing); nothing mutates its input. Every operation that
 * changes a component's placement recomputes its pins via computePinPositions,
 * so stored pin geometry is always canonical.
 */

export interface Selection {
  components: string[];
  wires: string[];
  labels: string[];
  junctions: string[];
  texts: string[];
  probes: string[];
}

export type SelectionKind = keyof Selection;

export const emptySelection = (): Selection => ({ components: [], wires: [], labels: [], junctions: [], texts: [], probes: [] });

export function selectionIsEmpty(sel: Selection): boolean {
  return Object.values(sel).every((list: string[]) => list.length === 0);
}

export function selectionCount(sel: Selection): number {
  return Object.values(sel).reduce((n: number, list: string[]) => n + list.length, 0);
}

export const PROBE_COLORS = ['#f5a524', '#17c3b2', '#e5484d', '#7c66dc', '#3e9b4f', '#0091ff', '#d6409f', '#ffb224'];

export function getSheet(doc: ProjectDocument, sheetId: string): Sheet {
  const sheet = doc.schematic.sheets.find((s) => s.id === sheetId);
  if (!sheet) throw new Error(`Unknown sheet ${sheetId}`);
  return sheet;
}

function draftSheet(draft: Draft<ProjectDocument>, sheetId: string): Draft<Sheet> {
  const sheet = draft.schematic.sheets.find((s) => s.id === sheetId);
  if (!sheet) throw new Error(`Unknown sheet ${sheetId}`);
  return sheet;
}

export function findComponent(doc: ProjectDocument, componentId: string): { sheet: Sheet; component: ComponentInstance } | null {
  for (const sheet of doc.schematic.sheets) {
    const component = sheet.components.find((c) => c.id === componentId);
    if (component) return { sheet, component };
  }
  return null;
}

/** Lowest unused reference number for a prefix across all sheets (R1, R2, ...). */
export function nextReference(doc: ProjectDocument, prefix: string, reserved: Iterable<string> = []): string {
  const pattern = new RegExp(`^${prefix}(\\d+)$`, 'i');
  const used = new Set<number>();
  const consider = (ref: string) => {
    const m = pattern.exec(ref);
    if (m) used.add(Number(m[1]));
  };
  for (const sheet of doc.schematic.sheets) for (const c of sheet.components) consider(c.reference);
  for (const ref of reserved) consider(ref);
  let n = 1;
  while (used.has(n)) n++;
  return `${prefix}${n}`;
}

function nextProbeName(doc: ProjectDocument, reserved: string[] = []): string {
  const used = new Set<string>([...doc.schematic.sheets.flatMap((s) => s.probes.map((p) => p.name)), ...reserved]);
  let n = 1;
  while (used.has(`P${n}`)) n++;
  return `P${n}`;
}

export interface PlaceOptions {
  rotation?: Rotation;
  mirror?: boolean;
  properties?: Record<string, string>;
  reference?: string;
}

export function createComponentInstance(
  doc: ProjectDocument,
  library: ComponentLibrary,
  typeId: string,
  position: Point,
  options: PlaceOptions = {},
): ComponentInstance {
  const def = library.require(typeId);
  const properties = { ...defaultProperties(def), ...(options.properties ?? {}) };
  const base = {
    id: newId('cmp'),
    reference: options.reference ?? nextReference(doc, def.referencePrefix),
    type: def.id,
    value: displayValue(def, properties),
    position,
    rotation: options.rotation ?? 0,
    mirror: options.mirror ?? false,
    properties,
  };
  return { ...base, pins: computePinPositions(def, base) };
}

export function placeComponent(
  doc: ProjectDocument,
  library: ComponentLibrary,
  sheetId: string,
  typeId: string,
  position: Point,
  options: PlaceOptions = {},
): { doc: ProjectDocument; id: string } {
  const instance = createComponentInstance(doc, library, typeId, position, options);
  const next = produce(doc, (d) => {
    draftSheet(d, sheetId).components.push(instance);
  });
  return { doc: next, id: instance.id };
}

export function updateComponent(
  doc: ProjectDocument,
  library: ComponentLibrary,
  componentId: string,
  patch: { reference?: string; properties?: Record<string, string>; rotation?: Rotation; mirror?: boolean; position?: Point },
): ProjectDocument {
  return produce(doc, (d) => {
    for (const sheet of d.schematic.sheets) {
      const c = sheet.components.find((x) => x.id === componentId);
      if (!c) continue;
      const def = library.get(c.type);
      if (patch.reference !== undefined) c.reference = patch.reference;
      if (patch.properties) Object.assign(c.properties, patch.properties);
      if (patch.rotation !== undefined) c.rotation = patch.rotation;
      if (patch.mirror !== undefined) c.mirror = patch.mirror;
      if (patch.position) c.position = patch.position;
      if (def) {
        c.value = displayValue(def, c.properties);
        c.pins = computePinPositions(def, c);
      }
      return;
    }
  });
}

/** Recompute every component's pins and display value from its definition (used on load/import). */
export function syncComponentGeometry(doc: ProjectDocument, library: ComponentLibrary): ProjectDocument {
  return produce(doc, (d) => {
    for (const sheet of d.schematic.sheets) {
      for (const c of sheet.components) {
        const def = library.get(c.type);
        if (!def) continue;
        const pins = computePinPositions(def, c);
        const same =
          pins.length === c.pins.length &&
          pins.every((p, i) => c.pins[i]?.id === p.id && c.pins[i]?.number === p.number && pointsEqual(c.pins[i]!.position, p.position));
        if (!same) c.pins = pins;
        const value = displayValue(def, c.properties);
        if (c.value !== value) c.value = value;
      }
    }
  });
}

export function addWirePath(doc: ProjectDocument, sheetId: string, points: Point[]): { doc: ProjectDocument; ids: string[] } {
  const ids: string[] = [];
  const segments: Wire[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (pointsEqual(start, end)) continue;
    const id = newId('wire');
    ids.push(id);
    segments.push({ id, start: { ...start }, end: { ...end } });
  }
  if (segments.length === 0) return { doc, ids };
  const next = produce(doc, (d) => {
    draftSheet(d, sheetId).wires.push(...segments);
  });
  return { doc: cleanupWires(next, sheetId, new Set(ids)), ids };
}

export function addJunction(doc: ProjectDocument, sheetId: string, position: Point): { doc: ProjectDocument; id: string } {
  const sheet = getSheet(doc, sheetId);
  const existing = sheet.junctions.find((j) => pointsEqual(j.position, position));
  if (existing) return { doc, id: existing.id };
  const junction: Junction = { id: newId('jn'), position };
  return {
    doc: produce(doc, (d) => {
      draftSheet(d, sheetId).junctions.push(junction);
    }),
    id: junction.id,
  };
}

export function addLabel(
  doc: ProjectDocument,
  sheetId: string,
  name: string,
  position: Point,
  scope: NetLabel['scope'] = 'local',
): { doc: ProjectDocument; id: string } {
  const label: NetLabel = { id: newId('lbl'), name, position, rotation: 0, scope };
  return {
    doc: produce(doc, (d) => {
      draftSheet(d, sheetId).labels.push(label);
    }),
    id: label.id,
  };
}

export function updateLabel(doc: ProjectDocument, labelId: string, patch: Partial<Pick<NetLabel, 'name' | 'scope' | 'rotation'>>): ProjectDocument {
  return produce(doc, (d) => {
    for (const sheet of d.schematic.sheets) {
      const l = sheet.labels.find((x) => x.id === labelId);
      if (l) Object.assign(l, patch);
    }
  });
}

export function addText(doc: ProjectDocument, sheetId: string, text: string, position: Point): { doc: ProjectDocument; id: string } {
  const note: TextNote = { id: newId('txt'), text, position, rotation: 0, fontSize: 12 };
  return {
    doc: produce(doc, (d) => {
      draftSheet(d, sheetId).texts.push(note);
    }),
    id: note.id,
  };
}

export function updateText(doc: ProjectDocument, textId: string, patch: Partial<Pick<TextNote, 'text' | 'fontSize'>>): ProjectDocument {
  return produce(doc, (d) => {
    for (const sheet of d.schematic.sheets) {
      const t = sheet.texts.find((x) => x.id === textId);
      if (t) Object.assign(t, patch);
    }
  });
}

export function addProbe(doc: ProjectDocument, sheetId: string, kind: Probe['kind'], position: Point): { doc: ProjectDocument; id: string } {
  const count = doc.schematic.sheets.reduce((n, s) => n + s.probes.length, 0);
  const probe: Probe = { id: newId('probe'), name: nextProbeName(doc), kind, position, color: PROBE_COLORS[count % PROBE_COLORS.length]! };
  return {
    doc: produce(doc, (d) => {
      draftSheet(d, sheetId).probes.push(probe);
    }),
    id: probe.id,
  };
}

export function deleteSelection(doc: ProjectDocument, sheetId: string, sel: Selection): ProjectDocument {
  if (selectionIsEmpty(sel)) return doc;
  const sets = toSets(sel);
  const next = produce(doc, (d) => {
    const sheet = draftSheet(d, sheetId);
    sheet.components = sheet.components.filter((c) => !sets.components.has(c.id));
    sheet.wires = sheet.wires.filter((w) => !sets.wires.has(w.id));
    sheet.labels = sheet.labels.filter((l) => !sets.labels.has(l.id));
    sheet.junctions = sheet.junctions.filter((j) => !sets.junctions.has(j.id));
    sheet.texts = sheet.texts.filter((t) => !sets.texts.has(t.id));
    sheet.probes = sheet.probes.filter((p) => !sets.probes.has(p.id));
  });
  return sel.wires.length > 0 ? cleanupWires(next, sheetId) : next;
}

function toSets(sel: Selection) {
  return {
    components: new Set(sel.components),
    wires: new Set(sel.wires),
    labels: new Set(sel.labels),
    junctions: new Set(sel.junctions),
    texts: new Set(sel.texts),
    probes: new Set(sel.probes),
  };
}

export type SelectionTransform =
  | { type: 'translate'; dx: number; dy: number }
  | { type: 'rotate'; center: Point; degrees: 90 | 180 | 270 }
  | { type: 'mirror'; centerX: number };

function transformPoint(p: Point, t: SelectionTransform): Point {
  switch (t.type) {
    case 'translate':
      return { x: p.x + t.dx, y: p.y + t.dy };
    case 'rotate':
      return rotatePoint(p, t.center, t.degrees);
    case 'mirror':
      return mirrorPointX(p, t.centerX);
  }
}

function transformPlacement(c: Pick<ComponentInstance, 'position' | 'rotation' | 'mirror'>, t: SelectionTransform) {
  switch (t.type) {
    case 'translate':
      return { position: transformPoint(c.position, t), rotation: c.rotation, mirror: c.mirror };
    case 'rotate':
      return { position: transformPoint(c.position, t), rotation: addRotation(c.rotation, t.degrees), mirror: c.mirror };
    case 'mirror':
      // Mx ∘ R(θ) ∘ Mx^m = R(−θ) ∘ Mx^(m+1)
      return { position: transformPoint(c.position, t), rotation: addRotation(0, -c.rotation), mirror: !c.mirror };
  }
}

/**
 * Moves/rotates/mirrors the selection. Unselected wires attached to moving
 * pins or wire ends follow them ("rubber-banding"); a wire that would become
 * diagonal is split into two orthogonal segments at a corner, keeping the
 * fixed end's original direction. Always computed from `base` so a drag can
 * call this every frame with the total offset.
 */
export function transformSelection(
  base: ProjectDocument,
  library: ComponentLibrary,
  sheetId: string,
  sel: Selection,
  t: SelectionTransform,
): ProjectDocument {
  if (selectionIsEmpty(sel)) return base;
  if (t.type === 'translate' && t.dx === 0 && t.dy === 0) return base;
  const sets = toSets(sel);
  const moving = new Map<string, Point>();

  return produce(base, (d) => {
    const ds = draftSheet(d, sheetId);
    for (const c of ds.components) {
      if (!sets.components.has(c.id)) continue;
      const before = c.pins.map((p) => ({ ...p.position }));
      Object.assign(c, transformPlacement(c, t));
      const def = library.get(c.type);
      c.pins = def ? computePinPositions(def, c) : c.pins.map((p) => ({ ...p, position: transformPoint(p.position, t) }));
      c.pins.forEach((p, i) => {
        const old = before[i];
        if (old) moving.set(pointKey(old), { ...p.position });
      });
    }
    for (const w of ds.wires) {
      if (!sets.wires.has(w.id)) continue;
      const s = transformPoint(w.start, t);
      const e = transformPoint(w.end, t);
      moving.set(pointKey(w.start), s);
      moving.set(pointKey(w.end), e);
      w.start = s;
      w.end = e;
    }

    const extra: Wire[] = [];
    for (const w of ds.wires) {
      if (sets.wires.has(w.id)) continue;
      const s0 = w.start;
      const e0 = w.end;
      const s = moving.get(pointKey(s0));
      const e = moving.get(pointKey(e0));
      if (!s && !e) continue;
      const ns = s ?? { ...s0 };
      const ne = e ?? { ...e0 };
      if (isOrthogonal(ns, ne)) {
        w.start = ns;
        w.end = ne;
        continue;
      }
      const horizontal = s0.y === e0.y;
      let corner: Point;
      if (s && !e) corner = horizontal ? { x: ns.x, y: e0.y } : { x: e0.x, y: ns.y };
      else if (e && !s) corner = horizontal ? { x: ne.x, y: s0.y } : { x: s0.x, y: ne.y };
      else corner = { x: ne.x, y: ns.y };
      w.start = ns;
      w.end = corner;
      extra.push({ id: newId('wire'), start: { ...corner }, end: ne });
    }
    ds.wires.push(...extra);
    ds.wires = ds.wires.filter((w) => !pointsEqual(w.start, w.end));

    const follow = <T extends { id: string; position: Point; rotation?: Rotation }>(items: T[], selected: Set<string>, rotates: boolean) => {
      for (const item of items) {
        if (selected.has(item.id)) {
          item.position = transformPoint(item.position, t);
          if (rotates && t.type === 'rotate' && item.rotation !== undefined) item.rotation = addRotation(item.rotation, t.degrees);
        } else {
          const target = moving.get(pointKey(item.position));
          if (target) item.position = { ...target };
        }
      }
    };
    follow(ds.labels as NetLabel[], sets.labels, true);
    follow(ds.junctions as Junction[], sets.junctions, false);
    follow(ds.probes as Probe[], sets.probes, false);
    for (const text of ds.texts) {
      if (sets.texts.has(text.id)) text.position = transformPoint(text.position, t);
    }
  });
}

export function selectionBounds(sheet: Sheet, library: ComponentLibrary, sel: Selection): Rect | null {
  const sets = toSets(sel);
  let r: Rect | null = null;
  for (const c of sheet.components) {
    if (!sets.components.has(c.id)) continue;
    const def = library.get(c.type);
    r = unionRect(r, def ? componentWorldBounds(def, c) : { x: c.position.x, y: c.position.y, w: 0, h: 0 });
  }
  for (const w of sheet.wires) if (sets.wires.has(w.id)) r = unionRect(r, rectFromPoints(w.start, w.end));
  const pointsOf = (items: { id: string; position: Point }[], set: Set<string>) => {
    for (const i of items) if (set.has(i.id)) r = unionRect(r, { x: i.position.x, y: i.position.y, w: 0, h: 0 });
  };
  pointsOf(sheet.labels, sets.labels);
  pointsOf(sheet.junctions, sets.junctions);
  pointsOf(sheet.texts, sets.texts);
  pointsOf(sheet.probes, sets.probes);
  return r;
}

/** Rotation center for the selection: a single component rotates about its origin. */
export function selectionPivot(sheet: Sheet, library: ComponentLibrary, sel: Selection, grid: number): Point | null {
  if (sel.components.length === 1 && selectionCount(sel) === 1) {
    return sheet.components.find((c) => c.id === sel.components[0])?.position ?? null;
  }
  const b = selectionBounds(sheet, library, sel);
  if (!b) return null;
  return snapToGrid({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, grid);
}

// ---------------------------------------------------------------------------
// Clipboard / duplicate

export interface ClipboardPayload {
  kind: 'circuitforge.clipboard';
  version: 1;
  origin: Point;
  components: ComponentInstance[];
  wires: Wire[];
  labels: NetLabel[];
  junctions: Junction[];
  texts: TextNote[];
  probes: Probe[];
}

export function copySelection(sheet: Sheet, library: ComponentLibrary, sel: Selection, grid: number): ClipboardPayload | null {
  const bounds = selectionBounds(sheet, library, sel);
  if (!bounds) return null;
  const sets = toSets(sel);
  return {
    kind: 'circuitforge.clipboard',
    version: 1,
    origin: snapToGrid({ x: bounds.x, y: bounds.y }, grid),
    components: sheet.components.filter((c) => sets.components.has(c.id)),
    wires: sheet.wires.filter((w) => sets.wires.has(w.id)),
    labels: sheet.labels.filter((l) => sets.labels.has(l.id)),
    junctions: sheet.junctions.filter((j) => sets.junctions.has(j.id)),
    texts: sheet.texts.filter((t) => sets.texts.has(t.id)),
    probes: sheet.probes.filter((p) => sets.probes.has(p.id)),
  };
}

export function pasteClipboard(
  doc: ProjectDocument,
  library: ComponentLibrary,
  sheetId: string,
  payload: ClipboardPayload,
  at: Point,
): { doc: ProjectDocument; selection: Selection } {
  const dx = at.x - payload.origin.x;
  const dy = at.y - payload.origin.y;
  const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  const selection = emptySelection();
  const assigned: string[] = [];
  const components: ComponentInstance[] = [];
  for (const src of payload.components) {
    const def = library.get(src.type);
    if (!def) continue;
    const reference = nextReference(doc, def.referencePrefix, assigned);
    assigned.push(reference);
    const base = { ...src, id: newId('cmp'), reference, position: move(src.position), properties: { ...src.properties } };
    const instance: ComponentInstance = { ...base, pins: computePinPositions(def, base) };
    components.push(instance);
    selection.components.push(instance.id);
  }
  const wires = payload.wires.map((w) => ({ id: newId('wire'), start: move(w.start), end: move(w.end) }));
  const labels = payload.labels.map((l) => ({ ...l, id: newId('lbl'), position: move(l.position) }));
  const junctions = payload.junctions.map((j) => ({ id: newId('jn'), position: move(j.position) }));
  const texts = payload.texts.map((t) => ({ ...t, id: newId('txt'), position: move(t.position) }));
  const probeNames: string[] = [];
  const probes = payload.probes.map((p) => {
    const name = nextProbeName(doc, probeNames);
    probeNames.push(name);
    return { ...p, id: newId('probe'), name, position: move(p.position) };
  });
  selection.wires = wires.map((w) => w.id);
  selection.labels = labels.map((l) => l.id);
  selection.junctions = junctions.map((j) => j.id);
  selection.texts = texts.map((t) => t.id);
  selection.probes = probes.map((p) => p.id);
  const next = produce(doc, (d) => {
    const s = draftSheet(d, sheetId);
    s.components.push(...components);
    s.wires.push(...wires);
    s.labels.push(...labels);
    s.junctions.push(...junctions);
    s.texts.push(...texts);
    s.probes.push(...probes);
  });
  return { doc: next, selection };
}

export function duplicateSelection(
  doc: ProjectDocument,
  library: ComponentLibrary,
  sheetId: string,
  sel: Selection,
  offset: Point,
  grid: number,
): { doc: ProjectDocument; selection: Selection } {
  const payload = copySelection(getSheet(doc, sheetId), library, sel, grid);
  if (!payload) return { doc, selection: sel };
  return pasteClipboard(doc, library, sheetId, payload, { x: payload.origin.x + offset.x, y: payload.origin.y + offset.y });
}

// ---------------------------------------------------------------------------
// Wire cleanup

/**
 * Removes zero-length and duplicate segments and merges collinear segments
 * that meet at a point with nothing else attached. Never changes connectivity.
 * `prefer` lists wire ids to keep when merging (e.g. freshly drawn ones).
 */
export function cleanupWires(doc: ProjectDocument, sheetId: string, prefer: Set<string> = new Set()): ProjectDocument {
  const sheet = getSheet(doc, sheetId);
  let wires = sheet.wires.filter((w) => !pointsEqual(w.start, w.end));
  const seen = new Set<string>();
  wires = wires.filter((w) => {
    const a = pointKey(w.start);
    const b = pointKey(w.end);
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const anchors = new Set<string>();
  for (const c of sheet.components) for (const p of c.pins) anchors.add(pointKey(p.position));
  for (const l of sheet.labels) anchors.add(pointKey(l.position));
  for (const j of sheet.junctions) anchors.add(pointKey(j.position));
  for (const p of sheet.probes) anchors.add(pointKey(p.position));

  let changed = true;
  while (changed) {
    changed = false;
    const ends = new Map<string, number[]>();
    wires.forEach((w, i) => {
      for (const p of [w.start, w.end]) {
        const k = pointKey(p);
        const list = ends.get(k);
        if (list) list.push(i);
        else ends.set(k, [i]);
      }
    });
    for (const [k, list] of ends) {
      if (list.length !== 2 || anchors.has(k)) continue;
      const [i, j] = list as [number, number];
      if (i === j) continue;
      const a = wires[i]!;
      const b = wires[j]!;
      const p = pointsEqual(a.start, b.start) || pointsEqual(a.start, b.end) ? a.start : a.end;
      const aFar = pointsEqual(a.start, p) ? a.end : a.start;
      const bFar = pointsEqual(b.start, p) ? b.end : b.start;
      const collinear = (aFar.x === p.x && bFar.x === p.x) || (aFar.y === p.y && bFar.y === p.y);
      if (!collinear) continue;
      // Opposite sides only (overlapping segments are left alone).
      const opposite = (aFar.x - p.x) * (bFar.x - p.x) + (aFar.y - p.y) * (bFar.y - p.y) < 0;
      if (!opposite) continue;
      // Another wire passing through the point (T from the side) blocks the merge.
      if (wires.some((w, idx) => idx !== i && idx !== j && pointOnSegment(p, w.start, w.end))) continue;
      const keep = prefer.has(b.id) && !prefer.has(a.id) ? b : a;
      const merged: Wire = { id: keep.id, start: { ...aFar }, end: { ...bFar } };
      wires = wires.filter((_, idx) => idx !== i && idx !== j);
      wires.push(merged);
      changed = true;
      break;
    }
  }

  const unchanged = wires.length === sheet.wires.length && wires.every((w, i) => w === sheet.wires[i]);
  if (unchanged) return doc;
  return produce(doc, (d) => {
    draftSheet(d, sheetId).wires = wires.map((w) => ({ id: w.id, start: { ...w.start }, end: { ...w.end } }));
  });
}

// ---------------------------------------------------------------------------
// Sheets

export function addSheet(doc: ProjectDocument, name?: string): { doc: ProjectDocument; id: string } {
  const sheet = createSheet(name ?? `Sheet ${doc.schematic.sheets.length + 1}`);
  return {
    doc: produce(doc, (d) => {
      d.schematic.sheets.push(sheet);
      d.schematic.activeSheetId = sheet.id;
    }),
    id: sheet.id,
  };
}

export function renameSheet(doc: ProjectDocument, sheetId: string, name: string): ProjectDocument {
  return produce(doc, (d) => {
    draftSheet(d, sheetId).name = name;
  });
}

export function removeSheet(doc: ProjectDocument, sheetId: string): ProjectDocument {
  if (doc.schematic.sheets.length <= 1) return doc;
  return produce(doc, (d) => {
    d.schematic.sheets = d.schematic.sheets.filter((s) => s.id !== sheetId);
    if (d.schematic.activeSheetId === sheetId) d.schematic.activeSheetId = d.schematic.sheets[0]!.id;
  });
}

export function setActiveSheet(doc: ProjectDocument, sheetId: string): ProjectDocument {
  if (doc.schematic.activeSheetId === sheetId) return doc;
  return produce(doc, (d) => {
    d.schematic.activeSheetId = sheetId;
  });
}
