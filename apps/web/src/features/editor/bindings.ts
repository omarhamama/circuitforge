import type { ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';

/**
 * A result binding's pins in the part's own pin order. Stored results come
 * back from the database with object keys reordered, so "the first pin" must
 * not be read from `Object.keys`.
 */
export function bindingPins(binding: { componentId: string; pinNodes: Record<string, unknown> }, doc: ProjectDocument): string[] {
  const keys = Object.keys(binding.pinNodes);
  const component = doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === binding.componentId);
  const def = component ? library.get(component.type) : undefined;
  if (!def) return keys;
  const ordered = def.pins.map((p) => p.number).filter((n) => n in binding.pinNodes);
  return [...ordered, ...keys.filter((k) => !ordered.includes(k))];
}
