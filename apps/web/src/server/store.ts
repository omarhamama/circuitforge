import 'server-only';
import type { ProjectDocument } from '@circuitforge/core-model';
import type { Prisma } from '@/generated/prisma/client';
import { db } from './db';
import { CURRENT_SCHEMA_VERSION, documentJson } from './documents';
import { conflict } from './http';

/**
 * Project documents are stored in two rows: the schematic (+ simulation
 * settings) in SchematicDocument and the board layout in PCBDesign, so large
 * boards don't bloat schematic saves. They share one revision (the
 * SchematicDocument's) for optimistic concurrency.
 */

type Tx = Prisma.TransactionClient;

/** Raw (unvalidated) stored document with its PCB merged back in. */
export async function readStoredDocument(projectId: string): Promise<{ raw: unknown; revision: number } | null> {
  const [schematic, pcb] = await Promise.all([db.schematicDocument.findUnique({ where: { projectId } }), db.pCBDesign.findUnique({ where: { projectId } })]);
  if (!schematic) return null;
  const data = schematic.data as Record<string, unknown>;
  return { raw: { ...data, pcb: pcb ? pcb.data : (data.pcb ?? null) }, revision: schematic.revision };
}

function split(doc: ProjectDocument) {
  return { schematic: documentJson({ ...doc, pcb: null }), pcb: doc.pcb ? (doc.pcb as unknown as Prisma.InputJsonValue) : null };
}

export async function createStoredDocument(tx: Tx, projectId: string, doc: ProjectDocument, userId: string): Promise<void> {
  const parts = split(doc);
  await tx.schematicDocument.create({ data: { projectId, schemaVersion: CURRENT_SCHEMA_VERSION, data: parts.schematic, updatedById: userId } });
  if (parts.pcb) await tx.pCBDesign.create({ data: { projectId, schemaVersion: CURRENT_SCHEMA_VERSION, data: parts.pcb } });
}

/** Saves both parts atomically if `baseRevision` is current; returns the new revision or throws 409. */
export async function writeStoredDocument(projectId: string, doc: ProjectDocument, baseRevision: number, userId: string): Promise<number> {
  const parts = split(doc);
  await db.$transaction(async (tx) => {
    const result = await tx.schematicDocument.updateMany({
      where: { projectId, revision: baseRevision },
      data: { data: parts.schematic, schemaVersion: CURRENT_SCHEMA_VERSION, revision: { increment: 1 }, updatedById: userId },
    });
    if (result.count === 0) {
      const current = await tx.schematicDocument.findUnique({ where: { projectId }, select: { revision: true } });
      throw conflict('The project was changed elsewhere. Reload to get the latest version.', { currentRevision: current?.revision ?? null });
    }
    if (parts.pcb) {
      await tx.pCBDesign.upsert({
        where: { projectId },
        create: { projectId, schemaVersion: CURRENT_SCHEMA_VERSION, data: parts.pcb },
        update: { data: parts.pcb, schemaVersion: CURRENT_SCHEMA_VERSION, revision: { increment: 1 } },
      });
    } else {
      await tx.pCBDesign.deleteMany({ where: { projectId } });
    }
  });
  return baseRevision + 1;
}
