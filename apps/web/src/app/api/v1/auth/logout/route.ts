import { audit } from '@/server/audit';
import { destroySession, getCurrentUser } from '@/server/auth';
import { clientIp, json, route } from '@/server/http';

export const POST = route(async (req) => {
  const user = await getCurrentUser();
  await destroySession();
  if (user) await audit({ userId: user.id, action: 'auth.logout', ip: clientIp(req) });
  return json({ ok: true });
});
