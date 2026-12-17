'use client';
import { defaultFirmware, type Point } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import {
  addJunction,
  addLabel,
  addProbe,
  addText,
  addWirePath,
  cleanupWires,
  copySelection,
  deleteSelection,
  duplicateSelection,
  emptySelection,
  pasteClipboard,
  placeComponent,
  pointsEqual,
  selectionBounds,
  selectionIsEmpty,
  selectionPivot,
  snapToGrid,
  transformSelection,
  type Rect,
} from '@circuitforge/schematic-engine';
import { i18n } from '@/i18n/client';
import { sheetBounds } from './render/svg';
import { activeSheet, derived, editor, sheetIndex, useEditor } from './store';

const state = () => useEditor.getState();
const grid = () => state().doc.settings.gridSize;
const sheetId = () => activeSheet(state().doc).id;

export function snap(p: Point): Point {
  return snapToGrid(p, grid());
}

export function deleteSelected() {
  const s = state();
  if (selectionIsEmpty(s.selection)) return;
  editor.commit(deleteSelection(s.doc, sheetId(), s.selection), emptySelection());
}

export function rotateSelected(degrees: 90 | 270 = 90) {
  const s = state();
  if (s.tool === 'place' && s.placement) {
    useEditor.setState({ placement: { ...s.placement, rotation: ((s.placement.rotation + degrees) % 360) as 0 | 90 | 180 | 270 } });
    return;
  }
  if (selectionIsEmpty(s.selection)) return;
  const sheet = activeSheet(s.doc);
  const center = selectionPivot(sheet, library, s.selection, grid());
  if (!center) return;
  editor.commit(cleanupWires(transformSelection(s.doc, library, sheet.id, s.selection, { type: 'rotate', center, degrees }), sheet.id));
}

export function mirrorSelected() {
  const s = state();
  if (s.tool === 'place' && s.placement) {
    useEditor.setState({ placement: { ...s.placement, mirror: !s.placement.mirror } });
    return;
  }
  if (selectionIsEmpty(s.selection)) return;
  const sheet = activeSheet(s.doc);
  const center = selectionPivot(sheet, library, s.selection, grid());
  if (!center) return;
  editor.commit(cleanupWires(transformSelection(s.doc, library, sheet.id, s.selection, { type: 'mirror', centerX: center.x }), sheet.id));
}

export function duplicateSelected() {
  const s = state();
  if (selectionIsEmpty(s.selection)) return;
  const g = grid();
  const result = duplicateSelection(s.doc, library, sheetId(), s.selection, { x: 4 * g, y: 4 * g }, g);
  editor.commit(result.doc, result.selection);
}

export function copySelected(): boolean {
  const s = state();
  const payload = copySelection(activeSheet(s.doc), library, s.selection, grid());
  if (!payload) return false;
  useEditor.setState({ clipboard: payload });
  return true;
}

export function cutSelected() {
  if (copySelected()) deleteSelected();
}

export function paste() {
  const s = state();
  if (!s.clipboard || s.readOnly) return;
  const at = s.cursor ? snap(s.cursor) : { x: s.clipboard.origin.x + 4 * grid(), y: s.clipboard.origin.y + 4 * grid() };
  const result = pasteClipboard(s.doc, library, sheetId(), s.clipboard, at);
  editor.commit(result.doc, result.selection);
}

export function selectAll() {
  const sheet = activeSheet(state().doc);
  editor.select({
    components: sheet.components.map((c) => c.id),
    wires: sheet.wires.map((w) => w.id),
    labels: sheet.labels.map((l) => l.id),
    junctions: sheet.junctions.map((j) => j.id),
    texts: sheet.texts.map((t) => t.id),
    probes: sheet.probes.map((p) => p.id),
  });
}

export function placeAt(typeId: string, at: Point) {
  const s = state();
  if (s.readOnly) return;
  const placement = s.placement?.typeId === typeId ? s.placement : { typeId, rotation: 0 as const, mirror: false };
  const result = placeComponent(s.doc, library, sheetId(), typeId, snap(at), { rotation: placement.rotation, mirror: placement.mirror });
  // A microcontroller board arrives with a Blink sketch, in the same undo step.
  const next = library.get(typeId)?.mcu ? { ...result.doc, firmware: [...result.doc.firmware, defaultFirmware(result.id)] } : result.doc;
  editor.commit(next, { ...emptySelection(), components: [result.id] });
}

/** A point is a wire target when it hits a pin, a wire, a junction or a label. */
export function isConnectionPoint(p: Point): boolean {
  const s = state();
  const index = sheetIndex(s.doc);
  if (index.pinAt(p, 0.01) || index.wireAt(p, 0.01)) return true;
  const sheet = activeSheet(s.doc);
  return sheet.junctions.some((j) => pointsEqual(j.position, p)) || sheet.labels.some((l) => pointsEqual(l.position, p));
}

export function finishWire(points: Point[]) {
  const s = state();
  const clean = points.filter((p, i) => i === 0 || !pointsEqual(p, points[i - 1]!));
  useEditor.setState({ wireDraft: null });
  if (clean.length < 2) return;
  const result = addWirePath(s.doc, sheetId(), clean);
  if (result.ids.length > 0) editor.commit(result.doc, emptySelection());
}

export function addJunctionAt(p: Point) {
  const s = state();
  const result = addJunction(s.doc, sheetId(), snap(p));
  editor.commit(result.doc, { ...emptySelection(), junctions: [result.id] });
}

export function addLabelAt(name: string, p: Point, scope: 'local' | 'global') {
  const s = state();
  const result = addLabel(s.doc, sheetId(), name, p, scope);
  editor.commit(result.doc, { ...emptySelection(), labels: [result.id] });
}

export function addTextAt(p: Point) {
  const s = state();
  const result = addText(s.doc, sheetId(), i18n().t.editor.canvas.newNote, snap(p));
  editor.commit(result.doc, { ...emptySelection(), texts: [result.id] });
  editor.setTool('select');
  editor.focusProperty('text');
}

export function addProbeAt(kind: 'voltage' | 'current', p: Point) {
  const s = state();
  const index = sheetIndex(s.doc);
  let at = snap(p);
  if (kind === 'current') {
    const pin = index.pinAt(p, 12 / s.viewport.zoom);
    if (!pin) return i18n().t.editor.canvas.currentProbeNeedsPin;
    at = pin.pin.position;
  } else {
    const pin = index.pinAt(p, 8 / s.viewport.zoom);
    if (pin) at = pin.pin.position;
    if (!derived(s.doc).connectivity.netAt(activeSheet(s.doc).id, at)) return i18n().t.editor.canvas.voltageProbeNeedsNet;
  }
  const result = addProbe(s.doc, sheetId(), kind, at);
  editor.commit(result.doc, { ...emptySelection(), probes: [result.id] });
  return null;
}

export function contentBounds(): Rect | null {
  return sheetBounds(activeSheet(state().doc), library);
}

export function centerOn(rect: Rect, canvas: { width: number; height: number }, maxZoom = 4) {
  const pad = 120;
  const zoom = Math.max(0.2, Math.min(maxZoom, Math.min((canvas.width - pad) / Math.max(rect.w, 50), (canvas.height - pad) / Math.max(rect.h, 50))));
  // Offset by half the ruler so content centers in the visible area.
  editor.setViewport({ zoom, x: rect.x + rect.w / 2 - (canvas.width + 18) / 2 / zoom, y: rect.y + rect.h / 2 - (canvas.height + 18) / 2 / zoom });
}

/** Scrolls the view so the selection (or one component) is visible. */
export function revealSelection(canvas: { width: number; height: number }) {
  const s = state();
  const b = selectionBounds(activeSheet(s.doc), library, s.selection);
  if (b) centerOn(b, canvas, Math.max(s.viewport.zoom, 1.5));
}
