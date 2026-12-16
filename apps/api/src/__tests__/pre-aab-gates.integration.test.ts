import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Pre-AAB Release Gates Integration', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  let gameId: string | null = null;

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader)
      ? setCookieHeader
      : setCookieHeader
        ? [setCookieHeader]
        : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  async function loginAsAdmin() {
    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local';
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345';

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { cookie: csrfCookies, 'x-csrf-token': csrfToken },
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    return {
      cookies: extractCookies(res.headers['set-cookie']),
      csrf: (res.json() as { csrfToken: string }).csrfToken,
    };
  }

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env });
  });

  afterAll(async () => {
    if (gameId) {
      await prisma.preAabReleaseGate.deleteMany({ where: { gameId } });
      await prisma.auditLog.deleteMany({ where: { gameId } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId } });
      await prisma.game.delete({ where: { id: gameId } });
    }
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  it('blocks oversized or unconfigured production builds and records gate evaluations cleanly', async () => {
    const admin = await loginAsAdmin();
    const gRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey: `aabgate-test-${Date.now()}`,
        displayName: 'AAB Gate Arena',
        packageName: 'com.ess.aabgate',
        platform: 'ANDROID',
      },
    });
    expect(gRes.statusCode).toBe(201);
    gameId = (gRes.json() as { game: { id: string } }).game.id;

    // Evaluate oversized production build (> 200 MB) without published config -> BLOCKED
    const blockedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/play/aab-gates/evaluate',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameId,
        track: 'production',
        versionCode: 25,
        versionName: '2.5.0',
        aabSizeBytes: 220 * 1024 * 1024,
      },
    });
    expect(blockedRes.statusCode).toBe(201);
    const blocked = blockedRes.json() as {
      status: string;
      releaseBlocked: boolean;
      blockingReasons: string[];
    };
    expect(blocked.status).toBe('BLOCKED');
    expect(blocked.releaseBlocked).toBe(true);
    expect(blocked.blockingReasons.length).toBeGreaterThanOrEqual(2);

    // Verify list endpoint returns saved evaluation
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/play/aab-gates?gameId=${gameId}`,
      headers: { cookie: admin.cookies },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json() as { items: Array<{ versionCode: number; status: string }> };
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.versionCode).toBe(25);
  });
});
