import { z } from 'zod';
import { getCurrentUser, requireUser } from '@/server/auth';
import { canEdit, requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { parseProjectDocument, thumbnailFor } from '@/server/documents';
import { json, notFound, readJson, route } from '@/server/http';
import { readStoredDocument, writeStoredDocument } from '@/server/store';
import { rateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

type Params = { id: string };

export const GET = route<Params>(async (_req, { params }) => {
  const user = await getCurrentUser();
  const { project, access } = await requireProjectAccess(params.id, user, 'public');
  const stored = await readStoredDocument(project.id);
  if (!stored) throw notFound('Project document');
  // Stored documents are migrated on read, so old schema versions keep opening.
  const document = parseProjectDocument(stored.raw);
  if (user && canEdit(access)) await db.project.update({ where: { id: project.id }, data: { lastOpenedAt: new Date() } });
  return json({ document: { ...document, meta: { name: project.name, description: project.description } }, revision: stored.revision, access });
});

const PutBody = z.object({
  baseRevision: z.number().int().min(0),
  document: z.unknown(),
});

/** Save with optimistic concurrency: rejected with 409 if someone saved in between. */
export const PUT = route<Params>(async (req, { params }) => {
  const user = await requireUser();
  rateLimit(`save:${user.id}`, 60, 2);
  const { project } = await requireProjectAccess(params.id, user, 'editor');
  const body = await readJson(req, PutBody);
  const document = parseProjectDocument(body.document);
  const revision = await writeStoredDocument(project.id, document, body.baseRevision, user.id);
  await db.project.update({ where: { id: project.id }, data: { thumbnailSvg: thumbnailFor(document), updatedAt: new Date() } });
  return json({ revision });
});
