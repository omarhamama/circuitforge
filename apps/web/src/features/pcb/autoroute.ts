'use client';
import { create } from 'zustand';
import type { CopperLayer, ProjectDocument } from '@circuitforge/core-model';
import { emptyPcbSelection, type AutorouteReport } from '@circuitforge/pcb-engine';
import { editor, useEditor } from '../editor/store';
import type { AutorouteMessage, AutorouteRequest } from './autoroute.worker';
import { runDesignRules } from './commands';
import { boardOf } from './state';

/**
 * Autorouting from the PCB editor. The router runs in a worker; its result is
 * applied as one undo step (nothing is applied if the board changed in the
 * meantime), the new copper is selected, and DRC runs on the result.
 */

export interface AutorouteRun {
  /** What is routed; the status card names it in the interface language (a selection of one net names that net). */
  kind: 'all' | 'selection' | 'top' | 'thorough';
  nets?: string[];
  layers?: CopperLayer[];
  allowVias?: boolean;
  passes?: number;
}

type Phase = 'idle' | 'running' | 'done' | 'stale' | 'failed';

interface AutorouteState {
  phase: Phase;
  run: AutorouteRun | null;
  progress: { pass: number; passes: number; done: number; total: number } | null;
  report: AutorouteReport | null;
  /** DRC errors on the result (counted after applying it). */
  drcErrors: number | null;
  /** The board the report describes (after applying the result). */
  resultDoc: ProjectDocument | null;
  /** The router's own message; `crashed` when the worker itself failed. */
  error: { message: string; crashed: boolean } | null;
}

export const useAutoroute = create<AutorouteState>(() => ({ phase: 'idle', run: null, progress: null, report: null, drcErrors: null, resultDoc: null, error: null }));

let worker: Worker | null = null;
let runId = 0;
let startedFrom: ProjectDocument | null = null;

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./autoroute.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<AutorouteMessage>) => onMessage(e.data);
    worker.onerror = (e) => useAutoroute.setState({ phase: 'failed', error: { message: e.message, crashed: true } });
  }
  return worker;
}

export function startAutoroute(run: AutorouteRun) {
  const s = useEditor.getState();
  const board = s.doc.pcb ? boardOf(s.doc) : null;
  if (s.readOnly || !board || useAutoroute.getState().phase === 'running') return;
  const padNets: [string, string][] = [];
  for (const placed of board.model.footprints) {
    for (const pad of placed.def?.pads ?? []) padNets.push([`${placed.fp.componentId}|${pad.number}`, board.netlist.padNet(placed.fp.componentId, pad.number)]);
  }
  startedFrom = s.doc;
  const id = ++runId;
  useAutoroute.setState({ phase: 'running', run, progress: null, report: null, drcErrors: null, resultDoc: null, error: null });
  const footprints = [...new Set(board.model.footprints.filter((f) => f.fp.footprint.includes(':') && f.def).map((f) => f.def!))];
  const request: AutorouteRequest = { type: 'route', id, pcb: s.doc.pcb!, padNets, footprints, options: { nets: run.nets, layers: run.layers, allowVias: run.allowVias, passes: run.passes } };
  getWorker().postMessage(request);
}

/** Stops the router (the worker is discarded; nothing is applied). */
export function stopAutoroute() {
  if (useAutoroute.getState().phase !== 'running') return;
  worker?.terminate();
  worker = null;
  runId++;
  useAutoroute.setState({ phase: 'idle', progress: null });
}

export function dismissAutoroute() {
  if (useAutoroute.getState().phase !== 'running') useAutoroute.setState({ phase: 'idle', report: null, error: null });
}

function onMessage(m: AutorouteMessage) {
  if (m.id !== runId) return;
  if (m.type === 'progress') {
    useAutoroute.setState({ progress: { pass: m.pass, passes: m.passes, done: m.done, total: m.total } });
    return;
  }
  if (m.type === 'error') {
    useAutoroute.setState({ phase: 'failed', error: { message: m.message, crashed: false } });
    return;
  }
  const s = useEditor.getState();
  if (s.doc !== startedFrom) {
    useAutoroute.setState({ phase: 'stale', report: m.report });
    return;
  }
  if (m.report.tracks + m.report.vias > 0) {
    editor.commit({ ...s.doc, pcb: m.pcb });
    editor.setPcb({ selection: { ...emptyPcbSelection(), tracks: m.report.newTrackIds, vias: m.report.newViaIds }, route: null });
  }
  runDesignRules();
  const after = useEditor.getState();
  const drc = after.pcb.drc;
  useAutoroute.setState({
    phase: 'done',
    report: m.report,
    resultDoc: after.doc,
    // Unrouted connections are reported by the router itself.
    drcErrors: drc ? drc.violations.filter((v) => v.severity === 'error' && v.code !== 'UNROUTED').length : null,
  });
}
