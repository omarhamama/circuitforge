import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from './http-error';
import { rateLimit, resetRateLimits } from './rate-limit';

describe('rateLimit', () => {
  beforeEach(() => resetRateLimits());

  it('allows a burst up to capacity, then rejects with 429', () => {
    const t = 1_000_000;
    for (let i = 0; i < 3; i++) rateLimit('k', 3, 1, t);
    try {
      rateLimit('k', 3, 1, t);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(429);
    }
  });

  it('refills over time and keys are independent', () => {
    const t = 2_000_000;
    rateLimit('a', 1, 0.5, t);
    expect(() => rateLimit('a', 1, 0.5, t + 1000)).toThrow();
    expect(() => rateLimit('a', 1, 0.5, t + 3000)).not.toThrow();
    expect(() => rateLimit('b', 1, 0.5, t)).not.toThrow();
  });
});
