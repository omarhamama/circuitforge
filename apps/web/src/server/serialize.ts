import 'server-only';
import type { ComponentDefinition } from '@circuitforge/component-library';
import type { Project, SimulationJob } from '@/generated/prisma/client';
import type { Access } from './access';

export function projectView(p: Project, access: Access) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    visibility: p.visibility,
    archived: p.archivedAt !== null,
    archivedAt: p.archivedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    lastOpenedAt: p.lastOpenedAt,
    hasThumbnail: p.thumbnailSvg !== null,
    access,
  };
}
export type ProjectView = ReturnType<typeof projectView>;

/** Definitions minus the executable SPICE builder. */
export function componentView(def: ComponentDefinition) {
  const { simulation, ...rest } = def;
  return { ...rest, simulation: simulation ? { description: simulation.description, supported: true } : { supported: false } };
}

const STATUS = {
  QUEUED: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  TIMED_OUT: 'timed_out',
} as const;

export function jobView(job: SimulationJob) {
  return {
    id: job.id,
    projectId: job.projectId,
    status: STATUS[job.status],
    analysis: job.analysis,
    netlist: job.netlist,
    log: job.log ?? '',
    error: job.error,
    documentRevision: job.documentRevision,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}
