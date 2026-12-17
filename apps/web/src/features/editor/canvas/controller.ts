'use client';
import type { Point } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import {
  cleanupWires,
  emptySelection,
  pinTowardWorld,
  pointsEqual,
  rectFromPoints,
  selectionIsEmpty,
  transformSelection,
  type HitTarget,
  type Selection,
} from '@circuitforge/schematic-engine';
import { i18n } from '@/i18n/client';
import { THEMES } from '../render/theme';
import * as cmd from '../commands';
import { isLive, pressInteractive, runLogic, toggleInteractive } from '../logic';
import { runSimulation } from '../simulation';
import { activeSheet, derived, editor, sheetIndex, useEditor, type EditorState } from '../store';
import { render, routeCorner } from './renderer';

type Drag =
  | { kind: 'pan'; startX: number; startY: number; vx: number; vy: number; moved: boolean; button: number }
  | { kind: 'move'; start: Point; moved: boolean; base: EditorState['doc'] }
  | { kind: 'box'; start: Point; additive: boolean; base: Selection }
  | null;

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 10;

function runActiveAnalysis() {
  if (useEditor.getState().doc.simulation.activeAnalysis === 'digital') void runLogic();
  else void runSimulation();
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function mergeSelection(a: Selection, b: Selection): Selection {
  const m = (x: string[], y: string[]) => [...new Set([...x, ...y])];
  return {
    components: m(a.components, b.components),
    wires: m(a.wires, b.wires),
    labels: m(a.labels, b.labels),
    junctions: m(a.junctions, b.junctions),
    texts: m(a.texts, b.texts),
    probes: m(a.probes, b.probes),
  };
}

function isSelected(sel: Selection, hit: HitTarget): boolean {
  return sel[hit.kind].includes(hit.id);
}

/**
 * Owns the <canvas>: pointer/keyboard interaction and frame scheduling.
 * Lives outside React so pointer moves never trigger React renders — the
 * canvas subscribes to the store and redraws on the next animation frame.
 */
export class CanvasController {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private frameRequested = false;
  private drag: Drag = null;
  /** Push button held down during a live logic run. */
  private pressed: string | null = null;
  private space = false;
  private font = 'Inter, "Noto Sans Arabic", system-ui, sans-serif';
  private readonly disposers: (() => void)[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onMessage: (message: string) => void,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    // Same fonts as the interface: Inter, then Noto Sans Arabic for Arabic text notes and labels.
    const root = getComputedStyle(document.documentElement);
    const fonts = ['--font-inter', '--font-arabic'].map((v) => root.getPropertyValue(v).trim()).filter(Boolean);
    if (fonts.length > 0) this.font = `${fonts.join(', ')}, system-ui, sans-serif`;

    const resize = new ResizeObserver(() => this.resize());
    resize.observe(canvas.parentElement ?? canvas);
    this.disposers.push(() => resize.disconnect());

    const themeObserver = new MutationObserver(() => this.requestFrame());
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    this.disposers.push(() => themeObserver.disconnect());

    this.disposers.push(useEditor.subscribe(() => this.requestFrame()));
    this.disposers.push(
      useEditor.subscribe(
        (s) => s.fitRequest,
        () => this.fit(),
      ),
    );

    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => canvas.removeEventListener(type, fn as EventListener, opts));
    };
    on('pointerdown', (e) => this.onPointerDown(e));
    on('pointermove', (e) => this.onPointerMove(e));
    on('pointerup', (e) => this.onPointerUp(e));
    on('pointerleave', () => useEditor.setState({ cursor: null, hover: null }));
    on('wheel', (e) => this.onWheel(e), { passive: false });
    on('dblclick', (e) => this.onDoubleClick(e));
    on('contextmenu', (e) => e.preventDefault());
    on('dragover', (e) => {
      if (e.dataTransfer?.types.includes('application/x-circuitforge-component')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    on('drop', (e) => {
      const typeId = e.dataTransfer?.getData('application/x-circuitforge-component');
      if (!typeId || !library.get(typeId)) return;
      e.preventDefault();
      cmd.placeAt(typeId, this.toWorld(e));
      editor.setTool('select');
      canvas.focus();
    });

    const keydown = (e: KeyboardEvent) => this.onKeyDown(e);
    const keyup = (e: KeyboardEvent) => {
      if (e.code === 'Space') this.space = false;
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    this.disposers.push(() => window.removeEventListener('keydown', keydown));
    this.disposers.push(() => window.removeEventListener('keyup', keyup));

    this.resize();
  }

  dispose() {
    for (const d of this.disposers) d();
  }

  get size() {
    return { width: this.width, height: this.height };
  }

  private resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.requestFrame();
  }

  private requestFrame() {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      const state = useEditor.getState();
      if (!state.doc) return;
      const theme = THEMES[document.documentElement.classList.contains('dark') ? 'dark' : 'light'];
      render({ ctx: this.ctx, width: this.width, height: this.height, dpr: this.dpr, state, theme, font: this.font });
    });
  }

  fit() {
    const bounds = cmd.contentBounds();
    if (!bounds) {
      editor.setViewport({ zoom: 2, x: -this.width / 4, y: -this.height / 4 });
      return;
    }
    cmd.centerOn(bounds, this.size);
  }

  zoomBy(factor: number, at?: { x: number; y: number }) {
    const { viewport } = useEditor.getState();
    const sx = at?.x ?? this.width / 2;
    const sy = at?.y ?? this.height / 2;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, viewport.zoom * factor));
    const wx = viewport.x + sx / viewport.zoom;
    const wy = viewport.y + sy / viewport.zoom;
    editor.setViewport({ zoom, x: wx - sx / zoom, y: wy - sy / zoom });
  }

  private screen(e: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private toWorld(e: MouseEvent): Point {
    const s = this.screen(e);
    const { viewport } = useEditor.getState();
    return { x: viewport.x + s.x / viewport.zoom, y: viewport.y + s.y / viewport.zoom };
  }

  private tolerance() {
    return 6 / useEditor.getState().viewport.zoom;
  }

  /** Grid snap, preferring a nearby pin (useful when zoomed out). */
  private snapPoint(world: Point): Point {
    const state = useEditor.getState();
    const pin = sheetIndex(state.doc).pinAt(world, 8 / state.viewport.zoom);
    return pin ? pin.pin.position : cmd.snap(world);
  }

  private onPointerDown(e: PointerEvent) {
    this.canvas.focus();
    useEditor.setState({ contextMenu: null });
    const state = useEditor.getState();
    const world = this.toWorld(e);
    const s = this.screen(e);

    if (e.button === 1 || e.button === 2 || (e.button === 0 && this.space)) {
      this.canvas.setPointerCapture(e.pointerId);
      this.drag = { kind: 'pan', startX: s.x, startY: s.y, vx: state.viewport.x, vy: state.viewport.y, moved: false, button: e.button };
      return;
    }
    if (e.button !== 0) return;
    const snapped = this.snapPoint(world);

    switch (state.tool) {
      case 'select': {
        const hit = sheetIndex(state.doc).hit(world, this.tolerance());
        // Live logic simulation: clicking a switch operates it instead of selecting it.
        if (hit?.kind === 'components' && isLive()) {
          const c = activeSheet(state.doc).components.find((x) => x.id === hit.id);
          const kind = c ? library.get(c.type)?.interaction?.kind : undefined;
          if (kind === 'toggle' && toggleInteractive(hit.id)) return;
          if (kind === 'momentary' && pressInteractive(hit.id, true)) {
            this.pressed = hit.id;
            this.canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
        const additive = e.shiftKey || e.metaKey || e.ctrlKey;
        if (hit) {
          let selection = state.selection;
          if (additive) {
            const list = selection[hit.kind];
            selection = { ...selection, [hit.kind]: list.includes(hit.id) ? list.filter((id) => id !== hit.id) : [...list, hit.id] };
          } else if (!isSelected(selection, hit)) {
            selection = { ...emptySelection(), [hit.kind]: [hit.id] };
          }
          editor.select(selection);
          if (!state.readOnly && !selectionIsEmpty(selection)) {
            this.canvas.setPointerCapture(e.pointerId);
            this.drag = { kind: 'move', start: cmd.snap(world), moved: false, base: state.doc };
          }
        } else {
          if (!additive) editor.select(emptySelection());
          this.canvas.setPointerCapture(e.pointerId);
          this.drag = { kind: 'box', start: world, additive, base: additive ? state.selection : emptySelection() };
        }
        return;
      }
      case 'wire':
        this.wireClick(snapped);
        return;
      case 'place':
        if (state.placement) cmd.placeAt(state.placement.typeId, world);
        return;
      case 'label': {
        const at = this.snapPoint(world);
        if (!derived(state.doc).connectivity.netAt(activeSheet(state.doc).id, at)) {
          this.onMessage(i18n().t.editor.canvas.labelNeedsNet);
          return;
        }
        useEditor.setState({ labelDialog: { sheetId: activeSheet(state.doc).id, position: at } });
        return;
      }
      case 'junction':
        cmd.addJunctionAt(world);
        return;
      case 'text':
        cmd.addTextAt(world);
        return;
      case 'probe-voltage':
      case 'probe-current': {
        const error = cmd.addProbeAt(state.tool === 'probe-voltage' ? 'voltage' : 'current', world);
        if (error) this.onMessage(error);
        return;
      }
    }
  }

  private wireClick(p: Point) {
    const state = useEditor.getState();
    const draft = state.wireDraft;
    if (!draft) {
      // Start in the pin's outward direction when starting on a pin.
      const pin = sheetIndex(state.doc).pinAt(p, 0.01);
      let horizontalFirst: boolean | null = null;
      if (pin) {
        const c = activeSheet(state.doc).components.find((x) => x.id === pin.componentId);
        const def = c ? library.get(c.type) : undefined;
        const pinDef = def?.pins.find((d) => d.number === pin.pin.number);
        if (c && pinDef) horizontalFirst = pinTowardWorld(pinDef, c.rotation, c.mirror).x !== 0;
      }
      useEditor.setState({ wireDraft: { points: [p], horizontalFirst } });
      return;
    }
    const last = draft.points[draft.points.length - 1]!;
    if (pointsEqual(last, p)) return;
    const corner = routeCorner(last, p, draft.horizontalFirst);
    const points = [...draft.points];
    if (!pointsEqual(corner, last) && !pointsEqual(corner, p)) points.push(corner);
    points.push(p);
    if (cmd.isConnectionPoint(p) && !pointsEqual(p, draft.points[0]!)) {
      cmd.finishWire(points);
      return;
    }
    // Subsequent segments bend at the cursor; direction follows the larger delta.
    useEditor.setState({ wireDraft: { points, horizontalFirst: null } });
  }

  private onPointerMove(e: PointerEvent) {
    const state = useEditor.getState();
    const world = this.toWorld(e);
    const s = this.screen(e);
    const drag = this.drag;

    if (drag?.kind === 'pan') {
      const dx = s.x - drag.startX;
      const dy = s.y - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      editor.setViewport({ ...state.viewport, x: drag.vx - dx / state.viewport.zoom, y: drag.vy - dy / state.viewport.zoom });
      return;
    }
    if (drag?.kind === 'move') {
      const now = cmd.snap(world);
      const dx = now.x - drag.start.x;
      const dy = now.y - drag.start.y;
      if (!drag.moved && (dx !== 0 || dy !== 0)) {
        drag.moved = true;
        editor.beginGesture();
      }
      if (drag.moved) {
        editor.updateGesture(transformSelection(drag.base, library, activeSheet(drag.base).id, state.selection, { type: 'translate', dx, dy }));
      }
      useEditor.setState({ cursor: now });
      return;
    }
    if (drag?.kind === 'box') {
      useEditor.setState({ boxSelect: { start: drag.start, end: world }, cursor: world });
      return;
    }

    const cursor = state.tool === 'select' ? world : this.snapPoint(world);
    const hover = state.tool === 'select' ? sheetIndex(state.doc).hit(world, this.tolerance()) : null;
    const same = (a: HitTarget | null, b: HitTarget | null) => a?.id === b?.id && a?.kind === b?.kind;
    useEditor.setState({ cursor: state.tool === 'select' ? cmd.snap(world) : cursor, ...(same(hover, state.hover) ? {} : { hover }) });
    const operable =
      hover?.kind === 'components' && isLive() && !!library.get(activeSheet(state.doc).components.find((c) => c.id === hover.id)?.type ?? '')?.interaction;
    this.canvas.style.cursor = this.space ? 'grab' : operable ? 'pointer' : state.tool === 'select' ? (hover ? 'pointer' : 'default') : 'crosshair';
  }

  private onPointerUp(e: PointerEvent) {
    const drag = this.drag;
    this.drag = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (this.pressed) {
      pressInteractive(this.pressed, false);
      this.pressed = null;
      return;
    }
    if (!drag) return;
    const state = useEditor.getState();
    if (drag.kind === 'pan') {
      if (drag.button === 2 && !drag.moved) this.openContextMenu(e);
      return;
    }
    if (drag.kind === 'move') {
      if (drag.moved) editor.endGesture(cleanupWires(state.doc, activeSheet(state.doc).id));
      return;
    }
    if (drag.kind === 'box') {
      const end = this.toWorld(e);
      useEditor.setState({ boxSelect: null });
      if (Math.abs(end.x - drag.start.x) * state.viewport.zoom < 3 && Math.abs(end.y - drag.start.y) * state.viewport.zoom < 3) return;
      const picked = sheetIndex(state.doc).inRect(rectFromPoints(drag.start, end), end.x >= drag.start.x ? 'contain' : 'touch');
      editor.select(drag.additive ? mergeSelection(drag.base, picked) : picked);
    }
  }

  private openContextMenu(e: PointerEvent) {
    const state = useEditor.getState();
    if (state.tool === 'wire' && state.wireDraft) {
      cmd.finishWire(state.wireDraft.points);
      return;
    }
    if (state.tool !== 'select') {
      editor.setTool('select');
      return;
    }
    const hit = sheetIndex(state.doc).hit(this.toWorld(e), this.tolerance());
    if (hit && !isSelected(state.selection, hit)) editor.select({ ...emptySelection(), [hit.kind]: [hit.id] });
    const rect = this.canvas.getBoundingClientRect();
    useEditor.setState({ contextMenu: { x: e.clientX - rect.left, y: e.clientY - rect.top } });
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const state = useEditor.getState();
    if (e.shiftKey && !e.ctrlKey) {
      editor.setViewport({ ...state.viewport, x: state.viewport.x + (e.deltaY || e.deltaX) / state.viewport.zoom });
      return;
    }
    const sensitivity = e.ctrlKey ? 0.01 : 0.0015;
    this.zoomBy(Math.exp(-e.deltaY * sensitivity), this.screen(e));
  }

  private onDoubleClick(e: MouseEvent) {
    const state = useEditor.getState();
    if (state.tool === 'wire' && state.wireDraft) {
      cmd.finishWire(state.wireDraft.points);
      return;
    }
    if (state.tool !== 'select') return;
    const hit = sheetIndex(state.doc).hit(this.toWorld(e), this.tolerance());
    if (hit?.kind === 'components') editor.focusProperty('reference');
    else if (hit?.kind === 'labels') editor.focusProperty('label');
    else if (hit?.kind === 'texts') editor.focusProperty('text');
    else if (hit?.kind === 'wires') {
      const netId = derived(state.doc).connectivity.wireNet.get(hit.id);
      if (netId) useEditor.setState({ highlightedNet: netId });
    }
  }

  private onKeyDown(e: KeyboardEvent) {
    // F5 runs the simulation from anywhere in the editor (instead of reloading the page).
    if (e.key === 'F5' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (e.target instanceof HTMLElement) e.target.blur();
      runActiveAnalysis();
      return;
    }
    if (isTypingTarget(e.target) || e.defaultPrevented) return;
    // Dialogs and menus own the keyboard while open.
    if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
    const state = useEditor.getState();
    if (!state.doc) return;
    const mod = e.metaKey || e.ctrlKey;
    // Letter shortcuts follow the key's position when the keyboard layout types
    // another script (an Arabic layout gives "ص" for W).
    const key = e.key.length === 1 && !/[\x20-\x7e]/.test(e.key) && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();

    if (e.code === 'Space' && !mod) {
      this.space = true;
      this.canvas.style.cursor = 'grab';
      e.preventDefault();
      return;
    }
    if (mod) {
      const handled = (() => {
        switch (key) {
          case 'z':
            if (e.shiftKey) editor.redo();
            else editor.undo();
            return true;
          case 'y':
            editor.redo();
            return true;
          case 'a':
            cmd.selectAll();
            return true;
          case 'c':
            return cmd.copySelected();
          case 'x':
            if (state.readOnly) return false;
            cmd.cutSelected();
            return true;
          case 'v':
            cmd.paste();
            return true;
          case 'd':
            if (state.readOnly) return false;
            cmd.duplicateSelected();
            return true;
          case 'enter':
            runActiveAnalysis();
            return true;
          default:
            return false;
        }
      })();
      if (handled) e.preventDefault();
      return;
    }

    switch (e.key) {
      case 'Escape':
        if (state.wireDraft) {
          if (state.wireDraft.points.length >= 2) cmd.finishWire(state.wireDraft.points);
          else useEditor.setState({ wireDraft: null });
        } else if (state.contextMenu) useEditor.setState({ contextMenu: null });
        else if (state.tool !== 'select') editor.setTool('select');
        else if (state.highlightedNet) useEditor.setState({ highlightedNet: null });
        else editor.select(emptySelection());
        return;
      case 'Delete':
      case 'Backspace':
        if (state.wireDraft && state.wireDraft.points.length > 1) {
          useEditor.setState({ wireDraft: { ...state.wireDraft, points: state.wireDraft.points.slice(0, -1) } });
        } else if (!state.readOnly) cmd.deleteSelected();
        e.preventDefault();
        return;
      case '/':
        if (state.wireDraft) {
          const last = state.wireDraft.points[state.wireDraft.points.length - 1]!;
          const cursor = state.cursor ?? last;
          const current = state.wireDraft.horizontalFirst ?? Math.abs(cursor.x - last.x) >= Math.abs(cursor.y - last.y);
          useEditor.setState({ wireDraft: { ...state.wireDraft, horizontalFirst: !current } });
        }
        e.preventDefault();
        return;
      case '?':
      case '؟': // Arabic layouts type the Arabic question mark
        useEditor.setState({ shortcutsOpen: true });
        return;
      case '+':
      case '=':
        this.zoomBy(1.25);
        return;
      case '-':
        this.zoomBy(0.8);
        return;
    }
    if (e.altKey || e.shiftKey) return;
    const tools: Record<string, Parameters<typeof editor.setTool>[0]> = {
      v: 'select',
      w: 'wire',
      l: 'label',
      j: 'junction',
      t: 'text',
      p: 'probe-voltage',
      i: 'probe-current',
    };
    if (tools[key]) {
      editor.setTool(tools[key]!);
      return;
    }
    switch (key) {
      case 'r':
        if (!state.readOnly) cmd.rotateSelected(90);
        return;
      case 'x':
        if (!state.readOnly) cmd.mirrorSelected();
        return;
      case 'f':
        this.fit();
        return;
      case 'a':
        if (!state.readOnly) document.getElementById('library-search')?.focus();
        e.preventDefault();
        return;
    }
  }
}
