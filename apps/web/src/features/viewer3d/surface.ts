import type { P2, Scene3D, Side3D } from '@circuitforge/pcb-engine';
import { MASK_COLORS, MASK_OPACITY, silkColor } from './scene';

/** Pixels per millimetre for the mask/silk texture, capped so the long side stays ≤ 4096 px. */
const MAX_PX_PER_MM = 40;
const MAX_TEXTURE = 4096;

export interface OutlineBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Linear blend of two #rrggbb colours. */
function mix(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) * (1 - t) + ch(b, i) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function outlineBounds(outline: P2[]): OutlineBounds {
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/**
 * Paint one side's solder mask and silkscreen into a canvas laid out in board
 * coordinates (top-left = outline min corner, y down). Mask pixels are
 * translucent so tented copper shows through; mask openings (exposed pads,
 * plated mounting holes) and drills are cut out, and silk is clipped by them
 * as a fab would.
 */
export function paintSurface(scene: Scene3D, side: Side3D, show: { mask: boolean; silk: boolean }): HTMLCanvasElement {
  const b = outlineBounds(scene.outline);
  const w = Math.max(b.maxX - b.minX, 1e-3);
  const h = Math.max(b.maxY - b.minY, 1e-3);
  const scale = Math.min(MAX_PX_PER_MM, MAX_TEXTURE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * scale));
  canvas.height = Math.max(1, Math.ceil(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const px = (p: P2) => ({ x: (p.x - b.minX) * scale, y: (p.y - b.minY) * scale });
  const polygon = (pts: P2[]) => {
    pts.forEach((p, i) => {
      const q = px(p);
      if (i === 0) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    });
    ctx.closePath();
  };

  if (show.mask) {
    ctx.globalAlpha = MASK_OPACITY;
    ctx.fillStyle = MASK_COLORS[scene.maskColor];
    ctx.beginPath();
    polygon(scene.outline);
    ctx.fill();
    // Mask over copper reads lighter than over bare laminate (as on a real board).
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = mix(MASK_COLORS[scene.maskColor], '#ffffff', scene.maskColor === 'white' ? 0 : 0.2);
    for (const c of scene.copper) {
      if (c.side !== side || c.exposed) continue;
      ctx.beginPath();
      polygon(c.outline);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  if (show.silk) {
    const color = silkColor(scene.maskColor);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    for (const s of scene.silk) {
      if (s.side !== side) continue;
      const a = px(s.a);
      const c = px(s.b);
      ctx.lineWidth = Math.max(1, s.width * scale);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(c.x, c.y);
      ctx.stroke();
    }
    for (const t of scene.texts) {
      if (t.side !== side) continue;
      const at = px(t.position);
      ctx.save();
      ctx.translate(at.x, at.y);
      ctx.rotate((-t.rotation * Math.PI) / 180);
      if (t.mirror) ctx.scale(-1, 1);
      ctx.font = `600 ${t.size * scale}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = t.align;
      ctx.textBaseline = 'middle';
      ctx.fillText(t.text, 0, 0);
      ctx.restore();
    }
  }

  // Openings: exposed copper on this side, and every drill.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  // One fill per opening: windings never cancel where openings overlap.
  for (const c of scene.copper) {
    if (c.side !== side || !c.exposed) continue;
    ctx.beginPath();
    polygon(c.outline);
    ctx.fill();
  }
  for (const d of scene.drills) {
    const q = px(d.center);
    ctx.beginPath();
    ctx.arc(q.x, q.y, d.radius * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}
