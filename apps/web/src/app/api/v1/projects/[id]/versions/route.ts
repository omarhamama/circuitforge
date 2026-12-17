import { z } from 'zod';
import { getCurrentUser, requireUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { readStoredDocument } from '@/server/store';
import { CURRENT_SCHEMA_VERSION, documentJson, parseProjectDocument } from '@/server/documents';
import { json, notFound, readJson, route } from '@/server/http';

export const dynamic = 'force-dynamic';

type Params = { id: string };

export const GET = route<Params>(async (_req, { params }) => {
  const user = await getCurrentUser();
  const { project } = await requireProjectAccess(params.id, user, 'viewer');
  const versions = await db.projectVersion.findMany({
    where: { projectId: project.id },
    orderBy: { number: 'desc' },
    take: 100,
    select: { id: true, number: true, message: true, createdAt: true, documentRevision: true, createdBy: { select: { name: true } } },
  });
  return json({ versions: versions.map((v) => ({ ...v, createdBy: v.createdBy?.name ?? null })) });
});

const PostBody = z.object({ message: z.string().trim().max(500).default('') });

/** Snapshot the currently saved document as a numbered revision. */
export const POST = route<Params>(async (req, { params }) => {
  const user = await requireUser();
  const { project } = await requireProjectAccess(params.id, user, 'editor');
  const body = await readJson(req, PostBody, 10_000);
  const stored = await readStoredDocument(project.id);
  if (!stored) throw notFound('Project document');
  const document = parseProjectDocument(stored.raw);
  const version = await db.$transaction(async (tx) => {
    const last = await tx.projectVersion.findFirst({ where: { projectId: project.id }, orderBy: { number: 'desc' }, select: { number: true } });
    return tx.projectVersion.create({
      data: {
        projectId: project.id,
        number: (last?.number ?? 0) + 1,
        message: body.message,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        data: documentJson(document),
        documentRevision: stored.revision,
        createdById: user.id,
      },
      select: { id: true, number: true, message: true, createdAt: true, documentRevision: true },
    });
  });
  return json({ version }, 201);
});
