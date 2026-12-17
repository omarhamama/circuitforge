import type { ProjectDocument } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import { naturalCompare } from './connectivity';

export interface BomRow {
  references: string[];
  quantity: number;
  name: string;
  value: string;
  footprint: string;
  manufacturer: string;
  partNumber: string;
}

export function buildBom(doc: ProjectDocument, library: ComponentLibrary): BomRow[] {
  const groups = new Map<string, BomRow>();
  for (const sheet of doc.schematic.sheets) {
    for (const c of sheet.components) {
      const def = library.get(c.type);
      if (!def || def.kind !== 'device' || def.footprint === null) continue; // sources/ports are not parts
      const footprint = c.properties.footprint ?? def.footprint.default;
      const key = `${c.type}|${c.value}|${footprint}`;
      const row = groups.get(key) ?? {
        references: [],
        quantity: 0,
        name: def.name,
        value: c.value,
        footprint,
        manufacturer: def.metadata.manufacturer ?? '',
        partNumber: def.metadata.partNumber ?? '',
      };
      row.references.push(c.reference);
      row.quantity++;
      groups.set(key, row);
    }
  }
  const rows = [...groups.values()];
  for (const r of rows) r.references.sort(naturalCompare);
  return rows.sort((a, b) => naturalCompare(a.references[0]!, b.references[0]!));
}

/** RFC 4180 CSV with formula-injection protection for spreadsheet apps. */
export function toCsv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

export function bomToCsv(rows: BomRow[]): string {
  return toCsv([
    ['References', 'Quantity', 'Part', 'Value', 'Footprint', 'Manufacturer', 'Part number'],
    ...rows.map((r) => [r.references.join(' '), r.quantity, r.name, r.value, r.footprint, r.manufacturer, r.partNumber]),
  ]);
}
