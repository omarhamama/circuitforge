import { getCurrentUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { parseProjectDocument } from '@/server/documents';
import { json, notFound, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const GET = route<{ id: string; versionId: string }>(async (_req, { params }) => {
  const user = await getCurrentUser();
  const { project } = await requireProjectAccess(params.id, user, 'viewer');
  if (!/^[0-9a-f-]{36}$/i.test(params.versionId)) throw notFound('Version');
  const version = await db.projectVersion.findFirst({ where: { id: params.versionId, projectId: project.id } });
  if (!version) throw notFound('Version');
  return json({ version: { id: version.id, number: version.number, message: version.message, createdAt: version.createdAt }, document: parseProjectDocument(version.data) });
});
