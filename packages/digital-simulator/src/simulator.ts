import {
  asInput,
  evaluateGate,
  HIGH,
  HIGHZ,
  LOW,
  not,
  STRENGTH_STRONG,
  STRENGTH_WEAK,
  UNKNOWN,
  type Logic,
} from './logic';
import { MAX_DIGITAL_DEVICES, MAX_DIGITAL_NETS, type DigitalCircuitSpec, type DigitalDeviceSpec, type PinDrive } from './spec';

/**
 * Deterministic event-driven digital simulator.
 *
 * - Every device output is a *driver slot* with a strength; a net's value is
 *   the resolution of its driver slots (see `resolve` in logic.ts).
 * - Events live in a binary heap ordered by (time, sequence), so the same
 *   circuit and inputs always produce the same event order.
 * - Output changes use inertial delay: scheduling a new value cancels a
 *   pending one, so pulses shorter than the delay never appear.
 * - Zero-delay changes are processed as delta cycles at the same time; too
 *   many deltas at one time is reported as an oscillation.
 */

export interface SimulatorOptions {
  /** Maximum events processed per `runUntil` call. */
  maxEventsPerRun?: number;
  maxDeltaCycles?: number;
  /** Record value changes of every net (for timing diagrams). */
  recordHistory?: boolean;
  /** Maximum recorded changes per net; older history is kept, newer is dropped. */
  historyLimit?: number;
}

export type SimulatorErrorCode = 'OSCILLATION' | 'EVENT_LIMIT';

export interface SimulatorError {
  code: SimulatorErrorCode;
  /** English text. */
  message: string;
  /** Values the message interpolates (`limit`, `time`), for translated messages. */
  params?: Record<string, string | number>;
  timePs: number;
}

export interface RunResult {
  timePs: number;
  events: number;
  /** True when no events are pending (nothing will change without new input). */
  quiescent: boolean;
  error: SimulatorError | null;
}

export interface NetHistory {
  times: number[];
  values: Logic[];
  truncated: boolean;
}

const EVENT_DRIVE = 0;
const EVENT_WAKE = 1;

interface Event {
  time: number;
  seq: number;
  kind: typeof EVENT_DRIVE | typeof EVENT_WAKE;
  target: number;
  value: Logic;
  version: number;
}

class EventHeap {
  private readonly items: Event[] = [];

  get size(): number {
    return this.items.length;
  }

  peek(): Event | undefined {
    return this.items[0];
  }

  private less(a: Event, b: Event): boolean {
    return a.time < b.time || (a.time === b.time && a.seq < b.seq);
  }

  push(e: Event): void {
    const a = this.items;
    a.push(e);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i]!, a[p]!)) break;
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }

  pop(): Event | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l]!, a[m]!)) m = l;
        if (r < a.length && this.less(a[r]!, a[m]!)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}

/** What a device model can do. */
interface Context {
  read(net: number): Logic;
  drive(slot: number, value: Logic, delayPs: number): void;
  wakeAfter(device: number, delayPs: number): void;
}

interface Device {
  readonly spec: DigitalDeviceSpec;
  readonly inputs: number[];
  init(ctx: Context): void;
  evaluate(ctx: Context): void;
  wake?(ctx: Context): void;
}

/**
 * Clock inputs start "unseen": the first value a clock net settles to at
 * power-up is not an edge. Edges are only detected between known samples.
 */
type ClockSample = Logic | null;

function bitsToLogic(value: number | null, bit: number): Logic {
  return value === null ? UNKNOWN : (((value >> bit) & 1) as Logic);
}

export class DigitalSimulator {
  readonly spec: DigitalCircuitSpec;
  private readonly opts: Required<SimulatorOptions>;
  private readonly heap = new EventHeap();
  private seq = 0;
  private now = 0;
  private started = false;
  private haltedWith: SimulatorError | null = null;

  // Nets
  private readonly netValue: Uint8Array;
  private readonly netDrivers: number[][];
  private readonly netFanout: number[][];
  private readonly history: NetHistory[];
  /** Nets inside parts (1): simulated, but no history is kept. */
  private readonly internalNet: Uint8Array;

  // Driver slots
  private readonly slotNet: number[] = [];
  private readonly slotStrength: number[] = [];
  private readonly slotValue: Logic[] = [];
  private readonly slotVersion: number[] = [];
  private readonly slotPending: (Logic | -1)[] = [];

  private readonly devices: Device[] = [];
  private readonly deviceIndexByName = new Map<string, number>();
  private readonly inputSlots = new Map<number, number>();
  private readonly inputValues = new Map<number, Logic>();
  /** External devices: per pin, a strong and a weak driver slot. */
  private readonly externalSlots = new Map<number, { strong: number[]; weak: number[] }>();

  constructor(spec: DigitalCircuitSpec, options: SimulatorOptions = {}) {
    validateSpec(spec);
    this.spec = spec;
    this.opts = {
      maxEventsPerRun: options.maxEventsPerRun ?? 2_000_000,
      maxDeltaCycles: options.maxDeltaCycles ?? 1000,
      recordHistory: options.recordHistory ?? true,
      historyLimit: options.historyLimit ?? 100_000,
    };
    const n = spec.nets.length;
    this.netValue = new Uint8Array(n).fill(HIGHZ);
    this.netDrivers = Array.from({ length: n }, () => []);
    this.netFanout = Array.from({ length: n }, () => []);
    this.history = Array.from({ length: n }, () => ({ times: [0], values: [HIGHZ as Logic], truncated: false }));
    this.internalNet = Uint8Array.from(spec.nets, (net) => (net.internal ? 1 : 0));
    spec.devices.forEach((d, i) => {
      this.deviceIndexByName.set(d.name, i);
      this.devices.push(this.createDevice(d, i));
    });
    this.devices.forEach((d, i) => {
      for (const net of new Set(d.inputs)) this.netFanout[net]!.push(i);
    });
  }

  private addSlot(net: number, strength: number): number {
    const slot = this.slotNet.length;
    this.slotNet.push(net);
    this.slotStrength.push(strength);
    this.slotValue.push(HIGHZ);
    this.slotVersion.push(0);
    this.slotPending.push(-1);
    this.netDrivers[net]!.push(slot);
    return slot;
  }

  private createDevice(spec: DigitalDeviceSpec, index: number): Device {
    const S = STRENGTH_STRONG;
    switch (spec.kind) {
      case 'gate': {
        const out = this.addSlot(spec.output, S);
        return {
          spec,
          inputs: spec.inputs,
          init: (ctx) => ctx.drive(out, evaluateGate(spec.fn, spec.inputs.map((n) => ctx.read(n))), spec.delayPs),
          evaluate: (ctx) => ctx.drive(out, evaluateGate(spec.fn, spec.inputs.map((n) => ctx.read(n))), spec.delayPs),
        };
      }
      case 'tristate': {
        const out = this.addSlot(spec.output, S);
        const compute = (ctx: Context): Logic => {
          let en = ctx.read(spec.enable);
          if (spec.enableActiveLow) en = not(en);
          if (en === HIGH) return ctx.read(spec.input);
          if (en === LOW) return HIGHZ;
          return UNKNOWN;
        };
        return {
          spec,
          inputs: [spec.input, spec.enable],
          init: (ctx) => ctx.drive(out, compute(ctx), spec.delayPs),
          evaluate: (ctx) => ctx.drive(out, compute(ctx), spec.delayPs),
        };
      }
      case 'dff':
      case 'jkff': {
        const q = this.addSlot(spec.q, S);
        const qn = this.addSlot(spec.qn, S);
        let state: Logic = spec.initial;
        let lastClk: ClockSample = null;
        const next = (ctx: Context): Logic => {
          if (spec.kind === 'dff') return ctx.read(spec.d);
          const j = ctx.read(spec.j);
          const k = ctx.read(spec.k);
          if (j === LOW && k === LOW) return state;
          if (j === LOW && k === HIGH) return LOW;
          if (j === HIGH && k === LOW) return HIGH;
          if (j === HIGH && k === HIGH) return not(state);
          return UNKNOWN;
        };
        const drive = (ctx: Context, qv: Logic, qnv: Logic, delay: number) => {
          ctx.drive(q, qv, delay);
          ctx.drive(qn, qnv, delay);
        };
        const evaluate = (ctx: Context) => {
          const clk = ctx.read(spec.clk);
          const pre = spec.preN === null ? HIGH : ctx.read(spec.preN);
          const clr = spec.clrN === null ? HIGH : ctx.read(spec.clrN);
          if (pre === LOW && clr === LOW) {
            // Both asynchronous inputs asserted: both outputs high (as in '74 parts).
            lastClk = clk;
            drive(ctx, HIGH, HIGH, spec.delayPs);
            return;
          }
          if (clr === LOW) state = LOW;
          else if (pre === LOW) state = HIGH;
          else {
            // An unknown async input only matters if it could change the state.
            if (clr === UNKNOWN && state !== LOW) state = UNKNOWN;
            if (pre === UNKNOWN && state !== HIGH) state = UNKNOWN;
            if (pre === HIGH && clr === HIGH && lastClk !== null) {
              if (lastClk === LOW && clk === HIGH) state = next(ctx);
              else if ((lastClk === LOW && clk === UNKNOWN) || (lastClk === UNKNOWN && clk === HIGH)) {
                // Possible edge: the outcome is only known if it can't change the state.
                if (next(ctx) !== state) state = UNKNOWN;
              }
            }
          }
          lastClk = clk;
          drive(ctx, state, not(state), spec.delayPs);
        };
        const inputs = spec.kind === 'dff' ? [spec.d, spec.clk] : [spec.j, spec.k, spec.clk];
        if (spec.preN !== null) inputs.push(spec.preN);
        if (spec.clrN !== null) inputs.push(spec.clrN);
        // Power-up: the initial state is present at t = 0, before any input is driven.
        return { spec, inputs, init: (ctx) => drive(ctx, state, not(state), 0), evaluate };
      }
      case 'latch': {
        const q = this.addSlot(spec.q, S);
        const qn = spec.qn === null ? -1 : this.addSlot(spec.qn, S);
        let state: Logic = spec.initial;
        const drive = (ctx: Context, delay: number) => {
          ctx.drive(q, state, delay);
          if (qn >= 0) ctx.drive(qn, not(state), delay);
        };
        const evaluate = (ctx: Context) => {
          let en = ctx.read(spec.en);
          if (spec.enActiveLow) en = not(en);
          const d = ctx.read(spec.d);
          if (en === HIGH) state = d;
          // An unknown enable may or may not pass D: only a D equal to the held value is certain.
          else if (en !== LOW && d !== state) state = UNKNOWN;
          drive(ctx, spec.delayPs);
        };
        return { spec, inputs: [spec.d, spec.en], init: (ctx) => drive(ctx, 0), evaluate };
      }
      case 'counter': {
        const qSlots = spec.q.map((net) => this.addSlot(net, S));
        const tcSlot = spec.tc === null ? -1 : this.addSlot(spec.tc, S);
        const modulo = 2 ** spec.q.length;
        let value: number | null = spec.initial;
        let lastClk: ClockSample = null;
        const drive = (ctx: Context, delay: number) => {
          qSlots.forEach((slot, bit) => ctx.drive(slot, bitsToLogic(value, bit), delay));
          // Terminal count reflects the count only (as on a 74HC161 with CET tied high).
          if (tcSlot >= 0) ctx.drive(tcSlot, value === null ? UNKNOWN : value === modulo - 1 ? HIGH : LOW, delay);
        };
        const evaluate = (ctx: Context) => {
          const clk = ctx.read(spec.clk);
          const en = spec.en === null ? HIGH : ctx.read(spec.en);
          const clr = spec.clrN === null ? HIGH : ctx.read(spec.clrN);
          if (clr === LOW) value = 0;
          else if (clr === UNKNOWN) {
            if (value !== 0) value = null;
          } else if (lastClk !== null) {
            const rising = lastClk === LOW && clk === HIGH;
            const maybe = (lastClk === LOW && clk === UNKNOWN) || (lastClk === UNKNOWN && clk === HIGH);
            if (rising || maybe) {
              if (en === HIGH) value = rising && value !== null ? (value + 1) % modulo : null;
              else if (en === UNKNOWN) value = null;
            }
          }
          lastClk = clk;
          drive(ctx, spec.delayPs);
        };
        const inputs = [spec.clk];
        if (spec.en !== null) inputs.push(spec.en);
        if (spec.clrN !== null) inputs.push(spec.clrN);
        return { spec, inputs, init: (ctx) => drive(ctx, 0), evaluate };
      }
      case 'clock': {
        const out = this.addSlot(spec.output, S);
        let level: Logic = LOW;
        return {
          spec,
          inputs: [],
          init: (ctx) => {
            ctx.drive(out, LOW, 0);
            ctx.wakeAfter(index, spec.delayPs);
          },
          evaluate: () => undefined,
          wake: (ctx) => {
            level = level === LOW ? HIGH : LOW;
            ctx.drive(out, level, 0);
            ctx.wakeAfter(index, level === HIGH ? spec.highPs : spec.lowPs);
          },
        };
      }
      case 'constant': {
        const out = this.addSlot(spec.output, spec.strength === 'weak' ? STRENGTH_WEAK : S);
        return { spec, inputs: [], init: (ctx) => ctx.drive(out, spec.value, 0), evaluate: () => undefined };
      }
      case 'input': {
        const out = this.addSlot(spec.output, S);
        this.inputSlots.set(index, out);
        this.inputValues.set(index, spec.value);
        return { spec, inputs: [], init: (ctx) => ctx.drive(out, this.inputValues.get(index)!, 0), evaluate: () => undefined };
      }
      case 'external': {
        this.externalSlots.set(index, { strong: spec.pins.map((net) => this.addSlot(net, S)), weak: spec.pins.map((net) => this.addSlot(net, STRENGTH_WEAK)) });
        // Driven only through driveExternal(); slots start undriven (Z).
        return { spec, inputs: [], init: () => undefined, evaluate: () => undefined };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Public API

  get timePs(): number {
    return this.now;
  }

  get error(): SimulatorError | null {
    return this.haltedWith;
  }

  value(net: number): Logic {
    return this.netValue[net] as Logic;
  }

  valueOf(netName: string): Logic {
    const i = this.spec.nets.findIndex((n) => n.name === netName);
    if (i < 0) throw new Error(`Unknown net ${netName}`);
    return this.value(i);
  }

  snapshot(): Uint8Array {
    return this.netValue.slice();
  }

  netHistory(net: number): NetHistory {
    return this.history[net]!;
  }

  /** Changes the value of an interactive input device, effective at the current time. */
  setInput(deviceName: string, value: Logic): void {
    const index = this.deviceIndexByName.get(deviceName);
    const slot = index === undefined ? undefined : this.inputSlots.get(index);
    if (slot === undefined) throw new Error(`${deviceName} is not an interactive input`);
    this.inputValues.set(index!, value);
    if (this.started) this.schedule(slot, value, this.now);
  }

  /**
   * Sets how an external device drives one of its pins from `atPs` on
   * (default: now; never earlier than now). Changes are applied exactly as
   * given, in time order — no inertial filtering, since the outside model
   * already decided the pin's timing.
   */
  driveExternal(deviceName: string, pin: number, drive: PinDrive, atPs = this.now): void {
    const index = this.deviceIndexByName.get(deviceName);
    const slots = index === undefined ? undefined : this.externalSlots.get(index);
    if (!slots) throw new Error(`${deviceName} is not an external device`);
    const strong = slots.strong[pin];
    const weak = slots.weak[pin];
    if (strong === undefined || weak === undefined) throw new Error(`${deviceName} has no pin ${pin}`);
    const time = Math.max(this.now, Math.round(atPs));
    this.transport(strong, drive === 'low' ? LOW : drive === 'high' ? HIGH : HIGHZ, time);
    this.transport(weak, drive === 'pullup' ? HIGH : HIGHZ, time);
  }

  /** Advances simulated time to `endPs`, processing every event up to and including it. */
  runUntil(endPs: number): RunResult {
    if (this.haltedWith) return this.result(0);
    if (!this.started) this.start();
    let events = 0;
    const ctx = this.context();
    while (this.heap.size > 0 && this.heap.peek()!.time <= endPs) {
      const t = this.heap.peek()!.time;
      this.now = t;
      let deltas = 0;
      while (this.heap.size > 0 && this.heap.peek()!.time === t) {
        if (++deltas > this.opts.maxDeltaCycles) {
          return this.halt('OSCILLATION', `Combinational loop does not settle: more than ${this.opts.maxDeltaCycles} zero-delay updates at t = ${formatPs(t)}`, events, { limit: this.opts.maxDeltaCycles, time: formatPs(t) });
        }
        // One delta: apply events scheduled before it started, then evaluate.
        const boundary = this.seq;
        const dirtyNets: number[] = [];
        const dirtyMark = new Set<number>();
        const wakes: number[] = [];
        while (this.heap.size > 0 && this.heap.peek()!.time === t && this.heap.peek()!.seq < boundary) {
          const e = this.heap.pop()!;
          if (++events > this.opts.maxEventsPerRun) {
            return this.halt('EVENT_LIMIT', `Event budget of ${this.opts.maxEventsPerRun} exceeded at t = ${formatPs(t)} (runaway oscillation or a very fast clock)`, events, {
              limit: this.opts.maxEventsPerRun,
              time: formatPs(t),
            });
          }
          if (e.kind === EVENT_WAKE) {
            wakes.push(e.target);
            continue;
          }
          if (e.version !== this.slotVersion[e.target]) continue; // cancelled (inertial delay)
          this.slotValue[e.target] = e.value;
          this.slotPending[e.target] = -1;
          const net = this.slotNet[e.target]!;
          if (!dirtyMark.has(net)) {
            dirtyMark.add(net);
            dirtyNets.push(net);
          }
        }
        for (const d of wakes.sort((a, b) => a - b)) this.devices[d]!.wake?.(ctx);
        const toEvaluate = new Set<number>();
        for (const net of dirtyNets.sort((a, b) => a - b)) {
          const v = this.resolveNet(net);
          if (v === this.netValue[net]) continue;
          this.netValue[net] = v;
          this.record(net, t, v);
          for (const d of this.netFanout[net]!) toEvaluate.add(d);
        }
        for (const d of [...toEvaluate].sort((a, b) => a - b)) this.devices[d]!.evaluate(ctx);
      }
    }
    this.now = Math.max(this.now, endPs);
    return this.result(events);
  }

  /**
   * Drops recorded history before `beforePs` (live mode keeps a rolling
   * window). Each net keeps its value at `beforePs` as the first sample.
   */
  trimHistory(beforePs: number): void {
    for (const h of this.history) {
      let i = 0;
      while (i + 1 < h.times.length && h.times[i + 1]! <= beforePs) i++;
      if (i === 0 && h.times[0]! >= beforePs) continue;
      h.times.splice(0, i);
      h.values.splice(0, i);
      h.times[0] = Math.max(h.times[0]!, beforePs);
      h.truncated = false;
    }
  }

  nextEventTime(): number | null {
    return this.heap.peek()?.time ?? null;
  }

  // -------------------------------------------------------------------------

  private start(): void {
    this.started = true;
    const ctx = this.context();
    this.devices.forEach((d) => d.init(ctx));
  }

  private context(): Context {
    return {
      read: (net) => asInput(this.netValue[net] as Logic),
      drive: (slot, value, delayPs) => this.schedule(slot, value, this.now + delayPs),
      wakeAfter: (device, delayPs) => this.heap.push({ time: this.now + delayPs, seq: this.seq++, kind: EVENT_WAKE, target: device, value: LOW, version: 0 }),
    };
  }

  /** Transport scheduling: the change happens at `time` regardless of other pending changes. */
  private transport(slot: number, value: Logic, time: number): void {
    this.heap.push({ time, seq: this.seq++, kind: EVENT_DRIVE, target: slot, value, version: this.slotVersion[slot]! });
  }

  /** Inertial scheduling of a driver change. */
  private schedule(slot: number, value: Logic, time: number): void {
    if (this.slotPending[slot] === value) return; // already heading there
    this.slotVersion[slot]!++;
    this.slotPending[slot] = -1;
    if (value === this.slotValue[slot]) return; // change cancelled: pulse swallowed
    this.slotPending[slot] = value;
    this.heap.push({ time, seq: this.seq++, kind: EVENT_DRIVE, target: slot, value, version: this.slotVersion[slot]! });
  }

  private resolveNet(net: number): Logic {
    let strong: number = -1;
    let weak: number = -1;
    for (const slot of this.netDrivers[net]!) {
      const v = this.slotValue[slot]!;
      if (v === HIGHZ) continue;
      const s = this.slotStrength[slot]!;
      if (s === STRENGTH_STRONG) strong = strong === -1 || strong === v ? v : UNKNOWN;
      else if (s === STRENGTH_WEAK) weak = weak === -1 || weak === v ? v : UNKNOWN;
    }
    if (strong !== -1) return strong as Logic;
    if (weak !== -1) return weak as Logic;
    return HIGHZ;
  }

  private record(net: number, t: number, v: Logic): void {
    if (!this.opts.recordHistory || this.internalNet[net]) return;
    const h = this.history[net]!;
    if (h.truncated) return;
    if (h.times[h.times.length - 1] === t) {
      // Several changes in delta cycles at one time: keep the settled value.
      h.values[h.values.length - 1] = v;
      return;
    }
    if (h.times.length >= this.opts.historyLimit) {
      h.truncated = true;
      return;
    }
    h.times.push(t);
    h.values.push(v);
  }

  private halt(code: SimulatorErrorCode, message: string, events: number, params: Record<string, string | number>): RunResult {
    this.haltedWith = { code, message, params, timePs: this.now };
    return this.result(events);
  }

  private result(events: number): RunResult {
    return { timePs: this.now, events, quiescent: this.heap.size === 0, error: this.haltedWith };
  }
}

export function formatPs(ps: number): string {
  const units: [number, string][] = [
    [1e12, 's'],
    [1e9, 'ms'],
    [1e6, 'µs'],
    [1e3, 'ns'],
    [1, 'ps'],
  ];
  for (const [scale, unit] of units) if (Math.abs(ps) >= scale) return `${Number((ps / scale).toPrecision(6))} ${unit}`;
  return '0 s';
}

function validateSpec(spec: DigitalCircuitSpec): void {
  if (spec.nets.length > MAX_DIGITAL_NETS) throw new Error(`Too many digital nets (${spec.nets.length} > ${MAX_DIGITAL_NETS})`);
  if (spec.devices.length > MAX_DIGITAL_DEVICES) throw new Error(`Too many digital devices (${spec.devices.length} > ${MAX_DIGITAL_DEVICES})`);
  const n = spec.nets.length;
  const net = (v: number | null, what: string, device: string) => {
    if (v === null) return;
    if (!Number.isInteger(v) || v < 0 || v >= n) throw new Error(`${device}: ${what} refers to unknown net ${v}`);
  };
  const time = (v: number, what: string, device: string, positive = false) => {
    if (!Number.isInteger(v) || v < 0 || (positive && v === 0)) throw new Error(`${device}: ${what} must be a ${positive ? 'positive' : 'non-negative'} whole number of picoseconds`);
  };
  const names = new Set<string>();
  for (const d of spec.devices) {
    if (names.has(d.name)) throw new Error(`Duplicate digital device name ${d.name}`);
    names.add(d.name);
    switch (d.kind) {
      case 'gate':
        d.inputs.forEach((i) => net(i, 'input', d.name));
        net(d.output, 'output', d.name);
        time(d.delayPs, 'delay', d.name);
        if ((d.fn === 'not' || d.fn === 'buf') !== (d.inputs.length === 1)) throw new Error(`${d.name}: ${d.fn} has the wrong number of inputs`);
        if (d.inputs.length === 0) throw new Error(`${d.name}: a gate needs inputs`);
        break;
      case 'tristate':
        [d.input, d.enable, d.output].forEach((v) => net(v, 'pin', d.name));
        time(d.delayPs, 'delay', d.name);
        break;
      case 'dff':
      case 'jkff':
        (d.kind === 'dff' ? [d.d, d.clk, d.q, d.qn] : [d.j, d.k, d.clk, d.q, d.qn]).forEach((v) => net(v, 'pin', d.name));
        net(d.preN, 'preset', d.name);
        net(d.clrN, 'clear', d.name);
        time(d.delayPs, 'delay', d.name);
        break;
      case 'latch':
        [d.d, d.en, d.q].forEach((v) => net(v, 'pin', d.name));
        net(d.qn, 'pin', d.name);
        time(d.delayPs, 'delay', d.name);
        break;
      case 'counter':
        [d.clk, ...d.q].forEach((v) => net(v, 'pin', d.name));
        [d.en, d.clrN, d.tc].forEach((v) => net(v, 'pin', d.name));
        time(d.delayPs, 'delay', d.name);
        if (d.q.length < 1 || d.q.length > 16) throw new Error(`${d.name}: counters have 1–16 bits`);
        if (d.initial !== null && (!Number.isInteger(d.initial) || d.initial < 0 || d.initial >= 2 ** d.q.length)) throw new Error(`${d.name}: invalid initial count`);
        break;
      case 'clock':
        net(d.output, 'output', d.name);
        time(d.highPs, 'high time', d.name, true);
        time(d.lowPs, 'low time', d.name, true);
        time(d.delayPs, 'start delay', d.name);
        break;
      case 'constant':
      case 'input':
        net(d.output, 'output', d.name);
        break;
      case 'external':
        if (d.pins.length < 1 || d.pins.length > 64) throw new Error(`${d.name}: external devices have 1–64 pins`);
        d.pins.forEach((v) => net(v, 'pin', d.name));
        break;
    }
  }
}

