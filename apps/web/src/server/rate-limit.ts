import { ApiError } from './http-error';

/**
 * Token-bucket rate limiter. In-memory, so limits are per server instance;
 * multi-instance deployments should back this with Redis (see docs/architecture).
 *
 * CF_RELAX_RATE_LIMITS=1 raises every capacity 1000× for local end-to-end
 * test runs. It is ignored when NODE_ENV=production.
 */
interface Bucket {
  tokens: number;
  updated: number;
}

const buckets = new Map<string, Bucket>();

function relaxed(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.CF_RELAX_RATE_LIMITS === '1';
}

export function rateLimit(key: string, capacity: number, refillPerSecond: number, now = Date.now()): void {
  const cap = relaxed() ? capacity * 1000 : capacity;
  const refill = relaxed() ? refillPerSecond * 1000 : refillPerSecond;
  const bucket = buckets.get(key) ?? { tokens: cap, updated: now };
  bucket.tokens = Math.min(cap, bucket.tokens + ((now - bucket.updated) / 1000) * refill);
  bucket.updated = now;
  if (bucket.tokens < 1) {
    buckets.set(key, bucket);
    const retry = Math.ceil((1 - bucket.tokens) / refill);
    throw new ApiError(429, 'RATE_LIMITED', `Too many requests. Try again in ${retry}s.`);
  }
  bucket.tokens -= 1;
  buckets.set(key, bucket);
  if (buckets.size > 50_000) {
    for (const [k, b] of buckets) if (now - b.updated > 3_600_000) buckets.delete(k);
  }
}

export function resetRateLimits(): void {
  buckets.clear();
}
