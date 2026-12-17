import { z } from 'zod';
import { library as baseLibrary, libraryWithProjectParts } from '@circuitforge/component-library';
import { bomToCsv, buildBom, buildCircuitIR, buildConnectivity, renderSpice } from '@circuitforge/schematic-engine';
import { renderSheetSvg } from '@/features/editor/render/svg';
import { getCurrentUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { db } from '@/server/db';
import { readStoredDocument } from '@/server/store';
import { parseProjectDocument } from '@/server/documents';
import { ApiError, notFound, readJson, route } from '@/server/http';
import { safeFileName } from '@/lib/utils';

const Body = z.object({
  format: z.enum(['json', 'spice', 'bom', 'svg']),
  sheetId: z.string().max(64).optional(),
  document: z.unknown().optional(),
});

/** attachment header: an ASCII fallback plus the real name (RFC 5987) so accented and Arabic names survive. */
function disposition(name: string, ext: string) {
  const full = `${safeFileName(name)}.${ext}`;
  const ascii = full.replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || `project.${ext}`;
  return `attachment; filename="${ascii.startsWith('.') ? `project${ascii}` : ascii}"; filename*=UTF-8''${encodeURIComponent(full)}`;
}

/** Server-side export of the saved (or supplied) document. */
export const POST = route<{ id: string }>(async (req, { params }) => {
  const user = await getCurrentUser();
  const { project } = await requireProjectAccess(params.id, user, 'public');
  const body = await readJson(req, Body);
  let raw = body.document;
  if (raw === undefined) {
    const stored = await readStoredDocument(project.id);
    if (!stored) throw notFound('Project document');
    raw = stored.raw;
  }
  const doc = { ...parseProjectDocument(raw), meta: { name: project.name, description: project.description } };
  // The library plus the project's imported parts.
  const library = libraryWithProjectParts(baseLibrary, doc.library);
  const send = (content: string, type: string, ext: string) =>
    new Response(content, {
      headers: {
        'content-type': `${type}; charset=utf-8`,
        'content-disposition': disposition(project.name, ext),
        'x-content-type-options': 'nosniff',
      },
    });
  switch (body.format) {
    case 'json':
      return send(JSON.stringify(doc, null, 2), 'application/json', 'circuitforge.json');
    case 'bom':
      return send(bomToCsv(buildBom(doc, library)), 'text/csv', 'bom.csv');
    case 'svg': {
      const sheet = doc.schematic.sheets.find((s) => s.id === (body.sheetId ?? doc.schematic.activeSheetId)) ?? doc.schematic.sheets[0]!;
      return send(renderSheetSvg(sheet, library, { theme: 'print' }), 'image/svg+xml', 'svg');
    }
    case 'spice': {
      const build = buildCircuitIR(doc, buildConnectivity(doc, library), library);
      if (!build.ir) throw new ApiError(422, 'CIRCUIT_INVALID', 'The circuit cannot be netlisted', build.diagnostics);
      return send(renderSpice(build.ir), 'text/plain', 'cir');
    }
  }
});
