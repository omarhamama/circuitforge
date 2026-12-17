'use client';
import { library } from '@circuitforge/component-library';
import { buildCircuitIR, renderSpice, type Diagnostic, type SimulationBindings } from '@circuitforge/schematic-engine';
import type { SimulationResultPayload } from '@circuitforge/shared-types';
import type { I18n } from '@/i18n/client';
import { api, ClientApiError } from '@/lib/api';
import { derived, editor, initialSim, useEditor, type SimPhase } from './store';

interface JobView {
  id: string;
  status: Exclude<SimPhase, 'idle' | 'submitting'>;
  analysis: string;
  netlist: string;
  log: string;
  error: { code: string; message: string; detail?: string } | null;
  documentRevision: number | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let runToken = 0;

function stopPolling() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

function applyJob(job: JobView) {
  editor.setSim({
    jobId: job.id,
    phase: job.status,
    analysis: job.analysis,
    netlist: job.netlist,
    log: job.log,
    error: job.error,
    startedAt: job.startedAt ? Date.parse(job.startedAt) : null,
    finishedAt: job.finishedAt ? Date.parse(job.finishedAt) : null,
  });
}

async function loadResult(jobId: string, token: number, restored: boolean, stale: boolean) {
  const res = await api<{ job: JobView; payload: SimulationResultPayload; bindings: SimulationBindings }>(`/simulation/jobs/${jobId}/results`);
  if (token !== runToken) return;
  applyJob(res.job);
  editor.setSim({ payload: res.payload, bindings: res.bindings, stale, restored, cursorIndex: null });
  if (!restored) useEditor.setState({ bottomTab: res.payload.analysis === 'op' ? 'results' : 'waveforms' });
}

async function poll(jobId: string, token: number, attempt = 0) {
  try {
    const { job } = await api<{ job: JobView }>(`/simulation/jobs/${jobId}`);
    if (token !== runToken) return;
    applyJob(job);
    if (job.status === 'succeeded') {
      await loadResult(job.id, token, false, false);
      return;
    }
    if (job.status === 'queued' || job.status === 'running') {
      pollTimer = setTimeout(() => void poll(jobId, token, attempt + 1), Math.min(1000, 250 + attempt * 75));
      return;
    }
    useEditor.setState({ bottomTab: 'problems' });
  } catch (err) {
    if (token !== runToken) return;
    editor.setSim({ phase: 'failed', error: { code: err instanceof ClientApiError ? err.code : 'NETWORK', message: (err as Error).message } });
    useEditor.setState({ bottomTab: 'problems' });
  }
}

type SimErrorMessages = I18n['t']['sim']['errors'];
type KnownMessage = Exclude<keyof SimErrorMessages, 'codes'>;

/** Fixed messages of the simulation service and API that have their own translation. */
const KNOWN_MESSAGES: Record<string, KnownMessage> = {
  'CPU time limit exceeded': 'cpuLimit',
  'Result is too large to store; reduce the time range or increase the step': 'resultTooLarge',
  'ngspice is not available on the simulation server': 'engineMissing',
  'ngspice could not be started': 'engineStart',
  'ngspice did not produce a valid result': 'noValidResult',
  'Internal error while running the simulation': 'internal',
  'The simulation service no longer has this job (it may have restarted)': 'jobLost',
  'Failed to submit the job': 'submitFailed',
  'Simulation service shut down': 'serviceShutDown',
  'Cancelled before it started': 'cancelledBeforeStart',
  'Job was cancelled': 'jobCancelled',
};

/** Messages with a value in them: pattern → message key and the name of the captured value. */
const PATTERNS: [RegExp, KnownMessage, string?][] = [
  [/\(ngspice reports: check node ([^)]+)\)/, 'singularNodes', 'nodes'],
  [/^Simulation exceeded the (\S+) s time limit$/, 'timeLimit', 'seconds'],
  [/^Simulation output exceeds the (\d+) byte limit$/, 'outputLimit', 'bytes'],
  [/^ngspice was terminated by signal (\d+)$/, 'engineSignal', 'signal'],
  [/^Simulation service is not configured/, 'serviceNotConfigured'],
  [/^Simulation service is unreachable/, 'serviceUnreachable'],
];

/**
 * An analog simulation error (service, API or network) in the interface
 * language. English shows the service's own message; the other languages
 * translate it by code (raw ngspice output stays in `detail`).
 */
export function simErrorText(i: I18n, err: { code: string; message: string }): string {
  if (i.locale === 'en') return err.message;
  const t = i.t.sim.errors;
  for (const [re, key, param] of PATTERNS) {
    const m = re.exec(err.message);
    if (!m) continue;
    const value = param === 'bytes' ? i.n(Number(m[1])) : m[1];
    return param && value !== undefined ? i.f(t[key], { [param]: value }) : t[key];
  }
  const known = KNOWN_MESSAGES[err.message];
  if (known) return t[known];
  return (t.codes as Record<string, string | undefined>)[err.code] ?? (i.t.errors as Record<string, string | undefined>)[err.code] ?? err.message;
}

/** Local preflight (instant feedback) mirrors the server's own validation. */
export function preflight() {
  const { doc } = useEditor.getState();
  return buildCircuitIR(doc, derived(doc).connectivity, library);
}

export async function runSimulation() {
  const state = useEditor.getState();
  if (state.sim.phase === 'submitting' || state.sim.phase === 'queued' || state.sim.phase === 'running') return;
  stopPolling();
  const token = ++runToken;
  const build = preflight();
  if (!build.ir) {
    editor.setSim({ ...initialSim(), phase: 'failed', diagnostics: build.diagnostics, error: { code: 'CIRCUIT_INVALID', message: 'Fix the problems below before simulating' } });
    useEditor.setState({ bottomTab: 'problems' });
    return;
  }
  editor.setSim({ ...initialSim(), phase: 'submitting', analysis: build.ir.analysis.type, netlist: renderSpice(build.ir), diagnostics: build.diagnostics, startedAt: Date.now() });
  try {
    const { job } = await api<{ job: JobView }>('/simulation/jobs', {
      body: { projectId: state.projectId, document: state.doc, ...(state.save.status === 'saved' ? { documentRevision: state.revision } : {}) },
    });
    if (token !== runToken) return;
    applyJob(job);
    if (job.status === 'queued' || job.status === 'running') void poll(job.id, token);
    else if (job.status === 'succeeded') await loadResult(job.id, token, false, false);
    else useEditor.setState({ bottomTab: 'problems' });
  } catch (err) {
    if (token !== runToken) return;
    const diagnostics = err instanceof ClientApiError && err.code === 'CIRCUIT_INVALID' && Array.isArray(err.details) ? (err.details as Diagnostic[]) : [];
    editor.setSim({ phase: 'failed', diagnostics, error: { code: err instanceof ClientApiError ? err.code : 'NETWORK', message: (err as Error).message } });
    useEditor.setState({ bottomTab: 'problems' });
  }
}

export async function cancelSimulation() {
  const { sim } = useEditor.getState();
  if (!sim.jobId || !(sim.phase === 'queued' || sim.phase === 'running')) return;
  try {
    const { job } = await api<{ job: JobView }>(`/simulation/jobs/${sim.jobId}/cancel`, { method: 'POST', body: {} });
    stopPolling();
    runToken++;
    applyJob(job);
  } catch (err) {
    editor.setSim({ error: { code: 'CANCEL_FAILED', message: (err as Error).message } });
  }
}

export function resetSimulation() {
  stopPolling();
  runToken++;
  editor.setSim(initialSim());
}

/** On open, show the latest stored result (marked stale if the document changed since). */
export async function restoreLastResult(projectId: string, revision: number) {
  const token = ++runToken;
  try {
    const { jobs } = await api<{ jobs: JobView[] }>(`/simulation/jobs?projectId=${projectId}&status=succeeded&limit=1`);
    const job = jobs[0];
    if (!job || token !== runToken) return;
    await loadResult(job.id, token, true, job.documentRevision !== revision);
  } catch {
    /* no stored result — nothing to show */
  }
}
