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

describe('Phase 2 Monetization & Remote Rollout Integration (AdMob Unit Filters, Unity Assessment, Sync Reliability, Config Adoption)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const suffix = String(Date.now());
  const adminEmail = `p2-admin-${suffix}@ess.local`;
  const createdGameIds: string[] = [];
  let gConnId: string | null = null;
  let adMobAccId: string | null = null;
  let uConnId: string | null = null;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env });
  });

  afterAll(async () => {
    await prisma.syncJobRun.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (adMobAccId) {
      await prisma.syncJobRun.deleteMany({ where: { adMobAccountId: adMobAccId } });
    }
    if (uConnId) {
      await prisma.unityAdsSyncRun.deleteMany({ where: { unityAdsConnectionId: uConnId } });
    }
    await prisma.unityAdsDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.unityAdsPlacement.deleteMany({ where: { unityAdsApp: { gameId: { in: createdGameIds } } } });
    await prisma.unityAdsApp.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (uConnId) {
      await prisma.unityAdsConnection.deleteMany({ where: { id: uConnId } });
    }
    await prisma.deviceConfigAck.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.adPlacementMapping.deleteMany({ where: { placement: { gameId: { in: createdGameIds } } } });
    await prisma.adPlacement.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.adMobDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.adMobAdUnit.deleteMany({ where: { adMobAccountId: adMobAccId ?? undefined } });
    await prisma.adMobApp.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (adMobAccId) {
      await prisma.adMobAccount.deleteMany({ where: { id: adMobAccId } });
    }
    if (gConnId) {
      await prisma.googleConnection.deleteMany({ where: { id: gConnId } });
    }
    await prisma.approvalRequest.deleteMany({ where: { payloadSnapshot: { path: ['gameId'], string_contains: '' } } }).catch(() => {});
    await prisma.remoteConfigVersion.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.gameAdPolicy.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.publisherGameProfile.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.auditLog.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.game.deleteMany({ where: { id: { in: createdGameIds } } });

    const u = await prisma.user.findUnique({ where: { email: adminEmail } });
    if (u) {
      await prisma.approvalRequest.deleteMany({ where: { requestedByUserId: u.id } });
      await prisma.auditLog.deleteMany({ where: { actorUserId: u.id } });
      await prisma.userSession.deleteMany({ where: { userId: u.id } });
      await prisma.userRole.deleteMany({ where: { userId: u.id } });
      await prisma.user.delete({ where: { id: u.id } });
    }

    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  it('filters unmapped/zero-impr AdMob units, assesses Unity placements, computes sync failure counts, and reports Remote Config rollout adoption', async () => {
    const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const passwordHash = await argon2.hash('Phase2Pass!123', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    const adminUser = await prisma.user.create({
      data: { email: adminEmail, name: 'Phase2 Admin', passwordHash, status: 'ACTIVE' },
    });
    await prisma.userRole.create({ data: { userId: adminUser.id, roleId: superRole.id } });

    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { cookie: csrfCookies, 'x-csrf-token': csrfToken },
      payload: { email: adminEmail, password: 'Phase2Pass!123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookies = extractCookies(loginRes.headers['set-cookie']);
    const csrf = loginRes.json().csrfToken as string;

    // Register test game via Core API
    const gRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: cookies, 'x-csrf-token': csrf },
      payload: {
        gameKey: `p2-rollout-${suffix}`,
        displayName: 'Phase2 Rollout Game',
        packageName: `com.ess.p2.s${suffix}`,
        platform: 'ANDROID',
      },
    });
    expect(gRes.statusCode).toBe(201);
    const gameId = gRes.json().game.id as string;
    createdGameIds.push(gameId);

    const today = utcTodayDate();

    // Seed AdMob account (LIMITED_403), app, 2 units (uActive mapped+impr vs uUnused unmapped+zero impr)
    const encGoogle = encryptSecret('tok', env.ENCRYPTION_MASTER_KEY, 'v1', 'ADMOB');
    const gConn = await prisma.googleConnection.create({
      data: {
        provider: 'ADMOB',
        googleAccountEmail: `p2-admob-${suffix}@ess.local`,
        googleSubjectId: `sub-p2-${suffix}`,
        encryptedTokens: encGoogle,
        encryptionKeyVersion: 'v1',
        grantedScopes: ['https://www.googleapis.com/auth/admob.monetization'],
        status: 'CONNECTED',
        connectedByUserId: adminUser.id,
      },
    });
    gConnId = gConn.id;

    const adMobAcc = await prisma.adMobAccount.create({
      data: {
        connectionId: gConn.id,
        publisherId: `pub-p2-${suffix}`,
        resourceName: `accounts/pub-p2-${suffix}`,
        currencyCode: 'USD',
        reportingTimeZone: 'UTC',
        writeAccessStatus: 'LIMITED_403',
      },
    });
    adMobAccId = adMobAcc.id;

    const amApp = await prisma.adMobApp.create({
      data: {
        adMobAccountId: adMobAcc.id,
        gameId,
        resourceName: `accounts/pub-p2-${suffix}/apps/222`,
        googleAppId: `ca-app-pub-p2-${suffix}~222`,
        platform: 'ANDROID',
        displayName: 'Phase2 AdMob App',
        approvalState: 'APPROVED',
      },
    });

    const uActive = await prisma.adMobAdUnit.create({
      data: {
        adMobAccountId: adMobAcc.id,
        adMobAppId: amApp.id,
        resourceName: `accounts/pub-p2-${suffix}/adUnits/act`,
        googleAdUnitId: `ca-app-pub-p2-${suffix}/1111`,
        displayName: 'Active Rewarded Unit',
        adFormat: 'REWARDED',
        adTypes: ['VIDEO'],
        createdByUserId: adminUser.id,
      },
    });

    await prisma.adMobAdUnit.create({
      data: {
        adMobAccountId: adMobAcc.id,
        adMobAppId: amApp.id,
        resourceName: `accounts/pub-p2-${suffix}/adUnits/unm`,
        googleAdUnitId: `ca-app-pub-p2-${suffix}/2222`,
        displayName: 'Unused Unmapped Banner',
        adFormat: 'BANNER',
        adTypes: ['RICH_MEDIA'],
        createdByUserId: adminUser.id,
      },
    });

    const placement = await prisma.adPlacement.create({
      data: {
        gameId,
        placementKey: 'reward_double',
        displayName: 'Double Reward',
        adFormat: 'REWARDED',
        enabled: true,
      },
    });

    await prisma.adPlacementMapping.create({
      data: {
        placementId: placement.id,
        adMobAdUnitId: uActive.id,
        isPrimary: true,
        active: true,
      },
    });

    await prisma.adMobDailyMetric.create({
      data: {
        adMobAccountId: adMobAcc.id,
        gameId,
        adMobAppId: amApp.id,
        adMobAdUnitId: uActive.id,
        reportDate: today,
        reportType: 'NETWORK',
        currencyCode: 'USD',
        countryCode: 'US',
        adFormat: 'REWARDED',
        dimensionHash: `dim-p2-act-${suffix}`,
        estimatedEarningsMicros: 3_100_000n,
        impressions: 1200n,
        adRequests: 1400n,
        matchedRequests: 1300n,
        clicks: 25n,
        reportingTimeZone: 'UTC',
      },
    });

    // 1. Check AdMob filtered endpoints & summary
    const allUnitsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/admob/ad-units',
      headers: { cookie: cookies },
    });
    expect(allUnitsRes.statusCode).toBe(200);
    const allUnits = allUnitsRes.json();
    expect(allUnits.summary.totalUnits).toBeGreaterThanOrEqual(2);
    expect(allUnits.summary.unmappedUnits).toBeGreaterThanOrEqual(1);
    expect(allUnits.summary.zeroImpressionUnits).toBeGreaterThanOrEqual(1);
    expect(allUnits.summary.activeDeliveryUnits).toBeGreaterThanOrEqual(1);
    expect(allUnits.summary.writeAccessStatus).toBe('LIMITED_403');

    const unmappedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/admob/ad-units?gameId=${gameId}&statusFilter=UNMAPPED`,
      headers: { cookie: cookies },
    });
    expect(unmappedRes.statusCode).toBe(200);
    expect(unmappedRes.json().items).toHaveLength(1);
    expect(unmappedRes.json().items[0].displayName).toBe('Unused Unmapped Banner');

    const activeRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/admob/ad-units?gameId=${gameId}&statusFilter=ACTIVE_DELIVERY`,
      headers: { cookie: cookies },
    });
    expect(activeRes.statusCode).toBe(200);
    expect(activeRes.json().items).toHaveLength(1);
    expect(activeRes.json().items[0].metrics30d.impressions).toBe('1200');
    expect(activeRes.json().items[0].metrics30d.estimatedEarnings).toBe('3.10');

    // 2. Seed Unity Ads placement + stats & assess Unity Overview
    const encU = encryptSecret('usec', env.ENCRYPTION_MASTER_KEY, 'v1', `org-p2-${suffix}`);
    const uConn = await prisma.unityAdsConnection.create({
      data: {
        organizationId: `org-p2-${suffix}`,
        organizationName: 'Phase2 Unity Org',
        serviceAccountKeyId: 'p2-key',
        encryptedCredentials: encU,
        encryptionKeyVersion: 'v1',
        status: 'CONNECTED',
        hasManageCredentials: true,
        hasStatsApiKey: true,
        connectedByUserId: adminUser.id,
      },
    });
    uConnId = uConn.id;

    const uApp = await prisma.unityAdsApp.create({
      data: {
        connectionId: uConn.id,
        gameId,
        unityAppId: `uapp-p2-${suffix}`,
        unityGameId: '77711122',
        displayName: 'Phase2 Unity App',
        platform: 'google',
      },
    });

    await prisma.unityAdsPlacement.create({
      data: {
        unityAdsAppId: uApp.id,
        unityPlacementUuid: `upl-p2-z-${suffix}`,
        placementKey: 'Zero_Delivery_Pl',
        displayName: 'Zero Delivery',
        adFormat: 'INTERSTITIAL',
        status: 'ACTIVE',
      },
    });

    await prisma.unityAdsPlacement.create({
      data: {
        unityAdsAppId: uApp.id,
        unityPlacementUuid: `upl-p2-a-${suffix}`,
        placementKey: 'reward_double',
        displayName: 'Double Reward Unity',
        adFormat: 'REWARDED',
        status: 'ACTIVE',
      },
    });

    await prisma.unityAdsDailyMetric.create({
      data: {
        connectionId: uConn.id,
        gameId,
        unityAdsAppId: uApp.id,
        reportDate: today,
        unityGameId: '77711122',
        countryCode: 'US',
        platform: 'ANDROID',
        placementKey: 'reward_double',
        dimensionHash: `udim-p2-${suffix}`,
        estimatedRevenueMicros: 900_000n,
        adRequests: 300n,
        availableCount: 250n,
        starts: 210n,
        views: 195n,
      },
    });

    const unityOvRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/unity-ads/overview',
      headers: { cookie: cookies },
    });
    expect(unityOvRes.statusCode).toBe(200);
    const uOv = unityOvRes.json();
    expect(uOv.portfolioAssessment.totalPlacements).toBeGreaterThanOrEqual(2);
    expect(uOv.portfolioAssessment.placementsWithStatsCount).toBeGreaterThanOrEqual(1);
    expect(uOv.portfolioAssessment.zeroDeliveryPlacementsCount).toBeGreaterThanOrEqual(1);

    const activeUnityPl = uOv.placements.find(
      (p: { unityPlacementUuid: string }) => p.unityPlacementUuid === `upl-p2-a-${suffix}`,
    );
    expect(activeUnityPl.integrationAssessment.essPlacementMatched).toBe(true);
    expect(activeUnityPl.integrationAssessment.starts30d).toBe('210');
    expect(activeUnityPl.integrationAssessment.revenueUsd30d).toBe('0.90');

    // 3. Seed sync runs (1 prior success, 2 consecutive recent failures) -> verify sync reliability summary
    const t0 = new Date(Date.now() - 120_000);
    const t1 = new Date(Date.now() - 60_000);
    const t2 = new Date(Date.now() - 30_000);
    await prisma.syncJobRun.create({
      data: {
        jobType: 'ADMOB_FULL_INVENTORY_SYNC',
        provider: 'ADMOB',
        gameId,
        adMobAccountId: adMobAcc.id,
        status: 'SUCCEEDED',
        rowsProcessed: 12,
        startedAt: t0,
        finishedAt: new Date(t0.getTime() + 450),
      },
    });
    await prisma.syncJobRun.create({
      data: {
        jobType: 'ADMOB_FULL_INVENTORY_SYNC',
        provider: 'ADMOB',
        gameId,
        adMobAccountId: adMobAcc.id,
        status: 'FAILED',
        rowsProcessed: 0,
        errorCode: 'RATE_LIMITED',
        errorMessage: 'Quota hit during retry test',
        startedAt: t1,
        finishedAt: new Date(t1.getTime() + 180),
      },
    });
    await prisma.syncJobRun.create({
      data: {
        jobType: 'ADMOB_FULL_INVENTORY_SYNC',
        provider: 'ADMOB',
        gameId,
        adMobAccountId: adMobAcc.id,
        status: 'FAILED',
        rowsProcessed: 0,
        errorCode: 'TRANSIENT_503',
        errorMessage: 'Upstream timeout',
        startedAt: t2,
        finishedAt: new Date(t2.getTime() + 210),
      },
    });

    const syncRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/sync/history',
      headers: { cookie: cookies },
    });
    expect(syncRes.statusCode).toBe(200);
    const syncBody = syncRes.json();
    const adMobSummary = syncBody.providerSummaries.find(
      (s: { provider: string }) => s.provider === 'ADMOB',
    );
    expect(adMobSummary.consecutiveFailures).toBe(2);
    expect(adMobSummary.failedLast24h).toBeGreaterThanOrEqual(2);
    expect(adMobSummary.lastErrorCode).toBe('TRANSIENT_503');
    expect(adMobSummary.retryEndpoint?.path).toBe('/api/v1/publisher/admob/sync');

    // 4. Remote Config Rollout Adoption & Diff baseline verification
    await prisma.remoteConfigVersion.updateMany({
      where: { gameId },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await prisma.remoteConfigVersion.create({
      data: {
        gameId,
        versionNumber: 2n,
        status: 'DRAFT',
        payloadJson: {
          schemaVersion: 2,
          gameKey: `p2-rollout-${suffix}`,
          gameId,
          adsEnabled: true,
          killSwitchActive: false,
          policy: { cooldownSeconds: 180, sessionCap: 4 },
        },
        payloadSha256: `sha-p2-${suffix}`,
        notes: 'Phase 2 test draft v2',
        createdByUserId: adminUser.id,
      },
    });

    // Two distinct devices ACK: device A applied v1, device B offline cache v1
    await prisma.deviceConfigAck.createMany({
      data: [
        {
          gameId,
          deviceIdHash: `devA-${suffix}`,
          appVersion: '1.0.0',
          platform: 'ANDROID',
          configVersion: 1n,
          status: 'APPLIED',
        },
        {
          gameId,
          deviceIdHash: `devB-${suffix}`,
          appVersion: '1.0.0',
          platform: 'ANDROID',
          configVersion: 1n,
          status: 'OFFLINE_CACHE',
        },
      ],
    });

    const cfgRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/remote-config/games/${gameId}/versions?page=1&pageSize=10`,
      headers: { cookie: cookies },
    });
    expect(cfgRes.statusCode).toBe(200);
    const cfgBody = cfgRes.json();
    expect(cfgBody.latestPublished.versionNumber).toBe('1');
    expect(cfgBody.latestPublished.payloadJson).toBeDefined();
    expect(cfgBody.rolloutSummary.rolloutStage).toBe('ADOPTED');
    expect(cfgBody.rolloutSummary.distinctDevicesAcked).toBe(2);
    expect(cfgBody.rolloutSummary.latestPublishedAdoptedDevices).toBe(1);
    expect(cfgBody.rolloutSummary.adoptionRatePct).toBe('50.0');
    expect(cfgBody.rolloutSummary.byVersion[0].applied).toBe(1);
    expect(cfgBody.rolloutSummary.byVersion[0].offlineCache).toBe(1);
  });
});
