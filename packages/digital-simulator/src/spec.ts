import type { GateFunction, Logic } from './logic';

/**
 * A flattened digital circuit: nets are referenced by index. Produced from a
 * schematic by @circuitforge/schematic-engine; validated by the simulator.
 * Times are integer picoseconds.
 */
export interface DigitalNetSpec {
  name: string;
  /**
   * A net inside a part (between the gates an IC is composed of). Internal
   * nets simulate like any other but keep no history: they are not shown.
   */
  internal?: boolean;
}

interface DeviceBase {
  /** Schematic reference used in messages ("U1"). */
  name: string;
}

export type DigitalDeviceSpec =
  | (DeviceBase & { kind: 'gate'; fn: GateFunction; inputs: number[]; output: number; delayPs: number })
  | (DeviceBase & { kind: 'tristate'; input: number; enable: number; enableActiveLow: boolean; output: number; delayPs: number })
  | (DeviceBase & {
      kind: 'dff';
      d: number;
      clk: number;
      /** Active-low asynchronous preset / clear (null = not connected, inactive). */
      preN: number | null;
      clrN: number | null;
      q: number;
      qn: number;
      delayPs: number;
      initial: Logic;
    })
  | (DeviceBase & {
      kind: 'jkff';
      j: number;
      k: number;
      clk: number;
      preN: number | null;
      clrN: number | null;
      q: number;
      qn: number;
      delayPs: number;
      initial: Logic;
    })
  /**
   * Transparent (level-sensitive) D latch: Q follows D while the enable is
   * active and holds its value while it is inactive.
   */
  | (DeviceBase & {
      kind: 'latch';
      d: number;
      en: number;
      /** The latch is transparent while `en` is low (true) or high (false). */
      enActiveLow: boolean;
      q: number;
      /** Inverted output (null = none). */
      qn: number | null;
      delayPs: number;
      initial: Logic;
    })
  | (DeviceBase & {
      kind: 'counter';
      clk: number;
      /** Count enable, active high (null = always enabled). */
      en: number | null;
      /** Asynchronous clear, active low (null = never). */
      clrN: number | null;
      /** Outputs, least significant bit first. */
      q: number[];
      /** Terminal count: high while all outputs are 1. */
      tc: number | null;
      delayPs: number;
      /** Power-up count, or null for unknown (X). */
      initial: number | null;
    })
  | (DeviceBase & { kind: 'clock'; output: number; highPs: number; lowPs: number; delayPs: number })
  | (DeviceBase & { kind: 'constant'; output: number; value: Logic; strength: 'strong' | 'weak' })
  /** Interactive source (switch, push button) whose value can change while running. */
  | (DeviceBase & { kind: 'input'; output: number; value: Logic })
  /**
   * Pins driven from outside the simulator (a microcontroller emulator). Each
   * pin drives strongly (low/high), weakly (internal pull-up) or not at all;
   * all start undriven, as an MCU's pins do at reset.
   */
  | (DeviceBase & { kind: 'external'; pins: number[] });

/** How an external device drives one pin. */
export type PinDrive = 'low' | 'high' | 'z' | 'pullup';

export interface DigitalCircuitSpec {
  nets: DigitalNetSpec[];
  devices: DigitalDeviceSpec[];
}

/**
 * The same device with every net index passed through `f` (null stays null).
 * Used to renumber nets when circuits are assembled from parts.
 */
export function mapDeviceNets(device: DigitalDeviceSpec, f: (net: number) => number): DigitalDeviceSpec {
  const o = (net: number | null) => (net === null ? null : f(net));
  switch (device.kind) {
    case 'gate':
      return { ...device, inputs: device.inputs.map(f), output: f(device.output) };
    case 'tristate':
      return { ...device, input: f(device.input), enable: f(device.enable), output: f(device.output) };
    case 'dff':
      return { ...device, d: f(device.d), clk: f(device.clk), preN: o(device.preN), clrN: o(device.clrN), q: f(device.q), qn: f(device.qn) };
    case 'jkff':
      return { ...device, j: f(device.j), k: f(device.k), clk: f(device.clk), preN: o(device.preN), clrN: o(device.clrN), q: f(device.q), qn: f(device.qn) };
    case 'latch':
      return { ...device, d: f(device.d), en: f(device.en), q: f(device.q), qn: o(device.qn) };
    case 'counter':
      return { ...device, clk: f(device.clk), en: o(device.en), clrN: o(device.clrN), q: device.q.map(f), tc: o(device.tc) };
    case 'clock':
    case 'constant':
    case 'input':
      return { ...device, output: f(device.output) };
    case 'external':
      return { ...device, pins: device.pins.map(f) };
  }
}

export const MAX_DIGITAL_NETS = 50_000;
export const MAX_DIGITAL_DEVICES = 20_000;
