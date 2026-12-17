import type { CopperLayer, Point } from '@circuitforge/core-model';
import { route45, segmentShape, shapeGap, type CopperItem, type Shape } from '@circuitforge/pcb-engine';
import { litLeds } from '../editor/canvas/led-glow';
import type { EditorState } from '../editor/store';
import { boardOf } from './state';

export interface PcbTheme {
  background: string;
  grid: string;
  board: string;
  edge: string;
  copper: Record<CopperLayer, string>;
  silk: Record<'F.SilkS' | 'B.SilkS', string>;
  drill: string;
  via: string;
  ratsnest: string;
  selection: string;
  hover: string;
  highlight: string;
  error: string;
  warning: string;
  text: string;
}

export const PCB_THEMES: Record<'dark' | 'light', PcbTheme> = {
  dark: {
    background: '#0b0f14',
    grid: '#1b232d',
    board: '#0f2a1b',
    edge: '#d4c84a',
    copper: { 'F.Cu': '#d8523e', 'B.Cu': '#3f86d6' },
    silk: { 'F.SilkS': '#f2efc4', 'B.SilkS': '#d9a6c8' },
    drill: '#0b0f14',
    via: '#b8bec6',
    ratsnest: '#e6e6e6',
    selection: '#f59e0b',
    hover: '#93c5fd',
    highlight: '#fde047',
    error: '#ff4d4f',
    warning: '#fbbf24',
    text: '#94a3b8',
  },
  light: {
    background: '#f6f7f9',
    grid: '#dfe3ea',
    board: '#cfe3d4',
    edge: '#8a7a00',
    copper: { 'F.Cu': '#c0392b', 'B.Cu': '#1f5fae' },
    silk: { 'F.SilkS': '#3b3b3b', 'B.SilkS': '#8e3b74' },
    drill: '#ffffff',
    via: '#6b7280',
    ratsnest: '#374151',
    selection: '#d97706',
    hover: '#2563eb',
    highlight: '#ca8a04',
    error: '#dc2626',
    warning: '#b45309',
    text: '#475569',
  },
};

export interface PcbFrame {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  state: EditorState;
  theme: PcbTheme;
  font: string;
}

function fillShape(ctx: CanvasRenderingContext2D, s: Shape) {
  // Minkowski sum of a convex polygon and a disk, drawn as polygon + stroked edges.
  if (s.poly.length === 1) {
    ctx.beginPath();
    ctx.arc(s.poly[0]!.x, s.poly[0]!.y, s.r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  if (s.r > 0) {
    ctx.save();
    ctx.lineWidth = s.r * 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle as string;
    ctx.beginPath();
    s.poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    if (s.poly.length > 2) ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
  if (s.poly.length > 2) {
    ctx.beginPath();
    s.poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
  }
}

function outlineShape(ctx: CanvasRenderingContext2D, s: Shape, width: number) {
  ctx.lineWidth = width;
  if (s.poly.length === 1) {
    ctx.beginPath();
    ctx.arc(s.poly[0]!.x, s.poly[0]!.y, s.r + width, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }
  ctx.save();
  ctx.lineWidth = s.r * 2 + width * 2;
  ctx.globalAlpha = 0.9;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  s.poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  if (s.poly.length > 2) ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function hexAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function renderPcb(frame: PcbFrame): void {
  const { ctx, width, height, dpr, state, theme } = frame;
  const ui = state.pcb;
  const { x: vx, y: vy, zoom } = ui.viewport;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  const board = boardOf(state.doc);
  if (!board) return;
  const pcb = state.doc.pcb!;

  // Grid (screen space), adaptive.
  let g = pcb.settings.grid;
  while (g * zoom < 8) g *= 2;
  ctx.fillStyle = theme.grid;
  ctx.beginPath();
  for (let gx = Math.floor(vx / g) * g; gx <= vx + width / zoom; gx += g) {
    for (let gy = Math.floor(vy / g) * g; gy <= vy + height / zoom; gy += g) ctx.rect(Math.round((gx - vx) * zoom), Math.round((gy - vy) * zoom), 1, 1);
  }
  ctx.fill();

  ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, -vx * zoom * dpr, -vy * zoom * dpr);
  const px = 1 / zoom; // one screen pixel in nm
  const outline = pcb.board.outline;

  // Board substrate
  ctx.fillStyle = theme.board;
  ctx.beginPath();
  outline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();

  const sel = ui.selection;
  const selFp = new Set(sel.footprints);
  const selKeys = new Set([...sel.tracks.map((id) => `track:${id}`), ...sel.vias.map((id) => `via:${id}`), ...sel.holes.map((id) => `hole:${id}`)]);
  const highlight = ui.highlightedNet;
  const order: CopperLayer[] = ui.activeLayer === 'F.Cu' ? ['B.Cu', 'F.Cu'] : ['F.Cu', 'B.Cu'];

  const drawCopper = (layer: CopperLayer) => {
    if (!ui.visible[layer]) return;
    const active = layer === ui.activeLayer;
    ctx.globalAlpha = active ? 0.95 : 0.55;
    for (const item of board.model.copper) {
      if (!item.layers.includes(layer) || item.kind === 'via' || item.layers.length > 1) continue;
      ctx.fillStyle = highlight && item.net === highlight ? theme.highlight : theme.copper[layer];
      fillShape(ctx, item.shape);
    }
    ctx.globalAlpha = 1;
  };
  drawSilk(frame, 'B.SilkS', board, px);
  drawCopper(order[0]!);
  drawCopper(order[1]!);
  // Through-hole pads (both layers) and vias, then drills.
  for (const item of board.model.copper) {
    if (item.layers.length < 2) continue;
    if (!ui.visible['F.Cu'] && !ui.visible['B.Cu']) continue;
    ctx.fillStyle = highlight && item.net === highlight ? theme.highlight : item.kind === 'via' ? theme.via : '#c9a227';
    fillShape(ctx, item.shape);
  }
  ctx.fillStyle = theme.drill;
  for (const d of board.model.drills) {
    ctx.beginPath();
    ctx.arc(d.center.x, d.center.y, d.diameter / 2, 0, Math.PI * 2);
    ctx.fill();
  }
  drawSilk(frame, 'F.SilkS', board, px);
  drawLedGlow(frame, board);

  // Edge cuts
  if (ui.visible['Edge.Cuts']) {
    ctx.strokeStyle = theme.edge;
    ctx.lineWidth = Math.max(0.15e6, 1.5 * px);
    ctx.beginPath();
    outline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  }

  // Ratsnest
  if (ui.visible.ratsnest) {
    ctx.strokeStyle = hexAlpha(theme.ratsnest, 0.7);
    ctx.lineWidth = 1 * px;
    ctx.beginPath();
    for (const r of board.ratsnest) {
      ctx.moveTo(r.a.x, r.a.y);
      ctx.lineTo(r.b.x, r.b.y);
    }
    ctx.stroke();
  }

  // Selection and hover
  for (const f of board.model.footprints) {
    const isSel = selFp.has(f.fp.id);
    const isHover = ui.hover === `footprint:${f.fp.id}`;
    if (!isSel && !isHover) continue;
    ctx.strokeStyle = isSel ? theme.selection : theme.hover;
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([4 * px, 3 * px]);
    ctx.beginPath();
    f.courtyard.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const item of board.model.copper) {
    if (!selKeys.has(item.key) && ui.hover !== item.key) continue;
    ctx.strokeStyle = selKeys.has(item.key) ? theme.selection : theme.hover;
    outlineShape(ctx, item.shape, 1.5 * px);
  }

  // Reference designators
  for (const f of board.model.footprints) {
    if (!f.def || !ui.visible[f.fp.side === 'back' ? 'B.SilkS' : 'F.SilkS']) continue;
    const color = f.fp.side === 'back' ? theme.silk['B.SilkS'] : theme.silk['F.SilkS'];
    worldText(frame, f.fp.reference, f.transform(f.def.referenceAt), Math.max(0.8e6, 9 / zoom), 0, false, color, 'center');
  }

  // DRC markers (only for the document they were computed on)
  if (ui.visible.drc && ui.drc && ui.drc.doc === state.doc) {
    for (const v of ui.drc.violations) {
      const r = 9 * px;
      ctx.strokeStyle = v.severity === 'error' ? theme.error : theme.warning;
      ctx.lineWidth = 2 * px;
      ctx.beginPath();
      ctx.arc(v.position.x, v.position.y, r, 0, Math.PI * 2);
      ctx.moveTo(v.position.x - r * 0.6, v.position.y - r * 0.6);
      ctx.lineTo(v.position.x + r * 0.6, v.position.y + r * 0.6);
      ctx.stroke();
    }
  }

  drawRoute(frame, board.model.copper);

  if (ui.box) {
    const { start, end } = ui.box;
    ctx.fillStyle = 'rgba(96,165,250,0.08)';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = px;
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    ctx.fillRect(x, y, Math.abs(end.x - start.x), Math.abs(end.y - start.y));
    ctx.strokeRect(x, y, Math.abs(end.x - start.x), Math.abs(end.y - start.y));
  }

  if (ui.cursor && ui.tool !== 'select') {
    ctx.strokeStyle = theme.hover;
    ctx.lineWidth = px;
    const c = ui.cursor;
    const s = 8 * px;
    ctx.beginPath();
    ctx.moveTo(c.x - s, c.y);
    ctx.lineTo(c.x + s, c.y);
    ctx.moveTo(c.x, c.y - s);
    ctx.lineTo(c.x, c.y + s);
    ctx.stroke();
  }
}

/** A soft light over each lit LED, centred on its courtyard and reaching a little beyond it. */
function drawLedGlow(frame: PcbFrame, board: NonNullable<ReturnType<typeof boardOf>>) {
  const { ctx, state } = frame;
  const lit = litLeds(state);
  if (lit.length === 0) return;
  const placed = new Map(board.model.footprints.map((f) => [f.fp.id, f] as const));
  for (const { footprint, glow } of lit) {
    const f = placed.get(footprint.id);
    if (!f || f.courtyard.length === 0) continue;
    const xs = f.courtyard.map((p) => p.x);
    const ys = f.courtyard.map((p) => p.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.max(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.85, 2.5e6);
    const g = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
    g.addColorStop(0, hexAlpha(glow.color, 0.85 * glow.intensity));
    g.addColorStop(0.45, hexAlpha(glow.color, 0.35 * glow.intensity));
    g.addColorStop(1, hexAlpha(glow.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSilk(frame: PcbFrame, layer: 'F.SilkS' | 'B.SilkS', board: NonNullable<ReturnType<typeof boardOf>>, px: number) {
  const { ctx, state, theme } = frame;
  if (!state.pcb.visible[layer]) return;
  ctx.fillStyle = theme.silk[layer];
  for (const s of board.model.silk) {
    if (s.layer !== layer || s.footprintId === null) continue;
    fillShape(ctx, { ...s.shape, r: Math.max(s.shape.r, 0.5 * px) });
  }
  for (const t of state.doc.pcb!.texts) {
    if (t.layer !== layer) continue;
    const color = state.pcb.selection.texts.includes(t.id) ? theme.selection : theme.silk[layer];
    worldText(frame, t.text, t.position, t.size, t.rotation, layer === 'B.SilkS', color, 'left');
  }
}

/**
 * Text at a board position. Canvas fonts can't be nanometres tall, so text is
 * drawn in screen space at the world position, scaled by the zoom.
 */
function worldText(frame: PcbFrame, text: string, at: Point, sizeNm: number, rotation: number, mirror: boolean, color: string, align: CanvasTextAlign) {
  const { ctx, dpr, state } = frame;
  const { x: vx, y: vy, zoom } = state.pcb.viewport;
  const px = sizeNm * zoom;
  if (px < 3) return;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate((at.x - vx) * zoom, (at.y - vy) * zoom);
  ctx.rotate((-rotation * Math.PI) / 180);
  if (mirror) ctx.scale(-1, 1);
  ctx.font = `600 ${px}px ${frame.font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** Does a candidate track segment come closer than the clearance to copper of another net? */
function segmentViolates(copper: CopperItem[], layer: CopperLayer, shape: Shape, net: string, clearance: number): boolean {
  return copper.some((c) => c.net !== net && c.layers.includes(layer) && shapeGap(c.shape, shape) < clearance);
}

/** The route being drawn, coloured by its layer; segments that violate clearance are red. */
function drawRoute(frame: PcbFrame, copper: CopperItem[]) {
  const { ctx, state, theme } = frame;
  const route = state.pcb.route;
  if (!route) return;
  const clearance = state.doc.pcb!.rules.clearance;
  const cursor = state.pcb.cursor;
  const last = route.points[route.points.length - 1]!;
  const preview = cursor ? route45(last, cursor, route.straightFirst) : [last];
  const chains = [...route.chains, { layer: route.layer, points: [...route.points, ...preview.slice(1)] }];
  ctx.lineCap = 'round';
  for (const chain of chains) {
    for (let i = 0; i + 1 < chain.points.length; i++) {
      const a = chain.points[i]!;
      const b = chain.points[i + 1]!;
      const violates = segmentViolates(copper, chain.layer, segmentShape(a, b, route.width), route.net, clearance);
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = violates ? theme.error : theme.copper[chain.layer];
      ctx.lineWidth = route.width;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.fillStyle = theme.via;
  for (const v of route.vias) {
    ctx.beginPath();
    ctx.arc(v.x, v.y, state.doc.pcb!.rules.viaDiameter / 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function routePreviewViolates(state: EditorState): boolean {
  const route = state.pcb.route;
  const board = boardOf(state.doc);
  if (!route || !board || !state.pcb.cursor) return false;
  const pts = route45(route.points[route.points.length - 1]!, state.pcb.cursor, route.straightFirst);
  const clearance = state.doc.pcb!.rules.clearance;
  for (let i = 0; i + 1 < pts.length; i++) {
    if (segmentViolates(board.model.copper, route.layer, segmentShape(pts[i]!, pts[i + 1]!, route.width), route.net, clearance)) return true;
  }
  return false;
}

export type { Point };
