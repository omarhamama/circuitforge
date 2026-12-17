import 'server-only';
import { createEmptyDocument, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { getExample } from '@circuitforge/schematic-engine';
import { PCB_EXAMPLES } from '@circuitforge/pcb-engine';
import { db } from './db';
import { thumbnailFor } from './documents';
import { createStoredDocument } from './store';
import { badRequest } from './http';

export function templateDocument(template: string | undefined, name: string, description: string): ProjectDocument {
  if (!template || template === 'blank') return createEmptyDocument(name, description);
  const example = getExample(template) ?? PCB_EXAMPLES.find((e) => e.id === template);
  if (!example) throw badRequest(`Unknown template "${template}"`);
  const doc = example.build(library);
  return { ...doc, meta: { name, description: description || doc.meta.description } };
}

export async function createProjectWithDocument(ownerId: string, name: string, description: string, doc: ProjectDocument) {
  return db.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: { name, description, ownerId, thumbnailSvg: thumbnailFor(doc), lastOpenedAt: new Date() },
    });
    await createStoredDocument(tx, project.id, { ...doc, meta: { name, description } }, ownerId);
    return project;
  });
}
