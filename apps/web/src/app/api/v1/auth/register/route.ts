import { z } from 'zod';
import { audit } from '@/server/audit';
import { createSession, hashPassword } from '@/server/auth';
import { db } from '@/server/db';
import { clientIp, conflict, json, readJson, route } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';

const Body = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(10, 'Password must be at least 10 characters').max(200),
});

export const POST = route(async (req) => {
  const ip = clientIp(req);
  rateLimit(`register:${ip}`, 5, 1 / 60);
  const body = await readJson(req, Body, 10_000);
  const existing = await db.user.findUnique({ where: { email: body.email } });
  if (existing) throw conflict('An account with this email already exists');
  const user = await db.user.create({
    data: { email: body.email, name: body.name, passwordHash: await hashPassword(body.password), lastLoginAt: new Date() },
  });
  await createSession(user.id, { userAgent: req.headers.get('user-agent'), ip });
  await audit({ userId: user.id, action: 'auth.register', ip });
  return json({ user: { id: user.id, email: user.email, name: user.name } }, 201);
});
