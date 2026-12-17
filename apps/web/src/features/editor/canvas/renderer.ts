import { formatEngineering, type ComponentInstance, type Point } from '@circuitforge/core-model';
import { INDICATOR_COLORS, LED_MODELS, library, type ComponentDefinition } from '@circuitforge/component-library';
import type { Logic } from '@circuitforge/digital-simulator';
import {
  componentWorldBounds,
  createComponentInstance,
  expandRect,
  LABEL_FONT_SIZE,
  toWorld,
  type Rect,
} from '@circuitforge/schematic-engine';
import { labelShapes, placedShapes, symbolShapes, STROKE_WIDTH, type Shape } from '../render/shapes';
import { labelPolygon, PROBE_HEAD } from '../render/svg';
import type { SchematicTheme } from '../render/theme';
import { activeSheet, derived, sheetIndex, type EditorState } from '../store';
import { ledGlow, ledResults } from './led-glow';
import { pointValue, resultView } from './results';

export { pointValue, resultView } from './results';

export const RULER_SIZE = 18;

const shapeCache = new WeakMap<ComponentInstance, { symbol: Shape[]; labels: Shape[] }>();
function shapesFor(c: ComponentInstance) {
  let s = shapeCache.get(c);
  if (!s) {
    const def = library.get(c.type);
    s = def ? { symbol: symbolShapes(def, c), labels: labelShapes(def, c) } : { symbol: [], labels: [] };
    shapeCache.set(c, s);
  }
  return s;
}

export interface Frame {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  state: EditorState;
  theme: SchematicTheme;
  font: string;
}

export function worldViewRect(state: EditorState, width: number, height: number): Rect {
  const { x, y, zoom } = state.viewport;
  return { x, y, w: width / zoom, h: height / zoom };
}

export function render(frame: Frame): void {
  const { ctx, width, height, dpr, state, theme } = frame;
  const { zoom } = state.viewport;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  if (!state.doc) return;
  drawGrid(frame);

  ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, -state.viewport.x * zoom * dpr, -state.viewport.y * zoom * dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const minWidth = 1 / zoom;
  const lw = (w: number) => Math.max(w, minWidth);

  const sheet = activeSheet(state.doc);
  const conn = derived(state.doc).connectivity;
  const view = expandRect(worldViewRect(state, width, height), 60);
  const visible = sheet.components.length + sheet.wires.length > 400 ? sheetIndex(state.doc).visible(view) : null;
  const isVisible = (id: string) => !visible || visible.has(id);
  const sel = state.selection;
  const selected = {
    components: new Set(sel.components),
    wires: new Set(sel.wires),
    labels: new Set(sel.labels),
    junctions: new Set(sel.junctions),
    texts: new Set(sel.texts),
    probes: new Set(sel.probes),
  };
  const hover = state.hover;
  const highlightNet = state.highlightedNet ? conn.netById.get(state.highlightedNet) : undefined;
  const highlightWires = new Set(highlightNet?.wireIds ?? []);
  const highlightPins = new Set(highlightNet?.pins.map((p) => p.pinId) ?? []);
  const results = resultView(state.sim);
  // Logic levels are shown only for a current (non-stale) logic result.
  const logic = state.logic;
  const showLogic = !!logic.values && !!logic.build && !logic.stale && (logic.phase === 'done' || logic.phase === 'live');
  const logicOfNet = (netId: string | undefined): Logic | null => {
    if (!showLogic || !netId) return null;
    const i = logic.build!.netIndex[netId];
    return i === undefined ? null : (logic.values![i] as Logic);
  };
  const leds = ledResults(state);
  const logicColor = (v: Logic) => (v === 1 ? theme.logicHigh : v === 0 ? theme.logicLow : v === 2 ? theme.logicX : theme.logicZ);

  // --- Wires
  for (const w of sheet.wires) {
    if (!isVisible(w.id)) continue;
    const isSel = selected.wires.has(w.id);
    const isHover = hover?.kind === 'wires' && hover.id === w.id;
    const isNet = highlightWires.has(w.id);
    if (isNet) {
      ctx.strokeStyle = theme.netHighlight;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = lw(6);
      line(ctx, w.start, w.end);
      ctx.globalAlpha = 1;
    }
    const level = logicOfNet(conn.wireNet.get(w.id));
    ctx.strokeStyle = isSel ? theme.selection : isHover ? theme.hover : isNet ? theme.netHighlight : level !== null ? logicColor(level) : theme.wire;
    ctx.lineWidth = lw(isSel || isHover ? 2.2 : level !== null ? 2.2 : STROKE_WIDTH);
    if (level === 3) ctx.setLineDash([4, 3]);
    line(ctx, w.start, w.end);
    ctx.setLineDash([]);
  }

  // --- Junction dots (automatic + explicit)
  ctx.fillStyle = theme.junction;
  for (const p of conn.junctionDots.get(sheet.id) ?? []) dot(ctx, p, 3);
  for (const j of sheet.junctions) {
    ctx.fillStyle = selected.junctions.has(j.id) ? theme.selection : hover?.kind === 'junctions' && hover.id === j.id ? theme.hover : theme.junction;
    dot(ctx, j.position, 3.5);
  }

  // --- Components
  ctx.font = `${10}px ${frame.font}`;
  for (const c of sheet.components) {
    if (!isVisible(c.id)) continue;
    const def = library.get(c.type);
    const isSel = selected.components.has(c.id);
    const isHover = hover?.kind === 'components' && hover.id === c.id;
    const stroke = isSel ? theme.selection : isHover ? theme.hover : theme.stroke;

    const glow = ledGlow(c, leds);
    if (glow) {
      const center = { x: (c.pins[0]!.position.x + c.pins[1]!.position.x) / 2, y: (c.pins[0]!.position.y + c.pins[1]!.position.y) / 2 };
      const g = ctx.createRadialGradient(center.x, center.y, 2, center.x, center.y, 34);
      g.addColorStop(0, hexAlpha(glow.color, 0.85 * glow.intensity));
      g.addColorStop(1, hexAlpha(glow.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(center.x, center.y, 34, 0, Math.PI * 2);
      ctx.fill();
    }

    const shapes = shapesFor(c);
    drawShapes(ctx, shapes.symbol, stroke, theme, lw, frame.font);
    if (def?.indicator && def.digital && showLogic) drawIndicator(ctx, def, c, (pinNumber) => logicOfNet(conn.pinNet.get(c.pins.find((p) => p.number === pinNumber)?.id ?? '')), theme, lw);
    else if (def?.indicator && def.simulation && leds) {
      // Analog LED displays: a segment is lit while its LED conducts, like the LED glow above.
      drawIndicator(ctx, def, c, (pinNumber) => {
        const current = pointValue(leds.view.pinCurrent(c.id, pinNumber), leds.cursor);
        return current !== null && Math.abs(current) > 5e-4 ? 1 : null;
      }, theme, lw);
    }
    for (const s of shapes.labels) {
      if (s.type !== 'text') continue;
      ctx.fillStyle = isSel ? theme.selection : s.role === 'reference' ? theme.reference : theme.value;
      drawText(ctx, s.text, s.x, s.y, s.size, s.align, frame.font);
    }
    // Pin markers: unconnected pins get a small red dot; net-highlighted pins glow.
    for (const pin of c.pins) {
      const netId = conn.pinNet.get(pin.id);
      const net = netId ? conn.netById.get(netId) : undefined;
      const unconnected = net && net.pins.length === 1 && net.wireIds.length === 0 && net.labelIds.length === 0 && net.junctionIds.length === 0;
      if (highlightPins.has(pin.id)) {
        ctx.fillStyle = theme.netHighlight;
        dot(ctx, pin.position, 3.2);
      } else if (unconnected && def?.kind === 'device' && !def.pins.find((p) => p.number === pin.number)?.optional) {
        ctx.fillStyle = theme.pinDot;
        dot(ctx, pin.position, 1.8);
      }
    }
    if (isSel && def) {
      const b = expandRect(componentWorldBounds(def, c), 3);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = theme.selection;
      ctx.lineWidth = lw(0.8);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.setLineDash([]);
    }
  }

  // --- Net labels
  for (const l of sheet.labels) {
    const isSel = selected.labels.has(l.id);
    const isHover = hover?.kind === 'labels' && hover.id === l.id;
    const color = isSel ? theme.selection : isHover ? theme.hover : theme.label;
    const pts = labelPolygon(l.name, l.position, l.rotation);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = theme.background;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw(1.2);
    ctx.stroke();
    ctx.fillStyle = isSel ? theme.selection : theme.labelText;
    const left = l.rotation === 180 || l.rotation === 270;
    drawText(ctx, l.name, left ? l.position.x - 8 : l.position.x + 8, l.position.y, LABEL_FONT_SIZE, left ? 'right' : 'left', frame.font);
  }

  // --- Text notes
  for (const t of sheet.texts) {
    const isSel = selected.texts.has(t.id);
    const isHover = hover?.kind === 'texts' && hover.id === t.id;
    ctx.fillStyle = isSel ? theme.selection : isHover ? theme.hover : theme.text;
    ctx.font = `${t.fontSize}px ${frame.font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    t.text.split('\n').forEach((lineText, i) => ctx.fillText(lineText, t.position.x, t.position.y + i * t.fontSize * 1.25));
  }

  // --- Probes, with live values from the last simulation
  for (const p of sheet.probes) {
    const isSel = selected.probes.has(p.id);
    const head = { x: p.position.x + PROBE_HEAD.dx, y: p.position.y + PROBE_HEAD.dy };
    ctx.strokeStyle = p.color;
    ctx.lineWidth = lw(2);
    line(ctx, p.position, { x: head.x - 5, y: head.y + 5 });
    ctx.fillStyle = p.color;
    dot(ctx, head, PROBE_HEAD.r);
    if (isSel || (hover?.kind === 'probes' && hover.id === p.id)) {
      ctx.strokeStyle = isSel ? theme.selection : theme.hover;
      ctx.lineWidth = lw(1.5);
      ctx.beginPath();
      ctx.arc(head.x, head.y, PROBE_HEAD.r + 2.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = theme.probeText;
    drawText(ctx, p.kind === 'voltage' ? 'V' : 'A', head.x, head.y + 0.5, 9, 'center', frame.font, 700);
    const binding = state.sim.bindings?.probes.find((b) => b.probeId === p.id);
    let text = p.name;
    if (results && binding) {
      const v = pointValue(results.probeValues(binding), state.sim);
      text = v === null ? `${p.name}  —` : `${p.name}  ${formatEngineering(v, binding.unit)}`;
    }
    drawPill(ctx, text, head.x + 12, head.y, p.color, theme, frame.font, state.sim.stale && !!results);
  }

  drawOverlays(frame, lw);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawRulers(frame);
}

function drawOverlays(frame: Frame, lw: (w: number) => number) {
  const { ctx, state, theme } = frame;
  const cursor = state.cursor;

  // Wire in progress
  if (state.wireDraft && cursor) {
    const pts = [...state.wireDraft.points];
    const last = pts[pts.length - 1]!;
    const corner = routeCorner(last, cursor, state.wireDraft.horizontalFirst);
    ctx.strokeStyle = theme.wire;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = lw(STROKE_WIDTH);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(corner.x, corner.y);
    ctx.lineTo(cursor.x, cursor.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Connection-point hint in wire/probe tools
  if (cursor && (state.tool === 'wire' || state.tool === 'probe-current' || state.tool === 'probe-voltage' || state.tool === 'label' || state.tool === 'junction')) {
    const pin = sheetIndex(state.doc).pinAt(cursor, 0.5);
    ctx.strokeStyle = pin ? theme.hover : theme.text;
    ctx.lineWidth = lw(1.2);
    ctx.beginPath();
    ctx.arc(cursor.x, cursor.y, pin ? 4.5 : 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Placement ghost
  if (state.tool === 'place' && state.placement && cursor) {
    const def = library.get(state.placement.typeId);
    if (def) {
      const ghost = createComponentInstance(state.doc, library, def.id, cursor, { rotation: state.placement.rotation, mirror: state.placement.mirror });
      ctx.globalAlpha = 0.55;
      const s = shapesFor(ghost);
      drawShapes(ctx, s.symbol, theme.hover, theme, lw, frame.font);
      ctx.fillStyle = theme.hover;
      for (const t of s.labels) if (t.type === 'text') drawText(ctx, t.text, t.x, t.y, t.size, t.align, frame.font);
      ctx.globalAlpha = 1;
    }
  }

  // Box selection: left→right selects contained items, right→left anything touched.
  if (state.boxSelect) {
    const { start, end } = state.boxSelect;
    const touch = end.x < start.x;
    ctx.fillStyle = hexAlpha(touch ? '#34d399' : '#60a5fa', 0.08);
    ctx.strokeStyle = touch ? '#34d399' : '#60a5fa';
    ctx.lineWidth = lw(1);
    if (touch) ctx.setLineDash([4, 3]);
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    ctx.fillRect(x, y, Math.abs(end.x - start.x), Math.abs(end.y - start.y));
    ctx.strokeRect(x, y, Math.abs(end.x - start.x), Math.abs(end.y - start.y));
    ctx.setLineDash([]);
  }
}

function drawIndicator(
  ctx: CanvasRenderingContext2D,
  def: ComponentDefinition,
  c: ComponentInstance,
  levelOf: (pin: string) => Logic | null,
  theme: SchematicTheme,
  lw: (w: number) => number,
) {
  const indicator = def.indicator!;
  const key = c.properties[indicator.colorParam] ?? 'red';
  const color = (def.simulation ? LED_MODELS[key]?.color : INDICATOR_COLORS[key]) ?? INDICATOR_COLORS.red!;
  if (indicator.kind === 'lamp') {
    const v = levelOf(indicator.pin);
    const center = toWorld(indicator.center, c);
    if (v === 1) {
      const g = ctx.createRadialGradient(center.x, center.y, 2, center.x, center.y, indicator.radius * 2.6);
      g.addColorStop(0, hexAlpha(color, 0.7));
      g.addColorStop(1, hexAlpha(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(center.x, center.y, indicator.radius * 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      dot(ctx, center, indicator.radius - 1.5);
    } else if (v === 2 || v === 3) {
      ctx.strokeStyle = v === 2 ? theme.logicX : theme.logicZ;
      ctx.lineWidth = lw(1.6);
      if (v === 3) ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(center.x, center.y, indicator.radius + 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    return;
  }
  for (const seg of indicator.segments) {
    const v = levelOf(seg.pin);
    if (v !== 1 && v !== 2) continue;
    const segColor = v === 1 ? color : theme.logicX;
    for (const shape of placedShapes(seg.primitives, c)) {
      if (shape.type === 'polyline') {
        ctx.strokeStyle = segColor;
        ctx.lineWidth = lw(shape.width + 0.6);
        ctx.beginPath();
        shape.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
      } else if (shape.type === 'circle') {
        ctx.fillStyle = segColor;
        dot(ctx, { x: shape.cx, y: shape.cy }, shape.r + 0.4);
      }
    }
  }
}

/** Corner of an L-shaped route from a to b. */
export function routeCorner(a: Point, b: Point, horizontalFirst: boolean | null): Point {
  const h = horizontalFirst ?? Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  return h ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
}

function drawShapes(ctx: CanvasRenderingContext2D, shapes: Shape[], stroke: string, theme: SchematicTheme, lw: (w: number) => number, font: string) {
  ctx.strokeStyle = stroke;
  for (const s of shapes) {
    switch (s.type) {
      case 'polyline': {
        ctx.beginPath();
        s.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        if (s.closed) ctx.closePath();
        if (s.fill !== 'none') {
          ctx.fillStyle = s.fill === 'stroke' ? stroke : theme.body;
          ctx.fill();
        }
        ctx.lineWidth = lw(s.width);
        ctx.stroke();
        break;
      }
      case 'circle':
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
        if (s.fill !== 'none') {
          ctx.fillStyle = s.fill === 'stroke' ? stroke : theme.body;
          ctx.fill();
        }
        ctx.lineWidth = lw(STROKE_WIDTH);
        ctx.stroke();
        break;
      case 'arc':
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, s.r, (s.start * Math.PI) / 180, (s.end * Math.PI) / 180, false);
        ctx.lineWidth = lw(STROKE_WIDTH);
        ctx.stroke();
        break;
      case 'text':
        ctx.fillStyle = stroke;
        drawText(ctx, s.text, s.x, s.y, s.size, s.align, font);
        break;
    }
  }
}

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, align: 'left' | 'center' | 'right', font: string, weight = 500) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function drawPill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, theme: SchematicTheme, font: string, stale: boolean) {
  ctx.font = `600 9px ${font}`;
  const w = ctx.measureText(text).width + 8;
  ctx.globalAlpha = stale ? 0.55 : 1;
  ctx.fillStyle = theme.background;
  roundRect(ctx, x, y - 6.5, w, 13, 3);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 4, y + 0.5);
  ctx.globalAlpha = 1;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function line(ctx: CanvasRenderingContext2D, a: Point, b: Point) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, p: Point, r: number) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
}

function hexAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, alpha))})`;
}

function drawGrid(frame: Frame) {
  const { ctx, width, height, state, theme } = frame;
  const { x: vx, y: vy, zoom } = state.viewport;
  const base = state.doc.settings.gridSize;
  let g = base;
  while (g * zoom < 9) g *= 5;
  const major = g * 10;
  const x0 = Math.floor(vx / g) * g;
  const y0 = Math.floor(vy / g) * g;
  const size = Math.max(1, Math.min(2, zoom * 0.6));
  ctx.fillStyle = theme.gridMinor;
  ctx.beginPath();
  for (let wx = x0; wx <= vx + width / zoom; wx += g) {
    const sx = Math.round((wx - vx) * zoom);
    for (let wy = y0; wy <= vy + height / zoom; wy += g) {
      ctx.rect(sx - size / 2, Math.round((wy - vy) * zoom) - size / 2, size, size);
    }
  }
  ctx.fill();
  ctx.fillStyle = theme.gridMajor;
  ctx.beginPath();
  const mx0 = Math.floor(vx / major) * major;
  const my0 = Math.floor(vy / major) * major;
  for (let wx = mx0; wx <= vx + width / zoom; wx += major) {
    const sx = Math.round((wx - vx) * zoom);
    for (let wy = my0; wy <= vy + height / zoom; wy += major) {
      const sy = Math.round((wy - vy) * zoom);
      ctx.rect(sx - 1.5, sy - 0.5, 3, 1);
      ctx.rect(sx - 0.5, sy - 1.5, 1, 3);
    }
  }
  ctx.fill();
}

const RULER_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

function drawRulers(frame: Frame) {
  const { ctx, width, height, state, theme } = frame;
  const { x: vx, y: vy, zoom } = state.viewport;
  const step = RULER_STEPS.find((s) => s * zoom >= 70) ?? 10000;
  const minor = step / 5;
  ctx.fillStyle = theme.ruler;
  ctx.fillRect(0, 0, width, RULER_SIZE);
  ctx.fillRect(0, 0, RULER_SIZE, height);
  ctx.strokeStyle = theme.gridMajor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_SIZE - 0.5);
  ctx.lineTo(width, RULER_SIZE - 0.5);
  ctx.moveTo(RULER_SIZE - 0.5, 0);
  ctx.lineTo(RULER_SIZE - 0.5, height);
  ctx.stroke();
  ctx.font = `10px ${frame.font}`;
  ctx.fillStyle = theme.rulerText;
  ctx.strokeStyle = theme.rulerText;
  ctx.beginPath();
  for (let wx = Math.floor(vx / minor) * minor; wx <= vx + width / zoom; wx += minor) {
    const sx = Math.round((wx - vx) * zoom) + 0.5;
    if (sx < RULER_SIZE) continue;
    const isMajor = Math.abs(wx % step) < 1e-6;
    ctx.moveTo(sx, RULER_SIZE);
    ctx.lineTo(sx, RULER_SIZE - (isMajor ? 8 : 4));
    if (isMajor) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(String(Math.round(wx)), sx + 3, 2);
    }
  }
  for (let wy = Math.floor(vy / minor) * minor; wy <= vy + height / zoom; wy += minor) {
    const sy = Math.round((wy - vy) * zoom) + 0.5;
    if (sy < RULER_SIZE) continue;
    const isMajor = Math.abs(wy % step) < 1e-6;
    ctx.moveTo(RULER_SIZE, sy);
    ctx.lineTo(RULER_SIZE - (isMajor ? 8 : 4), sy);
    if (isMajor) {
      ctx.save();
      ctx.translate(2, sy + 3);
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(Math.round(wy)), 0, 0);
      ctx.restore();
    }
  }
  ctx.stroke();
  if (state.cursor) {
    ctx.fillStyle = theme.selection;
    const cx = (state.cursor.x - vx) * zoom;
    const cy = (state.cursor.y - vy) * zoom;
    ctx.fillRect(cx - 0.5, 0, 1, RULER_SIZE);
    ctx.fillRect(0, cy - 0.5, RULER_SIZE, 1);
  }
  ctx.fillStyle = theme.ruler;
  ctx.fillRect(0, 0, RULER_SIZE, RULER_SIZE);
}

