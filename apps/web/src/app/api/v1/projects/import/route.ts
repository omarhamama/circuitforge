import { z } from 'zod';
import { audit } from '@/server/audit';
import { requireUser } from '@/server/auth';
import { parseProjectDocument } from '@/server/documents';
import { clientIp, json, readJson, route } from '@/server/http';
import { createProjectWithDocument } from '@/server/projects';
import { projectView } from '@/server/serialize';

const Body = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  document: z.unknown(),
});

/** Import a CircuitForge project file (any supported schema version). */
export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req, Body);
  const doc = parseProjectDocument(body.document);
  const name = body.name ?? (doc.meta.name.trim() || 'Imported project');
  const project = await createProjectWithDocument(user.id, name.slice(0, 120), doc.meta.description, doc);
  await audit({ userId: user.id, action: 'project.import', targetType: 'project', targetId: project.id, ip: clientIp(req) });
  return json({ project: projectView(project, 'owner') }, 201);
});
