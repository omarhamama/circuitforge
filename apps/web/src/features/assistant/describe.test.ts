import { describe, expect, it } from 'vitest';
import { library } from '@circuitforge/component-library';
import { createEmptyDocument } from '@circuitforge/core-model';
import { aiOperation, applyAiOperations, describeOperation, getExample, type AiOperation } from '@circuitforge/schematic-engine';
import type { I18n } from '@/i18n/client';
import type { Locale } from '@/i18n/config';
import { format, formatPlural } from '@/i18n/format';
import { ar } from '@/i18n/messages/ar';
import { en } from '@/i18n/messages/en';
import { fr } from '@/i18n/messages/fr';
import { operationError, operationText, verificationText } from './describe';

/**
 * The proposal card shows the schematic engine's English descriptions in
 * English and rebuilds them in French and Arabic. These run real operations
 * through the engine, so a change in its wording shows up here.
 */

const make = (locale: Locale): I18n => {
  const t = { en, fr, ar }[locale] as I18n['t'];
  // Component names come from the library namespace (filled in separately): tolerate it being empty.
  const lib = { categories: {}, components: {}, examples: {}, ...(t.library as object) };
  return { locale, dir: locale === 'ar' ? 'rtl' : 'ltr', t: { ...t, library: lib as I18n['t']['library'] }, f: format, p: (m, c, params) => formatPlural(locale, m, c, params), ago: () => '', n: (v) => String(v) };
};

const typeOf = (doc: ReturnType<typeof createEmptyDocument>) => (ref: string) => doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.reference.toLowerCase() === ref.toLowerCase())?.type;

const OPERATIONS: AiOperation[] = [
  aiOperation({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [{ name: 'resistance', value: '330' }] }),
  aiOperation({ type: 'add_component', component: 'led', reference: 'D1' }),
  aiOperation({ type: 'connect', from: 'R1.2', to: 'D1.A' }),
  aiOperation({ type: 'connect', from: 'D1.K', to: 'GND' }),
  aiOperation({ type: 'connect', from: 'R1.1', to: 'net:VIN' }),
  aiOperation({ type: 'set_parameter', reference: 'R1', name: 'resistance', value: '470' }),
  aiOperation({ type: 'set_analysis', analysis: 'tran', parameters: [{ name: 'tstop', value: '1m' }] }),
  aiOperation({ type: 'remove_component', reference: 'D1' }),
];

const BROKEN: AiOperation[] = [
  aiOperation({ type: 'add_component', component: 'ne555', reference: 'U1' }),
  aiOperation({ type: 'connect', from: 'R9.1', to: 'GND' }),
  aiOperation({ type: 'connect', from: 'R1.7', to: 'GND' }),
  aiOperation({ type: 'set_parameter', reference: 'R1', name: 'colour', value: 'red' }),
  aiOperation({ type: 'connect', from: 'GND', to: 'R1.1' }),
  aiOperation({ type: 'set_analysis', analysis: null }),
  aiOperation({ type: 'set_firmware', reference: 'R1', name: 'sketch.ino', value: 'void setup() {}' }),
];

describe('proposal texts', () => {
  const doc = getExample('dc-resistor')!.build(library);

  it('English is exactly what the engine says', () => {
    const i18n = make('en');
    const applied = applyAiOperations(doc, library, OPERATIONS);
    applied.results.forEach((r, i) => expect(operationText(i18n, OPERATIONS[i]!, r, typeOf(applied.doc))).toBe(r.summary));
    expect(operationText(i18n, OPERATIONS[0]!, undefined, typeOf(doc))).toBe(describeOperation(OPERATIONS[0]!));
    const failed = applyAiOperations(doc, library, BROKEN).results;
    failed.forEach((r, i) => expect(operationError(i18n, BROKEN[i]!, r.error!)).toBe(r.error));
    expect(verificationText(i18n, 'R1.2 and D1.A did not end up connected')).toBe('R1.2 and D1.A did not end up connected');
  });

  for (const locale of ['fr', 'ar'] as const) {
    it(`${locale}: every operation, error and check is translated, keeping references, pins, nets and values`, () => {
      const i18n = make(locale);
      const applied = applyAiOperations(createEmptyDocument('x'), library, OPERATIONS);
      expect(applied.results.every((r) => r.ok)).toBe(true);
      const texts = applied.results.map((r, i) => operationText(i18n, OPERATIONS[i]!, r, typeOf(applied.doc)));
      texts.forEach((text, i) => {
        expect(text, applied.results[i]!.summary).not.toMatch(/^(Add|Connect|Set|Use the|Remove|Write) /);
      });
      expect(texts[0]).toContain('R1');
      expect(texts[0]).toContain('330');
      expect(texts[2]).toMatch(/R1\.2.*D1\.A/);
      expect(texts[4]).toContain('VIN');
      expect(texts[5]).toContain('470');
      expect(texts[6]).toContain('tstop = 1m');
      // Operations not validated yet are described from their fields.
      for (const op of [...OPERATIONS, ...BROKEN]) expect(operationText(i18n, op, undefined, () => undefined)).not.toMatch(/^(Add|Connect|Set|Use the|Remove|Write) /);

      const failed = applyAiOperations(doc, library, BROKEN).results;
      failed.forEach((r, i) => {
        expect(r.ok).toBe(false);
        const text = operationError(i18n, BROKEN[i]!, r.error!);
        expect(text, r.error!).not.toBe(r.error);
      });
      expect(operationError(i18n, BROKEN[1]!, failed[1]!.error!)).toContain('R9');

      expect(verificationText(i18n, 'R1.2 and D1.A did not end up connected')).toMatch(/R1\.2.*D1\.A/);
      expect(verificationText(i18n, 'R1.2 did not end up on ground')).not.toContain('ground');
      expect(verificationText(i18n, 'R1.2 did not end up on VIN')).toContain('VIN');
      expect(verificationText(i18n, 'Unintended connection on net N1: R1.1 — R2.2')).toContain('R1.1 — R2.2');
      // Unknown wording passes through untouched.
      expect(verificationText(i18n, 'something new')).toBe('something new');
    });
  }
});

describe('formulas in replies', () => {
  it('shows LaTeX math as plain text, including a \\text that arrived as a tab', async () => {
    const { plainMath } = await import('./markdown');
    expect(plainMath('$V_r = 9\text{V} - 2.0\text{V} = 7.0\text{V}$')).toBe('$V_r = 9V - 2.0V = 7.0V$');
    expect(plainMath('$R = \\frac{V}{I} = 700\\,\\Omega$')).toBe('$R = (V)/(I) = 700 Ω$');
    expect(plainMath('```\n\\Omega\n```')).toBe('```\n\\Omega\n```');
    expect(plainMath('It costs $5 and $6')).toBe('It costs $5 and $6');
    expect(plainMath('R = 300 \\\\Omega')).toBe('R = 300 Ω');
  });
});
