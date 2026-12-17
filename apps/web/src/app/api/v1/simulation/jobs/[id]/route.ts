import { requireUser } from '@/server/auth';
import { json, route } from '@/server/http';
import { jobView } from '@/server/serialize';
import { loadJob, refreshJob } from '@/server/simulation-jobs';

export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async (_req, { params }) => {
  const user = await requireUser();
  const job = await refreshJob(await loadJob(params.id, user));
  return json({ job: jobView(job) });
});
