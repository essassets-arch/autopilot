import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';
import { encryptSecret } from '../core/secrets/crypto.service.js';

function utcTodayDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

async function loginWithCsrf(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  password: string,
) {
  const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
  const csrfCookie = csrfRes.cookies.find((c) => c.name === 'ess_pub_csrf');
  const csrfToken = csrfRes.json<{ csrfToken: string }>().csrfToken;
  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: {
      cookie: `ess_pub_csrf=${csrfCookie!.value}`,
      'x-csrf-token': csrfToken,
    },
    payload: { email, password },
  });
  expect(loginRes.statusCode).toBe(200);
  const sessCookie = loginRes.cookies.find((c) => c.name === 'ess_pub_session');
  return {
    cookie: `ess_pub_session=${sessCookie!.value}; ess_pub_csrf=${csrfCookie!.value}`,
    csrfToken,
  };
}

describe('Phase 3 Integration (Play Track Portfolio, Smart Alerts & Notification Bell, AdMob vs Unity Network Reconciliation)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const suffix = String(Date.now());
  const adminEmail = `p3-admin-${suffix}@ess.local`;
  const viewerEmail = `p3-viewer-${suffix}@ess.local`;
  const pass = 'Phase3Secret#2026!';
  const createdGameIds: string[] = [];
  const createdUserEmails = [adminEmail, viewerEmail];
  const createdRuleIds: string[] = [];
  const createdPlayLinkIds: string[] = [];
  let gPlayConnId: string | null = null;
  let gAdMobConnId: string | null = null;
  let adMobAccId: string | null = null;
  let uConnId: string | null = null;
  let app: Awaited<ReturnType<typeof buildApp>>;

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/edits') && !url.includes('/tracks') && !url.includes('/listings')) {
      return new Response(JSON.stringify({ id: `edit-${suffix}`, expiryTimeSeconds: '9999999999' }), {
        status: 200,
      });
    }
    if (url.includes('/tracks')) {
      return new Response(
        JSON.stringify({
          tracks: [
            { track: 'internal', releases: [{ name: '1.2.0-int', versionCodes: ['120'], status: 'completed' }] },
            { track: 'beta', releases: [{ name: '1.1.5-beta', versionCodes: ['115'], status: 'inProgress', userFraction: 0.25 }] },
            { track: 'production', releases: [{ name: '1.1.0', versionCodes: ['110'], status: 'completed' }] },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('/listings')) {
      return new Response(
        JSON.stringify({ listings: [{ language: 'en-US', title: 'Phase 3 Arena' }] }),
        { status: 200 },
      );
    }
    if (url.includes('/reviews')) {
      return new Response(
        JSON.stringify({
          reviews: [
            {
              reviewId: `rev-${suffix}-1`,
              authorName: 'Tester One',
              comments: [{ userComment: { text: 'Great game!', starRating: 5 } }],
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('playdeveloperreporting.googleapis.com')) {
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env, fetchFn: mockFetch });
  });

  afterAll(async () => {
    await prisma.notificationEvent.deleteMany({
      where: {
        OR: [
          { gameId: { in: createdGameIds } },
          { ruleId: { in: createdRuleIds } },
          { dedupKey: { contains: gPlayConnId ?? '__none__' } },
          { dedupKey: { contains: uConnId ?? '__none__' } },
        ],
      },
    });
    if (createdRuleIds.length > 0) {
      await prisma.alertRule.deleteMany({ where: { id: { in: createdRuleIds } } });
    }
    await prisma.revenueReconciliation.deleteMany({
      where: { OR: [{ gameId: { in: createdGameIds } }, { scopeKey: { in: createdGameIds } }] },
    });
    if (createdPlayLinkIds.length > 0) {
      await prisma.playTrackSnapshot.deleteMany({ where: { playAppLinkId: { in: createdPlayLinkIds } } });
      await prisma.playReview.deleteMany({ where: { playAppLinkId: { in: createdPlayLinkIds } } });
      await prisma.playVitalsDaily.deleteMany({ where: { playAppLinkId: { in: createdPlayLinkIds } } });
      await prisma.playReleaseEdit.deleteMany({ where: { playAppLinkId: { in: createdPlayLinkIds } } });
      await prisma.playAppLink.deleteMany({ where: { id: { in: createdPlayLinkIds } } });
    }
    await prisma.unityAdsDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.unityAdsPlacement.deleteMany({ where: { unityAdsApp: { gameId: { in: createdGameIds } } } });
    await prisma.unityAdsApp.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (uConnId) {
      await prisma.unityAdsSyncRun.deleteMany({ where: { unityAdsConnectionId: uConnId } });
      await prisma.unityAdsConnection.deleteMany({ where: { id: uConnId } });
    }
    await prisma.adMobDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (adMobAccId) {
      await prisma.adMobAdUnit.deleteMany({ where: { adMobAccountId: adMobAccId } });
    }
    await prisma.adMobApp.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (adMobAccId) {
      await prisma.adMobAccount.deleteMany({ where: { id: adMobAccId } });
    }
    if (gPlayConnId) await prisma.googleConnection.deleteMany({ where: { id: gPlayConnId } });
    if (gAdMobConnId) await prisma.googleConnection.deleteMany({ where: { id: gAdMobConnId } });
    await prisma.syncJobRun.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.preAabReleaseGate.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.gameAdPolicy.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.publisherGameProfile.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.auditLog.deleteMany({ where: { actorEmail: { in: createdUserEmails } } });
    await prisma.userSession.deleteMany({ where: { user: { email: { in: createdUserEmails } } } });
    await prisma.userRole.deleteMany({ where: { user: { email: { in: createdUserEmails } } } });
    await prisma.user.deleteMany({ where: { email: { in: createdUserEmails } } });
    await prisma.game.deleteMany({ where: { id: { in: createdGameIds } } });
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  it('syncs Play track portfolio, evaluates/deduplicates/auto-resolves Smart Alerts with RBAC, and reconciles AdMob vs Unity without double-counting', async () => {
    const hash = await argon2.hash(pass, { type: argon2.argon2id });
    const [superRole, viewerRole] = await Promise.all([
      prisma.role.findUnique({ where: { key: 'SUPER_ADMIN' } }),
      prisma.role.findUnique({ where: { key: 'VIEWER' } }),
    ]);
    const adminUser = await prisma.user.create({
      data: { email: adminEmail, name: 'Phase3 Admin', passwordHash: hash, status: 'ACTIVE' },
    });
    const viewerUser = await prisma.user.create({
      data: { email: viewerEmail, name: 'Phase3 Viewer', passwordHash: hash, status: 'ACTIVE' },
    });
    await prisma.userRole.createMany({
      data: [
        { userId: adminUser.id, roleId: superRole!.id },
        { userId: viewerUser.id, roleId: viewerRole!.id },
      ],
    });

    const game = await prisma.game.create({
      data: {
        gameKey: `p3-game-${suffix}`,
        displayName: `Phase 3 Arena ${suffix}`,
        packageName: `com.ess.phase3.${suffix}`,
        platform: 'ANDROID',
        status: 'ACTIVE',
      },
    });
    createdGameIds.push(game.id);
    await prisma.publisherGameProfile.create({ data: { gameId: game.id } });

    const futureExpiry = new Date(Date.now() + 3600_000);
    const encPlayToken = encryptSecret(
      JSON.stringify({
        accessToken: 'play-tok',
        refreshToken: 'play-ref',
        expiryDateMs: futureExpiry.getTime(),
        tokenType: 'Bearer',
        scope: 'https://www.googleapis.com/auth/androidpublisher',
      }),
      env.ENCRYPTION_MASTER_KEY,
      'v1',
      `PLAY:p3-play-${suffix}`,
    );
    const gPlay = await prisma.googleConnection.create({
      data: {
        provider: 'PLAY',
        googleSubjectId: `p3-play-${suffix}`,
        googleAccountEmail: `p3play-${suffix}@ess.local`,
        grantedScopes: ['https://www.googleapis.com/auth/androidpublisher'],
        encryptedTokens: encPlayToken,
        encryptionKeyVersion: 'v1',
        tokenExpiresAt: futureExpiry,
        status: 'CONNECTED',
        connectedByUserId: adminUser.id,
      },
    });
    gPlayConnId = gPlay.id;

    const playLink = await prisma.playAppLink.create({
      data: {
        gameId: game.id,
        connectionId: gPlay.id,
        packageName: `com.ess.phase3.${suffix}`,
      },
    });
    createdPlayLinkIds.push(playLink.id);

    const encAdMobToken = encryptSecret(
      JSON.stringify({
        accessToken: 'admob-tok',
        refreshToken: 'admob-ref',
        expiryDateMs: futureExpiry.getTime(),
        tokenType: 'Bearer',
        scope: 'https://www.googleapis.com/auth/admob.readonly',
      }),
      env.ENCRYPTION_MASTER_KEY,
      'v1',
      `ADMOB:p3-admob-${suffix}`,
    );
    const gAdMob = await prisma.googleConnection.create({
      data: {
        provider: 'ADMOB',
        googleSubjectId: `p3-admob-${suffix}`,
        googleAccountEmail: `p3admob-${suffix}@ess.local`,
        grantedScopes: ['https://www.googleapis.com/auth/admob.readonly'],
        encryptedTokens: encAdMobToken,
        encryptionKeyVersion: 'v1',
        tokenExpiresAt: futureExpiry,
        status: 'CONNECTED',
        connectedByUserId: adminUser.id,
      },
    });
    gAdMobConnId = gAdMob.id;

    const adMobAcc = await prisma.adMobAccount.create({
      data: {
        connectionId: gAdMob.id,
        publisherId: `pub-p3-${suffix}`,
        resourceName: `accounts/pub-p3-${suffix}`,
        currencyCode: 'USD',
        reportingTimeZone: 'UTC',
      },
    });
    adMobAccId = adMobAcc.id;

    const adMobApp = await prisma.adMobApp.create({
      data: {
        adMobAccountId: adMobAcc.id,
        gameId: game.id,
        googleAppId: `ca-app-pub-p3-${suffix}~1`,
        resourceName: `accounts/pub-p3-${suffix}/apps/1`,
        displayName: 'Phase 3 AdMob App',
        platform: 'ANDROID',
      },
    });

    const uConn = await prisma.unityAdsConnection.create({
      data: {
        organizationId: `999${suffix.slice(-7)}`,
        organizationName: 'P3 Org',
        encryptedCredentials: encryptSecret('{}', env.ENCRYPTION_MASTER_KEY, 'v1', 'u-p3'),
        hasManageCredentials: true,
        hasStatsApiKey: true,
        status: 'CONNECTED',
        connectedByUserId: adminUser.id,
      },
    });
    uConnId = uConn.id;

    const uApp = await prisma.unityAdsApp.create({
      data: {
        connectionId: uConn.id,
        gameId: game.id,
        unityAppId: `u-app-${suffix}`,
        unityGameId: `99${suffix.slice(-5)}`,
        displayName: 'Phase 3 Unity App',
        platform: 'Android',
      },
    });

    await prisma.unityAdsPlacement.create({
      data: {
        unityAdsAppId: uApp.id,
        unityPlacementUuid: `upl-${suffix}`,
        placementKey: 'Rewarded_Android',
        displayName: 'Rewarded',
        adFormat: 'REWARDED',
        status: 'ACTIVE',
      },
    });

    const today = utcTodayDate();
    await prisma.adMobDailyMetric.createMany({
      data: [
        {
          adMobAccountId: adMobAcc.id,
          gameId: game.id,
          adMobAppId: adMobApp.id,
          reportDate: today,
          reportType: 'NETWORK',
          adFormat: 'REWARDED',
          countryCode: 'US',
          platform: 'ANDROID',
          currencyCode: 'USD',
          reportingTimeZone: 'UTC',
          dimensionHash: `p3-net-${suffix}`,
          estimatedEarningsMicros: 12_000_000n,
          impressions: 3000n,
          adRequests: 3500n,
          matchedRequests: 3200n,
          clicks: 90n,
        },
        {
          adMobAccountId: adMobAcc.id,
          gameId: game.id,
          adMobAppId: adMobApp.id,
          reportDate: today,
          reportType: 'MEDIATION',
          adFormat: 'REWARDED',
          adSourceName: 'Unity Ads Bidding',
          countryCode: 'US',
          platform: 'ANDROID',
          currencyCode: 'USD',
          reportingTimeZone: 'UTC',
          dimensionHash: `p3-med-${suffix}`,
          estimatedEarningsMicros: 3_500_000n,
          impressions: 700n,
          adRequests: 800n,
          matchedRequests: 750n,
          clicks: 20n,
        },
      ],
    });

    await prisma.unityAdsDailyMetric.create({
      data: {
        connectionId: uConn.id,
        gameId: game.id,
        unityAdsAppId: uApp.id,
        reportDate: today,
        unityGameId: `99${suffix.slice(-5)}`,
        countryCode: 'US',
        platform: 'Android',
        placementKey: 'Rewarded_Android',
        dimensionHash: `p3-u-${suffix}`,
        estimatedRevenueMicros: 4_000_000n,
        adRequests: 900n,
        availableCount: 800n,
        starts: 500n,
        views: 460n,
      },
    });

    // Seed high crash rate in PlayVitalsDaily so custom alert triggers cleanly
    const vitalsRow = await prisma.playVitalsDaily.create({
      data: {
        playAppLinkId: playLink.id,
        metricDate: today,
        countryCode: 'US',
        dimensionHash: `p3-vit-${suffix}`,
        crashRatePpm: 22_000,
        userPerceivedCrashRatePpm: 22_000,
        anrRatePpm: 1_000,
      },
    });

    const adminAuth = await loginWithCsrf(app, adminEmail, pass);
    const viewerAuth = await loginWithCsrf(app, viewerEmail, pass);

    // 1. Play Portfolio Sync & Track Snapshot Persistence
    const portSyncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/play/portfolio/sync',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
      payload: { gameIds: [game.id] },
    });
    expect(portSyncRes.statusCode).toBe(200);
    const portSyncBody = portSyncRes.json();
    expect(portSyncBody.succeededCount).toBe(1);

    const playOvRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/play/overview',
      headers: { cookie: adminAuth.cookie },
    });
    expect(playOvRes.statusCode).toBe(200);
    const matrixRow = playOvRes.json().portfolioMatrix.find((r: { gameId: string }) => r.gameId === game.id);
    expect(matrixRow).toBeDefined();
    expect(matrixRow.tracks.internal.latestVersionCode).toBe('120');
    expect(matrixRow.tracks.beta.userFraction).toBe(0.25);
    expect(matrixRow.tracks.production.latestVersionCode).toBe('110');
    expect(matrixRow.reviews.unanswered).toBe(1);
    expect(matrixRow.listingComplete).toBe(true);

    // 2. Smart Alerts + RBAC + Dedup + Auto-Resolve
    const viewerRulesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/alerts/rules',
      headers: { cookie: viewerAuth.cookie },
    });
    expect(viewerRulesRes.statusCode).toBe(200);

    const viewerCreateDenied = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/alerts/rules',
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {
        name: 'Denied Rule',
        metricType: 'CRASH_RATE_PPM',
        severity: 'CRITICAL',
        thresholdNumeric: 10000,
      },
    });
    expect(viewerCreateDenied.statusCode).toBe(403);

    const createRuleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/alerts/rules',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
      payload: {
        name: `Crash Guard ${suffix}`,
        metricType: 'CRASH_RATE_PPM',
        severity: 'CRITICAL',
        gameId: game.id,
        thresholdNumeric: 15000,
        lookbackHours: 48,
        cooldownMinutes: 60,
      },
    });
    expect(createRuleRes.statusCode).toBe(200);
    const createdRuleId = createRuleRes.json<{ id: string }>().id;
    createdRuleIds.push(createdRuleId);

    const evalRes1 = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/alerts/evaluate',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
    });
    expect(evalRes1.statusCode).toBe(200);

    const evalRes2 = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/alerts/evaluate',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
    });
    expect(evalRes2.statusCode).toBe(200);

    const notifRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/alerts/notifications?gameId=${game.id}`,
      headers: { cookie: adminAuth.cookie },
    });
    expect(notifRes.statusCode).toBe(200);
    const ruleAlerts = notifRes
      .json()
      .items.filter((i: { ruleId: string }) => i.ruleId === createdRuleId);
    expect(ruleAlerts.length).toBe(1);
    expect(ruleAlerts[0].severity).toBe('CRITICAL');
    expect(ruleAlerts[0].status).toBe('ACTIVE');

    // Viewer cannot resolve alert (403)
    const viewerResolveDenied = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/alerts/notifications/${ruleAlerts[0].id}`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: { status: 'RESOLVED' },
    });
    expect(viewerResolveDenied.statusCode).toBe(403);

    // Clear high crash rate and verify evaluator auto-resolves
    await prisma.playVitalsDaily.update({
      where: { id: vitalsRow.id },
      data: { crashRatePpm: 500, userPerceivedCrashRatePpm: 500 },
    });
    const evalClearRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/alerts/evaluate',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
    });
    expect(evalClearRes.statusCode).toBe(200);

    const notifAfterClear = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/alerts/notifications?gameId=${game.id}`,
      headers: { cookie: adminAuth.cookie },
    });
    const resolvedAlert = notifAfterClear
      .json()
      .items.find((i: { ruleId: string }) => i.ruleId === createdRuleId);
    expect(resolvedAlert.status).toBe('RESOLVED');

    // Custom rule delete works
    const delCustomRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/publisher/alerts/rules/${createdRuleId}`,
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
    });
    expect(delCustomRes.statusCode).toBe(200);

    // 3. Network Comparison & Reconciliation without Mediation Double-Counting
    const netRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/analytics/networks?datePreset=last_7_days&gameId=${game.id}`,
      headers: { cookie: adminAuth.cookie },
    });
    expect(netRes.statusCode).toBe(200);
    const netBody = netRes.json();
    expect(netBody.providers.adMob.revenueUsd).toBe('12.00');
    expect(netBody.providers.adMob.impressions).toBe('3000');
    expect(netBody.providers.unityAds.revenueUsd).toBe('4.00');
    expect(netBody.providers.unityAds.starts).toBe('500');
    expect(netBody.providers.reconciledTotalUsd).toBe('16.00');
    expect(netBody.providers.mediationOverlap.unityInAdMobMediationDetected).toBe(true);
    expect(netBody.providers.mediationOverlap.mediationUnityUsd).toBe('3.50');
    expect(netBody.byGame[0].status).toBe('MEDIATION_OVERLAP_RISK');

    const recRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/analytics/reconcile',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
      payload: { datePreset: 'last_7_days', gameId: game.id },
    });
    expect(recRes.statusCode).toBe(200);
    expect(recRes.json().snapshotsUpserted).toBeGreaterThanOrEqual(1);
    expect(recRes.json().overlapDaysDetected).toBeGreaterThanOrEqual(1);
  });
});
