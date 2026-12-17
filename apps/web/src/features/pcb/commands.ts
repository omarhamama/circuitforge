'use client';
import { parseEngineering, type Point } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import {
  addBoardText,
  addMountingHole,
  addTrackPath,
  addVia,
  boardSizeFor,
  createBoard,
  deletePcbSelection,
  emptyPcbSelection,
  flipFootprints,
  pcbSelectionIsEmpty,
  runDrc,
  syncGrowingBoard,
  transformPcbSelection,
  type PcbSelection,
} from '@circuitforge/pcb-engine';
import { produce } from 'immer';
import { i18n } from '@/i18n/client';
import { derived, editor, useEditor } from '../editor/store';
import { boardOf, resolveFootprint } from './state';

const state = () => useEditor.getState();

export function snapPcb(p: Point): Point {
  const grid = state().doc.pcb?.settings.grid ?? 500_000;
  return { x: Math.round(p.x / grid) * grid, y: Math.round(p.y / grid) * grid };
}

/**
 * Creates a board (when none exists) and brings it in line with the
 * schematic, as one undo step. New footprints are selected so they're easy to
 * find (the canvas zooms to show them).
 */
export function updateFromSchematic(from = state().doc) {
  const s = state();
  if (s.readOnly) return;
  // A new board is sized for the parts it will carry (an Arduino Uno is bigger than the default 50 × 40 mm);
  // a rectangular board grows when new parts don't fit on it.
  const connectivity = derived(from).connectivity;
  const size = boardSizeFor(from, connectivity, library, resolveFootprint);
  const { doc: base, pcb, report } = syncGrowingBoard(from.pcb ? from : createBoard(from, size.width, size.height), connectivity, library, resolveFootprint);
  editor.commit({ ...base, pcb });
  const added = new Set(report.added);
  const ids = pcb.footprints.filter((f) => added.has(f.reference)).map((f) => f.id);
  editor.setPcb({ syncReport: report, ...(ids.length > 0 ? { selection: { ...emptyPcbSelection(), footprints: ids }, highlightedNet: null } : {}) });
  if (!s.doc.pcb) editor.setPcb({ focus: null });
}

/** Gives a schematic part (an ideal source) a footprint and places it on the board. */
export function placeOnBoard(componentId: string, footprint: string) {
  const doc = produce(state().doc, (d) => {
    for (const sheet of d.schematic.sheets) {
      const c = sheet.components.find((x) => x.id === componentId);
      if (c) c.properties.footprint = footprint;
    }
  });
  updateFromSchematic(doc);
}

export function runDesignRules() {
  const s = state();
  const board = boardOf(s.doc);
  if (!board) return;
  editor.setPcb({ drc: { doc: s.doc, violations: runDrc(board.model, board.islands, board.ratsnest), ranAt: Date.now() } });
  useEditor.setState({ bottomTab: 'drc' });
}

export function selectPcb(selection: PcbSelection) {
  editor.setPcb({ selection, highlightedNet: null });
}

export function rotateSelection(degrees = 90) {
  const s = state();
  const sel = s.pcb.selection;
  if (pcbSelectionIsEmpty(sel) || !s.doc.pcb) return;
  // A single footprint rotates about its origin; anything else about the selection centre.
  let center: Point;
  if (sel.footprints.length === 1 && sel.tracks.length + sel.vias.length + sel.texts.length + sel.holes.length === 0) {
    center = s.doc.pcb.footprints.find((f) => f.id === sel.footprints[0])!.position;
  } else {
    const pts: Point[] = [
      ...s.doc.pcb.footprints.filter((f) => sel.footprints.includes(f.id)).map((f) => f.position),
      ...s.doc.pcb.tracks.filter((t) => sel.tracks.includes(t.id)).flatMap((t) => [t.start, t.end]),
      ...s.doc.pcb.vias.filter((v) => sel.vias.includes(v.id)).map((v) => v.position),
    ];
    if (pts.length === 0) return;
    center = snapPcb({ x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length });
  }
  editor.commit(transformPcbSelection(s.doc, resolveFootprint, sel, { type: 'rotate', center, degrees }));
}

export function flipSelection() {
  const s = state();
  if (s.pcb.selection.footprints.length === 0) return;
  editor.commit(flipFootprints(s.doc, s.pcb.selection.footprints));
}

export function deleteSelection() {
  const s = state();
  if (pcbSelectionIsEmpty(s.pcb.selection)) return;
  editor.commit(deletePcbSelection(s.doc, s.pcb.selection));
  editor.setPcb({ selection: emptyPcbSelection() });
}

export function finishRoute() {
  const s = state();
  const route = s.pcb.route;
  editor.setPcb({ route: null });
  if (!route) return;
  const chains = [...route.chains, { layer: route.layer, points: route.points }].filter((c) => c.points.length >= 2);
  if (chains.length === 0 && route.vias.length === 0) return;
  let doc = s.doc;
  for (const chain of chains) doc = addTrackPath(doc, chain.points, chain.layer, route.width, route.net).doc;
  for (const v of route.vias) doc = addVia(doc, v, route.net).doc;
  editor.commit(doc);
}

export function placeText(at: Point) {
  const s = state();
  const text = window.prompt(i18n().t.pcb.boardTextPrompt, 'CircuitForge')?.trim();
  if (!text) return;
  const r = addBoardText(s.doc, text.slice(0, 200), snapPcb(at), s.pcb.activeLayer === 'B.Cu' ? 'B.SilkS' : 'F.SilkS');
  editor.commit(r.doc);
  selectPcb({ ...emptyPcbSelection(), texts: [r.id] });
}

export function placeHole(at: Point) {
  const r = addMountingHole(state().doc, snapPcb(at));
  editor.commit(r.doc);
  selectPcb({ ...emptyPcbSelection(), holes: [r.id] });
}

export function parseMm(raw: string): number | null {
  const r = parseEngineering(raw.replace(/mm$/i, ''), '');
  return r.ok ? Math.round(r.value * 1_000_000) : null;
}
