import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

function isoDaysAgo(daysAgo: number): { iso: string; compact: string } {
  const dt = new Date(Date.now() - daysAgo * 86_400_000);
  const iso = dt.toISOString().slice(0, 10);
  return { iso, compact: iso.replaceAll('-', '') };
}

describe('Phase 5 Analytics Integration (AdMob Reports, GA4 Audience, Filters, Multi-Currency, CSV Neutralization & RBAC)', () => {
  const env = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
    GOOGLE_OAUTH_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1:4100/api/v1/publisher/google-auth/callback',
  };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const pubId = 'pub-5555666677778888';
  const appGoogleId = 'ca-app-pub-5555666677778888~1111222233';
  const unitGoogleId = 'ca-app-pub-5555666677778888/3333444455';
  const ga4Sub = `google-sub-phase5-ga4-${Date.now()}`;
  const adMobSub = `google-sub-phase5-admob-${Date.now()}`;
  const gameKey1 = `analytics-game1-${Date.now()}`;
  const gameKey2 = `analytics-game2-${Date.now()}`;

  let reconciledMode = false;
  const createdGameIds: string[] = [];
  const createdUserEmails: string[] = [];

  const today = isoDaysAgo(0);
  const yesterday = isoDaysAgo(1);
  const priorPeriod = isoDaysAgo(10);

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url === 'https://oauth2.googleapis.com/token') {
      const isGa4 = String(init?.body ?? '').includes('code=c2');
      return new Response(
        JSON.stringify({
          access_token: isGa4 ? 'phase5-ga4-access-token' : 'phase5-admob-access-token',
          refresh_token: isGa4 ? 'phase5-ga4-refresh-token' : 'phase5-admob-refresh-token',
          expires_in: 3600,
          token_type: 'Bearer',
          scope:
            'openid email profile https://www.googleapis.com/auth/admob.readonly https://www.googleapis.com/auth/admob.monetization https://www.googleapis.com/auth/analytics.readonly',
        }),
        { status: 200 },
      );
    }

    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      const authHeader =
        typeof init?.headers === 'object' && init.headers !== null && !Array.isArray(init.headers)
          ? String((init.headers as Record<string, string>).Authorization ?? (init.headers as Record<string, string>).authorization ?? '')
          : '';
      const isGa4 = authHeader.includes('phase5-ga4-access-token');
      return new Response(
        JSON.stringify({
          sub: isGa4 ? ga4Sub : adMobSub,
          email: isGa4 ? 'analytics-ga4-test@ess.local' : 'analytics-admob-test@ess.local',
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
              name: `accounts/${pubId}`,
              publisherId: pubId,
              reportingTimeZone: 'UTC',
              currencyCode: 'USD',
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith(`https://admob.googleapis.com/v1beta/accounts/${pubId}/apps`)) {
      return new Response(
        JSON.stringify({
          apps: [
            {
              name: `accounts/${pubId}/apps/1111222233`,
              appId: appGoogleId,
              platform: 'ANDROID',
              linkedAppInfo: {
                appStoreId: 'com.ess.analyticsgame1',
                displayName: 'Analytics Game 1',
              },
              appApprovalState: 'APPROVED',
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith(`https://admob.googleapis.com/v1beta/accounts/${pubId}/adUnits`)) {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          appId: string;
          displayName: string;
          adFormat: string;
          adTypes: string[];
          rewardSettings?: { unitAmount: string; unitType: string };
        };
        return new Response(
          JSON.stringify({
            name: `accounts/${pubId}/adUnits/3333444455`,
            adUnitId: unitGoogleId,
            appId: body.appId,
            displayName: body.displayName,
            adFormat: body.adFormat,
            adTypes: body.adTypes,
            rewardSettings: body.rewardSettings,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          adUnits: [
            {
              name: `accounts/${pubId}/adUnits/3333444455`,
              adUnitId: unitGoogleId,
              appId: appGoogleId,
              displayName: '=CMD() Safe Unit Name',
              adFormat: 'REWARDED',
              adTypes: ['VIDEO'],
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.includes('/mediationGroups')) {
      return new Response(JSON.stringify({ mediationGroups: [] }), { status: 200 });
    }
    if (url.includes('/adSources')) {
      return new Response(JSON.stringify({ adSources: [] }), { status: 200 });
    }

    if (url === `https://admob.googleapis.com/v1beta/accounts/${pubId}/networkReport:generate`) {
      const todayEarnings = reconciledMode ? '2600000' : '2500000';
      return new Response(
        JSON.stringify([
          { header: { localizationSettings: { currencyCode: 'USD' } } },
          {
            row: {
              dimensionValues: {
                DATE: { value: today.compact },
                APP: { value: appGoogleId },
                AD_UNIT: { value: unitGoogleId },
                COUNTRY: { value: 'IN' },
                FORMAT: { value: 'REWARDED' },
              },
              metricValues: {
                AD_REQUESTS: { integerValue: '1250' },
                MATCHED_REQUESTS: { integerValue: '1200' },
                IMPRESSIONS: { integerValue: '1000' },
                CLICKS: { integerValue: '45' },
                ESTIMATED_EARNINGS: { microsValue: todayEarnings },
              },
            },
          },
          {
            row: {
              dimensionValues: {
                DATE: { value: yesterday.compact },
                APP: { value: appGoogleId },
                AD_UNIT: { value: unitGoogleId },
                COUNTRY: { value: 'US' },
                FORMAT: { value: 'BANNER' },
              },
              metricValues: {
                AD_REQUESTS: { integerValue: '800' },
                MATCHED_REQUESTS: { integerValue: '720' },
                IMPRESSIONS: { integerValue: '600' },
                CLICKS: { integerValue: '12' },
                ESTIMATED_EARNINGS: { microsValue: '1200000' },
              },
            },
          },
          {
            row: {
              dimensionValues: {
                DATE: { value: priorPeriod.compact },
                APP: { value: appGoogleId },
                AD_UNIT: { value: unitGoogleId },
                COUNTRY: { value: 'US' },
                FORMAT: { value: 'BANNER' },
              },
              metricValues: {
                AD_REQUESTS: { integerValue: '500' },
                MATCHED_REQUESTS: { integerValue: '450' },
                IMPRESSIONS: { integerValue: '400' },
                CLICKS: { integerValue: '8' },
                ESTIMATED_EARNINGS: { microsValue: '1000000' },
              },
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url === `https://admob.googleapis.com/v1beta/accounts/${pubId}/mediationReport:generate`) {
      return new Response(
        JSON.stringify([
          { header: { localizationSettings: { currencyCode: 'USD' } } },
          {
            row: {
              dimensionValues: {
                DATE: { value: today.compact },
                APP: { value: appGoogleId },
                AD_UNIT: { value: unitGoogleId },
                AD_SOURCE: { value: '1', displayLabel: 'AdMob Network' },
                COUNTRY: { value: 'IN' },
                FORMAT: { value: 'REWARDED' },
              },
              metricValues: {
                IMPRESSIONS: { integerValue: '1000' },
                CLICKS: { integerValue: '45' },
                ESTIMATED_EARNINGS: { microsValue: reconciledMode ? '2600000' : '2500000' },
              },
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url === 'https://analyticsdata.googleapis.com/v1beta/properties/412345678:runReport') {
      return new Response(
        JSON.stringify({
          rows: [
            {
              dimensionValues: [{ value: today.compact }, { value: 'IN' }, { value: 'ANDROID' }],
              metricValues: [{ value: '1400' }, { value: '320' }],
            },
            {
              dimensionValues: [{ value: yesterday.compact }, { value: 'US' }, { value: 'ANDROID' }],
              metricValues: [{ value: '600' }, { value: '110' }],
            },
          ],
        }),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ error: { message: `Unhandled mock URL: ${url}` } }), { status: 404 });
  };

  let app: Awaited<ReturnType<typeof buildApp>>;

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  async function loginAs(email: string, password: string) {
    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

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
    app = await buildApp({ prisma, redis, env, fetchFn: mockFetch });
  });

  afterAll(async () => {
    const acc = await prisma.adMobAccount.findUnique({ where: { publisherId: pubId } });
    if (acc) {
      await prisma.adMobDailyMetric.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.syncJobRun.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.adMobAdUnit.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.adMobApp.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.mediationGroup.deleteMany({ where: { adMobAccountId: acc.id } });
      await prisma.adMobAccount.delete({ where: { id: acc.id } });
    }

    for (const gid of createdGameIds) {
      await prisma.audienceDailyMetric.deleteMany({ where: { gameId: gid } });
      await prisma.adMobDailyMetric.deleteMany({ where: { gameId: gid } });
      await prisma.adPlacementMapping.deleteMany({ where: { placement: { gameId: gid } } });
      await prisma.adPlacement.deleteMany({ where: { gameId: gid } });
      await prisma.auditLog.deleteMany({ where: { gameId: gid } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId: gid } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId: gid } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId: gid } });
      await prisma.syncJobRun.deleteMany({ where: { gameId: gid } });
      await prisma.game.delete({ where: { id: gid } });
    }

    await prisma.syncJobRun.deleteMany({
      where: { provider: { in: ['ADMOB', 'GA4'] }, jobType: { in: ['ADMOB_FULL_INVENTORY_SYNC', 'ADMOB_REPORT_SYNC', 'GA4_AUDIENCE_SYNC'] } },
    });
    await prisma.googleConnection.deleteMany({
      where: {
        OR: [
          { googleAccountEmail: { in: ['analytics-test@ess.local', 'analytics-admob-test@ess.local', 'analytics-ga4-test@ess.local'] } },
          { googleSubjectId: { in: [adMobSub, ga4Sub] } },
        ],
      },
    });

    for (const email of createdUserEmails) {
      const u = await prisma.user.findUnique({ where: { email } });
      if (u) {
        await prisma.auditLog.deleteMany({ where: { actorUserId: u.id } });
        await prisma.userSession.deleteMany({ where: { userId: u.id } });
        await prisma.userRole.deleteMany({ where: { userId: u.id } });
        await prisma.user.delete({ where: { id: u.id } });
      }
    }

    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  it('syncs AdMob network+mediation & GA4 reports, filters server-side, reconciles upserts without duplication, preserves honest reach absence, neutralizes CSV formulas, and enforces RBAC', async () => {
    const admin = await loginAs(
      process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local',
      process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345',
    );

    // Register two games (one with formula prefix name to verify CSV sanitization)
    const g1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey: gameKey1,
        displayName: 'Analytics Game 1',
        packageName: 'com.ess.analyticsgame1',
        platform: 'ANDROID',
      },
    });
    expect(g1Res.statusCode).toBe(201);
    const gameId1 = g1Res.json().game.id as string;
    createdGameIds.push(gameId1);

    const g2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey: gameKey2,
        displayName: '=CMD() Idle Game',
        packageName: 'com.ess.analyticsgame2',
        platform: 'IOS',
      },
    });
    expect(g2Res.statusCode).toBe(201);
    createdGameIds.push(g2Res.json().game.id as string);

    // Connect AdMob OAuth + auto inventory sync
    const startAdMob = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/connections/start',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { scopeTier: 'MONETIZATION' },
    });
    expect(startAdMob.statusCode).toBe(200);
    const adMobState = new URL(startAdMob.json().authorizationUrl as string).searchParams.get('state')!;
    const cbAdMob = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/google-auth/callback?code=c1&state=${encodeURIComponent(adMobState)}`,
    });
    expect(cbAdMob.statusCode).toBe(302);
    expect(cbAdMob.headers.location).toContain('/super-admin/publisher/admob?oauth=connected');

    // Connect GA4 OAuth -> redirects to /analytics
    const startGa4 = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/ga4/connections/start',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
    });
    expect(startGa4.statusCode).toBe(200);
    const ga4State = new URL(startGa4.json().authorizationUrl as string).searchParams.get('state')!;
    const cbGa4 = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/google-auth/callback?code=c2&state=${encodeURIComponent(ga4State)}`,
    });
    expect(cbGa4.statusCode).toBe(302);
    expect(cbGa4.headers.location).toContain('/super-admin/publisher/analytics?oauth=connected');

    // Link GA4 property ID on Game 1
    const setGa4Res = await app.inject({
      method: 'PUT',
      url: `/api/v1/publisher/games/${gameId1}/ga4-property`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { ga4PropertyId: '412345678' },
    });
    expect(setGa4Res.statusCode).toBe(200);
    expect(setGa4Res.json().ga4PropertyId).toBe('412345678');

    // Sync Analytics (last_30_days pulls today + yesterday + 10-day-old prior period + mediation + GA4)
    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/analytics/sync',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { datePreset: 'last_30_days', includeGa4: true },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().totalAdMobRows).toBe(4);
    expect(syncRes.json().ga4RowsSynced).toBe(2);

    // Overview for last_7_days + previous_period comparison
    const ovRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/analytics/overview?datePreset=last_7_days&compare=previous_period&groupBy=daily',
      headers: { cookie: admin.cookies },
    });
    expect(ovRes.statusCode).toBe(200);
    const ov = ovRes.json();
    expect(ov.status.hasAdMobData).toBe(true);
    expect(ov.status.hasGa4Data).toBe(true);
    expect(ov.status.isEstimated).toBe(true);
    expect(ov.summaryWindows.today[0].estimatedEarnings).toBe('2.50');
    expect(ov.summaryWindows.yesterday[0].estimatedEarnings).toBe('1.20');
    expect(ov.filteredTotalsByCurrency[0].estimatedEarnings).toBe('3.70');
    expect(ov.compareTotalsByCurrency[0].estimatedEarnings).toBe('1.00');
    expect(ov.audience.activeUsers).toBe(2000);
    expect(ov.audience.newUsers).toBe(430);
    expect(ov.audience.uniqueAdReach).toBeNull();
    expect(ov.audience.uniqueAdReachNote).toContain('Not available from connected data sources');

    // Main publisher overview picks up live today revenue
    const mainOvRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/overview',
      headers: { cookie: admin.cookies },
    });
    expect(mainOvRes.statusCode).toBe(200);
    expect(mainOvRes.json().revenueReadiness.todayEstimatedRevenue).toBe('USD 2.50');

    // Server-side filters: IN + REWARDED only -> USD 2.50
    const filteredOvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/analytics/overview?datePreset=last_7_days&gameId=${gameId1}&countryCode=IN&adFormat=REWARDED`,
      headers: { cookie: admin.cookies },
    });
    expect(filteredOvRes.statusCode).toBe(200);
    expect(filteredOvRes.json().filteredTotalsByCurrency[0].estimatedEarnings).toBe('2.50');
    expect(filteredOvRes.json().audience.activeUsers).toBe(1400);

    // Breakdowns: country, format, unit, ad source, GA4 audience
    const bdRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/analytics/breakdowns?datePreset=last_7_days',
      headers: { cookie: admin.cookies },
    });
    expect(bdRes.statusCode).toBe(200);
    expect(bdRes.json().byCountry.length).toBeGreaterThanOrEqual(2);
    expect(bdRes.json().byFormat.length).toBeGreaterThanOrEqual(2);
    expect(bdRes.json().byAdUnit[0].googleAdUnitId).toBe(unitGoogleId);
    expect(bdRes.json().byAdSource[0].adSourceName).toBe('AdMob Network');
    expect(bdRes.json().audienceByCountry.length).toBe(2);

    // Reconciliation re-sync updates today from $2.50 to $2.60 WITHOUT duplicating rows
    reconciledMode = true;
    const resyncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/analytics/sync',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { datePreset: 'last_30_days', includeGa4: false },
    });
    expect(resyncRes.statusCode).toBe(200);

    const ovAfterResync = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/analytics/overview?datePreset=today',
      headers: { cookie: admin.cookies },
    });
    expect(ovAfterResync.statusCode).toBe(200);
    expect(ovAfterResync.json().summaryWindows.today[0].estimatedEarnings).toBe('2.60');
    expect(ovAfterResync.json().filteredTotalsByCurrency[0].impressions).toBe('1000');

    // CSV Export neutralizes leading `=` formula payloads
    const csvRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/analytics/export?format=csv&scope=games&datePreset=last_7_days',
      headers: { cookie: admin.cookies },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain("'=CMD() Idle Game");

    // RBAC check: VIEWER can read analytics overview but gets 403 on analytics export
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { key: 'VIEWER' } });
    const viewerEmail = `viewer-phase5-${Date.now()}@ess.local`;
    createdUserEmails.push(viewerEmail);
    const viewerHash = await argon2.hash('ViewerPass!12345', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    const viewerUser = await prisma.user.create({
      data: { email: viewerEmail, name: 'Phase5 Viewer', passwordHash: viewerHash, status: 'ACTIVE' },
    });
    await prisma.userRole.create({ data: { userId: viewerUser.id, roleId: viewerRole.id } });
    const viewer = await loginAs(viewerEmail, 'ViewerPass!12345');

    const viewerRead = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/analytics/overview?datePreset=last_7_days',
      headers: { cookie: viewer.cookies },
    });
    expect(viewerRead.statusCode).toBe(200);

    const viewerExport = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/analytics/export?format=csv&scope=games&datePreset=last_7_days',
      headers: { cookie: viewer.cookies },
    });
    expect(viewerExport.statusCode).toBe(403);
    expect(viewerExport.json().code).toBe('FORBIDDEN');
  });
});
