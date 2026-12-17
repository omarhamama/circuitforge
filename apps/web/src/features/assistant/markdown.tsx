'use client';
import { Fragment, type ReactNode } from 'react';

/**
 * Minimal Markdown for model replies: headings, paragraphs, lists, fenced
 * code, inline code, bold and italics. Everything is rendered as React text,
 * so a reply can never inject HTML; links are shown as text, not anchors
 * (model output is untrusted).
 *
 * Replies come in the interface language: the reply takes the direction of
 * its own text (dir="auto": Arabic right to left, English left to right),
 * while code reads left to right everywhere.
 */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = plainMath(text.replace(/\r\n?/g, '\n')).split('\n');
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = /^```(\w*)\s*$/.exec(line.trim());
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!.trim())) code.push(lines[i++]!);
      i++;
      blocks.push(
        <pre key={key++} className="scroll-thin my-1.5 overflow-x-auto rounded bg-panel-3 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-fg" dir="ltr">
          {code.join('\n')}
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <p key={key++} className="mb-1 mt-2 font-semibold text-fg first:mt-0">
          {inline(heading[2]!)}
        </p>,
      );
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) {
        let item = lines[i]!.replace(/^\s*([-*•]|\d+[.)])\s+/, '');
        i++;
        // Continuation lines (indented, not a new item).
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) item += ` ${lines[i++]!.trim()}`;
        items.push(item);
      }
      const List = ordered ? 'ol' : 'ul';
      blocks.push(
        <List key={key++} className={`my-1 space-y-0.5 ps-4 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((item, n) => (
            <li key={n}>{inline(item)}</li>
          ))}
        </List>,
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^```/.test(lines[i]!.trim()) && !/^(#{1,4})\s/.test(lines[i]!) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) para.push(lines[i++]!.trim());
    blocks.push(
      <p key={key++} className="my-1">
        {inline(para.join(' '))}
      </p>,
    );
  }
  return (
    <div className="text-[12.5px] leading-relaxed text-fg" dir="auto">
      {blocks}
    </div>
  );
}

/** Inline code (and $math$, shown as code), bold, italics; links as "text (url)". */
function inline(text: string): ReactNode {
  const out: ReactNode[] = [];
  const pattern = /(`[^`]+`|\$[^$\s](?:[^$\n]*?[^$\s\\])?\$(?!\d))|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index! > last) out.push(<Fragment key={n++}>{text.slice(last, m.index)}</Fragment>);
    const token = m[0];
    if (m[1]) out.push(<code key={n++} className="rounded bg-panel-3 px-1 font-mono text-[11px]" dir="ltr">{token.startsWith('$') ? token.slice(1, -1).replace(/\\(?:text|mathrm)\{([^}]*)\}/g, '$1').replace(/\\(times|cdot)/g, '×').replace(/\\Omega/g, 'Ω') : token.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={n++}>{token.slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={n++}>{token.slice(1, -1)}</em>);
    else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)!;
      out.push(<Fragment key={n++}>{`${link[1]} (${link[2]})`}</Fragment>);
    }
    last = m.index! + token.length;
  }
  if (last < text.length) out.push(<Fragment key={n++}>{text.slice(last)}</Fragment>);
  return out;
}

/**
 * Models write formulas in LaTeX even when asked not to. Turn the common
 * commands into plain text ("9\text{ V}" → "9 V", "\Omega" → "Ω"); `$…$`
 * math is then shown as inline code by the renderer. Inside the JSON reply
 * "\text" often arrives as a tab followed by "ext" (\t is an escape). Code
 * blocks are left alone.
 */
export function plainMath(text: string): string {
  return text
    .split(/(```[\s\S]*?```)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            // A doubled backslash before a command ("\\Omega") is still that command.
            .replace(/\\{2,}(?=[A-Za-z,;])/g, '\\')
            .replace(/(?:\\|\t)(?:text|ext|mathrm|rm)\{([^{}]*)\}/g, '$1')
            .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
            .replace(/\\(?:Omega|ohm)\b/g, 'Ω')
            .replace(/\\mu\b/g, 'µ')
            .replace(/\\times\b/g, '×')
            .replace(/\\cdot\b/g, '·')
            .replace(/\\approx\b/g, '≈')
            .replace(/\\(?:,|;|quad)/g, ' '),
    )
    .join('');
}

