import 'server-only';
import { CURRENT_SCHEMA_VERSION, LIMITS, migrateDocument, DocumentMigrationError, type ProjectDocument } from '@circuitforge/core-model';
import { library, libraryWithProjectParts } from '@circuitforge/component-library';
import { syncComponentGeometry } from '@circuitforge/schematic-engine';
import type { Prisma } from '@/generated/prisma/client';
import { renderSheetSvg } from '@/features/editor/render/svg';
import { ApiError } from './http';

/**
 * Parses an untrusted project document: size limit, schema migration, zod
 * validation, integrity checks, and canonical pin geometry.
 */
export function parseProjectDocument(input: unknown): ProjectDocument {
  const size = JSON.stringify(input ?? null).length;
  if (size > LIMITS.maxDocumentBytes) throw new ApiError(413, 'DOCUMENT_TOO_LARGE', `Project document exceeds ${LIMITS.maxDocumentBytes} bytes`);
  try {
    const doc = migrateDocument(input);
    return syncComponentGeometry(doc, libraryWithProjectParts(library, doc.library));
  } catch (err) {
    if (err instanceof DocumentMigrationError) throw new ApiError(422, 'INVALID_DOCUMENT', err.message, err.issues);
    throw err;
  }
}

export function documentJson(doc: ProjectDocument): Prisma.InputJsonValue {
  return doc as unknown as Prisma.InputJsonValue;
}

export function thumbnailFor(doc: ProjectDocument): string | null {
  const sheet = doc.schematic.sheets.find((s) => s.id === doc.schematic.activeSheetId) ?? doc.schematic.sheets[0];
  if (!sheet || sheet.components.length + sheet.wires.length === 0) return null;
  const svg = renderSheetSvg(sheet, libraryWithProjectParts(library, doc.library), { theme: 'thumbnail', padding: 30, maxWidth: 480, maxHeight: 300 });
  return svg.length <= 200_000 ? svg : null;
}

export { CURRENT_SCHEMA_VERSION };
