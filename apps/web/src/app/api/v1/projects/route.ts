import { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { audit } from '@/server/audit';
import { requireUser } from '@/server/auth';
import { db } from '@/server/db';
import { clientIp, json, readJson, route } from '@/server/http';
import { createProjectWithDocument, templateDocument } from '@/server/projects';
import { projectView } from '@/server/serialize';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  const user = await requireUser();
  const params = req.nextUrl.searchParams;
  const q = (params.get('q') ?? '').trim().slice(0, 100);
  const archived = params.get('archived') === 'true';
  const limit = Math.min(100, Math.max(1, Number(params.get('limit') ?? 50) || 50));
  const offset = Math.max(0, Number(params.get('offset') ?? 0) || 0);
  const where: Prisma.ProjectWhereInput = {
    AND: [
      { OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }] },
      { archivedAt: archived ? { not: null } : null },
      ...(q ? [{ OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { description: { contains: q, mode: 'insensitive' as const } }] }] : []),
    ],
  };
  const [total, projects] = await Promise.all([
    db.project.count({ where }),
    db.project.findMany({
      where,
      orderBy: [{ lastOpenedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
      take: limit,
      skip: offset,
      include: { members: { where: { userId: user.id }, select: { role: true } } },
    }),
  ]);
  return json({
    total,
    projects: projects.map(({ members, ...p }) =>
      projectView(p, p.ownerId === user.id ? 'owner' : members[0]?.role === 'EDITOR' ? 'editor' : members[0]?.role === 'OWNER' ? 'owner' : 'viewer'),
    ),
  });
});

const CreateBody = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(''),
  template: z.string().max(64).optional(),
});

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req, CreateBody, 20_000);
  const doc = templateDocument(body.template, body.name, body.description);
  const project = await createProjectWithDocument(user.id, body.name, body.description, doc);
  await audit({ userId: user.id, action: 'project.create', targetType: 'project', targetId: project.id, metadata: { template: body.template ?? 'blank' }, ip: clientIp(req) });
  return json({ project: projectView(project, 'owner') }, 201);
});
