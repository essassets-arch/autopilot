import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';
import { verifyPayloadEd25519 } from '../core/secrets/crypto.service.js';
import { AlertsService } from '../publisher/alerts/alerts.service.js';
import { AnalyticsService } from '../publisher/analytics/analytics.service.js';
import { ScheduledReportsService } from '../publisher/analytics/scheduled-reports.service.js';
import { AdMobReportingClient, Ga4AnalyticsClient } from '../publisher/analytics/analytics-clients.js';
import { GoogleOAuthService } from '../publisher/google-auth/google-oauth.service.js';
import { BackgroundSchedulerService } from '../publisher/scheduler/background-scheduler.service.js';
import type { AdMobService } from '../publisher/admob/admob.service.js';
import type { GooglePlayService } from '../publisher/google-play/play.service.js';

describe('Background Scheduler & Signed Unity Ads Remote Config Integration', () => {
  const { privateKey: edPrivPem, publicKey: edPubPem } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const env = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
    REMOTE_CONFIG_KEY_ID: 'ess-rc-sched-test',
    REMOTE_CONFIG_PRIVATE_KEY_PEM: edPrivPem,
    REMOTE_CONFIG_PUBLIC_KEY_PEM: edPubPem,
  };

  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  let adminId = '';
  let gameId = '';
  let adMobConnId = '';
  let unityConnId = '';
  let unityAppId = '';
  let scheduleId = '';
  const createdApprovalIds: string[] = [];

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader)
      ? setCookieHeader
      : setCookieHeader
        ? [setCookieHeader]
        : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env });
    await app.ready();
  });

  afterAll(async () => {
    await redis.del(
      'ess_pub:sched_lock:providerSync',
      'ess_pub:sched_lock:alerts',
      'ess_pub:sched_lock:scheduledReports',
    );
    if (scheduleId) {
      await prisma.scheduledReport.deleteMany({ where: { id: scheduleId } });
    }
    if (createdApprovalIds.length > 0) {
      await prisma.approvalRequest.deleteMany({ where: { id: { in: createdApprovalIds } } });
    }
    if (unityAppId) {
      await prisma.unityAdsPlacement.deleteMany({ where: { unityAdsAppId: unityAppId } });
      await prisma.unityAdsApp.deleteMany({ where: { id: unityAppId } });
    }
    if (adMobConnId) {
      await prisma.googleConnection.deleteMany({ where: { id: adMobConnId } });
    }
    if (unityConnId) {
      await prisma.unityAdsConnection.deleteMany({ where: { id: unityConnId } });
    }
    if (gameId) {
      await prisma.auditLog.deleteMany({ where: { gameId } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId } });
      await prisma.game.deleteMany({ where: { id: gameId } });
    }
    await prisma.auditLog.deleteMany({ where: { actorEmail: 'scheduler@ess-publisher.local' } });
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  it('exposes scheduler metadata on /health, runs due reports & alerts safely, isolates provider failures, and embeds Unity Ads into signed configs', async () => {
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
    adminId = loginRes.json().user.id as string;
    const adminCookies = extractCookies(loginRes.headers['set-cookie']);
    const adminCsrf = loginRes.json().csrfToken as string;

    // 1. /api/v1/publisher/health exposes scheduler config without starting intervals in test mode
    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/health',
      headers: { cookie: adminCookies },
    });
    expect(healthRes.statusCode).toBe(200);
    const health = healthRes.json();
    expect(health.scheduler).toBeDefined();
    expect(health.scheduler.active).toBe(false);
    expect(health.scheduler.jobs.providerSync.intervalMinutes).toBe(360);
    expect(health.scheduler.jobs.alerts.intervalMinutes).toBe(5);
    expect(health.scheduler.jobs.scheduledReports.intervalMinutes).toBe(15);

    // 2. Register game + link Unity Ads app & placements (including gameplay banner guard)
    const suffix = Date.now();
    const gameKey = `sched-unity-${suffix}`;
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: {
        gameKey,
        displayName: 'Scheduler Unity Test',
        packageName: `com.ess.sched${suffix}`,
        platform: 'ANDROID',
      },
    });
    expect(regRes.statusCode).toBe(201);
    gameId = regRes.json().game.id as string;
    const rawSdkKey = regRes.json().issuedSdkClientKey as string;

    await prisma.gameAdPolicy.update({
      where: { gameId },
      data: { adsEnabled: true },
    });

    const gConn = await prisma.googleConnection.create({
      data: {
        provider: 'ADMOB',
        googleAccountEmail: `sched-admob-${suffix}@ess.local`,
        googleSubjectId: `sub-${suffix}`,
        grantedScopes: ['https://www.googleapis.com/auth/admob.readonly'],
        status: 'CONNECTED',
        encryptedTokens: 'v1:test:test:test',
        encryptionKeyVersion: 'v1',
        connectedByUserId: adminId,
      },
    });
    adMobConnId = gConn.id;

    const uConn = await prisma.unityAdsConnection.create({
      data: {
        organizationId: `org-${suffix}`,
        organizationName: 'Test Org',
        encryptedCredentials: 'v1:test:test:test',
        status: 'CONNECTED',
        connectedByUserId: adminId,
      },
    });
    unityConnId = uConn.id;

    const uApp = await prisma.unityAdsApp.create({
      data: {
        connectionId: unityConnId,
        gameId,
        unityAppId: `ua-${suffix}`,
        unityGameId: '5999001',
        displayName: 'Scheduler Unity Android',
        platform: 'Android',
        testMode: 'forced',
      },
    });
    unityAppId = uApp.id;

    await prisma.unityAdsPlacement.createMany({
      data: [
        {
          unityAdsAppId: unityAppId,
          unityPlacementUuid: `up-rew-${suffix}`,
          placementKey: 'BP_Rewarded_Android',
          displayName: 'Rewarded',
          adFormat: 'REWARDED',
          status: 'ACTIVE',
        },
        {
          unityAdsAppId: unityAppId,
          unityPlacementUuid: `up-gp-${suffix}`,
          placementKey: 'gameplay_banner_android',
          displayName: 'Gameplay Banner',
          adFormat: 'BANNER',
          status: 'ACTIVE',
        },
      ],
    });

    // 3. Stage draft with Unity Ads section -> approve -> publish -> verify signed SDK payload
    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/games/${gameId}/draft`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { notes: 'Unity Ads draft test' },
    });
    expect(draftRes.statusCode).toBe(201);
    const v2Id = draftRes.json().id as string;

    const submitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v2Id}/submit-approval`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { reason: 'Verify Unity Ads remote payload' },
    });
    expect(submitRes.statusCode).toBe(200);
    const approvalId = submitRes.json().approvalId as string;
    createdApprovalIds.push(approvalId);

    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/approvals/${approvalId}/review`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { decision: 'APPROVED', reviewNotes: 'Approved for SDK pull' },
    });
    expect(approveRes.statusCode).toBe(200);

    const publishRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v2Id}/publish`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { ttlHours: 24, notes: 'Unity SDK publish' },
    });
    expect(publishRes.statusCode).toBe(200);

    const sdkRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/games/${gameKey}/config`,
      headers: { 'x-ess-sdk-key': rawSdkKey },
    });
    expect(sdkRes.statusCode).toBe(200);
    const sdkBody = sdkRes.json();
    expect(verifyPayloadEd25519(sdkBody.canonicalPayload, sdkBody.signatureEd25519, edPubPem)).toBe(true);
    expect(sdkBody.payload.unityAds.androidGameId).toBe('5999001');
    expect(sdkBody.payload.unityAds.testMode).toBe(true);
    expect(sdkBody.payload.unityAds.placements.BP_Rewarded_Android.enabled).toBe(true);
    // Gameplay banner policy must lock gameplay banner OFF on Unity Ads too
    expect(sdkBody.payload.unityAds.placements.gameplay_banner_android.enabled).toBe(false);

    // 4. Create due scheduled report -> verify BackgroundSchedulerService executes it cleanly with null actorUserId
    const dueSched = await prisma.scheduledReport.create({
      data: {
        name: `Due Scheduler Report ${suffix}`,
        scope: 'games',
        format: 'json',
        cadence: 'DAILY',
        datePreset: 'last_7_days',
        gameId,
        isEnabled: true,
        nextRunAt: new Date(Date.now() - 60_000),
        createdByUserId: adminId,
      },
    });
    scheduleId = dueSched.id;

    const oauthSvc = new GoogleOAuthService(prisma, redis, env);
    const analyticsSvc = new AnalyticsService(
      prisma,
      oauthSvc,
      new AdMobReportingClient(),
      new Ga4AnalyticsClient(),
    );
    const reportsSvc = new ScheduledReportsService(prisma, analyticsSvc);
    const alertsSvc = new AlertsService(prisma);

    const mockAdMobService = {
      syncConnection: vi.fn().mockRejectedValue(new Error('Simulated AdMob offline')),
    } as unknown as AdMobService;
    const mockAnalyticsService = {
      syncAnalytics: vi.fn().mockResolvedValue({
        totalAdMobRows: 5,
        ga4RowsSynced: 2,
        unityAppsSynced: 1,
        unityStatsRowsSynced: 3,
        unityWarning: null,
      }),
    } as unknown as AnalyticsService;
    const mockPlayService = {
      syncAllPlayApps: vi.fn().mockResolvedValue({
        totalAttempted: 1,
        succeededCount: 1,
        partialCount: 0,
        failedCount: 0,
      }),
    } as unknown as GooglePlayService;

    const scheduler = new BackgroundSchedulerService({
      prisma,
      redis,
      env: { ...env, NODE_ENV: 'production', ENABLE_BACKGROUND_SCHEDULER: true },
      adMobService: mockAdMobService,
      analyticsService: mockAnalyticsService,
      playService: mockPlayService,
      alertsService: alertsSvc,
      scheduledReportsService: reportsSvc,
    });

    await scheduler.runDueScheduledReportsCycle();
    await scheduler.runAlertEvaluationCycle();
    await scheduler.runProviderSyncCycle();

    const snap = scheduler.getStatus();
    expect(snap.jobs.scheduledReports.lastStatus).toBe('SUCCEEDED');
    expect(snap.jobs.scheduledReports.lastSummary?.executedCount).toBe(1);
    expect(snap.jobs.alerts.lastStatus).toBe('SUCCEEDED');
    // Partial failure in AdMob must not prevent analytics sync from finishing
    expect(snap.jobs.providerSync.lastStatus).toBe('PARTIAL');
    expect(mockAdMobService.syncConnection).toHaveBeenCalledTimes(1);
    expect(mockAnalyticsService.syncAnalytics).toHaveBeenCalledTimes(1);

    const updatedSched = await prisma.scheduledReport.findUniqueOrThrow({ where: { id: scheduleId } });
    expect(updatedSched.lastRunAt).not.toBeNull();
    expect(updatedSched.nextRunAt!.getTime()).toBeGreaterThan(Date.now());

    const runs = await prisma.scheduledReportRun.findMany({ where: { reportId: scheduleId } });
    expect(runs.length).toBe(1);
    expect(runs[0]!.status).toBe('SUCCEEDED');
    expect(runs[0]!.triggeredByEmail).toBe('scheduler@ess-publisher.local');
  });
});
