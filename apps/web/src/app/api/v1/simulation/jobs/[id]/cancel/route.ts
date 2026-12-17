import { requireUser } from '@/server/auth';
import { db } from '@/server/db';
import { json, route } from '@/server/http';
import { jobView } from '@/server/serialize';
import { simulationService } from '@/server/simulation-client';
import { TERMINAL_DB, loadJob, refreshJob } from '@/server/simulation-jobs';

export const POST = route<{ id: string }>(async (_req, { params }) => {
  const user = await requireUser();
  let job = await loadJob(params.id, user);
  if (!TERMINAL_DB.has(job.status)) {
    if (job.engineJobId) {
      await simulationService.cancel(job.engineJobId);
      job = await refreshJob(job);
    } else {
      job = await db.simulationJob.update({
        where: { id: job.id },
        data: { status: 'CANCELLED', finishedAt: new Date(), error: { code: 'CANCELLED', message: 'Cancelled before it started' } },
      });
    }
  }
  return json({ job: jobView(job) });
});
