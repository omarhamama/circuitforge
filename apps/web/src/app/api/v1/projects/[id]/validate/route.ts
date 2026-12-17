import { z } from 'zod';
import { library as baseLibrary, libraryWithProjectParts } from '@circuitforge/component-library';
import { buildCircuitIR, buildConnectivity, runErc } from '@circuitforge/schematic-engine';
import { getCurrentUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { readStoredDocument } from '@/server/store';
import { parseProjectDocument } from '@/server/documents';
import { json, notFound, readJson, route } from '@/server/http';

const Body = z.object({ document: z.unknown().optional() });

/** ERC + simulation readiness for the saved document, or for a supplied one. */
export const POST = route<{ id: string }>(async (req, { params }) => {
  const user = await getCurrentUser();
  const { project } = await requireProjectAccess(params.id, user, 'viewer');
  const body = await readJson(req, Body);
  let raw = body.document;
  if (raw === undefined) {
    const stored = await readStoredDocument(project.id);
    if (!stored) throw notFound('Project document');
    raw = stored.raw;
  }
  const doc = parseProjectDocument(raw);
  // The library plus the project's imported parts.
  const library = libraryWithProjectParts(baseLibrary, doc.library);
  const connectivity = buildConnectivity(doc, library);
  const erc = runErc(doc, connectivity, library);
  const simulation = buildCircuitIR(doc, connectivity, library);
  return json({
    nets: connectivity.nets.map((n) => ({ id: n.id, name: n.name, isGround: n.isGround, pins: n.pins.map((p) => `${p.reference}.${p.pinNumber}`) })),
    erc,
    simulation: { ready: simulation.ir !== null, diagnostics: simulation.diagnostics },
  });
});
