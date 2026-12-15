import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Phase 1 API integration (Auth, RBAC, Game Registry, Publisher Discovery)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  const createdGameKeys: string[] = [];
  const createdUserEmails: string[] = [];

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env });
  });

  afterAll(async () => {
    for (const gameKey of createdGameKeys) {
      const game = await prisma.game.findUnique({ where: { gameKey } });
      if (game) {
        await prisma.auditLog.deleteMany({ where: { gameId: game.id } });
        await prisma.remoteConfigVersion.deleteMany({ where: { gameId: game.id } });
        await prisma.gameAdPolicy.deleteMany({ where: { gameId: game.id } });
        await prisma.publisherGameProfile.deleteMany({ where: { gameId: game.id } });
        await prisma.game.delete({ where: { id: game.id } });
      }
    }
    for (const email of createdUserEmails) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user) {
        await prisma.auditLog.deleteMany({ where: { actorUserId: user.id } });
        await prisma.userSession.deleteMany({ where: { userId: user.id } });
        await prisma.userRole.deleteMany({ where: { userId: user.id } });
        await prisma.user.delete({ where: { id: user.id } });
      }
    }
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  it('rejects unauthenticated access to publisher overview and enforces CSRF on login', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/v1/publisher/overview' });
    expect(unauth.statusCode).toBe(401);

    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'nobody@example.com', password: 'wrong' },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().code).toBe('CSRF_INVALID');
  });

  it('authenticates seeded SUPER_ADMIN, discovers auto-registered games, handles SDK heartbeat, and logs out', async () => {
    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    expect(csrfRes.statusCode).toBe(200);
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

    const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local';
    const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345';

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        cookie: csrfCookies,
        'x-csrf-token': csrfToken,
      },
      payload: { email: adminEmail, password: adminPassword },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json();
    expect(loginBody.roles).toContain('SUPER_ADMIN');
    const authCookies = extractCookies(loginRes.headers['set-cookie']);
    const nextCsrf = loginBody.csrfToken as string;

    const testKey = `test-game-${Date.now()}`;
    createdGameKeys.push(testKey);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: {
        cookie: authCookies,
        'x-csrf-token': nextCsrf,
      },
      payload: {
        gameKey: testKey,
        displayName: 'Phase One Test Title',
        packageName: 'com.ess.testtitle',
        platform: 'ANDROID',
        environment: 'DEVELOPMENT',
        unityVersion: '6000.3.29f1',
      },
    });

    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json();
    expect(createdBody.game.gameKey).toBe(testKey);
    expect(createdBody.game.publisherProfile.integrationHealth).toBe('NOT_CONFIGURED');
    expect(createdBody.issuedSdkClientKey).toMatch(/^ess_sdk_/);

    const gameId = createdBody.game.id as string;

    // Verify auto-created publisher detail, monetization, and initial DRAFT config
    const pubDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/games/${gameId}`,
      headers: { cookie: authCookies },
    });
    expect(pubDetailRes.statusCode).toBe(200);
    const detail = pubDetailRes.json();
    expect(detail.recentConfigs).toHaveLength(1);
    expect(detail.recentConfigs[0].status).toBe('DRAFT');
    expect(detail.recentConfigs[0].versionNumber).toBe('1');

    // Verify SDK heartbeat rejects invalid key and accepts valid issued key
    const badHeartbeat = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${testKey}/heartbeat`,
      headers: { 'x-ess-sdk-key': 'ess_sdk_invalid' },
      payload: { appVersion: '1.0.0', platform: 'ANDROID' },
    });
    expect(badHeartbeat.statusCode).toBe(401);

    const goodHeartbeat = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${testKey}/heartbeat`,
      headers: { 'x-ess-sdk-key': createdBody.issuedSdkClientKey },
      payload: { appVersion: '1.0.0', platform: 'ANDROID', configVersion: 1 },
    });
    expect(goodHeartbeat.statusCode).toBe(200);

    // Logout revokes session
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: authCookies,
        'x-csrf-token': nextCsrf,
      },
    });
    expect(logoutRes.statusCode).toBe(204);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: authCookies },
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it('enforces RBAC permission denials on VIEWER accounts and writes AuditLog', async () => {
    const viewerEmail = `viewer-${Date.now()}@ess-publisher.local`;
    createdUserEmails.push(viewerEmail);
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { key: 'VIEWER' } });
    const passwordHash = await argon2.hash('ViewerPass!12345', { type: argon2.argon2id });

    const viewer = await prisma.user.create({
      data: {
        email: viewerEmail,
        name: 'Viewer Test',
        passwordHash,
        status: 'ACTIVE',
      },
    });
    await prisma.userRole.create({
      data: { userId: viewer.id, roleId: viewerRole.id },
    });

    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { cookie: csrfCookies, 'x-csrf-token': csrfToken },
      payload: { email: viewerEmail, password: 'ViewerPass!12345' },
    });
    expect(loginRes.statusCode).toBe(200);
    const authCookies = extractCookies(loginRes.headers['set-cookie']);
    const authedCsrf = loginRes.json().csrfToken as string;

    const overviewRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/overview',
      headers: { cookie: authCookies },
    });
    expect(overviewRes.statusCode).toBe(200);

    const forbiddenCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: { gameKey: 'blocked-game', displayName: 'Blocked', platform: 'ANDROID' },
    });
    expect(forbiddenCreate.statusCode).toBe(403);
    expect(forbiddenCreate.json().code).toBe('FORBIDDEN');

    const deniedAudit = await prisma.auditLog.findFirst({
      where: { actorUserId: viewer.id, action: 'RBAC_PERMISSION_DENIED', status: 'DENIED' },
    });
    expect(deniedAudit).not.toBeNull();
  });
});
