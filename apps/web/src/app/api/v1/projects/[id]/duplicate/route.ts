import { getServerI18n } from '@/i18n/server';
import { audit } from '@/server/audit';
import { requireUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { readStoredDocument } from '@/server/store';
import { parseProjectDocument } from '@/server/documents';
import { clientIp, json, notFound, route } from '@/server/http';
import { createProjectWithDocument } from '@/server/projects';
import { projectView } from '@/server/serialize';

export const POST = route<{ id: string }>(async (req, { params }) => {
  const user = await requireUser();
  const { project } = await requireProjectAccess(params.id, user, 'viewer');
  const stored = await readStoredDocument(project.id);
  if (!stored) throw notFound('Project document');
  const name = `${project.name}${(await getServerI18n()).t.common.copySuffix}`.slice(0, 120);
  const copy = await createProjectWithDocument(user.id, name, project.description, parseProjectDocument(stored.raw));
  await audit({ userId: user.id, action: 'project.duplicate', targetType: 'project', targetId: copy.id, metadata: { from: project.id }, ip: clientIp(req) });
  return json({ project: projectView(copy, 'owner') }, 201);
});
