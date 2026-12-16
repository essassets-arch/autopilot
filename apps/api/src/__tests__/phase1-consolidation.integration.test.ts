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

describe('Phase 1 Consolidation Integration (AdMob + Unity Ads Revenue Dedup, Readiness & Fix Actions, Portfolio Comparison)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const suffix = String(Date.now());
  const adminEmail = `p1-admin-${suffix}@ess.local`;
  const createdGameIds: string[] = [];
  let createdGoogleConnId: string | null = null;
  let createdAdMobAccId: string | null = null;
  let createdUnityConnId: string | null = null;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env });
  });

  afterAll(async () => {
    await prisma.unityAdsDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.unityAdsApp.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (createdUnityConnId) {
      await prisma.unityAdsConnection.deleteMany({ where: { id: createdUnityConnId } });
    }
    await prisma.adMobDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.adMobApp.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (createdAdMobAccId) {
      await prisma.adMobAccount.deleteMany({ where: { id: createdAdMobAccId } });
    }
    await prisma.playAppLink.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.audienceDailyMetric.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.gameMatchStatDaily.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.remoteConfigVersion.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.gameAdPolicy.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.publisherGameProfile.deleteMany({ where: { gameId: { in: createdGameIds } } });
    if (createdGoogleConnId) {
      await prisma.googleConnection.deleteMany({ where: { id: createdGoogleConnId } });
    }
    await prisma.auditLog.deleteMany({ where: { gameId: { in: createdGameIds } } });
    await prisma.game.deleteMany({ where: { id: { in: createdGameIds } } });

    const u = await prisma.user.findUnique({ where: { email: adminEmail } });
    if (u) {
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

  it('consolidates AdMob + Unity metrics without mediation double-counting and exposes readiness checklists + Fix actions', async () => {
    const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const passwordHash = await argon2.hash('Phase1Pass!123', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    const adminUser = await prisma.user.create({
      data: { email: adminEmail, name: 'Phase1 Admin', passwordHash, status: 'ACTIVE' },
    });
    await prisma.userRole.create({ data: { userId: adminUser.id, roleId: superRole.id } });

    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { cookie: csrfCookies, 'x-csrf-token': csrfToken },
      payload: { email: adminEmail, password: 'Phase1Pass!123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookies = extractCookies(loginRes.headers['set-cookie']);
    const csrf = loginRes.json().csrfToken as string;

    // Register two games via Core API
    const g1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: cookies, 'x-csrf-token': csrf },
      payload: {
        gameKey: `p1-full-${suffix}`,
        displayName: 'Phase1 Full Title',
        packageName: `com.ess.p1full.s${suffix}`,
        platform: 'ANDROID',
      },
    });
    expect(g1Res.statusCode).toBe(201);
    const game1Id = g1Res.json().game.id as string;
    createdGameIds.push(game1Id);

    const g2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: cookies, 'x-csrf-token': csrf },
      payload: {
        gameKey: `p1-gaps-${suffix}`,
        displayName: 'Phase1 Partial Title',
        packageName: `com.ess.p1gaps.s${suffix}`,
        platform: 'ANDROID',
      },
    });
    expect(g2Res.statusCode).toBe(201);
    const game2Id = g2Res.json().game.id as string;
    createdGameIds.push(game2Id);

    const today = utcTodayDate();

    // Seed GoogleConnection + AdMobAccount (LIMITED_403) + AdMobApp + NETWORK + MEDIATION rows
    const encGoogle = encryptSecret('dummy-token', env.ENCRYPTION_MASTER_KEY, 'v1', 'ADMOB');
    const gConn = await prisma.googleConnection.create({
      data: {
        provider: 'ADMOB',
        googleAccountEmail: `p1-admob-${suffix}@ess.local`,
        googleSubjectId: `sub-p1-${suffix}`,
        encryptedTokens: encGoogle,
        encryptionKeyVersion: 'v1',
        grantedScopes: ['https://www.googleapis.com/auth/admob.readonly'],
        status: 'CONNECTED',
        connectedByUserId: adminUser.id,
      },
    });
    createdGoogleConnId = gConn.id;

    const adMobAcc = await prisma.adMobAccount.create({
      data: {
        connectionId: gConn.id,
        publisherId: `pub-p1-${suffix}`,
        resourceName: `accounts/pub-p1-${suffix}`,
        currencyCode: 'USD',
        reportingTimeZone: 'UTC',
        writeAccessStatus: 'LIMITED_403',
      },
    });
    createdAdMobAccId = adMobAcc.id;

    await prisma.adMobApp.create({
      data: {
        adMobAccountId: adMobAcc.id,
        gameId: game1Id,
        resourceName: `accounts/pub-p1-${suffix}/apps/111`,
        googleAppId: `ca-app-pub-p1-${suffix}~111`,
        platform: 'ANDROID',
        displayName: 'Phase1 Full AdMob',
        approvalState: 'APPROVED',
      },
    });

    await prisma.playAppLink.create({
      data: {
        gameId: game1Id,
        connectionId: gConn.id,
        packageName: `com.ess.p1full.s${suffix}`,
      },
    });

    // Unity Ads connection + app + daily metric for Game 1
    const encUnity = encryptSecret('unity-secret', env.ENCRYPTION_MASTER_KEY, 'v1', `org-p1-${suffix}`);
    const uConn = await prisma.unityAdsConnection.create({
      data: {
        organizationId: `org-p1-${suffix}`,
        organizationName: 'Phase1 Org',
        serviceAccountKeyId: 'test-key-id',
        encryptedCredentials: encUnity,
        encryptionKeyVersion: 'v1',
        status: 'CONNECTED',
        hasManageCredentials: true,
        hasStatsApiKey: true,
        connectedByUserId: adminUser.id,
      },
    });
    createdUnityConnId = uConn.id;

    const uApp = await prisma.unityAdsApp.create({
      data: {
        connectionId: uConn.id,
        gameId: game1Id,
        unityAppId: `uapp-${suffix}`,
        unityGameId: '99887766',
        displayName: 'Phase1 Unity App',
        platform: 'google',
      },
    });

    await prisma.unityAdsDailyMetric.create({
      data: {
        connectionId: uConn.id,
        gameId: game1Id,
        unityAdsAppId: uApp.id,
        reportDate: today,
        unityGameId: '99887766',
        countryCode: 'US',
        platform: 'ANDROID',
        placementKey: 'Rewarded_Android',
        dimensionHash: `dim-u-${suffix}`,
        estimatedRevenueMicros: 1_250_000n,
        adRequests: 500n,
        availableCount: 450n,
        starts: 400n,
        views: 380n,
      },
    });

    // AdMob NETWORK ($2.50, 1000 impr) vs MEDIATION Unity Ads ($1.25, 400 impr)
    await prisma.adMobDailyMetric.create({
      data: {
        adMobAccountId: adMobAcc.id,
        gameId: game1Id,
        reportDate: today,
        reportType: 'NETWORK',
        currencyCode: 'USD',
        countryCode: 'IN',
        adFormat: 'REWARDED',
        dimensionHash: `dim-net-${suffix}`,
        estimatedEarningsMicros: 2_500_000n,
        impressions: 1_000n,
        adRequests: 1_200n,
        matchedRequests: 1_100n,
        clicks: 40n,
        reportingTimeZone: 'UTC',
      },
    });

    await prisma.adMobDailyMetric.create({
      data: {
        adMobAccountId: adMobAcc.id,
        gameId: game1Id,
        reportDate: today,
        reportType: 'MEDIATION',
        adSourceId: 'unity_ads',
        adSourceName: 'Unity Ads',
        currencyCode: 'USD',
        countryCode: 'US',
        adFormat: 'REWARDED',
        dimensionHash: `dim-med-${suffix}`,
        estimatedEarningsMicros: 1_250_000n,
        impressions: 400n,
        adRequests: 500n,
        matchedRequests: 450n,
        clicks: 5n,
        reportingTimeZone: 'UTC',
      },
    });

    await prisma.publisherGameProfile.update({
      where: { gameId: game1Id },
      data: { ga4PropertyId: '555666777' },
    });

    await prisma.audienceDailyMetric.create({
      data: {
        gameId: game1Id,
        source: 'GA4',
        propertyId: '555666777',
        reportDate: today,
        countryCode: 'IN',
        platform: 'ANDROID',
        dimensionHash: `dim-ga4-${suffix}`,
        activeUsers: 1200,
        newUsers: 300,
      },
    });

    await prisma.gameMatchStatDaily.create({
      data: {
        gameId: game1Id,
        date: today,
        downloads: 250,
        matchesPlayed: 800,
        adsWatched: 650,
        activePlayers: 950,
      },
    });

    await prisma.remoteConfigVersion.updateMany({
      where: { gameId: game1Id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });

    // 1. Verify /api/v1/publisher/overview consolidation
    const ovRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/overview',
      headers: { cookie: cookies },
    });
    expect(ovRes.statusCode).toBe(200);
    const ov = ovRes.json();

    // Today AdMob = $2.50 NETWORK (Mediation excluded!), Unity = $1.25 -> Combined = $3.75
    expect(ov.businessOverview.adMob.todayByCurrency[0].estimatedEarnings).toBe('2.50');
    expect(ov.businessOverview.adMob.todayByCurrency[0].impressions).toBe('1000');
    expect(ov.businessOverview.unityAds.today.revenueUsd).toBe('1.25');
    expect(ov.businessOverview.unityAds.today.starts).toBe('400');
    expect(ov.businessOverview.reconciledRevenue.todayCombinedUsd).toBe('3.75');
    expect(ov.businessOverview.reconciledRevenue.unityInAdMobMediationDetected).toBe(true);
    expect(ov.businessOverview.ga4.todayActiveUsers).toBe(1200);
    expect(ov.businessOverview.ga4.uniqueAdReach).toBeNull();
    expect(ov.businessOverview.playAndTelemetry.todayDownloads).toBe(250);
    expect(ov.integrationCoverage.adMobWriteAccessStatus).toBe('LIMITED_403');

    // 2. Verify /api/v1/publisher/analytics/overview returns unified series & strict separation
    const anRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/analytics/overview?datePreset=today&gameId=${game1Id}`,
      headers: { cookie: cookies },
    });
    expect(anRes.statusCode).toBe(200);
    const an = anRes.json();
    expect(an.unityAds.filteredTotals.revenueUsd).toBe('1.25');
    expect(an.unityAds.filteredTotals.starts).toBe('400');
    expect(an.filteredTotalsByCurrency[0].impressions).toBe('1000');
    expect(an.reconciliation.periodCombinedUsd.combinedEstimatedUsd).toBe('3.75');
    expect(an.audience.uniqueAdReach).toBeNull();
    expect(an.combinedTimeSeries.length).toBeGreaterThanOrEqual(1);

    // 3. Verify /api/v1/publisher/games readiness checklists + Fix Integration actions + portfolioComparison
    const gmRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/games?page=1&pageSize=25',
      headers: { cookie: cookies },
    });
    expect(gmRes.statusCode).toBe(200);
    const gm = gmRes.json();
    const row1 = gm.items.find((x: { id: string }) => x.id === game1Id);
    const row2 = gm.items.find((x: { id: string }) => x.id === game2Id);

    expect(row1.monetizationSnapshot.readinessChecklist.completedCount).toBe(7);
    expect(row1.monetizationSnapshot.readinessChecklist.scorePct).toBe(100);
    expect(row1.monetizationSnapshot.performance.combined30dUsd).toBe('3.75');
    expect(row1.monetizationSnapshot.performance.downloads30d).toBe(250);
    expect(row1.monetizationSnapshot.comparisonTags).toContain('HIGHEST_EARNING');
    expect(row1.monetizationSnapshot.comparisonTags).toContain('MOST_DOWNLOADED');

    expect(row2.monetizationSnapshot.readinessChecklist.completedCount).toBeLessThan(7);
    expect(row2.monetizationSnapshot.fixActions.length).toBeGreaterThanOrEqual(4);
    expect(row2.monetizationSnapshot.comparisonTags).toContain('DISCONNECTED_ANALYTICS');
    expect(row2.monetizationSnapshot.comparisonTags).toContain('UNPUBLISHED_CONFIG');
    expect(gm.portfolioComparison.highestEarning.gameId).toBe(game1Id);
    expect(gm.portfolioComparison.mostDownloaded.gameId).toBe(game1Id);
  });
});
