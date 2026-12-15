import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Phase 2 AdMob & Google OAuth Integration', () => {
  const env = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
    GOOGLE_OAUTH_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1:4100/api/v1/publisher/google-auth/callback',
  };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  let mode: 'AUTHORIZED' | 'LIMITED_403' | 'EXPIRED_TOKEN' = 'AUTHORIZED';
  let adUnitPostCount = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url === 'https://oauth2.googleapis.com/token') {
      const bodyStr = String(init?.body ?? '');
      if (bodyStr.includes('grant_type=refresh_token')) {
        if (mode === 'EXPIRED_TOKEN') {
          return new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'Token revoked' }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: 'refreshed-access-token',
            expires_in: 3600,
            scope:
              'openid email profile https://www.googleapis.com/auth/admob.readonly https://www.googleapis.com/auth/admob.monetization',
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          access_token: 'initial-access-token',
          refresh_token: 'initial-refresh-token',
          expires_in: 3600,
          token_type: 'Bearer',
          scope:
            'openid email profile https://www.googleapis.com/auth/admob.readonly https://www.googleapis.com/auth/admob.monetization',
        }),
        { status: 200 },
      );
    }

    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return new Response(
        JSON.stringify({
          sub: 'google-sub-phase2-test',
          email: 'publisher-test@ess.local',
        }),
        { status: 200 },
      );
    }

    if (url === 'https://oauth2.googleapis.com/revoke') {
      return new Response('', { status: 200 });
    }

    if (url.startsWith('https://admob.googleapis.com/v1/accounts')) {
      return new Response(
        JSON.stringify({
          account: [
            {
              name: 'accounts/pub-9999888877776666',
              publisherId: 'pub-9999888877776666',
              reportingTimeZone: 'Asia/Kolkata',
              currencyCode: 'USD',
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith('https://admob.googleapis.com/v1beta/accounts/pub-9999888877776666/apps')) {
      if (init?.method === 'POST') {
        if (mode === 'LIMITED_403') {
          return new Response(
            JSON.stringify({
              error: { code: 403, status: 'PERMISSION_DENIED', message: 'Limited access required' },
            }),
            { status: 403 },
          );
        }
        return new Response(
          JSON.stringify({
            name: 'accounts/pub-9999888877776666/apps/5555444433',
            appId: 'ca-app-pub-9999888877776666~5555444433',
            platform: 'ANDROID',
            manualAppInfo: { displayName: 'Phase2 Created App' },
            appApprovalState: 'IN_REVIEW',
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          apps: [
            {
              name: 'accounts/pub-9999888877776666/apps/1111222233',
              appId: 'ca-app-pub-9999888877776666~1111222233',
              platform: 'ANDROID',
              linkedAppInfo: {
                appStoreId: 'com.ess.phase2game',
                displayName: 'Phase 2 Game',
              },
              appApprovalState: 'APPROVED',
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith('https://admob.googleapis.com/v1beta/accounts/pub-9999888877776666/adUnits')) {
      if (init?.method === 'POST') {
        adUnitPostCount += 1;
        if (mode === 'LIMITED_403') {
          return new Response(
            JSON.stringify({
              error: {
                code: 403,
                status: 'PERMISSION_DENIED',
                message: 'Caller does not have access to admob.adUnits.create',
              },
            }),
            { status: 403 },
          );
        }
        const parsed = JSON.parse(String(init.body)) as {
          appId: string;
          displayName: string;
          adFormat: string;
          adTypes: string[];
          rewardSettings?: { unitAmount: string; unitType: string };
        };
        return new Response(
          JSON.stringify({
            name: 'accounts/pub-9999888877776666/adUnits/8888999900',
            adUnitId: 'ca-app-pub-9999888877776666/8888999900',
            appId: parsed.appId,
            displayName: parsed.displayName,
            adFormat: parsed.adFormat,
            adTypes: parsed.adTypes,
            rewardSettings: parsed.rewardSettings,
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ adUnits: [] }), { status: 200 });
    }

    if (url.includes('/mediationGroups')) {
      return new Response(JSON.stringify({ mediationGroups: [] }), { status: 200 });
    }

    if (url.includes('/adSources')) {
      return new Response(
        JSON.stringify({
          adSources: [{ name: 'accounts/pub-9999888877776666/adSources/1', adSourceId: '1', title: 'AdMob Network' }],
        }),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ error: { message: `Unhandled mock URL: ${url}` } }), { status: 404 });
  };

  let app: Awaited<ReturnType<typeof buildApp>>;
  const testGameKey = `phase2-game-${Date.now()}`;

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env, fetchFn: mockFetch });
  });

  afterAll(async () => {
    await prisma.idempotencyRecord.deleteMany({
      where: { scope: 'ADMOB_CREATE_AD_UNIT' },
    });
    const game = await prisma.game.findUnique({ where: { gameKey: testGameKey } });
    if (game) {
      await prisma.adPlacementMapping.deleteMany({
        where: { placement: { gameId: game.id } },
      });
      await prisma.adPlacement.deleteMany({ where: { gameId: game.id } });
      await prisma.auditLog.deleteMany({ where: { gameId: game.id } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId: game.id } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId: game.id } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId: game.id } });
    }
    const acc = await prisma.adMobAccount.findUnique({
      where: { publisherId: 'pub-9999888877776666' },
    });
    if (acc) {
      await prisma.syncJobRun.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.adMobAdUnit.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.adMobApp.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.mediationGroup.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.adMobAccount.delete({ where: { id: acc.id } });
    }
    if (game) {
      await prisma.game.delete({ where: { id: game.id } });
    }
    await prisma.syncJobRun.deleteMany({
      where: { provider: 'ADMOB', jobType: 'ADMOB_FULL_INVENTORY_SYNC' },
    });
    await prisma.googleConnection.deleteMany({
      where: { googleSubjectId: 'google-sub-phase2-test' },
    });
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  it('completes OAuth connection, syncs AdMob apps, creates real rewarded unit idempotently, and handles 403 limited access without fake units', async () => {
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

    // Register matching game with packageName com.ess.phase2game
    const gameRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        gameKey: testGameKey,
        displayName: 'Phase 2 Game',
        packageName: 'com.ess.phase2game',
        platform: 'ANDROID',
      },
    });
    expect(gameRes.statusCode).toBe(201);
    const gameId = gameRes.json().game.id as string;

    // 1. Start OAuth
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/connections/start',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: { scopeTier: 'MONETIZATION' },
    });
    expect(startRes.statusCode).toBe(200);
    const authUrl = new URL(startRes.json().authorizationUrl as string);
    const state = authUrl.searchParams.get('state')!;
    expect(state).toBeTruthy();

    // 2. Simulate Google OAuth callback
    const cbRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/google-auth/callback?code=mock-code&state=${encodeURIComponent(state)}`,
    });
    expect(cbRes.statusCode).toBe(302);
    expect(cbRes.headers.location).toContain('oauth=connected');

    // 3. Verify encrypted tokens are NOT exposed and account + auto-mapped app exist
    const accountsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/admob/accounts',
      headers: { cookie: authCookies },
    });
    expect(accountsRes.statusCode).toBe(200);
    const accountsBody = accountsRes.json();
    expect(accountsBody.connections).toHaveLength(1);
    expect(JSON.stringify(accountsBody)).not.toContain('initial-refresh-token');
    const connectionId = accountsBody.connections[0].id as string;
    const adMobAccountId = accountsBody.connections[0].adMobAccounts[0].id as string;

    const appsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/admob/apps',
      headers: { cookie: authCookies },
    });
    expect(appsRes.statusCode).toBe(200);
    const appsBody = appsRes.json();
    expect(appsBody.items).toHaveLength(1);
    expect(appsBody.items[0].gameId).toBe(gameId);
    const adMobAppId = appsBody.items[0].id as string;

    // 4. Reject invalid REWARDED unit without reward settings
    const invalidRewardRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/ad-units',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        adMobAccountId,
        adMobAppId,
        gameId,
        displayName: 'Bad Reward Unit',
        adFormat: 'REWARDED',
        adTypes: ['VIDEO'],
        placementKey: 'bad_reward',
      },
    });
    expect(invalidRewardRes.statusCode).toBe(400);

    // 5. Create real REWARDED ad unit + test idempotent replay
    const idemKey = `idem-test-${Date.now()}`;
    const createPayload = {
      adMobAccountId,
      adMobAppId,
      gameId,
      displayName: 'Double Coins Reward',
      adFormat: 'REWARDED',
      adTypes: ['RICH_MEDIA', 'VIDEO'],
      rewardItem: 'coins',
      rewardAmount: 50,
      placementKey: 'reward_double_coins',
      idempotencyKey: idemKey,
    };

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/ad-units',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: createPayload,
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().adUnit.googleAdUnitId).toBe('ca-app-pub-9999888877776666/8888999900');
    expect(createRes.json().configDraft.versionNumber).toBe('2');
    expect(adUnitPostCount).toBe(1);

    // Replay same idempotencyKey -> returns 200 without calling Google API again
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/ad-units',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: createPayload,
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().idempotentReplay).toBe(true);
    expect(adUnitPostCount).toBe(1);

    // 6. Test 403 limited-access handling creates NO fake unit
    mode = 'LIMITED_403';
    const limitedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/ad-units',
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
      payload: {
        adMobAccountId,
        adMobAppId,
        gameId,
        displayName: 'Blocked Banner Unit',
        adFormat: 'BANNER',
        adTypes: ['RICH_MEDIA'],
        placementKey: 'home_banner',
      },
    });
    expect(limitedRes.statusCode).toBe(403);
    expect(limitedRes.json().code).toBe('ADMOB_LIMITED_ACCESS_403');
    expect(limitedRes.json().guidance).toContain('admob.monetization');

    const inventoryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/admob/ad-units',
      headers: { cookie: authCookies },
    });
    expect(inventoryRes.statusCode).toBe(200);
    expect(inventoryRes.json().items).toHaveLength(1);
    expect(inventoryRes.json().items[0].googleCapabilities.canRenameRemotely).toBe(false);

    // 7. Disconnect revokes token cleanly
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/publisher/admob/connections/${connectionId}`,
      headers: { cookie: authCookies, 'x-csrf-token': authedCsrf },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json().status).toBe('REVOKED');
  });
});
