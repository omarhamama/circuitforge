import { PWL_PAIRS_PER_LINE, type CircuitElement, type CircuitIR, type SourceWaveform } from '@circuitforge/shared-types';

/**
 * Canonical SPICE netlist text for a circuit IR. Must stay byte-identical to
 * services/simulation/app/netlist.py (checked by both test suites against
 * tests/fixtures/simulation).
 */

/**
 * Canonical number format: integers as integers; 1e-4 <= |x| < 1e15 as the
 * shortest round-trip decimal; everything else in shortest exponent form
 * ("4.7e-6", "1e+15"). Never uses SPICE scale suffixes.
 */
export function formatSpiceNumber(x: number): string {
  if (!Number.isFinite(x)) throw new Error(`Cannot render non-finite number ${x} in a netlist`);
  if (x === 0) return '0';
  const abs = Math.abs(x);
  if (Number.isInteger(x) && abs < 1e15) return String(x);
  if (abs >= 1e-4 && abs < 1e15) return String(x);
  return x.toExponential();
}

const n = formatSpiceNumber;

function waveform(w: SourceWaveform): string {
  if (w.type === 'pulse') return ` PULSE(${[w.v1, w.v2, w.td, w.tr, w.tf, w.pw, w.per].map(n).join(' ')})`;
  if (w.type === 'sin') return ` SIN(${[w.vo, w.va, w.freq, w.td, w.theta, w.phase].map(n).join(' ')})`;
  // PWL: PWL_PAIRS_PER_LINE time/value pairs per line, continued with "+ ".
  const chunks: string[] = [];
  for (let i = 0; i < w.points.length; i += PWL_PAIRS_PER_LINE * 2) {
    chunks.push(w.points.slice(i, i + PWL_PAIRS_PER_LINE * 2).map(n).join(' '));
  }
  return ` PWL(${chunks.join('\n+ ')})`;
}

export function renderElement(e: CircuitElement): string {
  switch (e.kind) {
    case 'R':
      return `${e.name} ${e.nodes[0]} ${e.nodes[1]} ${n(e.resistance)}`;
    case 'C':
      return `${e.name} ${e.nodes[0]} ${e.nodes[1]} ${n(e.capacitance)}${e.ic !== undefined ? ` ic=${n(e.ic)}` : ''}`;
    case 'L':
      return `${e.name} ${e.nodes[0]} ${e.nodes[1]} ${n(e.inductance)}${e.ic !== undefined ? ` ic=${n(e.ic)}` : ''}`;
    case 'V':
    case 'I':
      return (
        `${e.name} ${e.nodes[0]} ${e.nodes[1]} DC ${n(e.dc)}` +
        (e.ac ? ` AC ${n(e.ac.magnitude)} ${n(e.ac.phase)}` : '') +
        (e.waveform ? waveform(e.waveform) : '')
      );
    case 'D':
      return `${e.name} ${e.nodes[0]} ${e.nodes[1]} ${e.model}`;
    case 'Q':
      return `${e.name} ${e.nodes[0]} ${e.nodes[1]} ${e.nodes[2]} ${e.model}`;
    case 'M':
      return `${e.name} ${e.nodes.join(' ')} ${e.model}`;
    case 'E':
      return `${e.name} ${e.nodes.join(' ')} ${n(e.gain)}`;
  }
}

export function renderSpice(ir: CircuitIR): string {
  const lines: string[] = [`* ${ir.title}`];
  for (const e of ir.elements) lines.push(renderElement(e));
  for (const m of ir.models) {
    const params = Object.entries(m.params)
      .map(([k, v]) => [k.toUpperCase(), v] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${n(v)}`)
      .join(' ');
    lines.push(`.model ${m.name} ${m.type}(${params})`);
  }
  const a = ir.analysis;
  if (a.type === 'tran') lines.push('.options interp');
  if (ir.saves.length > 0) lines.push(`.save all ${ir.saves.map((s) => `@${s.device.toLowerCase()}[${s.quantity}]`).join(' ')}`);
  switch (a.type) {
    case 'op':
      lines.push('.op');
      break;
    case 'dc':
      lines.push(`.dc ${a.source} ${n(a.start)} ${n(a.stop)} ${n(a.step)}`);
      break;
    case 'tran': {
      let line = `.tran ${n(a.tstep)} ${n(a.tstop)}`;
      if (a.tstart !== undefined || a.tmax !== undefined) line += ` ${n(a.tstart ?? 0)}`;
      if (a.tmax !== undefined) line += ` ${n(a.tmax)}`;
      if (a.uic) line += ' uic';
      lines.push(line);
      break;
    }
  }
  lines.push('.end');
  return `${lines.join('\n')}\n`;
}
