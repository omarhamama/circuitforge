'use client';
import { library } from '@circuitforge/component-library';
import { describeOperation, type AiOperation } from '@circuitforge/schematic-engine';
import type { I18n } from '@/i18n/client';
import { componentName, paramLabel } from '@/i18n/domain';

/**
 * Proposed operations, their errors and the connectivity checks, in the
 * interface language. The schematic engine describes them in English; English
 * shows that text unchanged, other languages rebuild it from the operation and
 * the engine's wording (anything not recognized is shown as the engine wrote it).
 * References, pins, net names, values and catalog ids are never translated.
 */

/**
 * Fills a template, isolating each inserted value in right-to-left text
 * (U+2068 … U+2069) so values like "5 V" or "R1.1 — R2.2" keep their own
 * order inside Arabic sentences. `text` (an already worded phrase) is not isolated.
 */
function fill(i18n: I18n, template: string, params: Record<string, string>): string {
  if (i18n.dir !== 'rtl') return i18n.f(template, params);
  return i18n.f(template, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, k === 'text' ? v : `\u2068${v}\u2069`])));
}

const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1]!.toLowerCase() ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** The library type of a part named by a reference: in the document, or added by the proposal itself. */
export type TypeOf = (reference: string) => string | undefined;

/** What an operation does (when valid: the engine's summary) or would do. */
export function operationText(i18n: I18n, op: AiOperation, result: { ok: boolean; summary: string } | undefined, typeOf: TypeOf): string {
  if (i18n.locale === 'en') return result?.ok ? result.summary : describeOperation(op);
  const f = (template: string, params: Record<string, string>) => fill(i18n, template, params);
  const t = i18n.t.assistant.ops;
  const summary = result?.ok ? result.summary : null;
  const param = (type: string | undefined, key: string, fallback: string) => (type ? lowerFirst(paramLabel(i18n, type, key, fallback)) : fallback);
  switch (op.type) {
    case 'add_component': {
      const def = op.component ? library.get(op.component) : undefined;
      const skipped = summary ? /^Skip (\S+) — (.+): not connected to anything/.exec(summary) : null;
      if (skipped && def) return f(t.skipSymbol, { ref: skipped[1]!, name: componentName(i18n, def.id, def.name) });
      const m = summary ? /^Add (\S+) — ([\s\S]*?)(?: \((\S+) was taken\))?$/.exec(summary) : null;
      if (m && def && m[2]!.startsWith(def.name)) {
        const name = componentName(i18n, def.id, def.name);
        const value = m[2]!.slice(def.name.length).trim();
        const text = value ? f(t.addWithValue, { ref: m[1]!, name, value }) : f(t.add, { ref: m[1]!, name });
        return m[3] ? f(t.renamed, { text, requested: m[3] }) : text;
      }
      const text = f(t.add, { ref: op.reference ?? t.aPart, name: op.component ?? '?' });
      return op.parameters?.length ? f(t.withDetails, { text, details: op.parameters.map((x) => `${x.name} = ${x.value}`).join(', ') }) : text;
    }
    case 'remove_component': {
      const m = summary ? /^Remove (\S+)$/.exec(summary) : null;
      return f(t.remove, { ref: m?.[1] ?? op.reference ?? '?' });
    }
    case 'set_parameter': {
      const ref = summary ? /^Set (\S+) /.exec(summary)?.[1] : undefined;
      const at = summary && op.value !== null ? summary.lastIndexOf(` to ${op.value}`) : -1;
      if (ref && at > 0 && op.name) {
        const label = summary!.slice(`Set ${ref} `.length, at);
        return f(t.setParameter, { ref, parameter: param(typeOf(ref), op.name, label), value: summary!.slice(at + 4) });
      }
      return f(t.setParameter, { ref: op.reference ?? '?', parameter: op.name ?? '?', value: op.value ?? '?' });
    }
    case 'connect': {
      if (summary) {
        let m = /^Connect (\S+) to ground$/.exec(summary);
        if (m) return f(t.connectGround, { pin: m[1]! });
        m = /^Connect (\S+) to power net (\S+)$/.exec(summary);
        if (m) return f(t.connectPower, { pin: m[1]!, net: m[2]! });
        m = /^Connect (\S+) to net (\S+)$/.exec(summary);
        if (m) return f(t.connectNet, { pin: m[1]!, net: m[2]! });
        m = /^Connect (\S+) to (\S+) \(net (\S+)\)$/.exec(summary);
        if (m) return f(t.connectPins, { from: m[1]!, to: m[2]!, net: m[3]! });
        // Pin to pin, drawn as a wire (no net name).
        m = /^Connect (\S+) to (\S+)$/.exec(summary);
        if (m) return f(t.connect, { from: m[1]!, to: m[2]! });
      }
      return f(t.connect, { from: op.from ?? '?', to: op.to ?? '?' });
    }
    case 'set_analysis': {
      if (!op.analysis) return f(t.unknownAnalysis, { analysis: '?' });
      const details = summary ? /^Use the .+? analysis \((.*)\)$/.exec(summary)?.[1] : undefined;
      return details ? f(t.withDetails, { text: t.analysis[op.analysis], details }) : t.analysis[op.analysis];
    }
    case 'set_firmware': {
      const m = summary ? /^Write (\S+) firmware (.+) \((\d+) lines\)$/.exec(summary) : null;
      if (m) return i18n.p(t.firmwareLines, Number(m[3]), i18n.dir === 'rtl' ? { ref: `\u2068${m[1]}\u2069`, name: `\u2068${m[2]}\u2069` } : { ref: m[1]!, name: m[2]! });
      return f(t.firmware, { ref: op.reference ?? '?', name: op.name ?? '' });
    }
  }
}

type Rule = [RegExp, (m: RegExpExecArray, i18n: I18n, op: AiOperation) => string];

const name = (i18n: I18n, op: AiOperation, english: string) => (op.component && library.get(op.component)?.name === english ? componentName(i18n, op.component, english) : english);

/** The engine's messages for operations it can't apply (ai-edits.ts), most specific first. */
const ERROR_RULES: Rule[] = [
  [/^there is no part (.+)$/, (m, i) => fill(i, i.t.assistant.opErrors.noPart, { ref: m[1]! })],
  [/^"(.*)" is not a pin \(use REF\.PIN, e\.g\. R1\.1\)$/, (m, i) => fill(i, i.t.assistant.opErrors.notAPin, { pin: m[1]! })],
  [/^(\S+) has no pin "(.*)"; its pins are (.+)$/, (m, i) => fill(i, i.t.assistant.opErrors.noPinList, { ref: m[1]!, pin: m[2]!, pins: m[3]! })],
  [/^(\S+) has no pin "(.*)"$/, (m, i) => fill(i, i.t.assistant.opErrors.noPin, { ref: m[1]!, pin: m[2]! })],
  [/^"(.*)" is not a valid net name$/, (m, i) => fill(i, i.t.assistant.opErrors.badNetName, { name: m[1]! })],
  [/^"(.*)" is not in the component library$/, (m, i) => fill(i, i.t.assistant.opErrors.notInLibrary, { component: m[1]! })],
  [/^(.+) can't be added this way$/, (m, i, op) => fill(i, i.t.assistant.opErrors.cannotAdd, { name: name(i, op, m[1]!) })],
  [/^"(.*)" is not a valid reference$/, (m, i) => fill(i, i.t.assistant.opErrors.badReference, { ref: m[1]! })],
  [/^which part\? \(reference is missing\)$/, (_, i) => i.t.assistant.opErrors.missingReference],
  [/^set_parameter needs a reference, a parameter name and a value$/, (_, i) => i.t.assistant.opErrors.setParameterFields],
  [/^connect needs "from" and "to"$/, (_, i) => i.t.assistant.opErrors.connectFields],
  [/^"from" must be a pin \(REF\.PIN\)$/, (_, i) => i.t.assistant.opErrors.fromNotPin],
  [/^can't connect (\S+) to itself$/, (m, i) => fill(i, i.t.assistant.opErrors.toItself, { pin: m[1]! })],
  [/^(\S+) is on net (\S+), not ground$/, (m, i) => fill(i, i.t.assistant.opErrors.notGround, { pin: m[1]!, net: m[2]! })],
  [/^(\S+) is already on net (\S+)$/, (m, i) => fill(i, i.t.assistant.opErrors.alreadyOnNet, { pin: m[1]!, net: m[2]! })],
  [/^(\S+) and (\S+) are already on different nets \((.+)\)$/, (m, i) => fill(i, i.t.assistant.opErrors.differentNets, { from: m[1]!, to: m[2]!, nets: m[3]! })],
  [/^which analysis\? \(op, dc, tran or digital\)$/, (_, i) => i.t.assistant.opErrors.missingAnalysis],
  [/^(\w+) has no setting "(.*)" \(settings: (.*)\)$/, (m, i) => fill(i, i.t.assistant.opErrors.noSetting, { analysis: m[1]!, setting: m[2]!, settings: m[3]! })],
  [/^there is no source (.+)$/, (m, i) => fill(i, i.t.assistant.opErrors.noSource, { source: m[1]! })],
  [/^a DC sweep needs the source to sweep/, (_, i) => i.t.assistant.opErrors.dcNeedsSource],
  [/^set_firmware needs the board reference, a file name and the code$/, (_, i) => i.t.assistant.opErrors.setFirmwareFields],
  [/^(\S+) is not a microcontroller board$/, (m, i) => fill(i, i.t.assistant.opErrors.notMcu, { ref: m[1]! })],
  [/^"(.*)" is not a valid firmware file name$/, (m, i) => fill(i, i.t.assistant.opErrors.badFirmwareName, { name: m[1]! })],
  [/^(\S+)'s firmware is AVR C; \.ino sketches need the Arduino language$/, (m, i) => fill(i, i.t.assistant.opErrors.firmwareIsAvrC, { ref: m[1]! })],
  [/^(.+) has no parameter "(.*)" \(parameters: (.+)\)$/, (m, i, op) => fill(i, i.t.assistant.opErrors.noParameterList, { name: name(i, op, m[1]!), parameter: m[2]!, parameters: m[3]! })],
  [/^(.+) has no parameter "(.*)"$/, (m, i, op) => fill(i, i.t.assistant.opErrors.noParameter, { name: name(i, op, m[1]!), parameter: m[2]! })],
];

/** Why an operation can't be applied. */
export function operationError(i18n: I18n, op: AiOperation, error: string): string {
  if (i18n.locale === 'en') return error;
  for (const [pattern, text] of ERROR_RULES) {
    const m = pattern.exec(error);
    if (m) return text(m, i18n, op);
  }
  return error;
}

/** A connectivity problem found after the proposal's operations (engine: verify()). */
export function verificationText(i18n: I18n, problem: string): string {
  if (i18n.locale === 'en') return problem;
  const t = i18n.t.assistant.verification;
  let m = /^(\S+) and (\S+) did not end up connected$/.exec(problem);
  if (m) return fill(i18n, t.notConnected, { a: m[1]!, b: m[2]! });
  m = /^(\S+) did not end up on ground$/.exec(problem);
  if (m) return fill(i18n, t.notOnGround, { pin: m[1]! });
  m = /^(\S+) did not end up on (\S+)$/.exec(problem);
  if (m) return fill(i18n, t.notOn, { pin: m[1]!, net: m[2]! });
  m = /^Unintended connection on net (\S+): ([\s\S]*)$/.exec(problem);
  if (m) return fill(i18n, t.unintended, { net: m[1]!, pins: m[2]! });
  return problem;
}
