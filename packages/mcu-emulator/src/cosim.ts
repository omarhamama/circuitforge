import { DigitalSimulator, HIGH, type DigitalCircuitSpec, type Logic, type PinDrive, type RunResult, type SimulatorOptions } from '@circuitforge/digital-simulator';
import { ATMEGA328P, ATmega328P, type CpuState, type PortName } from './atmega328p';
import { BOARDS, type BoardDefinition } from './boards';
import { parseIntelHex } from './hex';

/**
 * Lockstep co-simulation of microcontrollers and the logic simulator on one
 * clock (integer picoseconds).
 *
 * Time advances in quanta (default 10 µs). For each quantum [t, t + q]:
 *  1. every MCU samples its input pins from the circuit's net values at t;
 *  2. every MCU executes instructions up to t + q; each pin change is handed
 *     to the logic simulator at the exact time of the CPU cycle it happened on;
 *  3. the logic simulator runs to t + q.
 * So MCU outputs are cycle-accurate on the shared timeline, and MCU inputs see
 * the circuit with at most one quantum of latency. Floating (Z) or unknown (X)
 * inputs read as 0. ADC channels read the logic level of the pin's net
 * (0 V or VCC): analog voltages are not connected to the ADC yet.
 */

export interface McuBinding {
  /** Name of the board's `external` device in the digital spec. */
  device: string;
  board: string;
  /** Intel HEX firmware image. */
  hex: string;
}

export interface MixedOptions extends SimulatorOptions {
  quantumPs?: number;
  /** Serial bytes kept per MCU between drains. */
  serialLimit?: number;
}

export interface SerialChunk {
  timePs: number;
  text: string;
}

interface McuRuntime {
  device: string;
  board: BoardDefinition;
  mcu: ATmega328P;
  /** Net index per board pin. */
  nets: number[];
  /** Board pin index by "port:bit". */
  pinByPort: Map<string, number>;
  lastInput: (boolean | null)[];
  psPerCycle: number;
  rx: number[];
  tx: { timePs: number; byte: number }[];
  txDropped: number;
}

export const DEFAULT_QUANTUM_PS = 10_000_000; // 10 µs

export class MixedSimulator {
  readonly digital: DigitalSimulator;
  private readonly runtimes: McuRuntime[] = [];
  private readonly byDevice = new Map<string, McuRuntime>();
  private readonly quantumPs: number;
  private readonly serialLimit: number;
  private now = 0;

  constructor(spec: DigitalCircuitSpec, bindings: McuBinding[], options: MixedOptions = {}) {
    this.digital = new DigitalSimulator(spec, options);
    this.quantumPs = options.quantumPs ?? DEFAULT_QUANTUM_PS;
    this.serialLimit = options.serialLimit ?? 64 * 1024;
    for (const binding of bindings) {
      const board = BOARDS[binding.board];
      if (!board) throw new Error(`${binding.device}: unknown board ${binding.board}`);
      const device = spec.devices.find((d) => d.name === binding.device);
      if (!device || device.kind !== 'external') throw new Error(`${binding.device} is not an external device in the circuit`);
      if (device.pins.length !== board.pins.length) throw new Error(`${binding.device}: ${board.name} has ${board.pins.length} pins, the circuit gives ${device.pins.length}`);
      const image = parseIntelHex(binding.hex, ATMEGA328P.flashBytes);
      const mcu = new ATmega328P(image.bytes, board.clockHz);
      const ps = 1e12 / board.clockHz;
      if (!Number.isInteger(ps)) throw new Error(`${board.name}: the clock must divide 1 THz evenly`);
      const rt: McuRuntime = {
        device: binding.device,
        board,
        mcu,
        nets: device.pins,
        pinByPort: new Map(board.pins.map((p, i) => [`${p.port}:${p.bit}`, i])),
        lastInput: board.pins.map(() => null),
        psPerCycle: ps,
        rx: [],
        tx: [],
        txDropped: 0,
      };
      mcu.onPinChange = (port, bit, drive, cycle) => {
        const pin = rt.pinByPort.get(`${port}:${bit}`);
        if (pin !== undefined) this.digital.driveExternal(rt.device, pin, drive, cycle * rt.psPerCycle);
      };
      mcu.onSerialByte = (byte, cycle) => {
        if (rt.tx.length >= this.serialLimit) {
          rt.tx.shift();
          rt.txDropped++;
        }
        rt.tx.push({ timePs: cycle * rt.psPerCycle, byte });
      };
      this.runtimes.push(rt);
      this.byDevice.set(rt.device, rt);
    }
  }

  get timePs(): number {
    return this.now;
  }

  get devices(): string[] {
    return this.runtimes.map((r) => r.device);
  }

  /** Advances everything to `endPs`. Stops early (with the error) if the logic simulator halts. */
  runUntil(endPs: number): RunResult {
    if (this.runtimes.length === 0) {
      // No firmware: the logic simulator runs on its own events.
      const result = this.digital.runUntil(endPs);
      this.now = result.timePs;
      return result;
    }
    let result: RunResult = this.digital.runUntil(this.now);
    while (this.now < endPs && !result.error) {
      const next = Math.min(endPs, this.now + this.quantumPs);
      for (const rt of this.runtimes) {
        this.sampleInputs(rt);
        this.feedSerial(rt);
        rt.mcu.runUntilCycle(Math.floor(next / rt.psPerCycle));
      }
      result = this.digital.runUntil(next);
      this.now = next;
    }
    return { ...result, timePs: this.now };
  }

  private sampleInputs(rt: McuRuntime): void {
    const vcc = rt.board.vcc;
    rt.board.pins.forEach((pin, i) => {
      const high = this.digital.value(rt.nets[i]!) === HIGH;
      if (rt.lastInput[i] !== high) {
        rt.lastInput[i] = high;
        rt.mcu.setInput(pin.port, pin.bit, high);
      }
      if (pin.adc !== undefined) rt.mcu.adc.channelValues[pin.adc] = high ? vcc : 0;
    });
  }

  private feedSerial(rt: McuRuntime): void {
    const usart = rt.mcu.usart;
    if (rt.rx.length > 0 && usart.rxEnable && !usart.rxBusy) usart.writeByte(rt.rx.shift()!);
  }

  // ---- inspection & interaction ---------------------------------------------

  private runtime(device: string): McuRuntime {
    const rt = this.byDevice.get(device);
    if (!rt) throw new Error(`Unknown microcontroller ${device}`);
    return rt;
  }

  /** Queue bytes for the MCU's USART receiver (delivered at the configured baud rate). */
  serialWrite(device: string, data: string | Uint8Array): void {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    this.runtime(device).rx.push(...bytes);
  }

  /** Bytes the firmware transmitted since the last call. */
  takeSerial(device: string): { chunks: SerialChunk[]; dropped: number } {
    const rt = this.runtime(device);
    const chunks: SerialChunk[] = [];
    for (const { timePs, byte } of rt.tx) {
      const last = chunks[chunks.length - 1];
      const ch = String.fromCharCode(byte);
      if (last && timePs - last.timePs < 1e9) last.text += ch;
      else chunks.push({ timePs, text: ch });
    }
    const dropped = rt.txDropped;
    rt.tx = [];
    rt.txDropped = 0;
    return { chunks, dropped };
  }

  pinDrives(device: string): { name: string; drive: PinDrive; level: Logic }[] {
    const rt = this.runtime(device);
    return rt.board.pins.map((p, i) => ({ name: p.name, drive: rt.mcu.pinDrive(p.port as PortName, p.bit), level: this.digital.value(rt.nets[i]!) }));
  }

  /** Baud rate the firmware configured (null until the USART is enabled). */
  baudRate(device: string): number | null {
    const usart = this.runtime(device).mcu.usart;
    return usart.txEnable || usart.rxEnable ? Math.round(usart.baudRate) : null;
  }

  cpuState(device: string): CpuState & { timePs: number } {
    return { ...this.runtime(device).mcu.state(), timePs: this.now };
  }

  // Pass-throughs to the logic simulator.
  setInput(deviceName: string, value: Logic): void {
    this.digital.setInput(deviceName, value);
  }

  trimHistory(beforePs: number): void {
    this.digital.trimHistory(beforePs);
  }
}
