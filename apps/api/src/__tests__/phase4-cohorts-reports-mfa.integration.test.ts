import crypto from 'node:crypto';
import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';
import { generateTotpCode } from '../core/auth/totp.js';
import { fetchGooglePlayStoreIconUrl } from '../publisher/google-play/play-icon.service.js';

function utcTodayDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

async function loginCsrfAndPost(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  password: string,
  totpCode?: string,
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
    payload: { email, password, ...(totpCode ? { totpCode } : {}) },
  });
  return {
    loginRes,
    csrfCookieValue: csrfCookie!.value,
    csrfToken,
  };
}

async function loginFull(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  password: string,
) {
  const { loginRes, csrfCookieValue, csrfToken } = await loginCsrfAndPost(app, email, password);
  expect(loginRes.statusCode).toBe(200);
  const sessCookie = loginRes.cookies.find((c) => c.name === 'ess_pub_session');
  return {
    cookie: `ess_pub_session=${sessCookie!.value}; ess_pub_csrf=${csrfCookieValue}`,
    csrfToken,
    csrfCookieValue,
    body: loginRes.json(),
  };
}

describe('Phase 4 Integration (Cohorts & ARPDAU, Scheduled Reports, Opt-In TOTP MFA & Dual-Operator Governance)', () => {
  const { privateKey: edPrivPem, publicKey: edPubPem } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const baseEnv = getEnv();
  const env = {
    ...baseEnv,
    NODE_ENV: 'test' as const,
    REMOTE_CONFIG_PRIVATE_KEY_PEM: edPrivPem,
    REMOTE_CONFIG_PUBLIC_KEY_PEM: edPubPem,
  };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const suffix = String(Date.now());
  const adminAEmail = `p4-admin-a-${suffix}@ess.local`;
  const adminBEmail = `p4-admin-b-${suffix}@ess.local`;
  const viewerEmail = `p4-viewer-${suffix}@ess.local`;
  const pass = 'Phase4Secret#2026!';

  let adminAId = '';
  let adminBId = '';
  let gameWithGa4Id = '';
  let gameNoGa4Id = '';
  let gConnId = '';
  let adMobAccId = '';
  let createdReportId = '';
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ prisma, redis, env });
    await app.ready();

    const [superRole, viewerRole] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } }),
      prisma.role.findUniqueOrThrow({ where: { key: 'VIEWER' } }),
    ]);

    const hash = await argon2.hash(pass, { type: argon2.argon2id });
    const [uA, uB, uV] = await Promise.all([
      prisma.user.create({
        data: { email: adminAEmail, name: 'P4 Admin A', passwordHash: hash, status: 'ACTIVE' },
      }),
      prisma.user.create({
        data: { email: adminBEmail, name: 'P4 Admin B', passwordHash: hash, status: 'ACTIVE' },
      }),
      prisma.user.create({
        data: { email: viewerEmail, name: 'P4 Viewer', passwordHash: hash, status: 'ACTIVE' },
      }),
    ]);
    adminAId = uA.id;
    adminBId = uB.id;

    await prisma.userRole.createMany({
      data: [
        { userId: uA.id, roleId: superRole.id },
        { userId: uB.id, roleId: superRole.id },
        { userId: uV.id, roleId: viewerRole.id },
      ],
    });

    const g1 = await prisma.game.create({
      data: {
        gameKey: `p4-ga4-game-${suffix}`,
        displayName: `=SUM(A1) P4 Cohort Game ${suffix}`,
        packageName: `com.ess.p4cohort.${suffix}`,
        platform: 'ANDROID',
        environment: 'PRODUCTION',
        status: 'ACTIVE',
      },
    });
    const g2 = await prisma.game.create({
      data: {
        gameKey: `p4-noga4-game-${suffix}`,
        displayName: `P4 Unlinked GA4 Game ${suffix}`,
        packageName: `com.ess.p4noga4.${suffix}`,
        platform: 'ANDROID',
        environment: 'PRODUCTION',
        status: 'ACTIVE',
      },
    });
    gameWithGa4Id = g1.id;
    gameNoGa4Id = g2.id;

    await Promise.all([
      prisma.publisherGameProfile.create({
        data: {
          gameId: g1.id,
          ga4PropertyId: '987654321',
          analyticsReady: true,
        },
      }),
      prisma.publisherGameProfile.create({
        data: {
          gameId: g2.id,
          analyticsReady: false,
        },
      }),
    ]);

    const gConn = await prisma.googleConnection.create({
      data: {
        provider: 'ADMOB',
        googleAccountEmail: adminAEmail,
        googleSubjectId: `sub-${suffix}`,
        grantedScopes: ['https://www.googleapis.com/auth/admob.readonly'],
        status: 'CONNECTED',
        encryptedTokens: 'v1:placeholder',
        encryptionKeyVersion: 'v1',
        connectedByUserId: uA.id,
      },
    });
    gConnId = gConn.id;
    const acc = await prisma.adMobAccount.create({
      data: {
        connectionId: gConn.id,
        publisherId: `pub-test-${suffix}`,
        resourceName: `accounts/pub-test-${suffix}`,
        currencyCode: 'USD',
        reportingTimeZone: 'America/Los_Angeles',
      },
    });
    adMobAccId = acc.id;

    const today = utcTodayDate();
    await Promise.all([
      prisma.audienceDailyMetric.create({
        data: {
          gameId: g1.id,
          propertyId: '987654321',
          reportDate: today,
          countryCode: 'IN',
          platform: 'Android',
          activeUsers: 100,
          newUsers: 25,
          dimensionHash: `p4-aud-in-${suffix}`,
        },
      }),
      prisma.adMobDailyMetric.create({
        data: {
          adMobAccountId: acc.id,
          gameId: g1.id,
          reportDate: today,
          reportType: 'NETWORK',
          currencyCode: 'USD',
          countryCode: 'IN',
          adFormat: 'REWARDED',
          estimatedEarningsMicros: 500_000n,
          impressions: 400n,
          adRequests: 500n,
          matchedRequests: 450n,
          clicks: 20n,
          reportingTimeZone: 'America/Los_Angeles',
          dimensionHash: `p4-am-g1-${suffix}`,
        },
      }),
      prisma.adMobDailyMetric.create({
        data: {
          adMobAccountId: acc.id,
          gameId: g2.id,
          reportDate: today,
          reportType: 'NETWORK',
          currencyCode: 'USD',
          countryCode: 'US',
          adFormat: 'INTERSTITIAL',
          estimatedEarningsMicros: 1_200_000n,
          impressions: 200n,
          adRequests: 250n,
          matchedRequests: 220n,
          clicks: 5n,
          reportingTimeZone: 'America/Los_Angeles',
          dimensionHash: `p4-am-g2-${suffix}`,
        },
      }),
    ]);

    await prisma.governancePolicy.upsert({
      where: { singletonKey: 'GOVERNANCE' },
      update: { dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN', requireAdminMfa: false },
      create: {
        singletonKey: 'GOVERNANCE',
        dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN',
        requireAdminMfa: false,
      },
    });
  });

  afterAll(async () => {
    try {
      await prisma.governancePolicy.upsert({
        where: { singletonKey: 'GOVERNANCE' },
        update: { dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN', requireAdminMfa: false },
        create: {
          singletonKey: 'GOVERNANCE',
          dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN',
          requireAdminMfa: false,
        },
      });
      if (createdReportId) {
        await prisma.scheduledReport.deleteMany({ where: { id: createdReportId } });
      }
      const gameIds = [gameWithGa4Id, gameNoGa4Id].filter(Boolean);
      const userIds = [adminAId, adminBId].filter(Boolean);
      const allUsers = await prisma.user.findMany({
        where: { email: { in: [adminAEmail, adminBEmail, viewerEmail] } },
        select: { id: true },
      });
      const allUserIds = allUsers.map((u) => u.id);

      await prisma.approvalRequest.deleteMany({
        where: { requestedByUserId: { in: allUserIds.length ? allUserIds : userIds } },
      });
      if (adMobAccId) {
        await prisma.adMobDailyMetric.deleteMany({ where: { adMobAccountId: adMobAccId } });
        await prisma.adMobAccount.deleteMany({ where: { id: adMobAccId } });
      }
      if (gConnId) {
        await prisma.googleConnection.deleteMany({ where: { id: gConnId } });
      }
      if (gameIds.length) {
        await prisma.remoteConfigVersion.deleteMany({ where: { gameId: { in: gameIds } } });
        await prisma.adMobDailyMetric.deleteMany({ where: { gameId: { in: gameIds } } });
        await prisma.audienceDailyMetric.deleteMany({ where: { gameId: { in: gameIds } } });
        await prisma.publisherGameProfile.deleteMany({ where: { gameId: { in: gameIds } } });
        await prisma.game.deleteMany({ where: { id: { in: gameIds } } });
      }
      if (allUserIds.length) {
        await prisma.auditLog.deleteMany({ where: { actorUserId: { in: allUserIds } } });
        await prisma.userSession.deleteMany({ where: { userId: { in: allUserIds } } });
        await prisma.userRole.deleteMany({ where: { userId: { in: allUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });
      }
    } finally {
      await app.close();
      await prisma.$disconnect();
      await redis.quit();
    }
  });

  it('computes Cohort & ARPDAU intelligence accurately and keeps missing retention/WAU/MAU strictly Unavailable', async () => {
    const authA = await loginFull(app, adminAEmail, pass);

    const g1Res = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/analytics/cohorts?datePreset=today&gameId=${gameWithGa4Id}`,
      headers: { cookie: authA.cookie },
    });
    expect(g1Res.statusCode).toBe(200);
    const g1Body = g1Res.json<{
      summary: {
        latestDau: number | null;
        matchedDaysRevenueUsd: string | null;
        arpdauUsd: string | null;
        adEngagementsPerDau: string | null;
      };
      wauMau: { available: boolean; wau: null; mau: null; stickinessPct: null };
      retention: { available: boolean; d1Pct: null; d7Pct: null; d30Pct: null };
      perGame: Array<{ gameId: string; arpdauUsd: string | null; latestDau: number | null }>;
    }>();

    // $0.50 across 100 DAU = $0.0050 ARPDAU; 400 impressions / 100 DAU = 4.00
    expect(g1Body.summary.latestDau).toBe(100);
    expect(g1Body.summary.matchedDaysRevenueUsd).toBe('0.50');
    expect(g1Body.summary.arpdauUsd).toBe('0.0050');
    expect(g1Body.summary.adEngagementsPerDau).toBe('4.00');
    expect(g1Body.wauMau.available).toBe(false);
    expect(g1Body.wauMau.wau).toBeNull();
    expect(g1Body.wauMau.mau).toBeNull();
    expect(g1Body.retention.available).toBe(false);
    expect(g1Body.retention.d1Pct).toBeNull();
    expect(g1Body.retention.d7Pct).toBeNull();
    expect(g1Body.retention.d30Pct).toBeNull();

    // Game without GA4 rows must report null ARPDAU/DAU instead of fabricating numbers
    const g2Res = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/analytics/cohorts?datePreset=today&gameId=${gameNoGa4Id}`,
      headers: { cookie: authA.cookie },
    });
    expect(g2Res.statusCode).toBe(200);
    const g2Body = g2Res.json<{
      summary: { latestDau: null; arpdauUsd: null; windowRevenueUsd: string };
    }>();
    expect(g2Body.summary.latestDau).toBeNull();
    expect(g2Body.summary.arpdauUsd).toBeNull();
    expect(g2Body.summary.windowRevenueUsd).toBe('1.20');
  });

  it('creates, manually runs, downloads formula-safe CSV snapshots, and enforces RBAC on Scheduled Reports', async () => {
    const authA = await loginFull(app, adminAEmail, pass);
    const authViewer = await loginFull(app, viewerEmail, pass);

    // VIEWER cannot create scheduled reports (missing PUBLISHER_ANALYTICS_EXPORT)
    const deniedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/analytics/scheduled-reports',
      headers: { cookie: authViewer.cookie, 'x-csrf-token': authViewer.csrfToken },
      payload: {
        name: 'Viewer Unauthorized Schedule',
        scope: 'games',
        format: 'csv',
        cadence: 'DAILY',
        datePreset: 'today',
      },
    });
    expect(deniedRes.statusCode).toBe(403);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/analytics/scheduled-reports',
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: {
        name: `P4 Cohort Snapshot ${suffix}`,
        scope: 'games',
        format: 'csv',
        cadence: 'WEEKLY',
        datePreset: 'today',
        gameId: gameWithGa4Id,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{ id: string }>();
    createdReportId = created.id;

    const runRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/analytics/scheduled-reports/${createdReportId}/run`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: {},
    });
    expect(runRes.statusCode).toBe(200);
    const runData = runRes.json<{ run: { id: string; status: string; rowCount: number } }>();
    expect(runData.run.status).toBe('SUCCEEDED');
    expect(runData.run.rowCount).toBe(1);

    const dlRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/analytics/scheduled-reports/runs/${runData.run.id}/download`,
      headers: { cookie: authA.cookie },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['content-type']).toContain('text/csv');
    // Leading '=' formula in Game display name must be single-quote neutralized
    expect(dlRes.body).toContain(`'=SUM(A1) P4 Cohort Game ${suffix}`);

    const toggleRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/analytics/scheduled-reports/${createdReportId}`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { isEnabled: false },
    });
    expect(toggleRes.statusCode).toBe(200);
    expect(toggleRes.json<{ isEnabled: boolean }>().isEnabled).toBe(false);
  });

  it('supports opt-in TOTP MFA enrollment, 2-step login challenge, single-use recovery code, and clean disable', async () => {
    const authA = await loginFull(app, adminAEmail, pass);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mfa/setup',
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: {},
    });
    expect(setupRes.statusCode).toBe(200);
    const setup = setupRes.json<{ setupToken: string; secretBase32: string; otpAuthUri: string }>();
    expect(setup.otpAuthUri).toContain('otpauth://totp/');

    const badEnable = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mfa/enable',
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { setupToken: setup.setupToken, code: '000000' },
    });
    expect(badEnable.statusCode).toBe(400);

    const liveCode = generateTotpCode(setup.secretBase32);
    const enableRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mfa/enable',
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { setupToken: setup.setupToken, code: liveCode },
    });
    expect(enableRes.statusCode).toBe(200);
    const enableBody = enableRes.json<{ mfaEnabled: boolean; recoveryCodes: string[] }>();
    expect(enableBody.mfaEnabled).toBe(true);
    expect(enableBody.recoveryCodes).toHaveLength(8);

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: adminAId } });
    expect(dbUser.mfaEnabled).toBe(true);
    expect(dbUser.mfaSecretEncrypted).toBeTruthy();
    expect(dbUser.mfaSecretEncrypted).not.toContain(setup.secretBase32);

    // Password-only login returns challenge token with NO session cookie minted yet
    const step1 = await loginCsrfAndPost(app, adminAEmail, pass);
    expect(step1.loginRes.statusCode).toBe(200);
    const step1Body = step1.loginRes.json<{
      mfaRequired: boolean;
      mfaChallengeToken: string;
    }>();
    expect(step1Body.mfaRequired).toBe(true);
    expect(step1.loginRes.cookies.find((c) => c.name === 'ess_pub_session')).toBeUndefined();

    // Bad TOTP code at /login/mfa must fail
    const badMfa = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/mfa',
      headers: {
        cookie: `ess_pub_csrf=${step1.csrfCookieValue}`,
        'x-csrf-token': step1.csrfToken,
      },
      payload: { mfaChallengeToken: step1Body.mfaChallengeToken, code: '000000' },
    });
    expect(badMfa.statusCode).toBe(401);

    // Valid backup recovery code works ONCE and issues session cookie
    const backupCode = enableBody.recoveryCodes[0]!;
    const okMfa = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/mfa',
      headers: {
        cookie: `ess_pub_csrf=${step1.csrfCookieValue}`,
        'x-csrf-token': step1.csrfToken,
      },
      payload: { mfaChallengeToken: step1Body.mfaChallengeToken, code: backupCode },
    });
    expect(okMfa.statusCode).toBe(200);
    expect(okMfa.json<{ usedBackupCode?: boolean }>().usedBackupCode).toBe(true);
    const mfaSessCookie = okMfa.cookies.find((c) => c.name === 'ess_pub_session');
    const newCsrf = okMfa.json<{ csrfToken: string }>().csrfToken;
    const newCsrfCookie = okMfa.cookies.find((c) => c.name === 'ess_pub_csrf');
    expect(mfaSessCookie).toBeTruthy();

    // Reusing the same recovery code must fail
    const step1Retry = await loginCsrfAndPost(app, adminAEmail, pass);
    const reuseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/mfa',
      headers: {
        cookie: `ess_pub_csrf=${step1Retry.csrfCookieValue}`,
        'x-csrf-token': step1Retry.csrfToken,
      },
      payload: {
        mfaChallengeToken: step1Retry.loginRes.json<{ mfaChallengeToken: string }>()
          .mfaChallengeToken,
        code: backupCode,
      },
    });
    expect(reuseRes.statusCode).toBe(401);

    // Disable MFA cleanly using password + live TOTP code
    const disableRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mfa/disable',
      headers: {
        cookie: `ess_pub_session=${mfaSessCookie!.value}; ess_pub_csrf=${newCsrfCookie!.value}`,
        'x-csrf-token': newCsrf,
      },
      payload: { password: pass, code: generateTotpCode(setup.secretBase32) },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json<{ mfaEnabled: boolean }>().mfaEnabled).toBe(false);
  });

  it('blocks self-approval when >= 2 active approvers exist and allows peer admin approval cleanly', async () => {
    const authA = await loginFull(app, adminAEmail, pass);
    const authB = await loginFull(app, adminBEmail, pass);
    const authViewer = await loginFull(app, viewerEmail, pass);

    // VIEWER cannot mutate governance policy
    const govDeny = await app.inject({
      method: 'PUT',
      url: '/api/v1/publisher/governance',
      headers: { cookie: authViewer.cookie, 'x-csrf-token': authViewer.csrfToken },
      payload: { dualOperatorMode: 'DISABLED', requireAdminMfa: false },
    });
    expect(govDeny.statusCode).toBe(403);

    const govRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/governance',
      headers: { cookie: authA.cookie },
    });
    expect(govRes.statusCode).toBe(200);
    expect(govRes.json<{ dualOperatorEnforcedNow: boolean; activeApproverCount: number }>()
      .dualOperatorEnforcedNow).toBe(true);

    // Create draft & submit approval request as adminA
    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/games/${gameWithGa4Id}/draft`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { notes: 'Phase 4 dual-operator test draft' },
    });
    expect(draftRes.statusCode).toBe(201);
    const versionId = draftRes.json<{ id: string }>().id;

    const submitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${versionId}/submit-approval`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { reason: 'Ready for second-operator verification' },
    });
    expect(submitRes.statusCode).toBe(200);
    const approvalId = submitRes.json<{ approvalId: string }>().approvalId;

    // Same operator adminA cannot self-approve when >= 2 active approvers exist
    const selfApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/approvals/${approvalId}/review`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { decision: 'APPROVED', reviewNotes: 'Self approval must fail' },
    });
    expect(selfApprove.statusCode).toBe(403);
    expect(selfApprove.json<{ code: string }>().code).toBe('SELF_APPROVAL_BLOCKED');

    // Audit event recorded outside rollback
    const deniedAudit = await prisma.auditLog.findFirst({
      where: {
        actorUserId: adminAId,
        action: 'APPROVAL_SELF_APPROVAL_BLOCKED',
        resourceId: approvalId,
      },
    });
    expect(deniedAudit?.status).toBe('DENIED');

    // Peer operator adminB approves cleanly
    const peerApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/approvals/${approvalId}/review`,
      headers: { cookie: authB.cookie, 'x-csrf-token': authB.csrfToken },
      payload: { decision: 'APPROVED', reviewNotes: 'Verified by peer operator' },
    });
    expect(peerApprove.statusCode).toBe(200);
    expect(peerApprove.json<{ status: string }>().status).toBe('APPROVED');
  });

  it('validates HTTPS game iconUrls, rejects unsafe schemes/private hosts, and extracts verified Play Store icons cleanly', async () => {
    const authA = await loginFull(app, adminAEmail, pass);

    // Reject localhost / HTTP / javascript iconUrl attempts
    const badPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/games/${gameWithGa4Id}`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { iconUrl: 'http://127.0.0.1:4100/evil.png' },
    });
    expect(badPatch.statusCode).toBe(400);

    // Accept valid HTTPS CDN iconUrl and reflect it cleanly in Game summaries
    const validUrl = 'https://play-lh.googleusercontent.com/test-icon-asset=s0-br30';
    const okPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/games/${gameWithGa4Id}`,
      headers: { cookie: authA.cookie, 'x-csrf-token': authA.csrfToken },
      payload: { iconUrl: validUrl },
    });
    expect(okPatch.statusCode).toBe(200);
    expect(okPatch.json<{ iconUrl: string | null }>().iconUrl).toBe(validUrl);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/games/${gameWithGa4Id}`,
      headers: { cookie: authA.cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json<{ iconUrl: string | null }>().iconUrl).toBe(validUrl);

    // Reject non-package strings and non-Google image hosts during store lookup
    expect(await fetchGooglePlayStoreIconUrl('http://127.0.0.1/bad')).toBeNull();
    const evilFetch: typeof fetch = async () =>
      new Response('<meta property="og:image" content="https://evil.example.com/icon.png">', {
        status: 200,
      });
    expect(await fetchGooglePlayStoreIconUrl('com.ess.testgame', evilFetch)).toBeNull();

    const validPlayFetch: typeof fetch = async () =>
      new Response(`<meta property="og:image" content="${validUrl}">`, { status: 200 });
    expect(await fetchGooglePlayStoreIconUrl('com.ess.testgame', validPlayFetch)).toBe(validUrl);
  });
});
