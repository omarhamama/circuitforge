'use client';
import type { CopperLayer, Point } from '@circuitforge/core-model';
import {
  emptyPcbSelection,
  pointInConvex,
  route45,
  shapeGap,
  transformPcbSelection,
  type CopperItem,
  type PcbSelection,
  type PcbSelectionKind,
} from '@circuitforge/pcb-engine';
import { editor, useEditor, type EditorState } from '../editor/store';
import * as cmd from './commands';
import { PCB_THEMES, renderPcb } from './renderer';
import { boardOf, resolveFootprint } from './state';

type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { kind: 'move'; start: Point; base: EditorState['doc']; moved: boolean }
  | { kind: 'box'; start: Point; additive: boolean }
  | null;

const KIND_BY_PREFIX: Record<string, PcbSelectionKind> = { footprint: 'footprints', track: 'tracks', via: 'vias', text: 'texts', hole: 'holes' };

function isTyping(t: EventTarget | null) {
  return t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/** Canvas interaction for the PCB workspace (outside React, like the schematic controller). */
export class PcbController {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private requested = false;
  private drag: Drag = null;
  private space = false;
  /** Inter, then Noto Sans Arabic for board text written in Arabic. */
  private font = 'Inter, "Noto Sans Arabic", system-ui, sans-serif';
  private readonly disposers: (() => void)[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    const css = getComputedStyle(document.documentElement);
    const fonts = ['--font-inter', '--font-arabic'].map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
    if (fonts.length > 0) this.font = `${fonts.join(', ')}, system-ui, sans-serif`;
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas.parentElement ?? canvas);
    this.disposers.push(() => ro.disconnect());
    const mo = new MutationObserver(() => this.request());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    this.disposers.push(() => mo.disconnect());
    this.disposers.push(useEditor.subscribe(() => this.request()));
    this.disposers.push(
      useEditor.subscribe(
        (s) => s.pcb.focus,
        (f) => f && this.centerOn(f),
      ),
    );
    // Parts added from the schematic are selected; show them (they may be beside the board).
    this.disposers.push(
      useEditor.subscribe(
        (s) => s.pcb.syncReport,
        (r) => r && r.added.length > 0 && requestAnimationFrame(() => this.fit()),
      ),
    );
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => canvas.removeEventListener(type, fn as EventListener, opts));
    };
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e));
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('dblclick', () => {
      if (useEditor.getState().pcb.route) cmd.finishRoute();
    });
    on('contextmenu', (e) => e.preventDefault());
    on('pointerleave', () => editor.setPcb({ cursor: null, hover: null }));
    const key = (e: KeyboardEvent) => this.key(e);
    const keyup = (e: KeyboardEvent) => {
      if (e.code === 'Space') this.space = false;
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', keyup);
    this.disposers.push(() => window.removeEventListener('keydown', key));
    this.disposers.push(() => window.removeEventListener('keyup', keyup));
    this.resize();
  }

  dispose() {
    for (const d of this.disposers) d();
  }

  private resize() {
    const r = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.request();
  }

  private request() {
    if (this.requested) return;
    this.requested = true;
    requestAnimationFrame(() => {
      this.requested = false;
      const state = useEditor.getState();
      if (!state.doc) return;
      const theme = PCB_THEMES[document.documentElement.classList.contains('dark') ? 'dark' : 'light'];
      renderPcb({ ctx: this.ctx, width: this.width, height: this.height, dpr: this.dpr, state, theme, font: this.font });
    });
  }

  fit() {
    const pcb = useEditor.getState().doc.pcb;
    if (!pcb) return;
    const board = boardOf(useEditor.getState().doc)!;
    const pts = [...pcb.board.outline, ...board.model.footprints.flatMap((f) => f.courtyard)];
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const zoom = Math.min((this.width - 80) / Math.max(maxX - minX, 1e6), (this.height - 80) / Math.max(maxY - minY, 1e6));
    editor.setPcb({ viewport: { zoom, x: (minX + maxX) / 2 - this.width / 2 / zoom, y: (minY + maxY) / 2 - this.height / 2 / zoom } });
  }

  zoomBy(f: number, at?: { x: number; y: number }) {
    const vp = useEditor.getState().pcb.viewport;
    const sx = at?.x ?? this.width / 2;
    const sy = at?.y ?? this.height / 2;
    const zoom = Math.min(5e-4, Math.max(5e-7, vp.zoom * f));
    const wx = vp.x + sx / vp.zoom;
    const wy = vp.y + sy / vp.zoom;
    editor.setPcb({ viewport: { zoom, x: wx - sx / zoom, y: wy - sy / zoom } });
  }

  private centerOn(p: Point) {
    const vp = useEditor.getState().pcb.viewport;
    const zoom = Math.max(vp.zoom, 4e-5);
    editor.setPcb({ viewport: { zoom, x: p.x - this.width / 2 / zoom, y: p.y - this.height / 2 / zoom }, focus: null });
  }

  private screen(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private world(e: MouseEvent): Point {
    const s = this.screen(e);
    const vp = useEditor.getState().pcb.viewport;
    return { x: vp.x + s.x / vp.zoom, y: vp.y + s.y / vp.zoom };
  }

  private tol() {
    return 5 / useEditor.getState().pcb.viewport.zoom;
  }

  /** Copper under the point on visible layers (active layer first). */
  private copperAt(p: Point): CopperItem | null {
    const state = useEditor.getState();
    const board = boardOf(state.doc);
    if (!board) return null;
    const probe = { poly: [p], r: this.tol() / 2 };
    const hits = [...board.model.hash.query({ minX: p.x - this.tol(), minY: p.y - this.tol(), maxX: p.x + this.tol(), maxY: p.y + this.tol() })].filter(
      (c) => c.layers.some((l) => state.pcb.visible[l]) && shapeGap(probe, c.shape) <= 0,
    );
    const rank = (c: CopperItem) => (c.kind === 'via' ? 0 : c.kind === 'pad' ? 1 : 2) + (c.layers.includes(state.pcb.activeLayer) ? 0 : 3);
    return hits.sort((a, b) => rank(a) - rank(b))[0] ?? null;
  }

  /** Selectable object key under the point. */
  private pick(p: Point): string | null {
    const state = useEditor.getState();
    const board = boardOf(state.doc);
    if (!board) return null;
    const copper = this.copperAt(p);
    if (copper && (copper.kind === 'via' || copper.kind === 'track' || copper.kind === 'hole')) return copper.key;
    if (copper?.kind === 'pad') return `footprint:${copper.footprintId}`;
    for (const t of state.doc.pcb!.texts) {
      const w = t.text.length * t.size * 0.6;
      if (p.x >= t.position.x && p.x <= t.position.x + w && Math.abs(p.y - t.position.y) <= t.size / 2) return `text:${t.id}`;
    }
    for (const h of state.doc.pcb!.holes) if (Math.hypot(p.x - h.position.x, p.y - h.position.y) <= h.padDiameter / 2) return `hole:${h.id}`;
    const fps = board.model.footprints.filter((f) => f.courtyard.length > 2 && pointInConvex(p, f.courtyard));
    fps.sort((a, b) => (a.layer === state.pcb.activeLayer ? 0 : 1) - (b.layer === state.pcb.activeLayer ? 0 : 1));
    return fps[0] ? `footprint:${fps[0].fp.id}` : null;
  }

  private snapCursor(p: Point): Point {
    const state = useEditor.getState();
    if (state.pcb.tool === 'route') {
      const c = this.copperAt(p);
      if (c?.kind === 'pad' || c?.kind === 'via') {
        const center = c.shape.poly.reduce((a, q) => ({ x: a.x + q.x / c.shape.poly.length, y: a.y + q.y / c.shape.poly.length }), { x: 0, y: 0 });
        return { x: Math.round(center.x), y: Math.round(center.y) };
      }
    }
    return cmd.snapPcb(p);
  }

  private down(e: PointerEvent) {
    this.canvas.focus();
    const state = useEditor.getState();
    const s = this.screen(e);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && this.space)) {
      if (e.button === 2 && state.pcb.route) {
        cmd.finishRoute();
        return;
      }
      this.canvas.setPointerCapture(e.pointerId);
      this.drag = { kind: 'pan', sx: s.x, sy: s.y, vx: state.pcb.viewport.x, vy: state.pcb.viewport.y, moved: false };
      return;
    }
    if (e.button !== 0 || !state.doc.pcb) return;
    const world = this.world(e);
    const ui = state.pcb;
    switch (ui.tool) {
      case 'select': {
        const key = this.pick(world);
        const additive = e.shiftKey || e.metaKey || e.ctrlKey;
        if (key) {
          const [prefix, id] = key.split(/:(.*)/s) as [string, string];
          const kind = KIND_BY_PREFIX[prefix]!;
          let selection: PcbSelection = ui.selection;
          if (additive) selection = { ...selection, [kind]: selection[kind].includes(id) ? selection[kind].filter((x) => x !== id) : [...selection[kind], id] };
          else if (!selection[kind].includes(id)) selection = { ...emptyPcbSelection(), [kind]: [id] };
          cmd.selectPcb(selection);
          if (!state.readOnly) {
            this.canvas.setPointerCapture(e.pointerId);
            this.drag = { kind: 'move', start: cmd.snapPcb(world), base: state.doc, moved: false };
          }
        } else {
          if (!additive) cmd.selectPcb(emptyPcbSelection());
          this.canvas.setPointerCapture(e.pointerId);
          this.drag = { kind: 'box', start: world, additive };
        }
        return;
      }
      case 'route':
        if (state.readOnly) return;
        this.routeClick(world);
        return;
      case 'text':
        if (!state.readOnly) cmd.placeText(world);
        return;
      case 'hole':
        if (!state.readOnly) cmd.placeHole(world);
        return;
    }
  }

  private routeClick(world: Point) {
    const state = useEditor.getState();
    const ui = state.pcb;
    const at = this.snapCursor(world);
    const hit = this.copperAt(world);
    if (!ui.route) {
      const layer: CopperLayer = hit && !hit.layers.includes(ui.activeLayer) ? hit.layers[0]! : ui.activeLayer;
      editor.setPcb({ route: { net: hit?.net ?? '', width: ui.trackWidth, layer, points: [at], chains: [], vias: [], straightFirst: true }, activeLayer: layer, highlightedNet: hit?.net || null });
      return;
    }
    const route = ui.route;
    const last = route.points[route.points.length - 1]!;
    if (last.x === at.x && last.y === at.y) return;
    const pts = route45(last, at, route.straightFirst).slice(1);
    const points = [...route.points, ...pts];
    const start = route.chains[0]?.points[0] ?? route.points[0]!;
    const finishes = hit && hit.net !== '' && hit.net === route.net && hit.layers.includes(route.layer) && !(at.x === start.x && at.y === start.y);
    editor.setPcb({ route: { ...route, points } });
    if (finishes) cmd.finishRoute();
  }

  private move(e: PointerEvent) {
    const state = useEditor.getState();
    const s = this.screen(e);
    const world = this.world(e);
    const d = this.drag;
    if (d?.kind === 'pan') {
      const dx = s.x - d.sx;
      const dy = s.y - d.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      const vp = state.pcb.viewport;
      editor.setPcb({ viewport: { ...vp, x: d.vx - dx / vp.zoom, y: d.vy - dy / vp.zoom } });
      return;
    }
    if (d?.kind === 'move') {
      const now = cmd.snapPcb(world);
      const dx = now.x - d.start.x;
      const dy = now.y - d.start.y;
      if (!d.moved && (dx !== 0 || dy !== 0)) {
        d.moved = true;
        editor.beginGesture();
      }
      if (d.moved) editor.updateGesture(transformPcbSelection(d.base, resolveFootprint, state.pcb.selection, { type: 'translate', dx, dy }));
      editor.setPcb({ cursor: now });
      return;
    }
    if (d?.kind === 'box') {
      editor.setPcb({ box: { start: d.start, end: world }, cursor: world });
      return;
    }
    const cursor = this.snapCursor(world);
    const hover = state.pcb.tool === 'select' ? this.pick(world) : null;
    editor.setPcb({ cursor, ...(hover !== state.pcb.hover ? { hover } : {}) });
    this.canvas.style.cursor = this.space ? 'grab' : state.pcb.tool === 'select' ? (hover ? 'pointer' : 'default') : 'crosshair';
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (d.kind === 'move' && d.moved) editor.endGesture();
    if (d.kind === 'box') {
      const state = useEditor.getState();
      const end = this.world(e);
      editor.setPcb({ box: null });
      const board = boardOf(state.doc);
      if (!board || Math.abs(end.x - d.start.x) * state.pcb.viewport.zoom < 3) return;
      const r = { minX: Math.min(d.start.x, end.x), maxX: Math.max(d.start.x, end.x), minY: Math.min(d.start.y, end.y), maxY: Math.max(d.start.y, end.y) };
      const inside = (p: Point) => p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
      const sel: PcbSelection = {
        footprints: board.model.footprints.filter((f) => f.courtyard.length > 0 && f.courtyard.every(inside)).map((f) => f.fp.id),
        tracks: state.doc.pcb!.tracks.filter((t) => state.pcb.visible[t.layer] && inside(t.start) && inside(t.end)).map((t) => t.id),
        vias: state.doc.pcb!.vias.filter((v) => inside(v.position)).map((v) => v.id),
        texts: state.doc.pcb!.texts.filter((t) => inside(t.position)).map((t) => t.id),
        holes: state.doc.pcb!.holes.filter((h) => inside(h.position)).map((h) => h.id),
      };
      if (d.additive) {
        const prev = state.pcb.selection;
        cmd.selectPcb({
          footprints: [...new Set([...prev.footprints, ...sel.footprints])],
          tracks: [...new Set([...prev.tracks, ...sel.tracks])],
          vias: [...new Set([...prev.vias, ...sel.vias])],
          texts: [...new Set([...prev.texts, ...sel.texts])],
          holes: [...new Set([...prev.holes, ...sel.holes])],
        });
      } else cmd.selectPcb(sel);
    }
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), this.screen(e));
  }

  private key(e: KeyboardEvent) {
    if (isTyping(e.target) || e.defaultPrevented) return;
    if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
    const state = useEditor.getState();
    if (!state.doc?.pcb) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.code === 'Space') {
      this.space = true;
      e.preventDefault();
      return;
    }
    if (mod) {
      if (k === 'z') {
        if (e.shiftKey) editor.redo();
        else editor.undo();
        e.preventDefault();
      } else if (k === 'y') {
        editor.redo();
        e.preventDefault();
      }
      return;
    }
    const route = state.pcb.route;
    switch (e.key) {
      case 'Escape':
        if (route) cmd.finishRoute();
        else if (state.pcb.tool !== 'select') editor.setPcb({ tool: 'select' });
        else editor.setPcb({ selection: emptyPcbSelection(), highlightedNet: null });
        return;
      case 'Backspace':
      case 'Delete':
        e.preventDefault();
        if (route && route.points.length > 1) editor.setPcb({ route: { ...route, points: route.points.slice(0, -1) } });
        else if (!route && !state.readOnly) cmd.deleteSelection();
        return;
      case '/':
        if (route) editor.setPcb({ route: { ...route, straightFirst: !route.straightFirst } });
        e.preventDefault();
        return;
      case '+':
      case '=':
        this.zoomBy(1.25);
        return;
      case '-':
        this.zoomBy(0.8);
        return;
    }
    if (e.shiftKey || e.altKey) return;
    switch (k) {
      case 'v':
        if (route) {
          // Drop a via at the last corner and continue on the other layer.
          const at = route.points[route.points.length - 1]!;
          const next: CopperLayer = route.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu';
          editor.setPcb({ route: { ...route, chains: [...route.chains, { layer: route.layer, points: route.points }], vias: [...route.vias, at], points: [at], layer: next }, activeLayer: next });
        } else editor.setPcb({ tool: 'select' });
        return;
      case 'x':
        if (!state.readOnly) editor.setPcb({ tool: 'route' });
        return;
      case 't':
        if (!state.readOnly) editor.setPcb({ tool: 'text', route: null });
        return;
      case 'h':
        if (!state.readOnly) editor.setPcb({ tool: 'hole', route: null });
        return;
      case 'l':
        if (!route) editor.setPcb({ activeLayer: state.pcb.activeLayer === 'F.Cu' ? 'B.Cu' : 'F.Cu' });
        return;
      case 'r':
        if (!state.readOnly && !route) cmd.rotateSelection(90);
        return;
      case 'b':
        if (!state.readOnly && !route) cmd.flipSelection();
        return;
      case 'f':
        this.fit();
        return;
    }
  }
}
