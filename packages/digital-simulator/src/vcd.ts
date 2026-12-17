import { toChar, type Logic } from './logic';

export interface VcdSignal {
  name: string;
  times: readonly number[];
  values: readonly Logic[];
}

/** Short printable identifier codes per IEEE 1364 (characters ! to ~). */
function code(i: number): string {
  let s = '';
  let n = i;
  do {
    s += String.fromCharCode(33 + (n % 94));
    n = Math.floor(n / 94);
  } while (n > 0);
  return s;
}

function vcdName(name: string): string {
  return name.replace(/[^A-Za-z0-9_.$]/g, '_') || 'net';
}

/** Value Change Dump (IEEE 1364) of single-bit signals; times are picoseconds. */
export function toVcd(signals: VcdSignal[], options: { date?: string; module?: string; endPs?: number } = {}): string {
  const lines: string[] = [];
  if (options.date) lines.push(`$date ${options.date} $end`);
  lines.push('$version CircuitForge digital simulator $end', '$timescale 1ps $end', `$scope module ${vcdName(options.module ?? 'circuit')} $end`);
  signals.forEach((s, i) => lines.push(`$var wire 1 ${code(i)} ${vcdName(s.name)} $end`));
  lines.push('$upscope $end', '$enddefinitions $end');
  const changes = new Map<number, string[]>();
  signals.forEach((s, i) => {
    s.times.forEach((t, k) => {
      const list = changes.get(t) ?? [];
      list.push(`${toChar(s.values[k]!).toLowerCase()}${code(i)}`);
      changes.set(t, list);
    });
  });
  const times = [...changes.keys()].sort((a, b) => a - b);
  for (const t of times) {
    lines.push(`#${t}`);
    if (t === 0) lines.push('$dumpvars', ...changes.get(t)!, '$end');
    else lines.push(...changes.get(t)!);
  }
  if (options.endPs !== undefined && (times.length === 0 || options.endPs > times[times.length - 1]!)) lines.push(`#${options.endPs}`);
  return `${lines.join('\n')}\n`;
}
