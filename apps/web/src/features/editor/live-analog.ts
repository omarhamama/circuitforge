'use client';
import type { ProjectDocument } from '@circuitforge/core-model';
import { HIGH, LOW } from '@circuitforge/digital-simulator';
import type { DigitalBuild, Diagnostic, SimulationBindings } from '@circuitforge/schematic-engine';
import type { SimulationResultPayload } from '@circuitforge/shared-types';
import { i18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import { api, ClientApiError } from '@/lib/api';
import { simErrorText } from './simulation';
import { editor, useEditor, type LiveAnalogState } from './store';

/**
 * Analog parts during a live logic / firmware run (quasi-static readback).
 *
 * Whenever the bridged nets (digital outputs that drive analog parts) settle
 * into a combination of levels not seen before, ngspice solves the DC
 * operating point with those levels as sources (VOH/VOL behind the output
 * resistance). Results are cached per document, so a blinking LED costs two
 * solves. Capacitors and inductors are treated as settled: this shows the
 * steady state of each logic state, not transients.
 */

interface Solved {
  payload: SimulationResultPayload;
  bindings: SimulationBindings;
}

type Entry = Solved | { error: string; diagnostics: Diagnostic[] };

const cache = new WeakMap<ProjectDocument, Map<string, Entry>>();
let inflight: string | null = null;

interface JobView {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  error: { code: string; message: string } | null;
}

async function solve(doc: ProjectDocument, levels: Record<string, 0 | 1>): Promise<Entry> {
  const { projectId } = useEditor.getState();
  const document = { ...doc, simulation: { ...doc.simulation, activeAnalysis: 'op' as const } };
  try {
    let { job } = await api<{ job: JobView }>('/simulation/jobs', { body: { projectId, document, bridgeLevels: levels } });
    for (let attempt = 0; job.status === 'queued' || job.status === 'running'; attempt++) {
      await new Promise((r) => setTimeout(r, Math.min(600, 150 + attempt * 50)));
      ({ job } = await api<{ job: JobView }>(`/simulation/jobs/${job.id}`));
    }
    if (job.status !== 'succeeded') {
      const i = i18n();
      return { error: job.error ? simErrorText(i, job.error) : i.f(i.t.sim.liveAnalog.opStatus, { status: i.t.sim.phases[job.status] }), diagnostics: [] };
    }
    const res = await api<{ payload: SimulationResultPayload; bindings: SimulationBindings }>(`/simulation/jobs/${job.id}/results`);
    return { payload: res.payload, bindings: res.bindings };
  } catch (err) {
    const diagnostics = err instanceof ClientApiError && Array.isArray(err.details) ? (err.details as Diagnostic[]) : [];
    const i = i18n();
    const error = err instanceof ClientApiError ? simErrorText(i, err) : i.locale === 'en' ? (err as Error).message : errorText(i, err);
    return { error, diagnostics };
  }
}

function show(key: string, entry: Entry | null) {
  const next: LiveAnalogState =
    entry === null
      ? { key, status: 'solving', payload: useEditor.getState().logic.analog?.payload ?? null, bindings: useEditor.getState().logic.analog?.bindings ?? null, error: null, diagnostics: [] }
      : 'error' in entry
        ? { key, status: 'failed', payload: null, bindings: null, error: entry.error, diagnostics: entry.diagnostics }
        : { key, status: 'ready', payload: entry.payload, bindings: entry.bindings, error: null, diagnostics: [] };
  editor.setLogic({ analog: next });
}

/** Called with every live update: keeps `logic.analog` matching the current bridge levels. */
export function updateLiveAnalog(build: DigitalBuild, values: Uint8Array) {
  if (build.bridges.length === 0) return;
  const levels: Record<string, 0 | 1> = {};
  for (const b of build.bridges) {
    const v = values[b.index];
    if (v !== HIGH && v !== LOW) return; // X or Z has no voltage: keep the last solved state
    levels[b.netId] = v === HIGH ? 1 : 0;
  }
  const key = build.bridges.map((b) => levels[b.netId]).join('');
  const { doc, logic } = useEditor.getState();
  let entries = cache.get(doc);
  if (!entries) cache.set(doc, (entries = new Map()));
  const hit = entries.get(key);
  if (hit) {
    if (logic.analog?.key !== key || logic.analog.status === 'solving') show(key, hit);
    return;
  }
  if (logic.analog?.key !== key) show(key, null);
  if (inflight) return; // the next update retries once the running solve finishes
  inflight = key;
  void solve(doc, levels).then((entry) => {
    inflight = null;
    entries!.set(key, entry);
    if (useEditor.getState().logic.analog?.key === key) show(key, entry);
  });
}
