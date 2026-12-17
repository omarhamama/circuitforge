'use client';
import { parseEngineering } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { HIGH, LOW, parseLogic, type Logic } from '@circuitforge/digital-simulator';
import { buildDigitalCircuit, updateComponent, type DigitalBuild } from '@circuitforge/schematic-engine';
import { i18n } from '@/i18n/client';
import { appendSerial, FirmwareNotReady, firmwareImages } from '../firmware/commands';
import { updateLiveAnalog } from './live-analog';
import type { FromWorker, McuReport, MessageParams, ToWorker } from './digital/protocol';
import { derived, editor, useEditor } from './store';

/**
 * Logic simulation in the browser. The worker owns the simulator; this module
 * builds the circuit from the document, sends it, and mirrors results into
 * the editor store. Nothing here computes logic values itself.
 */

const MAX_STOP_PS = 3600e12; // one hour of simulated time
/** Must match the worker's cap: with firmware every instruction is executed. */
const MAX_MCU_STOP_PS = 60e12;
const LIVE_WINDOW_REAL_SECONDS = 20;

let worker: Worker | null = null;
let runId = 0;

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./digital/logic.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<FromWorker>) => onMessage(e.data);
    worker.onerror = (e) => {
      const i = i18n();
      editor.setLogic({ phase: 'failed', error: i.f(i.t.sim.logicErrors.crashed, { message: e.message }) });
    };
  }
  return worker;
}

const send = (m: ToWorker) => getWorker().postMessage(m);

/**
 * A message from the logic simulator (worker) in the interface language. The
 * worker sends English text plus a code and its values; English keeps the
 * simulator's own text, and anything without a translation stays as sent.
 */
function workerText(e: { code?: string; message: string; params?: MessageParams }): string {
  const i = i18n();
  const template = e.code ? (i.t.sim.logicErrors.worker as Record<string, string | undefined>)[e.code] : undefined;
  if (i.locale === 'en' || !template) return e.message;
  const params = { ...e.params };
  if (typeof params.limit === 'number') params.limit = i.n(params.limit);
  const out = i.f(template, params);
  return /\{\w+\}/.test(out) ? e.message : out;
}

/** An engineering-value parse error ("10x" is not a number) in the interface language. */
function valueProblem(error: string): string {
  const i = i18n();
  if (i.locale === 'en') return error;
  const v = i.t.sim.values;
  let m: RegExpExecArray | null;
  if (error === 'Value is empty') return v.empty;
  if (error === 'Value is too long') return v.tooLong;
  if ((m = /^Unknown prefix "(.*)"$/.exec(error))) return i.f(v.unknownPrefix, { prefix: m[1]! });
  if ((m = /^"(.*)" is not a number$/.exec(error))) return i.f(v.notANumber, { input: m[1]! });
  if ((m = /^Unexpected "(.*)" in "(.*)" \(unit: (.*)\)$/.exec(error))) return i.f(v.unexpectedWithUnit, { rest: m[1]!, input: m[2]!, unit: m[3]! });
  if ((m = /^Unexpected "(.*)" in "(.*)"$/.exec(error))) return i.f(v.unexpected, { rest: m[1]!, input: m[2]! });
  if ((m = /^"(.*)" is out of range$/.exec(error))) return i.f(v.outOfRange, { input: m[1]! });
  return error;
}

function mirrorMcus(reports: McuReport[]) {
  for (const r of reports) {
    if (r.serial.length > 0 || r.serialDropped > 0) {
      const i = i18n();
      const lost = r.serialDropped > 0 ? `\n${i.p(i.t.sim.logicErrors.serialDropped, r.serialDropped)}\n` : '';
      appendSerial(r.device, lost + r.serial.map((c) => c.text).join(''));
    }
  }
}

function onMessage(m: FromWorker) {
  if (m.id !== runId) return;
  const state = useEditor.getState().logic;
  if (m.type !== 'error') mirrorMcus(m.mcus);
  switch (m.type) {
    case 'run-result':
      editor.setLogic({
        mcus: m.mcus,
        phase: m.error ? 'failed' : 'done',
        traces: m.traces,
        values: m.values,
        endPs: m.timePs,
        timePs: m.timePs,
        cursorPs: null,
        error: m.error ? workerText(m.error) : null,
      });
      if (!m.error) useEditor.setState({ bottomTab: 'logic' });
      break;
    case 'live':
      if (state.phase !== 'live') return;
      if (state.build && !state.stale) updateLiveAnalog(state.build, m.values);
      editor.setLogic({
        mcus: m.mcus,
        paused: m.paused,
        realtime: m.realtime,
        traces: m.traces,
        values: m.values,
        timePs: m.timePs,
        endPs: m.timePs,
        ...(m.error ? { phase: 'failed' as const, error: workerText(m.error) } : {}),
      });
      break;
    case 'error':
      editor.setLogic({ phase: 'failed', error: workerText(m) });
      break;
  }
}

function prepare(): DigitalBuild | null {
  const { doc } = useEditor.getState();
  const build = buildDigitalCircuit(doc, derived(doc).connectivity, library);
  const t = i18n().t.sim.logicErrors;
  if (!build.hasDigitalParts) {
    editor.setLogic({ phase: 'failed', build: null, error: t.noDigitalParts, diagnostics: [] });
    useEditor.setState({ bottomTab: 'problems' });
    return null;
  }
  if (!build.spec) {
    editor.setLogic({ phase: 'failed', build, error: t.fixProblems, diagnostics: build.diagnostics });
    useEditor.setState({ bottomTab: 'problems' });
    return null;
  }
  return build;
}

/** `label` names the setting in the message ("Logic stop time: must be greater than zero"). */
function readSeconds(raw: string, label: 'stopTime' | 'liveSpeed', unit = 's'): number | null {
  const r = parseEngineering(raw, unit);
  if (!r.ok || r.value <= 0) {
    const i = i18n();
    const t = i.t.sim.logicErrors;
    editor.setLogic({ phase: 'failed', error: i.f(t.invalid, { label: t[label], problem: r.ok ? t.mustBePositive : valueProblem(r.error) }) });
    return null;
  }
  return r.value;
}

/** Firmware for the build's microcontrollers, or null after reporting why it isn't available. */
async function mcuImages(build: DigitalBuild, id: number) {
  if (build.mcus.length === 0) return [];
  try {
    const images = await firmwareImages(build);
    return id === runId ? images : null;
  } catch (err) {
    if (id !== runId) return null;
    if (!(err instanceof FirmwareNotReady)) throw err;
    editor.setLogic({ phase: 'failed', error: err.message });
    return null;
  }
}

export async function runLogic() {
  stopLive();
  const build = prepare();
  if (!build) return;
  const stop = readSeconds(useEditor.getState().doc.simulation.digital.stopTime, 'stopTime');
  if (stop === null) return;
  const endPs = Math.min(MAX_STOP_PS, Math.round(stop * 1e12));
  if (build.mcus.length > 0 && endPs > MAX_MCU_STOP_PS) {
    const i = i18n();
    editor.setLogic({ phase: 'failed', error: i.f(i.t.sim.logicErrors.worker.MCU_BATCH_LIMIT, { seconds: MAX_MCU_STOP_PS / 1e12 }) });
    return;
  }
  const id = ++runId;
  editor.setLogic({ phase: 'running', build, diagnostics: build.diagnostics, error: null, stale: false, traces: null, values: null, cursorPs: null, mcus: null });
  const mcus = await mcuImages(build, id);
  if (!mcus) return;
  send({ type: 'run', id, spec: build.spec!, mcus, endPs });
}

export function liveSpeed(): number | null {
  return readSeconds(useEditor.getState().doc.simulation.digital.liveSpeed || '1', 'liveSpeed', '');
}

export async function startLive(bottomTab: 'logic' | 'serial' = 'logic') {
  const build = prepare();
  if (!build) return;
  const speed = liveSpeed();
  if (speed === null) return;
  const id = ++runId;
  if (build.mcus.length > 0) editor.setLogic({ phase: 'running', build, diagnostics: build.diagnostics, error: null, stale: false, traces: null, values: null, cursorPs: null, mcus: null });
  const mcus = await mcuImages(build, id);
  if (!mcus) return;
  editor.setLogic({ phase: 'live', build, diagnostics: build.diagnostics, error: null, stale: false, traces: null, values: null, cursorPs: null, speed, timePs: 0, mcus: null, paused: false, realtime: null, analog: null });
  send({ type: 'live-start', id, spec: build.spec!, mcus, speed, windowPs: speed * LIVE_WINDOW_REAL_SECONDS * 1e12 });
  useEditor.setState({ bottomTab });
}

/** Freezes (or resumes) simulated time in a live run; firmware state is kept. */
export function pauseLive(paused: boolean) {
  if (useEditor.getState().logic.phase !== 'live') return;
  editor.setLogic({ paused });
  send({ type: 'live-pause', paused });
}

/** Restarts the live run from power-up (fresh CPU reset, fresh logic state). */
export async function resetLive() {
  const tab = useEditor.getState().bottomTab;
  if (useEditor.getState().logic.phase === 'live') send({ type: 'live-stop' });
  await startLive(tab === 'serial' ? 'serial' : 'logic');
}

/** Sends text to a microcontroller's USART receiver during a live run. */
export function sendSerial(device: string, text: string): boolean {
  if (!isLive() || !text) return false;
  send({ type: 'serial-write', device, text });
  return true;
}

export function setLiveSpeed(speed: number) {
  if (useEditor.getState().logic.phase !== 'live') return;
  editor.setLogic({ speed });
  send({ type: 'live-speed', speed, windowPs: speed * LIVE_WINDOW_REAL_SECONDS * 1e12 });
}

export function stopLive() {
  if (useEditor.getState().logic.phase !== 'live') return;
  send({ type: 'live-stop' });
  editor.setLogic({ phase: 'done' });
}

export function resetLogic() {
  if (worker) send({ type: 'live-stop' });
  runId++;
  editor.setLogic({ phase: 'idle', build: null, traces: null, values: null, error: null, diagnostics: [], stale: false, cursorPs: null, mcus: null, paused: false, realtime: null, analog: null });
}

/** Value of every digital net at a time, from the recorded traces. */
export function valuesAt(traces: { times: number[]; values: Logic[] }[], ps: number): Uint8Array {
  const out = new Uint8Array(traces.length);
  traces.forEach((t, i) => {
    let lo = 0;
    let hi = t.times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (t.times[mid]! <= ps) lo = mid;
      else hi = mid - 1;
    }
    out[i] = t.values[lo] ?? 3;
  });
  return out;
}

export function setLogicCursor(ps: number | null) {
  const { logic } = useEditor.getState();
  if (logic.phase !== 'done' || !logic.traces) return;
  editor.setLogic({ cursorPs: ps, values: valuesAt(logic.traces, ps ?? logic.endPs) });
}

/** Logic value of a schematic net in the current logic result, if it has one. */
export function netLogic(netId: string): Logic | null {
  const { logic } = useEditor.getState();
  const index = logic.build?.netIndex[netId];
  if (index === undefined || !logic.values) return null;
  return logic.values[index] as Logic;
}

// ---------------------------------------------------------------------------
// Operating parts during a live run

export function isLive(): boolean {
  const { logic } = useEditor.getState();
  return logic.phase === 'live' && !logic.stale;
}

/** Flips a toggle part (logic switch): saved to the document and sent to the running simulator. */
export function toggleInteractive(componentId: string): boolean {
  const state = useEditor.getState();
  const component = state.doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === componentId);
  const def = component ? library.get(component.type) : undefined;
  if (!component || !def || def.interaction?.kind !== 'toggle') return false;
  const { param, values } = def.interaction;
  const current = component.properties[param] ?? def.parameters.find((p) => p.key === param)?.default ?? values[0];
  const next = current === values[0] ? values[1] : values[0];
  if (!state.readOnly) editor.operate(updateComponent(state.doc, library, componentId, { properties: { [param]: next } }));
  const device = state.logic.build?.interactive[componentId];
  if (isLive() && device) send({ type: 'set-input', device, value: parseLogic(next) });
  return true;
}

/** Momentary parts (push buttons): pressed / released while live. Not saved. */
export function pressInteractive(componentId: string, pressed: boolean): boolean {
  const state = useEditor.getState();
  const component = state.doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === componentId);
  const def = component ? library.get(component.type) : undefined;
  if (!component || !def || def.interaction?.kind !== 'momentary') return false;
  const released = parseLogic(component.properties[def.interaction.param] ?? def.parameters.find((p) => p.key === def.interaction!.param)?.default ?? '0');
  const device = state.logic.build?.interactive[componentId];
  // Pressed is the opposite level; an open (Z) button connects to ground when pressed.
  if (isLive() && device) send({ type: 'set-input', device, value: pressed ? (released === LOW ? HIGH : LOW) : released });
  return true;
}
