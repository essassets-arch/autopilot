import { RateLimiterMemory, RateLimiterRedis, type RateLimiterAbstract } from 'rate-limiter-flexible';
import type { Redis } from 'ioredis';

export interface LoginRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class RateLimitService {
  private readonly redisLimiter: RateLimiterRedis | null;
  private readonly memoryFallback: RateLimiterMemory;
  private readonly isTest: boolean;

  constructor(redis: Redis | null, isTest = false) {
    this.isTest = isTest;
    this.memoryFallback = new RateLimiterMemory({
      keyPrefix: 'ess_login_mem',
      points: 10,
      duration: 60 * 15,
      blockDuration: 60 * 5,
    });

    if (redis) {
      this.redisLimiter = new RateLimiterRedis({
        storeClient: redis,
        keyPrefix: 'ess_pub:rl:login',
        points: 10,
        duration: 60 * 15,
        blockDuration: 60 * 5,
        insuranceLimiter: this.memoryFallback,
      });
    } else {
      this.redisLimiter = null;
    }
  }

  async consumeLoginAttempt(ip: string, email: string): Promise<LoginRateLimitResult> {
    const compositeKey = `${ip}:${email.toLowerCase()}`;
    const limiter: RateLimiterAbstract =
      this.redisLimiter && !this.isTest ? this.redisLimiter : this.memoryFallback;

    try {
      await limiter.consume(compositeKey);
      return { allowed: true, retryAfterSeconds: 0 };
    } catch (err) {
      if (err && typeof err === 'object' && 'msBeforeNext' in err) {
        const ms = Number((err as { msBeforeNext: number }).msBeforeNext);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)) };
      }
      throw err;
    }
  }

  async resetLoginAttempt(ip: string, email: string): Promise<void> {
    const compositeKey = `${ip}:${email.toLowerCase()}`;
    const limiter: RateLimiterAbstract =
      this.redisLimiter && !this.isTest ? this.redisLimiter : this.memoryFallback;
    try {
      await limiter.delete(compositeKey);
    } catch {
      // Non-fatal cleanup
    }
  }
}
