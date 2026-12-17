import { requireUser } from '@/server/auth';
import { db } from '@/server/db';
import { conflict, json, notFound, route } from '@/server/http';
import { jobView } from '@/server/serialize';
import { loadJob, refreshJob } from '@/server/simulation-jobs';

export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async (_req, { params }) => {
  const user = await requireUser();
  const job = await refreshJob(await loadJob(params.id, user));
  if (job.status !== 'SUCCEEDED') throw conflict(`Job is ${jobView(job).status}`, { job: jobView(job) });
  const result = await db.simulationResult.findUnique({ where: { jobId: job.id } });
  if (!result?.payload) throw notFound('Simulation result');
  return json({ job: jobView(job), payload: result.payload, bindings: job.bindings });
});
