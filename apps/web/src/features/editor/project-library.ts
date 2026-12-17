import type { ProjectLibrary } from '@circuitforge/core-model';
import { importedPartDefinition, library } from '@circuitforge/component-library';
import { registerFootprints, type FootprintDef } from '@circuitforge/pcb-engine';

/**
 * Makes the open project's imported parts and footprints known to the shared
 * part and footprint libraries, before anything draws or analyses the
 * document. Parts are keyed by a hash of their content, so registering is
 * idempotent; imported footprint names are replaced by this project's
 * version.
 */
const registered = new WeakSet<ProjectLibrary>();

export function registerProjectLibrary(project: ProjectLibrary | undefined): void {
  if (!project || registered.has(project)) return;
  registered.add(project);
  library.register(project.symbols.map(importedPartDefinition));
  registerFootprints(project.footprints as FootprintDef[]);
}

/** Imported parts that belong to this project (the shared library may hold other projects' too). */
export function projectPartIds(project: ProjectLibrary | undefined): Set<string> {
  return new Set(project?.symbols.map((s) => s.id) ?? []);
}
