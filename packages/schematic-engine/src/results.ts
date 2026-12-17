import type { ResultVector, SimulationResultPayload } from '@circuitforge/shared-types';
import type { ProbeBinding, SimulationBindings } from './netlist';

export interface ReadoutQuantity {
  label: string;
  unit: 'V' | 'A' | 'W';
  values: number[];
}

/**
 * Read-only view that maps simulation vectors back onto nets, pins, probes
 * and components. Every number it returns is either an ngspice vector or
 * arithmetic on ngspice vectors (differences, KCL, V·I); missing data yields
 * null, never a placeholder.
 */
export class SimulationResultView {
  private readonly vectors = new Map<string, ResultVector>();

  constructor(
    readonly payload: SimulationResultPayload,
    readonly bindings: SimulationBindings,
  ) {
    for (const v of payload.vectors) this.vectors.set(v.name.toLowerCase(), v);
  }

  get pointCount(): number {
    return this.payload.pointCount;
  }

  get isOperatingPoint(): boolean {
    return this.payload.analysis === 'op';
  }

  vector(name: string): ResultVector | undefined {
    return this.vectors.get(name.toLowerCase());
  }

  independent(): ResultVector | null {
    return this.payload.independentVector ? (this.vector(this.payload.independentVector) ?? null) : null;
  }

  nodeVoltage(node: string): number[] | null {
    if (node === '0') return new Array<number>(this.pointCount).fill(0);
    return this.vector(`v(${node.toLowerCase()})`)?.values ?? null;
  }

  netVoltage(netId: string): number[] | null {
    const node = this.bindings.netNodes[netId];
    return node === undefined ? null : this.nodeVoltage(node);
  }

  /** Current flowing from the net into the pin. Fills one missing pin by KCL. */
  pinCurrent(componentId: string, pinNumber: string): number[] | null {
    return this.pinCurrents(componentId)?.[pinNumber] ?? null;
  }

  pinCurrents(componentId: string): Record<string, number[]> | null {
    const binding = this.bindings.components[componentId];
    if (!binding) return null;
    const pins = Object.keys(binding.pinNodes);
    const out: Record<string, number[]> = {};
    const missing: string[] = [];
    for (const pin of pins) {
      const mapping = binding.pinCurrents[pin];
      const values = mapping ? this.vector(mapping.vector)?.values : undefined;
      if (mapping && values) out[pin] = mapping.scale === 1 ? values : values.map((v) => -v);
      else missing.push(pin);
    }
    if (missing.length === 1 && pins.length > 1) {
      const known = Object.values(out);
      out[missing[0]!] = Array.from({ length: this.pointCount }, (_, i) => -known.reduce((s, arr) => s + (arr[i] ?? 0), 0));
    } else if (missing.length > 1) {
      return Object.keys(out).length > 0 ? out : null;
    }
    return out;
  }

  pinVoltage(componentId: string, pinNumber: string): number[] | null {
    const node = this.bindings.components[componentId]?.pinNodes[pinNumber];
    return node === undefined ? null : this.nodeVoltage(node);
  }

  /** Absorbed power Σ v_k·i_k over all pins (Tellegen); positive = dissipating. */
  power(componentId: string): number[] | null {
    const binding = this.bindings.components[componentId];
    const currents = this.pinCurrents(componentId);
    if (!binding || !currents) return null;
    const pins = Object.keys(binding.pinNodes);
    if (pins.some((p) => !currents[p])) return null;
    const voltages = pins.map((p) => this.pinVoltage(componentId, p));
    if (voltages.some((v) => !v)) return null;
    return Array.from({ length: this.pointCount }, (_, i) => pins.reduce((s, p, k) => s + voltages[k]![i]! * currents[p]![i]!, 0));
  }

  componentReadout(componentId: string, pinNames: Record<string, string> = {}): ReadoutQuantity[] {
    const binding = this.bindings.components[componentId];
    if (!binding) return [];
    const pins = Object.keys(binding.pinNodes);
    const out: ReadoutQuantity[] = [];
    const name = (p: string) => pinNames[p] ?? p;
    if (pins.length === 2) {
      const [a, b] = pins as [string, string];
      const va = this.pinVoltage(componentId, a);
      const vb = this.pinVoltage(componentId, b);
      if (va && vb) out.push({ label: `V(${name(a)}→${name(b)})`, unit: 'V', values: va.map((v, i) => v - vb[i]!) });
      const ia = this.pinCurrent(componentId, a);
      if (ia) out.push({ label: `I into ${name(a)}`, unit: 'A', values: ia });
    } else {
      for (const p of pins) {
        const v = this.pinVoltage(componentId, p);
        if (v) out.push({ label: `V(${name(p)})`, unit: 'V', values: v });
      }
      const currents = this.pinCurrents(componentId) ?? {};
      for (const p of pins) {
        const i = currents[p];
        if (i) out.push({ label: `I into ${name(p)}`, unit: 'A', values: i });
      }
    }
    const p = this.power(componentId);
    if (p) out.push({ label: 'Power (absorbed)', unit: 'W', values: p });
    return out;
  }

  probeValues(probe: ProbeBinding): number[] | null {
    if (probe.error) return null;
    if (probe.vector === null) return new Array<number>(this.pointCount).fill(0);
    const v = this.vector(probe.vector)?.values;
    if (!v) return null;
    return probe.scale === 1 ? v : v.map((x) => -x);
  }
}
