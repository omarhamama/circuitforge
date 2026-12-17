import type { DigitalCircuitSpec, Logic, PinDrive, SimulatorError } from '@circuitforge/digital-simulator';
import type { CpuState, McuBinding, SerialChunk } from '@circuitforge/mcu-emulator';

/** Messages between the editor and the logic-simulation worker. */
export type ToWorker =
  | { type: 'run'; id: number; spec: DigitalCircuitSpec; mcus: McuBinding[]; endPs: number }
  | { type: 'live-start'; id: number; spec: DigitalCircuitSpec; mcus: McuBinding[]; speed: number; windowPs: number }
  | { type: 'live-speed'; speed: number; windowPs: number }
  | { type: 'live-pause'; paused: boolean }
  | { type: 'live-stop' }
  | { type: 'set-input'; device: string; value: Logic }
  | { type: 'serial-write'; device: string; text: string };

export interface TraceChunk {
  times: number[];
  values: Logic[];
  truncated: boolean;
}

/** What one microcontroller did since the previous message. */
export interface McuReport {
  device: string;
  serial: SerialChunk[];
  serialDropped: number;
  pins: { name: string; drive: PinDrive; level: Logic }[];
  cpu: CpuState & { timePs: number };
  baud: number | null;
}

/**
 * Values to phrase a worker message in the interface language on the main
 * thread (the worker has no translations): `message` is the English text,
 * `code` picks the translated template and `params` fill it.
 */
export type MessageParams = Record<string, string | number>;

/** A simulator halt (oscillation, event budget) with the values of its message. */
export type WorkerHalt = SimulatorError & { params?: MessageParams };

export type FromWorker =
  | { type: 'run-result'; id: number; timePs: number; error: WorkerHalt | null; values: Uint8Array; traces: TraceChunk[]; mcus: McuReport[] }
  /** Live tick: current values, every trace from the rolling window start, and MCU activity. */
  | { type: 'live'; id: number; timePs: number; error: WorkerHalt | null; values: Uint8Array; traces: TraceChunk[]; mcus: McuReport[]; paused: boolean; realtime: number | null }
  /** `code` is set for the worker's own errors (e.g. MCU_BATCH_LIMIT); other exceptions carry only their message. */
  | { type: 'error'; id: number; message: string; code?: string; params?: MessageParams };
