import 'server-only';
import type { EngineJobView, JobStatus } from '@circuitforge/shared-types';
import type { Prisma, SimulationJob, SimulationStatus } from '@/generated/prisma/client';
import { requireProjectAccess } from './access';
import type { SessionUser } from './auth';
import { db } from './db';
import { ApiError, notFound } from './http';
import { simulationService } from './simulation-client';

const TO_DB: Record<JobStatus, SimulationStatus> = {
  queued: 'QUEUED',
  running: 'RUNNING',
  succeeded: 'SUCCEEDED',
  failed: 'FAILED',
  cancelled: 'CANCELLED',
  timed_out: 'TIMED_OUT',
};

export const TERMINAL_DB: ReadonlySet<SimulationStatus> = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT']);

const MAX_INLINE_RESULT_BYTES = 20 * 1024 * 1024;

function engineUpdate(view: EngineJobView): Prisma.SimulationJobUpdateInput {
  return {
    status: TO_DB[view.status],
    log: view.log,
    error: (view.error ?? undefined) as Prisma.InputJsonValue | undefined,
    startedAt: view.startedAt ? new Date(view.startedAt) : undefined,
    finishedAt: view.finishedAt ? new Date(view.finishedAt) : undefined,
  };
}

/**
 * Brings a job row up to date with the simulation service and, on success,
 * persists the result payload (the service forgets jobs after an hour).
 */
export async function refreshJob(job: SimulationJob): Promise<SimulationJob> {
  if (TERMINAL_DB.has(job.status) || !job.engineJobId) return job;
  let view: EngineJobView;
  try {
    view = await simulationService.get(job.engineJobId);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'NOT_FOUND') {
      return db.simulationJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', finishedAt: new Date(), error: { code: 'ENGINE_ERROR', message: 'The simulation service no longer has this job (it may have restarted)' } },
      });
    }
    throw err;
  }
  if (view.status === 'succeeded') {
    const existing = await db.simulationResult.findUnique({ where: { jobId: job.id }, select: { id: true } });
    if (!existing) {
      const payload = await simulationService.result(job.engineJobId);
      const text = JSON.stringify(payload);
      if (text.length > MAX_INLINE_RESULT_BYTES) {
        return db.simulationJob.update({
          where: { id: job.id },
          data: { ...engineUpdate(view), status: 'FAILED', error: { code: 'OUTPUT_TOO_LARGE', message: 'Result is too large to store; reduce the time range or increase the step' } },
        });
      }
      await db.simulationResult
        .create({ data: { jobId: job.id, payload: payload as unknown as Prisma.InputJsonValue, sizeBytes: text.length } })
        .catch((err: { code?: string }) => {
          if (err.code !== 'P2002') throw err; // created by a concurrent poll
        });
    }
  }
  return db.simulationJob.update({ where: { id: job.id }, data: engineUpdate(view) });
}

/** Loads a job the caller may see (via read access to its project). */
export async function loadJob(id: string, user: SessionUser): Promise<SimulationJob> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Simulation job');
  const job = await db.simulationJob.findUnique({ where: { id } });
  if (!job) throw notFound('Simulation job');
  await requireProjectAccess(job.projectId, user, 'viewer');
  return job;
}
