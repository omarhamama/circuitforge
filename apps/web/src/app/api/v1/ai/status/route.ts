import { requireUser } from '@/server/auth';
import { aiStatus } from '@/server/ai';
import { json, route } from '@/server/http';

export const dynamic = 'force-dynamic';

/** Whether the assistant is available, and which model answers (no endpoint or key). */
export const GET = route(async () => {
  await requireUser();
  return json(aiStatus());
});
