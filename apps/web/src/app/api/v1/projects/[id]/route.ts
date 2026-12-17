import { z } from 'zod';
import { audit } from '@/server/audit';
import { getCurrentUser, requireUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { clientIp, json, readJson, route } from '@/server/http';
import { projectView } from '@/server/serialize';

export const dynamic = 'force-dynamic';

type Params = { id: string };

export const GET = route<Params>(async (_req, { params }) => {
  const user = await getCurrentUser();
  const { project, access } = await requireProjectAccess(params.id, user, 'public');
  return json({ project: projectView(project, access) });
});

const PatchBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000),
    archived: z.boolean(),
    visibility: z.enum(['PRIVATE', 'SHARED', 'PUBLIC']),
  })
  .partial();

export const PATCH = route<Params>(async (req, { params }) => {
  const user = await requireUser();
  const body = await readJson(req, PatchBody, 10_000);
  const needsOwner = body.visibility !== undefined || body.archived !== undefined;
  const { project, access } = await requireProjectAccess(params.id, user, needsOwner ? 'owner' : 'editor');
  const updated = await db.project.update({
    where: { id: project.id },
    data: {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
      ...(body.archived !== undefined ? { archivedAt: body.archived ? new Date() : null } : {}),
    },
  });
  if (body.visibility !== undefined && body.visibility !== project.visibility) {
    await audit({ userId: user.id, action: 'project.visibility', targetType: 'project', targetId: project.id, metadata: { visibility: body.visibility }, ip: clientIp(req) });
  }
  return json({ project: projectView(updated, access) });
});

export const DELETE = route<Params>(async (req, { params }) => {
  const user = await requireUser();
  const { project } = await requireProjectAccess(params.id, user, 'owner');
  await db.project.delete({ where: { id: project.id } });
  await audit({ userId: user.id, action: 'project.delete', targetType: 'project', targetId: project.id, metadata: { name: project.name }, ip: clientIp(req) });
  return json({ ok: true });
});
