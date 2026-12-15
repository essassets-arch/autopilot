import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Phase 3 Ad Controls Integration (Global Ceilings, Per-Game Policies, Placements, Kill Switch & RBAC)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  let originalGlobalPolicy: Awaited<ReturnType<typeof prisma.globalAdPolicy.findUnique>> = null;
  let testStartedAt = new Date();
  let createdGameId: string | null = null;
  let createdPlacementId: string | null = null;
  const createdKillEventIds: string[] = [];
  const createdUserEmails: string[] = [];

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader)
      ? setCookieHeader
      : setCookieHeader
        ? [setCookieHeader]
        : [];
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
    const body = res.json() as { csrfToken: string };
    return {
      cookies: extractCookies(res.headers['set-cookie']),
      csrf: body.csrfToken,
    };
  }

  beforeAll(async () => {
    testStartedAt = new Date();
    originalGlobalPolicy = await prisma.globalAdPolicy.findUnique({
      where: { singletonKey: 'GLOBAL' },
    });
    app = await buildApp({ prisma, redis, env });
  });

  afterAll(async () => {
    if (createdKillEventIds.length > 0) {
      await prisma.killSwitchEvent.deleteMany({
        where: { id: { in: createdKillEventIds } },
      });
    }

    await prisma.remoteConfigVersion.deleteMany({
      where: {
        status: 'DRAFT',
        createdAt: { gte: testStartedAt },
        notes: {
          in: [
            'Auto-staged draft after Global Ad Controls update.',
            'Kill switch ACTIVATE (FORMAT): Pause banner inventory globally for SDK check',
            'Kill switch DEACTIVATE (FORMAT): Restore banner inventory after verification',
          ],
        },
      },
    });

    if (createdGameId) {
      await prisma.killSwitchEvent.deleteMany({ where: { targetGameId: createdGameId } });
      await prisma.auditLog.deleteMany({ where: { gameId: createdGameId } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId: createdGameId } });
      await prisma.adPlacement.deleteMany({ where: { gameId: createdGameId } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId: createdGameId } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId: createdGameId } });
      await prisma.game.delete({ where: { id: createdGameId } });
    }

    if (originalGlobalPolicy) {
      await prisma.auditLog.deleteMany({
        where: { resourceId: originalGlobalPolicy.id, resourceType: 'GlobalAdPolicy' },
      });
      await prisma.globalAdPolicy.update({
        where: { singletonKey: 'GLOBAL' },
        data: {
          adsEnabled: originalGlobalPolicy.adsEnabled,
          killSwitchActive: originalGlobalPolicy.killSwitchActive,
          killSwitchReason: originalGlobalPolicy.killSwitchReason,
          killSwitchByUserId: originalGlobalPolicy.killSwitchByUserId,
          killSwitchAt: originalGlobalPolicy.killSwitchAt,
          enabledFormats: originalGlobalPolicy.enabledFormats,
          killedFormats: originalGlobalPolicy.killedFormats,
          maxAdsPerSession: originalGlobalPolicy.maxAdsPerSession,
          minCooldownSeconds: originalGlobalPolicy.minCooldownSeconds,
          minGameplayIntervalRounds: originalGlobalPolicy.minGameplayIntervalRounds,
          blockedCountries: originalGlobalPolicy.blockedCountries,
          requireUmpConsent: originalGlobalPolicy.requireUmpConsent,
          childDirectedDefault: originalGlobalPolicy.childDirectedDefault,
          excludePremiumUsers: originalGlobalPolicy.excludePremiumUsers,
          updatedByUserId: originalGlobalPolicy.updatedByUserId,
        },
      });
    }

    for (const email of createdUserEmails) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user) {
        await prisma.killSwitchEvent.deleteMany({ where: { actorUserId: user.id } });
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

  it('enforces global hard ceilings over game policies, supports placement rules, executes multi-scope kill switches, and enforces RBAC', async () => {
    const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local';
    const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345';
    const admin = await loginAs(adminEmail, adminPassword);

    // 1. Register a fresh game via Platform Core API and attach a sample placement
    const gameKey = `phase3-adctrl-${Date.now()}`;
    const createGameRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey,
        displayName: 'Phase 3 Control Arena',
        packageName: 'com.ess.phase3arena',
        platform: 'ANDROID',
        environment: 'PRODUCTION',
      },
    });
    expect(createGameRes.statusCode).toBe(201);
    createdGameId = createGameRes.json().game.id as string;

    const placement = await prisma.adPlacement.create({
      data: {
        gameId: createdGameId,
        placementKey: 'reward_double_coins',
        displayName: 'Double Coins Reward',
        adFormat: 'REWARDED',
        enabled: true,
      },
    });
    createdPlacementId = placement.id;

    // 2. Tighten Global Ad Controls
    const updateGlobalRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/publisher/ad-controls/global',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        adsEnabled: true,
        enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'],
        maxAdsPerSession: 4,
        minCooldownSeconds: 90,
        minGameplayIntervalRounds: 3,
        blockedCountries: ['KP'],
        requireUmpConsent: true,
        childDirectedDefault: false,
        excludePremiumUsers: true,
      },
    });
    expect(updateGlobalRes.statusCode).toBe(200);
    expect(updateGlobalRes.json().globalPolicy.maxAdsPerSession).toBe(4);
    expect(updateGlobalRes.json().globalPolicy.blockedCountries).toEqual(['KP']);

    // 3. Negative check: attempt to weaken Global Ceilings from game level -> 400 GLOBAL_CEILING_VIOLATION
    const invalidGameRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/publisher/ad-controls/games/${createdGameId}`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        adsEnabled: true,
        intensityPreset: 'CUSTOM',
        enabledFormats: ['BANNER', 'APP_OPEN'],
        interstitialIntervalRounds: 1,
        cooldownSeconds: 30,
        sessionCap: 10,
        allowedCountries: ['IN', 'KP'],
        blockedCountries: [],
        excludePremiumUsers: false,
        requireConsent: false,
      },
    });
    expect(invalidGameRes.statusCode).toBe(400);
    expect(invalidGameRes.json().code).toBe('GLOBAL_CEILING_VIOLATION');
    expect(invalidGameRes.json().details.violations.length).toBeGreaterThanOrEqual(5);

    // 4. Positive game policy save within global ceilings
    const validGameRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/publisher/ad-controls/games/${createdGameId}`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        adsEnabled: true,
        intensityPreset: 'MEDIUM',
        enabledFormats: ['BANNER', 'REWARDED'],
        interstitialIntervalRounds: 3,
        cooldownSeconds: 120,
        sessionCap: 4,
        allowedCountries: ['IN', 'US'],
        blockedCountries: ['CN'],
        excludePremiumUsers: true,
        requireConsent: true,
        customRules: {
          rewardedDailyCap: 6,
          rewardedCooldownSeconds: 180,
          requireServerSideVerification: true,
          allowRewardedWhenInterstitialsDisabled: true,
        },
      },
    });
    expect(validGameRes.statusCode).toBe(200);
    expect(validGameRes.json().game.effectivePolicy.adsEnabled).toBe(true);
    expect(validGameRes.json().stagedConfigVersion).toBeTruthy();

    // 5. Placement override within global bounds + ceiling check
    const badPlacementRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/ad-controls/placements/${createdPlacementId}`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { enabled: true, cooldownSeconds: 15, maxPerSession: 12 },
    });
    expect(badPlacementRes.statusCode).toBe(400);
    expect(badPlacementRes.json().code).toBe('GLOBAL_CEILING_VIOLATION');

    const okPlacementRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/ad-controls/placements/${createdPlacementId}`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { enabled: true, cooldownSeconds: 120, maxPerSession: 3 },
    });
    expect(okPlacementRes.statusCode).toBe(200);
    expect(okPlacementRes.json().placement.maxPerSession).toBe(3);

    // 6. Execute Game, Format (Global), Placement, Country, and Global Kill Switches + Deactivations
    const gameKillRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/ad-controls/kill-switch',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        scope: 'GAME',
        action: 'ACTIVATE',
        gameId: createdGameId,
        reason: 'Phase 3 integration test emergency stop for single game',
        confirmed: true,
      },
    });
    expect(gameKillRes.statusCode).toBe(200);
    createdKillEventIds.push(gameKillRes.json().event.id as string);
    expect(gameKillRes.json().event.publicationStatus).toBe('DRAFT_PENDING_PUBLISH');

    const placementKillRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/ad-controls/kill-switch',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        scope: 'PLACEMENT',
        action: 'ACTIVATE',
        targetPlacementId: createdPlacementId,
        reason: 'Disable placement during SSV maintenance window',
        confirmed: true,
      },
    });
    expect(placementKillRes.statusCode).toBe(200);
    createdKillEventIds.push(placementKillRes.json().event.id as string);
    const reloadedPlacement = await prisma.adPlacement.findUniqueOrThrow({
      where: { id: createdPlacementId },
    });
    expect(reloadedPlacement.enabled).toBe(false);

    const globalFormatKillRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/ad-controls/kill-switch',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        scope: 'FORMAT',
        action: 'ACTIVATE',
        targetFormat: 'BANNER',
        reason: 'Pause banner inventory globally for SDK check',
        confirmed: true,
      },
    });
    expect(globalFormatKillRes.statusCode).toBe(200);
    createdKillEventIds.push(globalFormatKillRes.json().event.id as string);

    const gameDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/ad-controls/games/${createdGameId}`,
      headers: { cookie: admin.cookies },
    });
    expect(gameDetailRes.statusCode).toBe(200);
    expect(gameDetailRes.json().game.effectivePolicy.adsEnabled).toBe(false);
    expect(gameDetailRes.json().game.effectivePolicy.stopReasons).toContain('GAME_KILL_SWITCH');
    expect(gameDetailRes.json().game.effectivePolicy.killedFormats).toContain('BANNER');

    const restoreFormatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/ad-controls/kill-switch',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        scope: 'FORMAT',
        action: 'DEACTIVATE',
        targetFormat: 'BANNER',
        reason: 'Restore banner inventory after verification',
        confirmed: true,
      },
    });
    expect(restoreFormatRes.statusCode).toBe(200);
    createdKillEventIds.push(restoreFormatRes.json().event.id as string);

    const listEventsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/ad-controls/kill-switch/events?gameId=${createdGameId}&page=1&pageSize=10`,
      headers: { cookie: admin.cookies },
    });
    expect(listEventsRes.statusCode).toBe(200);
    expect(listEventsRes.json().items.length).toBeGreaterThanOrEqual(2);

    // 7. RBAC enforcement check: MONETIZATION_MANAGER can manage policies but gets 403 on kill switch
    const mgrRole = await prisma.role.findUniqueOrThrow({ where: { key: 'MONETIZATION_MANAGER' } });
    const mgrEmail = `mgr-phase3-${Date.now()}@ess.local`;
    createdUserEmails.push(mgrEmail);
    const mgrHash = await argon2.hash('ManagerPass!12345', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    const mgrUser = await prisma.user.create({
      data: { email: mgrEmail, name: 'Monetization Manager', passwordHash: mgrHash, status: 'ACTIVE' },
    });
    await prisma.userRole.create({ data: { userId: mgrUser.id, roleId: mgrRole.id } });

    const mgr = await loginAs(mgrEmail, 'ManagerPass!12345');

    const mgrDeniedKillRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/ad-controls/kill-switch',
      headers: { cookie: mgr.cookies, 'x-csrf-token': mgr.csrf },
      payload: {
        scope: 'GLOBAL',
        action: 'ACTIVATE',
        reason: 'Unauthorized emergency stop attempt',
        confirmed: true,
      },
    });
    expect(mgrDeniedKillRes.statusCode).toBe(403);
    expect(mgrDeniedKillRes.json().code).toBe('FORBIDDEN');

    const mgrCanEditGameRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/publisher/ad-controls/games/${createdGameId}`,
      headers: { cookie: mgr.cookies, 'x-csrf-token': mgr.csrf },
      payload: {
        adsEnabled: true,
        intensityPreset: 'LOW',
        enabledFormats: ['BANNER', 'REWARDED'],
        interstitialIntervalRounds: 5,
        cooldownSeconds: 240,
        sessionCap: 2,
        allowedCountries: ['IN'],
        blockedCountries: [],
        excludePremiumUsers: true,
        requireConsent: true,
      },
    });
    expect(mgrCanEditGameRes.statusCode).toBe(200);
  });
});
