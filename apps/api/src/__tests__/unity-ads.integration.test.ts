import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Unity Ads Monetization v2 Integration', () => {
  const env = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
  };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const testOrgId = '99887766554433';
  const testGameKey = `unity-test-game-${Date.now()}`;
  let placementPostCount = 0;
  let rejectCreds = false;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.startsWith(`https://services.api.unity.com/ads/publisher/public/v1/organizations/${testOrgId}`)) {
      if (rejectCreds) {
        return new Response(
          JSON.stringify({ code: 'UNAUTHORIZED', message: 'Invalid service account secret' }),
          { status: 401 },
        );
      }

      if (url.endsWith('/applications') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify([
            {
              id: 'uapp-1111-2222-3333-444444444444',
              name: 'Unity Test Game',
              gameId: 800999111,
              platform: 'Android',
              iconUrl: null,
              projectId: 'proj-aaaa-bbbb',
              storeId: 'com.ess.unitytestgame',
              store: 'GooglePlay',
              testMode: 'forceOff',
              kidsSettings: false,
              coppa: false,
              mixedAudience: false,
            },
          ]),
          { status: 200 },
        );
      }

      if (url.includes('/applications/uapp-1111-2222-3333-444444444444/test-mode') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as { testMode: 'forceAll' | 'forceOff' | null };
        return new Response(
          JSON.stringify({
            id: 'uapp-1111-2222-3333-444444444444',
            gameId: 800999111,
            testMode: body.testMode,
          }),
          { status: 200 },
        );
      }

      if (
        url.includes('/applications/uapp-1111-2222-3333-444444444444/placements') &&
        (!init?.method || init.method === 'GET')
      ) {
        if (url.includes('isArchived=true')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: 'uplc-1111-aaaa-bbbb-000000000001',
              key: 'Rewarded_Android',
              name: 'Rewarded Android',
              gameId: 800999111,
              adFormat: 'rewarded',
              status: 'active',
              applicationId: 'uapp-1111-2222-3333-444444444444',
              archivedAt: null,
              createdAt: '2026-12-15T00:00:00.000Z',
              updatedAt: '2026-12-15T00:00:00.000Z',
            },
          ]),
          { status: 200 },
        );
      }

      if (
        url.includes('/applications/uapp-1111-2222-3333-444444444444/placements') &&
        init?.method === 'POST'
      ) {
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; adFormat: string };
        const isDry = url.includes('dryrun=true');
        if (!isDry) {
          placementPostCount += 1;
        }
        return new Response(
          JSON.stringify({
            id: isDry ? 'dryrun-uuid-preview' : 'uplc-2222-bbbb-cccc-000000000002',
            key: body.name.replace(/\s+/g, '_'),
            name: body.name,
            gameId: 800999111,
            adFormat: body.adFormat,
            status: 'active',
            applicationId: 'uapp-1111-2222-3333-444444444444',
            archivedAt: null,
            createdAt: '2026-12-15T00:00:00.000Z',
            updatedAt: '2026-12-15T00:00:00.000Z',
          }),
          { status: 201 },
        );
      }

      if (url.includes('/placements/uplc-2222-bbbb-cccc-000000000002') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }

      if (url.includes('/placements/uplc-2222-bbbb-cccc-000000000002/restore') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ status: 'active' }), { status: 200 });
      }

      if (url.endsWith('/test-devices')) {
        return new Response(
          JSON.stringify([
            {
              id: 'dev-1',
              platform: 'Android',
              name: 'QA Pixel',
              advertisingId: '11112222-3333-4444-5555-666677778888',
            },
          ]),
          { status: 200 },
        );
      }
    }

    if (url.startsWith(`https://monetization.api.unity.com/stats/v1/operate/organizations/${testOrgId}`)) {
      const csv = [
        'Date,source_game_id,platform,country,placement,adrequest_count,available_sum,start_count,view_count,revenue_sum',
        '2026-12-14T00:00:00.000Z,800999111,android,US,Rewarded_Android,1200,900,850,810,12.50',
        '2026-12-14T00:00:00.000Z,800999111,android,IN,Rewarded_Android,800,600,500,480,2.50',
      ].join('\n');
      return new Response(csv, {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8' },
      });
    }

    return new Response(JSON.stringify({ message: `Unhandled mock URL: ${url}` }), { status: 404 });
  };

  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env, fetchFn: mockFetch });
  });

  afterAll(async () => {
    await prisma.idempotencyRecord.deleteMany({
      where: { scope: 'UNITY_ADS_CREATE_PLACEMENT' },
    });
    const conn = await prisma.unityAdsConnection.findUnique({
      where: { organizationId: testOrgId },
    });
    if (conn) {
      await prisma.unityAdsDailyMetric.deleteMany({ where: { connectionId: conn.id } });
      await prisma.unityAdsSyncRun.deleteMany({ where: { unityAdsConnectionId: conn.id } });
      await prisma.unityAdsPlacement.deleteMany({
        where: { unityAdsApp: { connectionId: conn.id } },
      });
      await prisma.unityAdsApp.deleteMany({ where: { connectionId: conn.id } });
      await prisma.unityAdsConnection.delete({ where: { id: conn.id } });
    }
    const game = await prisma.game.findUnique({ where: { gameKey: testGameKey } });
    if (game) {
      await prisma.auditLog.deleteMany({ where: { gameId: game.id } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId: game.id } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId: game.id } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId: game.id } });
      await prisma.game.delete({ where: { id: game.id } });
    }
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader)
      ? setCookieHeader
      : setCookieHeader
        ? [setCookieHeader]
        : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  it('connects Unity org securely, syncs apps/placements/stats CSV, enforces dryrun/idempotency, and disconnects cleanly', async () => {
    // 1. Unauthenticated access rejected
    const unauthRes = await app.inject({ method: 'GET', url: '/api/v1/publisher/unity-ads/overview' });
    expect(unauthRes.statusCode).toBe(401);

    // 2. Admin login
    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { cookie: csrfCookies, 'x-csrf-token': csrfToken },
      payload: {
        email: process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local',
        password: process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const authCookies = extractCookies(loginRes.headers['set-cookie']);
    const authedCsrf = loginRes.json().csrfToken as string;

    // 3. Register ESS game matching com.ess.unitytestgame
    const gameRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        gameKey: testGameKey,
        displayName: 'Unity Test Game',
        packageName: 'com.ess.unitytestgame',
        platform: 'ANDROID',
      },
    });
    expect(gameRes.statusCode).toBe(201);
    const essGameId = gameRes.json().game.id as string;

    // 4. Reject invalid upstream credentials before saving
    rejectCreds = true;
    const badConnect = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/unity-ads/connections',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        organizationId: testOrgId,
        keyId: 'sa-key-test-1234',
        secretKey: 'super-secret-do-not-leak',
      },
    });
    expect(badConnect.statusCode).toBe(401);
    rejectCreds = false;

    // 5. Connect Unity Cloud org cleanly & verify no secret leaked in response
    const connectRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/unity-ads/connections',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        organizationId: testOrgId,
        organizationName: 'ESS Unity Test Org',
        keyId: 'sa-key-test-1234',
        secretKey: 'super-secret-do-not-leak',
        statsApiKey: 'stats-api-key-do-not-leak',
      },
    });
    expect(connectRes.statusCode).toBe(200);
    const connectBody = connectRes.json();
    expect(JSON.stringify(connectBody)).not.toContain('super-secret-do-not-leak');
    expect(JSON.stringify(connectBody)).not.toContain('stats-api-key-do-not-leak');
    expect(connectBody.connection.hasManageCredentials).toBe(true);
    expect(connectBody.connection.hasStatsApiKey).toBe(true);
    expect(connectBody.sync.appsSynced).toBe(1);
    expect(connectBody.sync.placementsSynced).toBe(1);
    expect(connectBody.sync.statsRowsSynced).toBe(2);
    const connectionId = connectBody.connection.id as string;

    // 6. Verify auto-mapping + overview payload + stats aggregation
    const overviewRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/unity-ads/overview',
      headers: { cookie: authCookies },
    });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json();
    expect(JSON.stringify(overview)).not.toContain('super-secret-do-not-leak');
    expect(JSON.stringify(overview)).not.toContain('stats-api-key-do-not-leak');
    const syncedApp = overview.apps.find((a: { unityAppId: string }) => a.unityAppId === 'uapp-1111-2222-3333-444444444444');
    expect(syncedApp).toBeTruthy();
    expect(syncedApp.gameId).toBe(essGameId);

    const statsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/unity-ads/stats?gameId=${essGameId}&startDate=2026-12-01&endDate=2026-12-31`,
      headers: { cookie: authCookies },
    });
    expect(statsRes.statusCode).toBe(200);
    const statsBody = statsRes.json();
    expect(statsBody.totals.revenueUsd).toBe('15.00');
    expect(statsBody.totals.starts).toBe('1350');
    expect(statsBody.byCountry).toHaveLength(2);

    // 7. Dry-run placement creation does NOT hit live create mutation counter or DB
    const dryRunRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/unity-ads/placements',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        unityAdsAppId: syncedApp.id,
        name: 'Double Coins Preview',
        adFormat: 'rewarded',
        dryrun: true,
      },
    });
    expect(dryRunRes.statusCode).toBe(200);
    expect(dryRunRes.json().dryRun).toBe(true);
    expect(placementPostCount).toBe(0);

    // 8. Live placement creation with idempotency
    const idemKey = `test-unity-plc-${Date.now()}`;
    const createPlacement1 = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/unity-ads/placements',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        unityAdsAppId: syncedApp.id,
        name: 'Double Coins Live',
        adFormat: 'rewarded',
        idempotencyKey: idemKey,
      },
    });
    expect(createPlacement1.statusCode).toBe(201);
    expect(placementPostCount).toBe(1);
    const placementId = createPlacement1.json().placement.id as string;

    const createPlacementReplay = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/unity-ads/placements',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        unityAdsAppId: syncedApp.id,
        name: 'Double Coins Live',
        adFormat: 'rewarded',
        idempotencyKey: idemKey,
      },
    });
    expect(createPlacementReplay.statusCode).toBe(200);
    expect(createPlacementReplay.json().idempotentReplay).toBe(true);
    expect(placementPostCount).toBe(1);

    // 9. Test mode toggle + Archive & Restore placement
    const testModeRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/unity-ads/apps/${syncedApp.id}/test-mode`,
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: { testMode: 'forceAll' },
    });
    expect(testModeRes.statusCode).toBe(200);
    expect(testModeRes.json().testMode).toBe('forceAll');

    const archiveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/unity-ads/placements/${placementId}/archive`,
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {},
    });
    expect(archiveRes.statusCode).toBe(200);
    expect(archiveRes.json().status).toBe('ARCHIVED');

    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/unity-ads/placements/${placementId}/restore`,
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {},
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(restoreRes.json().status).toBe('ACTIVE');

    // 10. Disconnect clears credentials cleanly
    const disconnectRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/unity-ads/connections/${connectionId}/disconnect`,
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {},
    });
    expect(disconnectRes.statusCode).toBe(200);
    expect(disconnectRes.json().status).toBe('REVOKED');
    expect(disconnectRes.json().hasManageCredentials).toBe(false);
    expect(disconnectRes.json().hasStatsApiKey).toBe(false);
  });
});
