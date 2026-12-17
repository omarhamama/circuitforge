import { MixedSimulator, type McuBinding } from '@circuitforge/mcu-emulator';
import { formatPs, type SimulatorError } from '@circuitforge/digital-simulator';
import type { FromWorker, MessageParams, McuReport, ToWorker, TraceChunk, WorkerHalt } from './protocol';

/**
 * Runs the logic simulator — and any microcontrollers, through the AVR
 * emulator in lockstep — off the main thread. Batch runs go to completion;
 * live runs advance simulated time with wall-clock time × speed and stream the
 * state ~30 times per second. When the emulator can't keep up, live time
 * slows down (reported as the achieved real-time ratio) instead of skipping.
 */
// The app compiles with the DOM lib; describe just the worker scope we use.
const scope = self as unknown as { postMessage(message: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

/** Batch runs with firmware execute every instruction; cap them so a long stop time can't wedge the worker. */
const MAX_MCU_BATCH_PS = 60e12;
const TICK_MS = 33;
const TICK_BUDGET_MS = 25;

let sim: MixedSimulator | null = null;
let live = false;
let liveId = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let speed = 1;
let windowPs = 20e12;
let anchorReal = 0;
let anchorSim = 0;
let paused = false;
let last = { real: 0, sim: 0 };

const post = (m: FromWorker) => scope.postMessage(m);

/** An error of the worker itself, with a code the main thread translates. */
class WorkerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly params: MessageParams,
  ) {
    super(message);
  }
}

/** A simulator halt plus the values in its message ("more than 1000 … at t = 2 ms"), for translation. */
function halt(error: SimulatorError | null): WorkerHalt | null {
  if (!error) return null;
  const limit = /\b(\d+)\b/.exec(error.message)?.[1];
  const own = (error as { params?: MessageParams }).params;
  return { ...error, params: { time: formatPs(error.timePs), ...(limit ? { limit: Number(limit) } : {}), ...own } };
}

function traces(s: MixedSimulator): TraceChunk[] {
  // Internal nets of composed ICs come after every schematic net and keep no history: leave them out.
  const nets = s.digital.spec.nets;
  const firstInternal = nets.findIndex((n) => n.internal);
  return nets.slice(0, firstInternal < 0 ? nets.length : firstInternal).map((_, i) => {
    const h = s.digital.netHistory(i);
    return { times: h.times.slice(), values: h.values.slice(), truncated: h.truncated };
  });
}

function reports(s: MixedSimulator): McuReport[] {
  return s.devices.map((device) => {
    const { chunks, dropped } = s.takeSerial(device);
    return { device, serial: chunks, serialDropped: dropped, pins: s.pinDrives(device), cpu: s.cpuState(device), baud: s.baudRate(device) };
  });
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

function startTimer() {
  stopTimer();
  anchorReal = performance.now();
  anchorSim = sim?.timePs ?? 0;
  last = { real: anchorReal, sim: anchorSim };
  tick();
  timer = setInterval(tick, TICK_MS);
}

function publish(s: MixedSimulator, error: SimulatorError | null, realtime: number | null) {
  post({ type: 'live', id: liveId, timePs: s.timePs, error: halt(error), values: s.digital.snapshot(), traces: traces(s), mcus: reports(s), paused, realtime });
}

function tick() {
  if (!sim) return;
  const now = performance.now();
  const target = Math.floor(anchorSim + ((now - anchorReal) / 1000) * speed * 1e12);
  // Advance in slices so a slow emulation stays responsive; fall behind rather than skip.
  const slice = Math.max(1e9, Math.ceil((target - sim.timePs) / 8));
  let result = sim.runUntil(Math.min(target, sim.timePs + slice));
  while (!result.error && sim.timePs < target && performance.now() - now < TICK_BUDGET_MS) result = sim.runUntil(Math.min(target, sim.timePs + slice));
  if (sim.timePs < target) {
    anchorSim = sim.timePs;
    anchorReal = performance.now();
  }
  const end = performance.now();
  // Achieved simulated seconds per real second since the previous tick.
  const realtime = sim.devices.length > 0 && end > last.real ? (sim.timePs - last.sim) / 1e12 / ((end - last.real) / 1000) : null;
  last = { real: end, sim: sim.timePs };
  sim.trimHistory(Math.max(0, sim.timePs - windowPs));
  publish(sim, result.error, realtime);
  if (result.error) {
    stopTimer();
    live = false;
  }
}

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'run': {
        stopTimer();
        live = false;
        const s = new MixedSimulator(msg.spec, msg.mcus);
        if (msg.mcus.length > 0 && msg.endPs > MAX_MCU_BATCH_PS) {
          throw new WorkerError(
            'MCU_BATCH_LIMIT',
            `With firmware running, a logic run is limited to ${MAX_MCU_BATCH_PS / 1e12} s of simulated time (every instruction is executed). Use a shorter stop time, or live mode.`,
            { seconds: MAX_MCU_BATCH_PS / 1e12 },
          );
        }
        const result = s.runUntil(msg.endPs);
        post({ type: 'run-result', id: msg.id, timePs: result.timePs, error: halt(result.error), values: s.digital.snapshot(), traces: traces(s), mcus: reports(s) });
        sim = null;
        break;
      }
      case 'live-start':
        sim = new MixedSimulator(msg.spec, msg.mcus);
        live = true;
        liveId = msg.id;
        speed = msg.speed;
        windowPs = msg.windowPs;
        paused = false;
        startTimer();
        break;
      case 'live-speed':
        if (sim) {
          anchorSim = sim.timePs;
          anchorReal = performance.now();
        }
        speed = msg.speed;
        windowPs = msg.windowPs;
        break;
      case 'live-pause':
        if (!sim || !live || paused === msg.paused) break;
        paused = msg.paused;
        if (paused) {
          stopTimer();
          publish(sim, null, null);
        } else startTimer();
        break;
      case 'live-stop':
        stopTimer();
        live = false;
        break;
      case 'set-input':
        if (sim && live) {
          // Bring the simulator to "now" first so the change lands at the right time.
          if (!paused) tick();
          sim.setInput(msg.device, msg.value);
          if (paused) publish(sim, null, null);
        }
        break;
      case 'serial-write':
        if (sim && live) sim.serialWrite(msg.device, msg.text);
        break;
    }
  } catch (err) {
    stopTimer();
    live = false;
    const coded = err instanceof WorkerError ? { code: err.code, params: err.params } : {};
    post({ type: 'error', id: 'id' in msg ? msg.id : liveId, message: (err as Error).message, ...coded });
  }
};
