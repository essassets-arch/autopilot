import { getEnv } from './config/env.js';
import { createPrismaClient } from './config/prisma.js';
import { createRedisClient } from './config/redis.js';
import { buildApp } from './app.js';

async function main() {
  const env = getEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  try {
    await redis.connect();
  } catch {
    // Redis reconnects lazily; /health exposes degraded status if unavailable
  }

  const app = await buildApp({ prisma, redis, env });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down API server');
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: env.API_HOST, port: env.API_PORT });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
