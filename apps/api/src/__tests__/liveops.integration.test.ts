import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Live-Ops Integration (Zero-Upload Config, Pods, Live Tables, Traffic & MRR)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  let gameId: string | null = null;
  let gameKey = '';
  let sdkClientKey = '';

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
      await prisma.liveTableSession.deleteMany({ where: { gameId } });
      await prisma.gameServerPod.deleteMany({ where: { gameId } });
      await prisma.gameMatchStatDaily.deleteMany({ where: { gameId } });
      await prisma.subscriptionPlanMetric.deleteMany({ where: { gameId } });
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

  it('updates live-ops settings into remote config and ingests authenticated pod/table/traffic/MRR telemetry', async () => {
    const admin = await loginAsAdmin();

    gameKey = `liveops-test-${Date.now()}`;
    const createGame = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey,
        displayName: 'LiveOps Test Arena',
        packageName: 'com.ess.liveopstest',
        platform: 'ANDROID',
        environment: 'PRODUCTION',
      },
    });
    expect(createGame.statusCode).toBe(201);
    const createdBody = createGame.json() as { game: { id: string }; issuedSdkClientKey: string };
    gameId = createdBody.game.id;
    sdkClientKey = createdBody.issuedSdkClientKey;

    // 1. Update Zero-Upload Live-Ops settings
    const loRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/ad-controls/games/${gameId}/live-ops`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        liveOpsConfig: {
          maintenanceMode: true,
          maintenanceMessage: 'Deploying season 2',
          coinMultiplier: 2.5,
          botWaitSeconds: 20,
          minSupportedVersion: '1.4.0',
          inGameAnnouncement: 'Double coins weekend live!',
        },
      },
    });
    expect(loRes.statusCode).toBe(200);
    const loJson = loRes.json() as {
      game: { adPolicy: { liveOpsConfig: { coinMultiplier: number; maintenanceMode: boolean } } };
      stagedConfigId: string;
    };
    expect(loJson.game.adPolicy.liveOpsConfig.maintenanceMode).toBe(true);
    expect(loJson.game.adPolicy.liveOpsConfig.coinMultiplier).toBe(2.5);
    expect(loJson.stagedConfigId).toBeTruthy();

    // 2. Reject unauthenticated SDK pod heartbeat
    const badPod = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/pods/heartbeat`,
      headers: { 'x-ess-sdk-key': 'wrong-key' },
      payload: { podKey: 'pod-1' },
    });
    expect(badPod.statusCode).toBe(401);

    // 3. Ingest authenticated pod heartbeat, tables sync, and telemetry + MRR
    const hbRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/pods/heartbeat`,
      headers: { 'x-ess-sdk-key': sdkClientKey },
      payload: {
        podKey: 'ap-south-pod-01',
        region: 'ap-south-1',
        status: 'HEALTHY',
        activePlayers: 120,
        activeTables: 30,
        cpuPercent: 42.5,
        memoryPercent: 58.1,
        latencyMs: 24,
      },
    });
    expect(hbRes.statusCode).toBe(200);

    const tblRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/tables/sync`,
      headers: { 'x-ess-sdk-key': sdkClientKey },
      payload: {
        podKey: 'ap-south-pod-01',
        tables: [
          { tableKey: 'tbl-101', modeKey: '2v2', status: 'ACTIVE', playerCount: 4, maxPlayers: 4 },
        ],
      },
    });
    expect(tblRes.statusCode).toBe(200);

    const telRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/telemetry/events`,
      headers: { 'x-ess-sdk-key': sdkClientKey },
      payload: {
        downloads: 50,
        matchesPlayed: 210,
        adsWatched: 145,
        activePlayers: 120,
        socialLogins: { GOOGLE: 35, GUEST: 15 },
        subscriptionPlanKey: 'vip_monthly',
        subscriptionPlanName: 'VIP Club Monthly',
        activeSubscribersDelta: 12,
        mrrMinorDelta: 5988,
        currencyCode: 'USD',
      },
    });
    expect(telRes.statusCode).toBe(200);

    // 4. Verify live-ops admin overview, traffic, and MRR queries return exact aggregates
    const ovRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/live-ops/overview?gameId=${gameId}`,
      headers: { cookie: admin.cookies },
    });
    expect(ovRes.statusCode).toBe(200);
    const ov = ovRes.json() as {
      summary: { onlinePlayersTotal: number; activeTablesCount: number };
      traffic: { totals: { downloads: number; matchesPlayed: number; socialLogins: Record<string, number> } };
      recurringMrr: { totalVipSubscribers: number };
    };
    expect(ov.summary.onlinePlayersTotal).toBe(120);
    expect(ov.summary.activeTablesCount).toBe(1);
    expect(ov.traffic.totals.downloads).toBe(50);
    expect(ov.traffic.totals.socialLogins.GOOGLE).toBe(35);
    expect(ov.recurringMrr.totalVipSubscribers).toBe(12);
  });
});
