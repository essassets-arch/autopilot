import { Redis } from 'ioredis';

export function createRedisClient(redisUrl: string): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 250, 2000),
  });

  client.on('error', () => {
    // Handled gracefully by callers and /health endpoint
  });

  return client;
}

export async function checkRedisHealth(redis: Redis): Promise<{ healthy: boolean; latencyMs: number | null }> {
  const started = Date.now();
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const pong = await redis.ping();
    return {
      healthy: pong === 'PONG',
      latencyMs: Date.now() - started,
    };
  } catch {
    return { healthy: false, latencyMs: null };
  }
}
