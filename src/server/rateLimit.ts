import type { Request, Response, NextFunction } from 'express';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: { windowMs: number; maxRequests: number }) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
  }

  public check(key: string, nowMs: number = Date.now()): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? nowMs;
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs: oldest + this.windowMs,
      };
    }

    active.push(nowMs);
    this.buckets.set(key, active);

    // Prevent unbounded map growth in long-lived Cloud Run containers
    if (this.buckets.size > 5000) {
      for (const [bucketKey, timestamps] of this.buckets.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(bucketKey);
        }
      }
    }

    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetAtMs: (active[0] ?? nowMs) + this.windowMs,
    };
  }

  public reset(): void {
    this.buckets.clear();
  }
}

export function createRateLimitMiddleware(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
}) {
  const limiter = new SlidingWindowRateLimiter(options);
  const prefix = options.keyPrefix ?? 'api';

  return (req: Request, res: Response, next: NextFunction): void => {
    const forwarded = req.headers['x-forwarded-for'];
    const clientIp =
      typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : req.ip || req.socket.remoteAddress || 'unknown';

    const authUid = (res.locals.authUser as { uid?: string } | undefined)?.uid;
    const key = `${prefix}:${authUid ?? clientIp}`;
    const result = limiter.check(key);

    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));

    if (!result.allowed) {
      res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Too many requests. Please wait before retrying.',
        retryAfterSeconds: Math.max(1, Math.ceil((result.resetAtMs - Date.now()) / 1000)),
      });
      return;
    }

    next();
  };
}
