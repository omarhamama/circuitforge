import 'server-only';
import type { Project } from '@/generated/prisma/client';
import { db } from './db';
import { forbidden, notFound } from './http';
import type { SessionUser } from './auth';

export type Access = 'owner' | 'editor' | 'viewer' | 'public';

const RANK: Record<Access, number> = { public: 0, viewer: 1, editor: 2, owner: 3 };

export function canEdit(access: Access): boolean {
  return access === 'owner' || access === 'editor';
}

/**
 * Resolves the caller's access to a project. Every project route goes
 * through here; a project the caller cannot see is reported as not found so
 * ids cannot be probed.
 */
export async function getProjectAccess(projectId: string, user: SessionUser | null): Promise<{ project: Project; access: Access }> {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw notFound('Project');
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  if (user) {
    if (project.ownerId === user.id) return { project, access: 'owner' };
    const member = await db.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: user.id } } });
    if (member) return { project, access: member.role === 'OWNER' ? 'owner' : member.role === 'EDITOR' ? 'editor' : 'viewer' };
  }
  if (project.visibility === 'PUBLIC') return { project, access: 'public' };
  throw notFound('Project');
}

export async function requireProjectAccess(projectId: string, user: SessionUser | null, minimum: Access) {
  const result = await getProjectAccess(projectId, user);
  if (RANK[result.access] < RANK[minimum]) throw forbidden(minimum === 'owner' ? 'Only the project owner can do this' : 'You need edit access to this project');
  return result;
}
