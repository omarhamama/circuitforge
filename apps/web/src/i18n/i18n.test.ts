import { describe, expect, it } from 'vitest';
import { localeDir, negotiateLocale } from './config';
import { format, formatPlural } from './format';
import { ar } from './messages/ar';
import { en } from './messages/en';
import { fr } from './messages/fr';
import { plural } from './messages/types';

type Leaf = { path: string; value: unknown };

function leaves(obj: unknown, prefix = ''): Leaf[] {
  if (typeof obj !== 'object' || obj === null || '$plural' in obj) return [{ path: prefix, value: obj }];
  return Object.entries(obj).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

const placeholders = (v: unknown): string[] => {
  const texts = typeof v === 'string' ? [v] : Object.entries(v as Record<string, string>).filter(([k]) => k !== '$plural').map(([, s]) => s);
  return [...new Set(texts.flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)))].filter((p) => p !== 'count').sort();
};

describe('locale negotiation', () => {
  it('picks the best supported language from Accept-Language', () => {
    expect(negotiateLocale('fr-FR,fr;q=0.9,en;q=0.8')).toBe('fr');
    expect(negotiateLocale('ar-EG,ar;q=0.9')).toBe('ar');
    expect(negotiateLocale('de-DE,de;q=0.9,ar;q=0.5,fr;q=0.7')).toBe('fr');
    expect(negotiateLocale('de-DE')).toBe('en');
    expect(negotiateLocale(undefined)).toBe('en');
    expect(localeDir('ar')).toBe('rtl');
    expect(localeDir('fr')).toBe('ltr');
  });
});

describe('formatting', () => {
  it('fills placeholders and leaves unknown ones alone', () => {
    expect(format('Routed {routed} of {total}', { routed: 2, total: 3 })).toBe('Routed 2 of 3');
    expect(format('{a} and {b}', { a: 'x' })).toBe('x and {b}');
  });

  it('uses all six Arabic plural forms, French one/other, English one/other', () => {
    const m = plural({ zero: 'z', one: 'o', two: 't', few: 'f{count}', many: 'm{count}', other: 'x{count}' });
    expect([0, 1, 2, 5, 11, 100].map((n) => formatPlural('ar', m, n))).toEqual(['z', 'o', 't', 'f5', 'm11', 'x100']);
    const e = plural({ one: '{count} error', other: '{count} errors' });
    expect([0, 1, 2].map((n) => formatPlural('en', e, n))).toEqual(['0 errors', '1 error', '2 errors']);
    expect([0, 1, 2].map((n) => formatPlural('fr', e, n))).toEqual(['0 error', '1 error', '2 errors']);
  });
});

describe('translations', () => {
  const source = leaves(en);

  for (const [name, messages] of [
    ['fr', fr],
    ['ar', ar],
  ] as const) {
    it(`${name} has every message, with the same placeholders, and nothing empty`, () => {
      const byPath = new Map(leaves(messages).map((l) => [l.path, l.value]));
      expect([...byPath.keys()].sort()).toEqual(source.map((l) => l.path).sort());
      for (const { path, value } of source) {
        const translated = byPath.get(path);
        expect(typeof translated, path).toBe(typeof value);
        expect(placeholders(translated), path).toEqual(placeholders(value));
        const texts = typeof translated === 'string' ? [translated] : Object.values(translated as Record<string, unknown>).filter((v) => typeof v === 'string');
        for (const t of texts) expect((t as string).trim(), path).not.toBe('');
      }
    });
  }

  it('Arabic text uses Arabic punctuation and no tatweel', () => {
    for (const { path, value } of leaves(ar)) {
      const texts = typeof value === 'string' ? [value] : Object.values(value as Record<string, unknown>).filter((v): v is string => typeof v === 'string');
      for (const t of texts) {
        expect(t, path).not.toMatch(/ـ/);
        // A Latin question mark right after Arabic letters should be the Arabic one.
        expect(t, path).not.toMatch(/[؀-ۿ]\?/);
      }
    }
  });
});
