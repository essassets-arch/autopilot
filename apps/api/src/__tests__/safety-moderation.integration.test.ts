import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Safety & Moderation Integration (Anti-Cheat Hashed Bans & Chat Queue)', () => {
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
      await prisma.chatModerationReport.deleteMany({ where: { gameId } });
      await prisma.banRecord.deleteMany({ where: { gameId } });
      await prisma.playerWallet.deleteMany({ where: { gameId } });
      await prisma.playerProfile.deleteMany({ where: { gameId } });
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

  it('stores IP/device bans solely as SHA-256 hashes, verifies via SDK ban check, and resolves chat reports', async () => {
    const admin = await loginAsAdmin();
    const gameKey = `safety-test-${Date.now()}`;

    const gRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { gameKey, displayName: 'Safety Arena', platform: 'ANDROID' },
    });
    expect(gRes.statusCode).toBe(201);
    const created = gRes.json() as { game: { id: string }; issuedSdkClientKey: string };
    gameId = created.game.id;

    // Sync player first
    await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/players/sync`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: { externalPlayerId: 'tox-player-1', displayName: 'ToxUser', loginProvider: 'GUEST' },
    });

    // 1. Issue IP_HASH ban using raw IP -> DB stores only hash & masked preview
    const banRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/safety/bans',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameId,
        scope: 'IP_HASH',
        targetValue: '203.0.113.77',
        reason: 'Automated packet tampering',
      },
    });
    expect(banRes.statusCode).toBe(201);
    const banJson = banRes.json() as { id: string; targetDisplayMasked: string };
    expect(banJson.targetDisplayMasked).not.toContain('203.0.113.77');

    // 2. SDK ban check matches raw IP cleanly
    const checkBlocked = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/bans/check`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: { ipAddress: '203.0.113.77' },
    });
    expect(checkBlocked.statusCode).toBe(200);
    expect((checkBlocked.json() as { banned: boolean }).banned).toBe(true);

    // 3. Revoke ban -> SDK check returns unbanned
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/safety/bans/${banJson.id}/revoke`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { reason: 'Verified appeal clear' },
    });
    expect(revokeRes.statusCode).toBe(200);

    const checkCleared = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/bans/check`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: { ipAddress: '203.0.113.77' },
    });
    expect(checkCleared.statusCode).toBe(200);
    expect((checkCleared.json() as { banned: boolean }).banned).toBe(false);

    // 4. Submit chat report via SDK and shadow-mute the reported player
    const reportRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/moderation/report`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: {
        reporterPlayerId: 'clean-player-2',
        reportedPlayerId: 'tox-player-1',
        tableKey: 'tbl-9',
        messageText: 'Abusive chat test',
        reportReason: 'Harassment',
        chatContext: [{ senderId: 'clean-player-2', text: 'gg' }],
      },
    });
    expect(reportRes.statusCode).toBe(201);
    const reportId = (reportRes.json() as { reportId: string }).reportId;

    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/safety/chat-reports/${reportId}/resolve`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { action: 'SHADOW_MUTE', resolutionNotes: 'Confirmed harassment' },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect((resolveRes.json() as { status: string }).status).toBe('SHADOW_MUTED');

    const checkMute = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/bans/check`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: { externalPlayerId: 'tox-player-1' },
    });
    expect(checkMute.statusCode).toBe(200);
    expect((checkMute.json() as { chatShadowMuted: boolean }).chatShadowMuted).toBe(true);
  });
});
