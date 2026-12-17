/**
 * A bounded S-expression reader (KiCad file formats). Inputs are external
 * files: nothing is evaluated, and size and nesting are limited.
 */
export type SNode = string | SNode[];

const MAX_BYTES = 4_000_000;
const MAX_DEPTH = 64;

/** Parses one S-expression (the whole file). Throws on malformed or oversized input. */
export function parseSexpr(text: string, maxBytes = MAX_BYTES): SNode {
  if (text.length > maxBytes) throw new Error('file too large');
  let i = 0;
  const stack: SNode[][] = [];
  let root: SNode | undefined;
  const push = (node: SNode) => {
    if (stack.length === 0) {
      if (root !== undefined) throw new Error('more than one top-level expression');
      root = node;
    } else stack[stack.length - 1]!.push(node);
  };
  while (i < text.length) {
    const c = text[i]!;
    if (c === '(') {
      if (stack.length >= MAX_DEPTH) throw new Error('nesting too deep');
      stack.push([]);
      i++;
    } else if (c === ')') {
      const list = stack.pop();
      if (!list) throw new Error('unbalanced ")"');
      push(list);
      i++;
    } else if (c === '"') {
      let s = '';
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) {
          const n = text[i + 1]!;
          s += n === 'n' ? '\n' : n;
          i += 2;
        } else s += text[i++];
      }
      if (i >= text.length) throw new Error('unterminated string');
      i++;
      push(s);
    } else if (c === ' ' || c === '\n' || c === '\r' || c === '\t') i++;
    else {
      let j = i;
      while (j < text.length && !' \n\r\t()"'.includes(text[j]!)) j++;
      push(text.slice(i, j));
      i = j;
    }
  }
  if (stack.length > 0) throw new Error('unbalanced "("');
  if (root === undefined) throw new Error('empty file');
  return root;
}

export const sIsList = (n: SNode | undefined): n is SNode[] => Array.isArray(n);
export const sHead = (n: SNode) => (sIsList(n) && typeof n[0] === 'string' ? n[0] : undefined);
export const sChild = (n: SNode[], name: string) => n.find((c) => sHead(c) === name) as SNode[] | undefined;
export const sChildren = (n: SNode[], name: string) => n.filter((c) => sHead(c) === name) as SNode[][];
export const sStr = (v: SNode | undefined): string => (typeof v === 'string' ? v : '');
export function sNum(v: SNode | undefined): number {
  const x = typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(x)) throw new Error(`expected a number, got ${JSON.stringify(v)}`);
  return x;
}
