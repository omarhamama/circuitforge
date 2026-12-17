import { z } from 'zod';
import { audit } from '@/server/audit';
import { createSession, getDummyHash, verifyPassword } from '@/server/auth';
import { db } from '@/server/db';
import { ApiError, clientIp, json, readJson, route } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';

const Body = z.object({
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().max(200),
});

export const POST = route(async (req) => {
  const ip = clientIp(req);
  rateLimit(`login-ip:${ip}`, 20, 1 / 15);
  const body = await readJson(req, Body, 10_000);
  rateLimit(`login-email:${body.email}`, 8, 1 / 30);
  const user = await db.user.findUnique({ where: { email: body.email } });
  // Always run one scrypt so response time doesn't reveal whether the email exists.
  const ok = user ? await verifyPassword(body.password, user.passwordHash) : (await verifyPassword(body.password, await getDummyHash()), false);
  if (!user || !ok) {
    await audit({ userId: user?.id ?? null, action: 'auth.login_failed', metadata: { email: body.email }, ip });
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await createSession(user.id, { userAgent: req.headers.get('user-agent'), ip });
  await audit({ userId: user.id, action: 'auth.login', ip });
  return json({ user: { id: user.id, email: user.email, name: user.name } });
});
