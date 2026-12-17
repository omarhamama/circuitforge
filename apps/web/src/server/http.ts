import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError, type ZodType } from 'zod';
import { ApiError } from './http-error';

export { ApiError };

export const badRequest = (message: string, details?: unknown) => new ApiError(400, 'BAD_REQUEST', message, details);
export const unauthorized = () => new ApiError(401, 'UNAUTHORIZED', 'Sign in required');
export const forbidden = (message = 'You do not have access to this resource') => new ApiError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Resource') => new ApiError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string, details?: unknown) => new ApiError(409, 'CONFLICT', message, details);

export function json<T>(data: T, init?: number | ResponseInit): NextResponse {
  return NextResponse.json(data, typeof init === 'number' ? { status: init } : init);
}

function errorResponse(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', details: err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })) } },
      { status: 422 },
    );
  }
  console.error('[api] unhandled error', err);
  return NextResponse.json({ error: { code: 'INTERNAL', message: 'Internal server error' } }, { status: 500 });
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF defense in depth (cookies are also SameSite=Lax): a mutating request
 * from a browser must come from our own origin.
 */
export function assertSameOrigin(req: NextRequest): void {
  if (!MUTATING.has(req.method)) return;
  const origin = req.headers.get('origin');
  const allowed = new Set<string>([req.nextUrl.origin]);
  if (process.env.APP_ORIGIN) allowed.add(process.env.APP_ORIGIN.replace(/\/$/, ''));
  const host = req.headers.get('host');
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (origin) {
    if (!allowed.has(origin)) throw forbidden('Cross-origin request rejected');
    return;
  }
  if (req.headers.get('sec-fetch-site') === 'cross-site') throw forbidden('Cross-site request rejected');
}

type RouteContext<P> = { params: Promise<P> };
type Handler<P> = (req: NextRequest, ctx: { params: P }) => Promise<Response>;

/** Wraps a route handler with origin checks and uniform error handling. */
export function route<P = Record<string, never>>(handler: Handler<P>) {
  return async (req: NextRequest, ctx: RouteContext<P>): Promise<Response> => {
    try {
      assertSameOrigin(req);
      const params = ctx?.params ? await ctx.params : ({} as P);
      return await handler(req, { params });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

const MAX_JSON_BYTES = 6 * 1024 * 1024;

export async function readJson<T>(req: NextRequest, schema: ZodType<T>, maxBytes = MAX_JSON_BYTES): Promise<T> {
  const length = Number(req.headers.get('content-length') ?? '0');
  if (length > maxBytes) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${maxBytes} bytes`);
  const text = await req.text();
  if (text.length > maxBytes) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${maxBytes} bytes`);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest('Body must be valid JSON');
  }
  return schema.parse(body);
}

/**
 * Client address for rate limiting and audit logs. Proxy headers are only
 * trusted when TRUST_PROXY=1 (set behind nginx, which overwrites X-Real-IP);
 * otherwise a client could spoof them to dodge rate limits.
 */
export function clientIp(req: NextRequest): string {
  if (process.env.TRUST_PROXY !== '1') return 'direct';
  return req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}
