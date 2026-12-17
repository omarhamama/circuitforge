import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { db } from './db';

export async function audit(entry: {
  userId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Prisma.InputJsonValue;
  ip?: string;
}): Promise<void> {
  try {
    await db.auditLog.create({ data: { ...entry, userId: entry.userId ?? null } });
  } catch (err) {
    console.error('[audit] failed to write audit log', err);
  }
}
