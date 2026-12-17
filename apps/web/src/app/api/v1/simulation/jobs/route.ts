import { z } from 'zod';
import { library as baseLibrary, libraryWithProjectParts } from '@circuitforge/component-library';
import { buildCircuitIR, buildConnectivity, renderSpice } from '@circuitforge/schematic-engine';
import type { Prisma } from '@/generated/prisma/client';
import { requireUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { parseProjectDocument } from '@/server/documents';
import { ApiError, json, readJson, route } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';
import { jobView } from '@/server/serialize';
import { simulationService } from '@/server/simulation-client';

export const dynamic = 'force-dynamic';

const Body = z.object({
  projectId: z.string().uuid(),
  document: z.unknown(),
  documentRevision: z.number().int().min(0).optional(),
  /**
   * Live readback: logic levels of the bridged nets from a running logic /
   * firmware simulation, solved as a DC operating point.
   */
  bridgeLevels: z
    .record(z.string().max(64), z.union([z.literal(0), z.literal(1)]))
    .refine((r) => Object.keys(r).length <= 64, 'At most 64 bridged nets')
    .optional(),
});

/** Job rows for live readbacks are kept apart from the project's regular results. */
const LIVE_ANALYSIS = 'op-live';

/**
 * Starts a simulation. The server re-derives connectivity and the circuit IR
 * from the submitted document itself (never trusting a client netlist).
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  rateLimit(`sim:${user.id}`, 20, 0.5);
  const body = await readJson(req, Body);
  const { project } = await requireProjectAccess(body.projectId, user, 'viewer');
  const doc = { ...parseProjectDocument(body.document), meta: { name: project.name, description: project.description } };
  // The library plus the project's imported parts.
  const library = libraryWithProjectParts(baseLibrary, doc.library);
  const build = buildCircuitIR(doc, buildConnectivity(doc, library), library, body.bridgeLevels ? { bridgeLevels: body.bridgeLevels } : {});
  if (!build.ir) {
    throw new ApiError(422, 'CIRCUIT_INVALID', 'The circuit cannot be simulated', build.diagnostics);
  }
  const netlist = renderSpice(build.ir);
  let job = await db.simulationJob.create({
    data: {
      projectId: project.id,
      userId: user.id,
      analysis: body.bridgeLevels ? LIVE_ANALYSIS : build.ir.analysis.type,
      ir: build.ir as unknown as Prisma.InputJsonValue,
      bindings: build.bindings as unknown as Prisma.InputJsonValue,
      netlist,
      documentRevision: body.documentRevision ?? null,
    },
  });
  try {
    const engine = await simulationService.submit(build.ir);
    job = await db.simulationJob.update({ where: { id: job.id }, data: { engineJobId: engine.id, netlist: engine.netlist || netlist } });
  } catch (err) {
    const error =
      err instanceof ApiError ? { code: err.code, message: err.message, ...(err.details ? { detail: String(err.details) } : {}) } : { code: 'ENGINE_ERROR', message: 'Failed to submit the job' };
    job = await db.simulationJob.update({ where: { id: job.id }, data: { status: 'FAILED', error, finishedAt: new Date() } });
  }
  return json({ job: jobView(job) }, 201);
});

export const GET = route(async (req) => {
  const user = await requireUser();
  const projectId = req.nextUrl.searchParams.get('projectId') ?? '';
  const { project } = await requireProjectAccess(projectId, user, 'viewer');
  const status = req.nextUrl.searchParams.get('status');
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 10) || 10));
  const jobs = await db.simulationJob.findMany({
    where: { projectId: project.id, analysis: { not: LIVE_ANALYSIS }, ...(status === 'succeeded' ? { status: 'SUCCEEDED' as const } : {}) },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return json({ jobs: jobs.map(jobView) });
});
