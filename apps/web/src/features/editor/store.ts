'use client';
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { circuitChanged, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import {
  buildConnectivity,
  emptySelection,
  setActiveSheet,
  runErc,
  SheetIndex,
  type ClipboardPayload,
  type Connectivity,
  type Diagnostic,
  type HitTarget,
  type Selection,
  type SimulationBindings,
} from '@circuitforge/schematic-engine';
import type { SimulationResultPayload } from '@circuitforge/shared-types';
import type { Logic } from '@circuitforge/digital-simulator';
import type { DigitalBuild } from '@circuitforge/schematic-engine';
import { emptyPcbSelection, type DrcViolation, type PcbSelection, type SyncReport } from '@circuitforge/pcb-engine';
import type { CopperLayer } from '@circuitforge/core-model';
import type { FirmwareBuildResult, FirmwareToolchains } from '@circuitforge/shared-types';
import type { McuReport } from './digital/protocol';
import { registerProjectLibrary } from './project-library';

export type Tool = 'select' | 'wire' | 'place' | 'label' | 'junction' | 'text' | 'probe-voltage' | 'probe-current';
export type Access = 'owner' | 'editor' | 'viewer' | 'public';
export type BottomTab = 'problems' | 'results' | 'waveforms' | 'logic' | 'console' | 'netlist' | 'drc' | 'build' | 'serial' | 'mcu';
export type Workspace = 'schematic' | 'pcb' | '3d' | 'firmware';
export type PcbTool = 'select' | 'route' | 'text' | 'hole';

/** A track being routed: finished chains per layer, the open chain, and vias between them. */
export interface RouteDraft {
  net: string;
  width: number;
  layer: CopperLayer;
  points: Point[];
  chains: { layer: CopperLayer; points: Point[] }[];
  vias: Point[];
  straightFirst: boolean;
}

export interface PcbUiState {
  viewport: Viewport;
  tool: PcbTool;
  selection: PcbSelection;
  hover: string | null;
  cursor: Point | null;
  activeLayer: CopperLayer;
  visible: Record<string, boolean>;
  trackWidth: number;
  route: RouteDraft | null;
  box: { start: Point; end: Point } | null;
  highlightedNet: string | null;
  drc: { doc: ProjectDocument; violations: DrcViolation[]; ranAt: number } | null;
  focus: Point | null;
  syncReport: SyncReport | null;
}

/** screen = (world - {x, y}) * zoom; (x, y) is the world point at the canvas' top-left corner. */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export type View3dPreset = 'top' | 'bottom' | 'perspective' | 'fit';

/** 3D board viewer UI state. Board colour lives in the document; these are view-only choices. */
export interface View3dState {
  visible: { components: boolean; silk: boolean; mask: boolean; copper: boolean };
  finish: 'enig' | 'hasl';
  /** Footprint under the pointer. */
  hover: string | null;
  /** Bumped to move the camera to a preset view. */
  request: { view: View3dPreset; n: number };
}

export const initialView3d = (): View3dState => ({
  visible: { components: true, silk: true, mask: true, copper: true },
  finish: 'enig',
  hover: null,
  request: { view: 'perspective', n: 0 },
});

export interface FirmwareBuildState {
  status: 'building' | 'succeeded' | 'failed' | 'timed_out' | 'error';
  result: FirmwareBuildResult | null;
  /** The sources the result was built from (sourcesKey), to tell when it is out of date. */
  key: string;
  /** Transport / service errors (the build itself never ran). */
  error: string | null;
  at: number;
}

/** Firmware workspace UI state. Sources live in the document; builds and serial output don't. */
export interface FirmwareUiState {
  /** Microcontroller part whose firmware is open. */
  componentId: string | null;
  file: string | null;
  builds: Record<string, FirmwareBuildState>;
  toolchains: FirmwareToolchains | null;
  toolchainError: string | null;
  cursor: { line: number; column: number } | null;
  /** Bumped to move the editor to a diagnostic. */
  reveal: { file: string; line: number; column: number; n: number } | null;
  /** Serial monitor text per device (bounded). */
  serial: Record<string, string>;
  lineEnding: 'none' | 'nl' | 'cr' | 'crnl';
}

export const initialFirmwareUi = (): FirmwareUiState => ({
  componentId: null,
  file: null,
  builds: {},
  toolchains: null,
  toolchainError: null,
  cursor: null,
  reveal: null,
  serial: {},
  lineEnding: 'nl',
});

/** Analog parts during a live run: the DC operating point for the current bridge levels. */
export interface LiveAnalogState {
  /** Levels of the bridged nets, e.g. "10". */
  key: string;
  status: 'solving' | 'ready' | 'failed';
  payload: SimulationResultPayload | null;
  bindings: SimulationBindings | null;
  error: string | null;
  diagnostics: Diagnostic[];
}

export type SimPhase = 'idle' | 'submitting' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

export interface SimState {
  phase: SimPhase;
  jobId: string | null;
  analysis: string | null;
  payload: SimulationResultPayload | null;
  bindings: SimulationBindings | null;
  error: { code: string; message: string; detail?: string } | null;
  diagnostics: Diagnostic[];
  log: string;
  netlist: string;
  startedAt: number | null;
  finishedAt: number | null;
  /** The document changed after this result was computed. */
  stale: boolean;
  /** Loaded from an earlier session's stored job. */
  restored: boolean;
  /** Point index used for schematic readouts of sweep/transient results (null = last). */
  cursorIndex: number | null;
}

export type LogicPhase = 'idle' | 'running' | 'done' | 'live' | 'failed';

/** Logic (digital) simulation state; values come only from the logic simulator. */
export interface LogicState {
  phase: LogicPhase;
  /** Build used for the run: maps schematic nets to simulator net indices. */
  build: DigitalBuild | null;
  /** Recorded traces per digital net index (batch runs, and the live window). */
  traces: { times: number[]; values: Logic[]; truncated: boolean }[] | null;
  /** Net values at the cursor (batch) or now (live), per digital net index. */
  values: Uint8Array | null;
  endPs: number;
  /** Live mode: simulated time now. */
  timePs: number;
  /** Batch mode: inspected time (null = end). */
  cursorPs: number | null;
  speed: number;
  error: string | null;
  diagnostics: Diagnostic[];
  stale: boolean;
  /** Latest report from each emulated microcontroller (pins, CPU state). */
  mcus: McuReport[] | null;
  paused: boolean;
  /** Achieved simulated seconds per real second while firmware runs live. */
  realtime: number | null;
  analog: LiveAnalogState | null;
}

export const initialLogic = (): LogicState => ({
  phase: 'idle',
  build: null,
  traces: null,
  values: null,
  endPs: 0,
  timePs: 0,
  cursorPs: null,
  speed: 1,
  error: null,
  diagnostics: [],
  stale: false,
  mcus: null,
  paused: false,
  realtime: null,
  analog: null,
});

export const initialPcbUi = (): PcbUiState => ({
  viewport: { x: -5_000_000, y: -5_000_000, zoom: 1.2e-5 },
  tool: 'select',
  selection: emptyPcbSelection(),
  hover: null,
  cursor: null,
  activeLayer: 'F.Cu',
  visible: { 'F.Cu': true, 'B.Cu': true, 'F.SilkS': true, 'B.SilkS': true, 'Edge.Cuts': true, ratsnest: true, drc: true },
  trackWidth: 250_000,
  route: null,
  box: null,
  highlightedNet: null,
  drc: null,
  focus: null,
  syncReport: null,
});

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict' | 'readonly';

export interface EditorState {
  projectId: string;
  projectName: string;
  access: Access;
  readOnly: boolean;
  doc: ProjectDocument;
  revision: number;
  past: ProjectDocument[];
  future: ProjectDocument[];
  gestureBase: ProjectDocument | null;
  selection: Selection;
  tool: Tool;
  placement: { typeId: string; rotation: Rotation; mirror: boolean } | null;
  viewport: Viewport;
  hover: HitTarget | null;
  cursor: Point | null;
  wireDraft: { points: Point[]; horizontalFirst: boolean | null } | null;
  boxSelect: { start: Point; end: Point } | null;
  highlightedNet: string | null;
  save: { status: SaveStatus; error: string | null; lastSavedAt: number | null };
  sim: SimState;
  logic: LogicState;
  workspace: Workspace;
  pcb: PcbUiState;
  view3d: View3dState;
  firmware: FirmwareUiState;
  bottomTab: BottomTab;
  labelDialog: { sheetId: string; position: Point } | null;
  versionsOpen: boolean;
  shareOpen: boolean;
  shortcutsOpen: boolean;
  focusProperty: { token: number; key: string } | null;
  clipboard: ClipboardPayload | null;
  contextMenu: { x: number; y: number } | null;
  /** Bumped to ask the canvas to fit the view to the content. */
  fitRequest: number;
}

export const initialSim = (): SimState => ({
  phase: 'idle',
  jobId: null,
  analysis: null,
  payload: null,
  bindings: null,
  error: null,
  diagnostics: [],
  log: '',
  netlist: '',
  startedAt: null,
  finishedAt: null,
  stale: false,
  restored: false,
  cursorIndex: null,
});

const HISTORY_LIMIT = 200;

export const useEditor = create<EditorState>()(
  subscribeWithSelector(
    (): EditorState => ({
    projectId: '',
    projectName: '',
    access: 'viewer',
    readOnly: true,
    doc: null as unknown as ProjectDocument,
    revision: 0,
    past: [],
    future: [],
    gestureBase: null,
    selection: emptySelection(),
    tool: 'select',
    placement: null,
    viewport: { x: -300, y: -200, zoom: 2 },
    hover: null,
    cursor: null,
    wireDraft: null,
    boxSelect: null,
    highlightedNet: null,
    save: { status: 'saved', error: null, lastSavedAt: null },
    sim: initialSim(),
    logic: initialLogic(),
    workspace: 'schematic',
    pcb: initialPcbUi(),
    view3d: initialView3d(),
    firmware: initialFirmwareUi(),
    bottomTab: 'problems',
    labelDialog: null,
    versionsOpen: false,
    shareOpen: false,
    shortcutsOpen: false,
    focusProperty: null,
    clipboard: null,
    contextMenu: null,
    fitRequest: 0,
    }),
  ),
);

const set = useEditor.setState;
const get = useEditor.getState;

// ---------------------------------------------------------------------------
// Derived data, memoized by immutable identity

interface Derived {
  connectivity: Connectivity;
  erc: Diagnostic[] | null;
}
const derivedCache = new WeakMap<ProjectDocument, Derived>();
const indexCache = new WeakMap<object, SheetIndex>();

export function derived(doc: ProjectDocument): Derived {
  registerProjectLibrary(doc.library);
  let d = derivedCache.get(doc);
  if (!d) {
    d = { connectivity: buildConnectivity(doc, library), erc: null };
    derivedCache.set(doc, d);
  }
  return d;
}

export function ercFor(doc: ProjectDocument): Diagnostic[] {
  const d = derived(doc);
  d.erc ??= runErc(doc, d.connectivity, library);
  return d.erc;
}

export function activeSheet(doc: ProjectDocument) {
  return doc.schematic.sheets.find((s) => s.id === doc.schematic.activeSheetId) ?? doc.schematic.sheets[0]!;
}

export function sheetIndex(doc: ProjectDocument): SheetIndex {
  const sheet = activeSheet(doc);
  let index = indexCache.get(sheet);
  if (!index) {
    index = new SheetIndex(sheet, library);
    indexCache.set(sheet, index);
  }
  return index;
}

// ---------------------------------------------------------------------------
// Actions

function pruneSelection(doc: ProjectDocument, sel: Selection): Selection {
  const sheet = activeSheet(doc);
  const has = (ids: { id: string }[]) => {
    const set_ = new Set(ids.map((i) => i.id));
    return (id: string) => set_.has(id);
  };
  return {
    components: sel.components.filter(has(sheet.components)),
    wires: sel.wires.filter(has(sheet.wires)),
    labels: sel.labels.filter(has(sheet.labels)),
    junctions: sel.junctions.filter(has(sheet.junctions)),
    texts: sel.texts.filter(has(sheet.texts)),
    probes: sel.probes.filter(has(sheet.probes)),
  };
}

function prunePcbSelection(doc: ProjectDocument, sel: PcbSelection): PcbSelection {
  const pcb = doc.pcb;
  if (!pcb) return emptyPcbSelection();
  const keep = (ids: string[], items: { id: string }[]) => {
    const present = new Set(items.map((i) => i.id));
    return ids.filter((id) => present.has(id));
  };
  return {
    footprints: keep(sel.footprints, pcb.footprints),
    tracks: keep(sel.tracks, pcb.tracks),
    vias: keep(sel.vias, pcb.vias),
    texts: keep(sel.texts, pcb.texts),
    holes: keep(sel.holes, pcb.holes),
  };
}

/** Firmware whose microcontroller part was deleted goes with it (undo brings both back). */
function pruneOrphanFirmware(doc: ProjectDocument): ProjectDocument {
  if (doc.firmware.length === 0) return doc;
  const ids = new Set(doc.schematic.sheets.flatMap((s) => s.components.map((c) => c.id)));
  const kept = doc.firmware.filter((f) => ids.has(f.componentId));
  return kept.length === doc.firmware.length ? doc : { ...doc, firmware: kept };
}

function afterDocChange(doc: ProjectDocument, extra: Partial<EditorState> = {}): Partial<EditorState> {
  registerProjectLibrary(doc.library);
  const state = get();
  const logicHasResult = state.logic.phase === 'done' || state.logic.phase === 'live';
  // Results describe the circuit: an edit to the board layout alone leaves them current.
  const changed = !state.doc || circuitChanged(state.doc, doc);
  return {
    doc,
    save: state.readOnly ? state.save : { ...state.save, status: 'dirty' },
    sim: changed && state.sim.payload && !state.sim.stale ? { ...state.sim, stale: true } : state.sim,
    logic: changed && logicHasResult && !state.logic.stale ? { ...state.logic, stale: true } : state.logic,
    pcb: { ...state.pcb, selection: prunePcbSelection(doc, state.pcb.selection) },
    ...extra,
  };
}

export const editor = {
  load(input: { projectId: string; projectName: string; access: Access; doc: ProjectDocument; revision: number }) {
    const readOnly = input.access === 'viewer' || input.access === 'public';
    registerProjectLibrary(input.doc.library);
    set({
      ...input,
      readOnly,
      past: [],
      future: [],
      gestureBase: null,
      selection: emptySelection(),
      tool: 'select',
      placement: null,
      wireDraft: null,
      boxSelect: null,
      highlightedNet: null,
      save: { status: readOnly ? 'readonly' : 'saved', error: null, lastSavedAt: Date.now() },
      sim: initialSim(),
      logic: initialLogic(),
      workspace: 'schematic',
      pcb: initialPcbUi(),
      view3d: initialView3d(),
      firmware: initialFirmwareUi(),
      fitRequest: get().fitRequest + 1,
    });
  },

  /** Apply a completed edit as one undo step. */
  commit(next: ProjectDocument, selection?: Selection) {
    const state = get();
    if (state.readOnly || next === state.doc) return;
    next = pruneOrphanFirmware(next);
    set(
      afterDocChange(next, {
        past: [...state.past, state.doc].slice(-HISTORY_LIMIT),
        future: [],
        selection: pruneSelection(next, selection ?? state.selection),
      }),
    );
  },

  beginGesture() {
    const state = get();
    if (state.readOnly) return;
    set({ gestureBase: state.doc });
  },

  updateGesture(next: ProjectDocument) {
    if (!get().gestureBase) return;
    set({ doc: next });
  },

  endGesture(final?: ProjectDocument) {
    const state = get();
    const base = state.gestureBase;
    if (!base) return;
    const doc = final ?? state.doc;
    if (doc === base) {
      set({ gestureBase: null, doc: base });
      return;
    }
    set(afterDocChange(doc, { gestureBase: null, past: [...state.past, base].slice(-HISTORY_LIMIT), future: [], selection: pruneSelection(doc, state.selection) }));
  },

  cancelGesture() {
    const base = get().gestureBase;
    if (base) set({ doc: base, gestureBase: null });
  },

  undo() {
    const state = get();
    if (state.readOnly || state.gestureBase || state.past.length === 0) return;
    const prev = state.past[state.past.length - 1]!;
    set(afterDocChange(prev, { past: state.past.slice(0, -1), future: [state.doc, ...state.future], selection: pruneSelection(prev, state.selection), wireDraft: null }));
  },

  redo() {
    const state = get();
    if (state.readOnly || state.gestureBase || state.future.length === 0) return;
    const next = state.future[0]!;
    set(afterDocChange(next, { past: [...state.past, state.doc], future: state.future.slice(1), selection: pruneSelection(next, state.selection), wireDraft: null }));
  },

  /** Replace the document without an undo step (e.g. after reloading from the server). */
  replace(doc: ProjectDocument, revision: number) {
    set({ doc, revision, past: [], future: [], gestureBase: null, selection: emptySelection(), save: { status: 'saved', error: null, lastSavedAt: Date.now() } });
  },

  select(selection: Selection) {
    set({ selection, highlightedNet: null });
  },

  setTool(tool: Tool, placement: EditorState['placement'] = null) {
    if (get().readOnly && tool !== 'select') return;
    set({ tool, placement, wireDraft: null, boxSelect: null, contextMenu: null });
  },

  startPlacement(typeId: string) {
    if (get().readOnly) return;
    set({ tool: 'place', placement: { typeId, rotation: 0, mirror: false }, wireDraft: null, selection: emptySelection() });
  },

  /** Switch sheets: saved with the document, but not an undo step. */
  switchSheet(sheetId: string) {
    const state = get();
    const next = setActiveSheet(state.doc, sheetId);
    if (next === state.doc) return;
    set({
      doc: next,
      selection: emptySelection(),
      wireDraft: null,
      highlightedNet: null,
      save: state.readOnly ? state.save : { ...state.save, status: 'dirty' },
      fitRequest: state.fitRequest + 1,
    });
  },

  setViewport(viewport: Viewport) {
    set({ viewport });
  },

  requestFit() {
    set({ fitRequest: get().fitRequest + 1 });
  },

  focusProperty(key: string) {
    set({ focusProperty: { token: Date.now(), key } });
  },

  /**
   * Edit made by operating a part during live logic simulation (flipping a
   * switch): undoable and saved, but it doesn't make the live run stale
   * because the change is also sent to the running simulator.
   */
  operate(next: ProjectDocument) {
    const state = get();
    if (state.readOnly || next === state.doc) return;
    set({
      doc: next,
      past: [...state.past, state.doc].slice(-HISTORY_LIMIT),
      future: [],
      save: { ...state.save, status: 'dirty' },
      sim: state.sim.payload && !state.sim.stale ? { ...state.sim, stale: true } : state.sim,
    });
  },

  setPcb(patch: Partial<PcbUiState>) {
    set({ pcb: { ...get().pcb, ...patch } });
  },

  setFirmware(patch: Partial<FirmwareUiState>) {
    set({ firmware: { ...get().firmware, ...patch } });
  },

  /**
   * Firmware source text typed in the editor: saved, but not an undo step of
   * its own (the code editor keeps its own undo history).
   */
  editFirmware(next: ProjectDocument) {
    const state = get();
    if (state.readOnly || next === state.doc) return;
    set(afterDocChange(next));
  },

  setView3d(patch: Partial<View3dState>) {
    set({ view3d: { ...get().view3d, ...patch } });
  },

  requestView3d(view: View3dPreset) {
    const v = get().view3d;
    set({ view3d: { ...v, request: { view, n: v.request.n + 1 } } });
  },

  setLogic(patch: Partial<LogicState>) {
    set({ logic: { ...get().logic, ...patch } });
  },

  setSim(patch: Partial<SimState>) {
    set({ sim: { ...get().sim, ...patch } });
  },
};
