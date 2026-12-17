'use client';
import type { PcbDocument, ProjectDocument } from '@circuitforge/core-model';
import { buildScene3D, type Scene3D } from '@circuitforge/pcb-engine';
import { boardOf } from '../pcb/state';

const cache = new WeakMap<ProjectDocument, { board: object; scene: Scene3D }>();

/** 3D scene for a document version, derived from the same board model as the PCB editor and DRC. */
export function sceneOf(doc: ProjectDocument): Scene3D | null {
  const board = boardOf(doc);
  if (!board) return null;
  // Keyed by the board model too: it is rebuilt when loaded KiCad footprints arrive.
  let s = cache.get(doc);
  if (!s || s.board !== board) {
    s = { board, scene: buildScene3D(board.model) };
    cache.set(doc, s);
  }
  return s.scene;
}

export type MaskColor = PcbDocument['board']['maskColor'];

/** Solder mask colours (sRGB), drawn at MASK_OPACITY over the laminate and copper. */
export const MASK_COLORS: Record<MaskColor, string> = {
  green: '#0e5a2c',
  red: '#a11a20',
  blue: '#173f8e',
  black: '#141414',
  white: '#efefe9',
  purple: '#4b1f74',
};
export const MASK_OPACITY = 0.86;
export const silkColor = (mask: MaskColor) => (mask === 'white' ? '#161616' : '#f4f4ef');

/** Surface finishes (names are in the viewer3d messages). */
export const FINISHES = {
  enig: { color: '#e2bc55' },
  hasl: { color: '#cfd3d8' },
} as const;
export const COPPER_COLOR = '#c8773e';
/** FR-4 laminate: faces and milled edge. */
export const SUBSTRATE_COLOR = '#b29a5a';
export const EDGE_COLOR = '#9b8552';
export const BACKGROUND = { dark: '#0b0f14', light: '#e9edf2' } as const;
