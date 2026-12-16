import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';
import { generateTotpCode } from '../core/auth/totp.js';
import { decryptSecret, encryptSecret } from '../core/secrets/crypto.service.js';

async function getCsrfAndPost(
  app: Awaited<ReturnType<typeof buildApp>>,
  url: string,
  payload: unknown,
  existingCookie?: string,
) {
  const csrfRes = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/csrf',
    ...(existingCookie ? { headers: { cookie: existingCookie } } : {}),
  });
  expect(csrfRes.statusCode).toBe(200);
  const csrfCookie = csrfRes.cookies.find((c) => c.name === 'ess_pub_csrf');
  const csrfToken = csrfRes.json<{ csrfToken: string }>().csrfToken;
  const cookieHeader = existingCookie
    ? `${existingCookie}; ess_pub_csrf=${csrfCookie!.value}`
    : `ess_pub_csrf=${csrfCookie!.value}`;

  const res = await app.inject({
    method: 'POST',
    url,
    headers: {
      cookie: cookieHeader,
      'x-csrf-token': csrfToken,
    },
    payload: payload as Record<string, unknown>,
  });

  return { res, csrfCookieValue: csrfCookie!.value, csrfToken };
}

describe('Security Hardening Suite (Rate Limits, Single-Use MFA, SDK Auth, HTTPS & Session Cap)', () => {
  const baseEnv = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
    MAX_ACTIVE_SESSIONS_PER_USER: 2,
  };
  const prisma = createPrismaClient(baseEnv.DATABASE_URL);
  const redis = createRedisClient(baseEnv.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  const createdGameKeys: string[] = [];
  const createdUserEmails: string[] = [];

  beforeAll(async () => {
    app = await buildApp({
      prisma,
      redis,
      env: baseEnv,
      rateLimitOverrides: {
        sdk: { points: 3, durationSec: 60, blockDurationSec: 60 },
        publicAuth: { points: 25, durationSec: 60, blockDurationSec: 60 },
        mfa: { points: 2, durationSec: 60, blockDurationSec: 60 },
      },
    });
  });

  afterAll(async () => {
    for (const gameKey of createdGameKeys) {
      const game = await prisma.game.findUnique({ where: { gameKey } });
      if (game) {
        await prisma.auditLog.deleteMany({ where: { gameId: game.id } });
        await prisma.deviceConfigAck.deleteMany({ where: { gameId: game.id } });
        await prisma.remoteConfigVersion.deleteMany({ where: { gameId: game.id } });
        await prisma.gameAdPolicy.deleteMany({ where: { gameId: game.id } });
        await prisma.publisherGameProfile.deleteMany({ where: { gameId: game.id } });
        await prisma.game.delete({ where: { id: game.id } });
      }
    }
    for (const email of createdUserEmails) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user) {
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

  it('prevents SDK gameKey enumeration, blocks inactive games, enforces SDK rate limits, and rejects http:// forceUpdateUrl', async () => {
    const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local';
    const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345';

    const { res: loginRes, csrfCookieValue } = await getCsrfAndPost(app, '/api/v1/auth/login', {
      email: adminEmail,
      password: adminPassword,
    });
    expect(loginRes.statusCode).toBe(200);
    const sessionCookie = loginRes.cookies.find((c) => c.name === 'ess_pub_session')!.value;
    const nextCsrfCookie =
      loginRes.cookies.find((c) => c.name === 'ess_pub_csrf')?.value ?? csrfCookieValue;
    const csrfToken = loginRes.json<{ csrfToken: string }>().csrfToken;
    const authCookies = `ess_pub_session=${sessionCookie}; ess_pub_csrf=${nextCsrfCookie}`;

    const gameKey = `sec-hardening-${Date.now()}`;
    createdGameKeys.push(gameKey);

    const createGame = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: authCookies, 'x-csrf-token': csrfToken },
      payload: {
        gameKey,
        displayName: 'Security Test Arena',
        packageName: 'com.ess.sectest',
        platform: 'ANDROID',
        environment: 'PRODUCTION',
      },
    });
    expect(createGame.statusCode).toBe(201);
    const created = createGame.json<{ game: { id: string }; issuedSdkClientKey: string }>();

    // Unknown gameKey and bad SDK key both return uniform 401 (no gameKey enumeration oracle)
    const unknownSdk = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/nonexistent-${Date.now()}/heartbeat`,
      headers: { 'x-ess-sdk-key': 'ess_sdk_invalid' },
      payload: { appVersion: '1.0.0', platform: 'ANDROID' },
    });
    expect(unknownSdk.statusCode).toBe(401);

    const badKeySdk = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/heartbeat`,
      headers: { 'x-ess-sdk-key': 'ess_sdk_invalid' },
      payload: { appVersion: '1.0.0', platform: 'ANDROID' },
    });
    expect(badKeySdk.statusCode).toBe(401);

    // HTTP forceUpdateUrl must be rejected; HTTPS accepted
    const badLiveOps = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/ad-controls/games/${created.game.id}/live-ops`,
      headers: { cookie: authCookies, 'x-csrf-token': csrfToken },
      payload: {
        liveOpsConfig: {
          maintenanceMode: false,
          coinMultiplier: 1,
          botWaitSeconds: 15,
          forceUpdateUrl: 'http://evil.example/update.apk',
        },
      },
    });
    expect(badLiveOps.statusCode).toBe(400);

    const okLiveOps = await app.inject({
      method: 'PATCH',
      url: `/api/v1/publisher/ad-controls/games/${created.game.id}/live-ops`,
      headers: { cookie: authCookies, 'x-csrf-token': csrfToken },
      payload: {
        liveOpsConfig: {
          maintenanceMode: false,
          coinMultiplier: 1,
          botWaitSeconds: 15,
          forceUpdateUrl: 'https://play.google.com/store/apps/details?id=com.ess.sectest',
        },
      },
    });
    expect(okLiveOps.statusCode).toBe(200);

    // Archiving game blocks live SDK access cleanly with 403 GAME_INACTIVE (before quota is exhausted)
    const archiveRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/games/${created.game.id}`,
      headers: { cookie: authCookies, 'x-csrf-token': csrfToken },
      payload: { status: 'ARCHIVED' },
    });
    expect(archiveRes.statusCode).toBe(200);

    const archivedSdk = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/games/${gameKey}/config`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
    });
    expect(archivedSdk.statusCode).toBe(403);
    expect(archivedSdk.json<{ code: string }>().code).toBe('GAME_INACTIVE');

    const reactivateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/games/${created.game.id}`,
      headers: { cookie: authCookies, 'x-csrf-token': csrfToken },
      payload: { status: 'ACTIVE' },
    });
    expect(reactivateRes.statusCode).toBe(200);

    // SDK rate limiter enforces 429 after 3 requests to same gameKey (badKey=1, archived=2, ok=3 -> 4th=429)
    const okHb = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/heartbeat`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: { appVersion: '1.0.0', platform: 'ANDROID' },
    });
    expect(okHb.statusCode).toBe(200);

    const throttledSdk = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/heartbeat`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: { appVersion: '1.0.0', platform: 'ANDROID' },
    });
    expect(throttledSdk.statusCode).toBe(429);
    expect(throttledSdk.headers['retry-after']).toBeDefined();
  });

  it('enforces single-use MFA challenge tokens, per-user MFA rate limits, and max active session cap', async () => {
    const email = `sec-mfa-${Date.now()}@ess-publisher.local`;
    const password = 'StrongSecPassword!9876';
    createdUserEmails.push(email);

    const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const user = await prisma.user.create({
      data: {
        email,
        name: 'Security MFA Admin',
        passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
        status: 'ACTIVE',
      },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: superRole.id } });

    // Session cap: MAX_ACTIVE_SESSIONS_PER_USER=2 revokes the 1st session after 3 logins
    const sessions: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { res } = await getCsrfAndPost(app, '/api/v1/auth/login', { email, password });
      expect(res.statusCode).toBe(200);
      sessions.push(res.cookies.find((c) => c.name === 'ess_pub_session')!.value);
    }

    const firstSessionCheck = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: `ess_pub_session=${sessions[0]}` },
    });
    expect(firstSessionCheck.statusCode).toBe(401);

    const newestSessionCheck = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: `ess_pub_session=${sessions[2]}` },
    });
    expect(newestSessionCheck.statusCode).toBe(200);

    // Enroll TOTP MFA on this isolated admin
    const latestCsrfRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/csrf',
      headers: { cookie: `ess_pub_session=${sessions[2]}` },
    });
    const activeCsrfCookie = latestCsrfRes.cookies.find((c) => c.name === 'ess_pub_csrf')!.value;
    const activeCsrfToken = latestCsrfRes.json<{ csrfToken: string }>().csrfToken;
    const authCookie = `ess_pub_session=${sessions[2]}; ess_pub_csrf=${activeCsrfCookie}`;

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mfa/setup',
      headers: { cookie: authCookie, 'x-csrf-token': activeCsrfToken },
      payload: {},
    });
    expect(setupRes.statusCode).toBe(200);
    const { setupToken, secretBase32 } = setupRes.json<{
      setupToken: string;
      secretBase32: string;
    }>();

    const enableRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/mfa/enable',
      headers: { cookie: authCookie, 'x-csrf-token': activeCsrfToken },
      payload: { setupToken, code: generateTotpCode(secretBase32) },
    });
    expect(enableRes.statusCode).toBe(200);

    // Step 1 login returns mfaChallengeToken
    const { res: step1 } = await getCsrfAndPost(app, '/api/v1/auth/login', { email, password });
    expect(step1.statusCode).toBe(200);
    const { mfaChallengeToken } = step1.json<{ mfaChallengeToken: string }>();
    expect(mfaChallengeToken).toBeTruthy();

    // Wrong code fails cleanly with 401 without prematurely invalidating token
    const badMfa = await getCsrfAndPost(app, '/api/v1/auth/login/mfa', {
      mfaChallengeToken,
      code: '000000',
    });
    expect(badMfa.res.statusCode).toBe(401);

    // Valid TOTP succeeds cleanly and consumes jti single-use
    const validCode = generateTotpCode(secretBase32);
    const okMfa = await getCsrfAndPost(app, '/api/v1/auth/login/mfa', {
      mfaChallengeToken,
      code: validCode,
    });
    expect(okMfa.res.statusCode).toBe(200);

    // Replay of the exact same consumed mfaChallengeToken MUST be blocked
    const replayMfa = await getCsrfAndPost(app, '/api/v1/auth/login/mfa', {
      mfaChallengeToken,
      code: validCode,
    });
    expect(replayMfa.res.statusCode).toBe(401);

    // Per-user MFA brute-force throttle enforces 429 cleanly
    const { res: step1Fresh } = await getCsrfAndPost(app, '/api/v1/auth/login', { email, password });
    const freshToken = step1Fresh.json<{ mfaChallengeToken: string }>().mfaChallengeToken;
    await getCsrfAndPost(app, '/api/v1/auth/login/mfa', {
      mfaChallengeToken: freshToken,
      code: '000000',
    });
    await getCsrfAndPost(app, '/api/v1/auth/login/mfa', {
      mfaChallengeToken: freshToken,
      code: '000000',
    });
    const mfaLocked = await getCsrfAndPost(app, '/api/v1/auth/login/mfa', {
      mfaChallengeToken: freshToken,
      code: generateTotpCode(secretBase32),
    });
    expect(mfaLocked.res.statusCode).toBe(429);
  });

  it('enforces dual-key AES rotation fallback, blocks cross-operator OAuth callbacks, and gates publishes on governance MFA', async () => {
    // 1. AES-256-GCM dual-key decryption fallback during master key rotation
    const oldKey = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const newKey = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const legacyCipher = encryptSecret('oauth-secret-payload', oldKey, 'v1', 'ADMOB:sub-123');
    const dec = decryptSecret(legacyCipher, newKey, 'ADMOB:sub-123', oldKey);
    expect(dec.plaintext).toBe('oauth-secret-payload');
    expect(dec.keyVersion).toBe('v1');

    // 2. OAuth callback blocks session fixation when cookie belongs to a different operator
    const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local';
    const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345';
    const { res: aLogin, csrfCookieValue: aCsrfCookie } = await getCsrfAndPost(
      app,
      '/api/v1/auth/login',
      { email: adminEmail, password: adminPassword },
    );
    expect(aLogin.statusCode).toBe(200);
    const aSess = aLogin.cookies.find((c) => c.name === 'ess_pub_session')!.value;
    const aCsrf = aLogin.json<{ csrfToken: string }>().csrfToken;
    const aCsrfCook = aLogin.cookies.find((c) => c.name === 'ess_pub_csrf')?.value ?? aCsrfCookie;

    const oauthStart = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/admob/connections/start',
      headers: {
        cookie: `ess_pub_session=${aSess}; ess_pub_csrf=${aCsrfCook}`,
        'x-csrf-token': aCsrf,
      },
      payload: { scopeTier: 'READ_ONLY' },
    });
    expect(oauthStart.statusCode).toBe(200);
    const stateParam = new URL(oauthStart.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;

    const secondEmail = `oauth-mismatch-${Date.now()}@ess-publisher.local`;
    createdUserEmails.push(secondEmail);
    const secondPass = 'MismatchAdmin!5678';
    const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const secondUser = await prisma.user.create({
      data: {
        email: secondEmail,
        name: 'Second Admin',
        passwordHash: await argon2.hash(secondPass, { type: argon2.argon2id }),
        status: 'ACTIVE',
      },
    });
    await prisma.userRole.create({ data: { userId: secondUser.id, roleId: superRole.id } });

    const { res: bLogin } = await getCsrfAndPost(app, '/api/v1/auth/login', {
      email: secondEmail,
      password: secondPass,
    });
    expect(bLogin.statusCode).toBe(200);
    const bSess = bLogin.cookies.find((c) => c.name === 'ess_pub_session')!.value;

    const hijackedCb = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/google-auth/callback?code=fake-code&state=${encodeURIComponent(stateParam)}`,
      headers: { cookie: `ess_pub_session=${bSess}` },
    });
    expect(hijackedCb.statusCode).toBe(302);
    expect(hijackedCb.headers.location).toContain('oauth=error');
    expect(hijackedCb.headers.location).toContain('different+administrator');

    // 3. GovernancePolicy.requireAdminMfa blocks publish when actor lacks enrolled TOTP MFA
    const gameKey = `sec-gov-mfa-${Date.now()}`;
    createdGameKeys.push(gameKey);
    const gameRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: {
        cookie: `ess_pub_session=${aSess}; ess_pub_csrf=${aCsrfCook}`,
        'x-csrf-token': aCsrf,
      },
      payload: {
        gameKey,
        displayName: 'Governance MFA Test',
        packageName: 'com.ess.govmfatest',
        platform: 'ANDROID',
      },
    });
    expect(gameRes.statusCode).toBe(201);
    const gameId = gameRes.json<{ game: { id: string } }>().game.id;

    const versionsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/remote-config/games/${gameId}/versions`,
      headers: { cookie: `ess_pub_session=${aSess}` },
    });
    expect(versionsRes.statusCode).toBe(200);
    const draftId = versionsRes.json<{ items: Array<{ id: string }> }>().items[0]!.id;

    try {
      await prisma.governancePolicy.upsert({
        where: { singletonKey: 'GOVERNANCE' },
        update: { requireAdminMfa: true },
        create: {
          singletonKey: 'GOVERNANCE',
          dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN',
          requireAdminMfa: true,
        },
      });

      const blockedPublish = await app.inject({
        method: 'POST',
        url: `/api/v1/publisher/remote-config/versions/${draftId}/publish`,
        headers: {
          cookie: `ess_pub_session=${aSess}; ess_pub_csrf=${aCsrfCook}`,
          'x-csrf-token': aCsrf,
        },
        payload: { ttlHours: 24 },
      });
      expect(blockedPublish.statusCode).toBe(403);
      expect(blockedPublish.json<{ code: string }>().code).toBe('MFA_REQUIRED_BY_GOVERNANCE');
    } finally {
      await prisma.governancePolicy.upsert({
        where: { singletonKey: 'GOVERNANCE' },
        update: { requireAdminMfa: false, dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN' },
        create: {
          singletonKey: 'GOVERNANCE',
          dualOperatorMode: 'AUTO_WHEN_MULTI_ADMIN',
          requireAdminMfa: false,
        },
      });
    }
  });
});
