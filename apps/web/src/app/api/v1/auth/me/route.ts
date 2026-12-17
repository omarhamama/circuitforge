import { getCurrentUser } from '@/server/auth';
import { json, route, unauthorized } from '@/server/http';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const user = await getCurrentUser();
  if (!user) throw unauthorized();
  return json({ user });
});
