import { z } from 'zod';
import { library as baseLibrary, libraryWithProjectParts } from '@circuitforge/component-library';
import { requireProjectAccess } from '@/server/access';
import { AI_MODES, AiLocaleSchema, AiProviderError, aiProvider, assist } from '@/server/ai';
import { audit } from '@/server/audit';
import { requireUser } from '@/server/auth';
import { parseProjectDocument } from '@/server/documents';
import { ApiError, clientIp, json, readJson, route } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const Diag = z.object({ severity: z.enum(['error', 'warning', 'info']), code: z.string().max(64), message: z.string().max(1000), id: z.string().max(400) }).passthrough();

const Body = z.object({
  projectId: z.string().uuid(),
  document: z.unknown(),
  mode: z.enum(AI_MODES),
  prompt: z.string().trim().min(1).max(4000),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(8000) }))
    .max(12)
    .default([]),
  extras: z
    .object({
      results: z.string().max(4000).optional(),
      diagnostics: z.array(Diag).max(40).optional(),
      drc: z.array(z.string().max(300)).max(40).optional(),
    })
    .default({}),
  /** Interface language: the model writes its message in it. */
  locale: AiLocaleSchema,
});

const PROVIDER_STATUS: Record<string, number> = { AI_AUTH: 502, AI_RATE_LIMITED: 429, AI_TIMEOUT: 504, AI_UNAVAILABLE: 503, AI_REFUSED: 422, AI_TRUNCATED: 502, AI_DEGENERATE: 502, AI_BAD_RESPONSE: 502, AI_ERROR: 502 };

/**
 * Asks the assistant about the submitted document. The reply's operations are
 * dry-run here and returned with their validation; nothing is applied
 * server-side, and the API key stays on the server.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  rateLimit(`ai:${user.id}`, 6, 0.1);
  const body = await readJson(req, Body);
  const { project } = await requireProjectAccess(body.projectId, user, 'viewer');
  const available = aiProvider();
  if (!available.ok) throw new ApiError(503, 'AI_NOT_CONFIGURED', available.reason);
  const doc = { ...parseProjectDocument(body.document), meta: { name: project.name, description: project.description } };
  // The library plus the project's imported parts.
  const library = libraryWithProjectParts(baseLibrary, doc.library);
  const started = Date.now();
  try {
    const result = await assist(available.provider, library, {
      doc,
      mode: body.mode,
      prompt: body.prompt,
      history: body.history,
      extras: { results: body.extras.results, diagnostics: body.extras.diagnostics as never, drc: body.extras.drc },
      locale: body.locale,
    });
    await audit({
      userId: user.id,
      action: 'ai.assist',
      targetType: 'project',
      targetId: project.id,
      ip: clientIp(req),
      // Metadata only — prompts and replies are not logged.
      metadata: { mode: body.mode, locale: body.locale, provider: available.config.provider, model: result.model, operations: result.reply.operations.length, inputTokens: result.usage?.inputTokens ?? null, outputTokens: result.usage?.outputTokens ?? null, ms: Date.now() - started },
    });
    return json({ ...result, provider: available.config.provider });
  } catch (err) {
    if (err instanceof AiProviderError) throw new ApiError(PROVIDER_STATUS[err.code] ?? 502, err.code, err.message);
    throw err;
  }
});
