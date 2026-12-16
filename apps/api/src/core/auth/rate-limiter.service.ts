import { RateLimiterMemory, RateLimiterRedis, type RateLimiterAbstract } from 'rate-limiter-flexible';
import type { Redis } from 'ioredis';

export interface LoginRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingPoints?: number;
}

export type RateLimitBucket =
  | 'login'
  | 'mfa'
  | 'publicAuth'
  | 'sdk'
  | 'ssv'
  | 'apiMutation'
  | 'apiRead';

export interface BucketSpec {
  points: number;
  durationSec: number;
  blockDurationSec: number;
}

export type RateLimitOverrides = Partial<Record<RateLimitBucket, Partial<BucketSpec>>>;

const DEFAULT_BUCKET_SPECS: Record<RateLimitBucket, BucketSpec> = {
  login: { points: 10, durationSec: 60 * 15, blockDurationSec: 60 * 5 },
  mfa: { points: 8, durationSec: 60 * 10, blockDurationSec: 60 * 10 },
  publicAuth: { points: 60, durationSec: 60, blockDurationSec: 120 },
  sdk: { points: 300, durationSec: 60, blockDurationSec: 60 },
  ssv: { points: 180, durationSec: 60, blockDurationSec: 60 },
  apiMutation: { points: 120, durationSec: 60, blockDurationSec: 60 },
  apiRead: { points: 600, durationSec: 60, blockDurationSec: 30 },
};

interface BucketLimiterPair {
  redisLimiter: RateLimiterRedis | null;
  memoryFallback: RateLimiterMemory;
}

export class RateLimitService {
  private readonly buckets: Record<RateLimitBucket, BucketLimiterPair>;
  private readonly isTest: boolean;

  constructor(redis: Redis | null, isTest = false, overrides: RateLimitOverrides = {}) {
    this.isTest = isTest;
    const entries = (Object.keys(DEFAULT_BUCKET_SPECS) as RateLimitBucket[]).map((bucket) => {
      const spec: BucketSpec = {
        ...DEFAULT_BUCKET_SPECS[bucket],
        ...(overrides[bucket] ?? {}),
      };
      const memoryFallback = new RateLimiterMemory({
        keyPrefix: `ess_mem_${bucket}`,
        points: spec.points,
        duration: spec.durationSec,
        blockDuration: spec.blockDurationSec,
      });
      const redisLimiter = redis
        ? new RateLimiterRedis({
            storeClient: redis,
            keyPrefix: `ess_pub:rl:${bucket}`,
            points: spec.points,
            duration: spec.durationSec,
            blockDuration: spec.blockDurationSec,
            insuranceLimiter: memoryFallback,
          })
        : null;

      return [bucket, { redisLimiter, memoryFallback }] as const;
    });

    this.buckets = Object.fromEntries(entries) as Record<RateLimitBucket, BucketLimiterPair>;
  }

  private getLimiter(bucket: RateLimitBucket): RateLimiterAbstract {
    const pair = this.buckets[bucket];
    return pair.redisLimiter && !this.isTest ? pair.redisLimiter : pair.memoryFallback;
  }

  async consumeBucket(bucket: RateLimitBucket, key: string): Promise<LoginRateLimitResult> {
    const limiter = this.getLimiter(bucket);
    try {
      const res = await limiter.consume(key);
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingPoints: res.remainingPoints,
      };
    } catch (err) {
      if (err && typeof err === 'object' && 'msBeforeNext' in err) {
        const ms = Number((err as { msBeforeNext: number }).msBeforeNext);
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)),
          remainingPoints: 0,
        };
      }
      throw err;
    }
  }

  async resetBucket(bucket: RateLimitBucket, key: string): Promise<void> {
    const limiter = this.getLimiter(bucket);
    try {
      await limiter.delete(key);
    } catch {
      // Non-fatal cleanup
    }
  }

  async consumeLoginAttempt(ip: string, email: string): Promise<LoginRateLimitResult> {
    return this.consumeBucket('login', `${ip}:${email.toLowerCase()}`);
  }

  async resetLoginAttempt(ip: string, email: string): Promise<void> {
    await this.resetBucket('login', `${ip}:${email.toLowerCase()}`);
  }

  async consumeMfaAttempt(ip: string, targetKey: string): Promise<LoginRateLimitResult> {
    return this.consumeBucket('mfa', `${ip}:${targetKey.toLowerCase()}`);
  }

  async resetMfaAttempt(ip: string, targetKey: string): Promise<void> {
    await this.resetBucket('mfa', `${ip}:${targetKey.toLowerCase()}`);
  }
}
