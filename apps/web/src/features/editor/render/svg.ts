import { createEmptyDocument, type Point, type Sheet } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import {
  buildConnectivity,
  componentWorldBounds,
  labelBounds,
  labelWidth,
  LABEL_FONT_SIZE,
  LABEL_HALF_HEIGHT,
  probeBounds,
  rectFromPoints,
  textBounds,
  unionRect,
  type Rect,
} from '@circuitforge/schematic-engine';
import { labelShapes, symbolShapes, type Shape, STROKE_WIDTH } from './shapes';
import { THEMES, type SchematicTheme } from './theme';

/**
 * Static SVG rendering of a sheet from the canonical document (export,
 * PNG rasterization and dashboard thumbnails). Pure string building — safe to
 * run on the server; every text node is XML-escaped.
 */

export const FONT_FAMILY = "Inter, 'Noto Sans Arabic', 'Segoe UI', system-ui, sans-serif";

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const r = (v: number) => Math.round(v * 100) / 100;

export function sheetBounds(sheet: Sheet, library: ComponentLibrary): Rect | null {
  let b: Rect | null = null;
  for (const c of sheet.components) {
    const def = library.get(c.type);
    if (def) b = unionRect(b, componentWorldBounds(def, c));
  }
  for (const w of sheet.wires) b = unionRect(b, rectFromPoints(w.start, w.end));
  for (const l of sheet.labels) b = unionRect(b, labelBounds(l.name, l.position, l.rotation));
  for (const t of sheet.texts) b = unionRect(b, textBounds(t.text, t.fontSize, t.position));
  for (const p of sheet.probes) b = unionRect(b, probeBounds(p.position));
  return b;
}

export function sheetJunctionDots(sheet: Sheet, library: ComponentLibrary): Point[] {
  const doc = createEmptyDocument();
  const single = { ...doc, schematic: { sheets: [sheet], activeSheetId: sheet.id } };
  return buildConnectivity(single, library).junctionDots.get(sheet.id) ?? [];
}

function fillFor(fill: string, theme: SchematicTheme): string {
  return fill === 'stroke' ? theme.stroke : fill === 'body' ? theme.body : 'none';
}

function shapeSvg(s: Shape, theme: SchematicTheme): string {
  switch (s.type) {
    case 'polyline': {
      const pts = s.points.map((p) => `${r(p.x)},${r(p.y)}`).join(' ');
      const tag = s.closed ? 'polygon' : 'polyline';
      return `<${tag} points="${pts}" fill="${fillFor(s.fill, theme)}" stroke="${theme.stroke}" stroke-width="${s.width}"/>`;
    }
    case 'circle':
      return `<circle cx="${r(s.cx)}" cy="${r(s.cy)}" r="${s.r}" fill="${fillFor(s.fill, theme)}" stroke="${theme.stroke}" stroke-width="${STROKE_WIDTH}"/>`;
    case 'arc': {
      const rad = (d: number) => (d * Math.PI) / 180;
      const x0 = s.cx + s.r * Math.cos(rad(s.start));
      const y0 = s.cy + s.r * Math.sin(rad(s.start));
      const x1 = s.cx + s.r * Math.cos(rad(s.end));
      const y1 = s.cy + s.r * Math.sin(rad(s.end));
      const sweep = (((s.end - s.start) % 360) + 360) % 360;
      return `<path d="M${r(x0)} ${r(y0)} A${s.r} ${s.r} 0 ${sweep > 180 ? 1 : 0} 1 ${r(x1)} ${r(y1)}" fill="none" stroke="${theme.stroke}" stroke-width="${STROKE_WIDTH}"/>`;
    }
    case 'text': {
      const anchor = s.align === 'left' ? 'start' : s.align === 'right' ? 'end' : 'middle';
      const color = s.role === 'reference' ? theme.reference : s.role === 'value' ? theme.value : theme.stroke;
      return `<text x="${r(s.x)}" y="${r(s.y)}" font-size="${s.size}" text-anchor="${anchor}" dominant-baseline="central" fill="${color}" stroke="none">${escapeXml(s.text)}</text>`;
    }
  }
}

export interface SvgOptions {
  theme?: keyof typeof THEMES;
  padding?: number;
  /** Scale down to fit (thumbnails). */
  maxWidth?: number;
  maxHeight?: number;
  /** Override junction dots (the editor passes its already-computed connectivity). */
  junctionDots?: Point[];
}

export function renderSheetSvg(sheet: Sheet, library: ComponentLibrary, options: SvgOptions = {}): string {
  const theme = THEMES[options.theme ?? 'print'];
  const pad = options.padding ?? 40;
  const bounds = sheetBounds(sheet, library) ?? { x: 0, y: 0, w: 100, h: 100 };
  const vb = { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + 2 * pad, h: bounds.h + 2 * pad };
  let width = vb.w;
  let height = vb.h;
  if (options.maxWidth || options.maxHeight) {
    const scale = Math.min(1, (options.maxWidth ?? Infinity) / vb.w, (options.maxHeight ?? Infinity) / vb.h);
    width = vb.w * scale;
    height = vb.h * scale;
  }
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r(vb.x)} ${r(vb.y)} ${r(vb.w)} ${r(vb.h)}" width="${r(width)}" height="${r(height)}" font-family="${escapeXml(FONT_FAMILY)}" direction="ltr">`,
  );
  if (theme.background !== 'none') parts.push(`<rect x="${r(vb.x)}" y="${r(vb.y)}" width="${r(vb.w)}" height="${r(vb.h)}" fill="${theme.background}"/>`);
  parts.push('<g stroke-linecap="round" stroke-linejoin="round">');
  for (const w of sheet.wires) {
    parts.push(`<line x1="${r(w.start.x)}" y1="${r(w.start.y)}" x2="${r(w.end.x)}" y2="${r(w.end.y)}" stroke="${theme.wire}" stroke-width="${STROKE_WIDTH}"/>`);
  }
  for (const c of sheet.components) {
    const def = library.get(c.type);
    if (!def) continue;
    parts.push(`<g data-ref="${escapeXml(c.reference)}">`);
    for (const s of symbolShapes(def, c)) parts.push(shapeSvg(s, theme));
    for (const s of labelShapes(def, c)) parts.push(shapeSvg(s, theme));
    parts.push('</g>');
  }
  const dots = options.junctionDots ?? sheetJunctionDots(sheet, library);
  for (const p of [...dots, ...sheet.junctions.map((j) => j.position)]) {
    parts.push(`<circle cx="${r(p.x)}" cy="${r(p.y)}" r="3" fill="${theme.junction}"/>`);
  }
  for (const l of sheet.labels) parts.push(labelSvg(l.name, l.position, l.rotation, theme));
  for (const t of sheet.texts) {
    t.text.split('\n').forEach((line, i) => {
      parts.push(`<text x="${r(t.position.x)}" y="${r(t.position.y + i * t.fontSize * 1.25)}" font-size="${t.fontSize}" fill="${theme.text}">${escapeXml(line)}</text>`);
    });
  }
  for (const p of sheet.probes) parts.push(probeSvg(p.position, p.kind, p.name, p.color, theme));
  parts.push('</g></svg>');
  return parts.join('');
}

export function labelPolygon(name: string, at: Point, rotation: number): Point[] {
  const w = labelWidth(name);
  const h = LABEL_HALF_HEIGHT;
  const dir = rotation === 180 || rotation === 270 ? -1 : 1;
  return [
    { x: at.x, y: at.y },
    { x: at.x + dir * 6, y: at.y - h },
    { x: at.x + dir * w, y: at.y - h },
    { x: at.x + dir * w, y: at.y + h },
    { x: at.x + dir * 6, y: at.y + h },
  ];
}

function labelSvg(name: string, at: Point, rotation: number, theme: SchematicTheme): string {
  const pts = labelPolygon(name, at, rotation).map((p) => `${r(p.x)},${r(p.y)}`).join(' ');
  const left = rotation === 180 || rotation === 270;
  const tx = left ? at.x - 8 : at.x + 8;
  return (
    `<polygon points="${pts}" fill="none" stroke="${theme.label}" stroke-width="1.2"/>` +
    `<text x="${r(tx)}" y="${r(at.y)}" font-size="${LABEL_FONT_SIZE}" text-anchor="${left ? 'end' : 'start'}" dominant-baseline="central" fill="${theme.labelText}">${escapeXml(name)}</text>`
  );
}

export const PROBE_HEAD = { dx: 14, dy: -16, r: 8 };

function probeSvg(at: Point, kind: 'voltage' | 'current', name: string, color: string, theme: SchematicTheme): string {
  const hx = at.x + PROBE_HEAD.dx;
  const hy = at.y + PROBE_HEAD.dy;
  return (
    `<line x1="${r(at.x)}" y1="${r(at.y)}" x2="${r(hx - 5)}" y2="${r(hy + 5)}" stroke="${color}" stroke-width="2"/>` +
    `<circle cx="${r(hx)}" cy="${r(hy)}" r="${PROBE_HEAD.r}" fill="${color}"/>` +
    `<text x="${r(hx)}" y="${r(hy)}" font-size="9" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="${theme.probeText}">${kind === 'voltage' ? 'V' : 'A'}</text>` +
    `<text x="${r(hx + 12)}" y="${r(hy)}" font-size="9" dominant-baseline="central" fill="${color}">${escapeXml(name)}</text>`
  );
}
