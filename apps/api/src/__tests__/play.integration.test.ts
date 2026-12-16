import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Phase 6 Google Play Developer Integration (OAuth, Links, Reviews, Vitals, Approval-Gated Releases, Purchases & RBAC)', () => {
  const env = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
    GOOGLE_OAUTH_CLIENT_ID: 'admob-client-id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'admob-client-secret',
    PLAY_OAUTH_CLIENT_ID: 'play-isolated-client.apps.googleusercontent.com',
    PLAY_OAUTH_CLIENT_SECRET: 'play-isolated-secret',
    GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1:4100/api/v1/publisher/google-auth/callback',
  };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);

  const playSub = `google-sub-phase6-play-${Date.now()}`;
  const gameKey = `play-game-${Date.now()}`;
  const packageName = `com.ess.playtest${Date.now()}`;

  let createdGameId: string | null = null;
  let createdPlayLinkId: string | null = null;
  let lastTokenExchangeBody = '';
  let omitPlayScopeOnce = false;
  const createdUserEmails: string[] = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url === 'https://oauth2.googleapis.com/token') {
      lastTokenExchangeBody = String(init?.body ?? '');
      const scope = omitPlayScopeOnce
        ? 'openid email profile'
        : 'openid email profile https://www.googleapis.com/auth/androidpublisher https://www.googleapis.com/auth/playdeveloperreporting';
      omitPlayScopeOnce = false;
      return new Response(
        JSON.stringify({
          access_token: 'phase6-play-token',
          refresh_token: 'phase6-play-refresh',
          expires_in: 3600,
          token_type: 'Bearer',
          scope,
        }),
        { status: 200 },
      );
    }

    if (url === 'https://oauth2.googleapis.com/revoke') {
      return new Response('', { status: 200 });
    }

    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return new Response(
        JSON.stringify({
          sub: playSub,
          email: 'play-console-test@ess.local',
        }),
        { status: 200 },
      );
    }

    const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`;

    if (url === `${base}/edits` && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'edit-1001', expiryTimeSeconds: '9999999999' }), {
        status: 200,
      });
    }

    if (url === `${base}/edits/edit-1001/tracks`) {
      return new Response(
        JSON.stringify({
          tracks: [
            {
              track: 'production',
              releases: [{ name: '1.0.1', versionCodes: ['101'], status: 'completed' }],
            },
            {
              track: 'beta',
              releases: [{ name: '1.0.2-rc1', versionCodes: ['102'], status: 'inProgress', userFraction: 0.5 }],
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url === `${base}/edits/edit-1001/listings`) {
      return new Response(
        JSON.stringify({
          listings: [{ language: 'en-US', title: 'Play Test Arena' }],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith(`${base}/edits/edit-1001/tracks/`) && init?.method === 'PUT') {
      return new Response(JSON.stringify({ track: 'production', releases: [] }), { status: 200 });
    }

    if (url === `${base}/edits/edit-1001:validate` && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'edit-1001' }), { status: 200 });
    }

    if (url === `${base}/edits/edit-1001:commit` && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'edit-1001' }), { status: 200 });
    }

    if (url === `${base}/edits/edit-1001` && init?.method === 'DELETE') {
      return new Response('', { status: 200 });
    }

    if (url === `${base}/reviews`) {
      return new Response(
        JSON.stringify({
          reviews: [
            {
              reviewId: 'rev-1',
              authorName: 'Aarav',
              comments: [
                {
                  userComment: {
                    text: 'Smooth matches!',
                    starRating: 5,
                    appVersionName: '1.0.1',
                    device: 'Pixel 8',
                  },
                  developerComment: { text: 'Thanks for playing!' },
                },
              ],
            },
            {
              reviewId: 'rev-2',
              authorName: 'Maya',
              comments: [
                {
                  userComment: {
                    text: 'Crash after round 3',
                    starRating: 2,
                    appVersionName: '1.0.1',
                    device: 'Galaxy S24',
                  },
                },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url === `${base}/reviews/rev-2:reply` && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { replyText: string };
      return new Response(
        JSON.stringify({
          result: { replyText: body.replyText, lastEdited: { seconds: '1765700000' } },
        }),
        { status: 200 },
      );
    }

    if (url === `${base}/inappproducts`) {
      return new Response(
        JSON.stringify({
          inappproduct: [
            {
              sku: 'coins_500',
              status: 'active',
              purchaseType: 'managedUser',
              defaultPrice: { currency: 'USD', priceMicros: '4990000' },
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url === `${base}/monetization/subscriptions`) {
      return new Response(
        JSON.stringify({
          subscriptions: [{ productId: 'vip_pass_monthly', basePlans: [{ basePlanId: 'monthly', state: 'ACTIVE' }] }],
        }),
        { status: 200 },
      );
    }

    if (url === `${base}/purchases/voidedpurchases`) {
      return new Response(JSON.stringify({ voidedPurchases: [] }), { status: 200 });
    }

    if (url === `${base}/purchases/products/coins_500/tokens/tok-play-999`) {
      return new Response(
        JSON.stringify({
          orderId: 'GPA.1234-5678-9012',
          purchaseState: 0,
          acknowledgementState: 0,
        }),
        { status: 200 },
      );
    }

    if (url === `${base}/purchases/products/coins_500/tokens/tok-play-999:acknowledge` && init?.method === 'POST') {
      return new Response(JSON.stringify({}), { status: 200 });
    }

    const repBase = `https://playdeveloperreporting.googleapis.com/v1beta1/apps/${encodeURIComponent(packageName)}`;
    const vitalsDate = new Date().toISOString().slice(0, 10).split('-').map(Number);

    if (url === `${repBase}/crashRateMetricSet:query`) {
      return new Response(
        JSON.stringify({
          rows: [
            {
              startTime: { year: vitalsDate[0], month: vitalsDate[1], day: vitalsDate[2] },
              dimensions: [{ dimension: 'countryCode', stringValue: 'IN' }],
              metrics: [
                { metric: 'crashRate', decimalValue: { value: '0.012' } },
                { metric: 'userPerceivedCrashRate', decimalValue: { value: '0.008' } },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url === `${repBase}/anrRateMetricSet:query`) {
      return new Response(
        JSON.stringify({
          rows: [
            {
              startTime: { year: vitalsDate[0], month: vitalsDate[1], day: vitalsDate[2] },
              dimensions: [{ dimension: 'countryCode', stringValue: 'IN' }],
              metrics: [
                { metric: 'anrRate', decimalValue: { value: '0.004' } },
                { metric: 'userPerceivedAnrRate', decimalValue: { value: '0.002' } },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ error: { message: `Unhandled Play mock URL: ${url}` } }), { status: 404 });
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
    if (createdPlayLinkId) {
      await prisma.playVitalsDaily.deleteMany({ where: { playAppLinkId: createdPlayLinkId } });
      await prisma.playReview.deleteMany({ where: { playAppLinkId: createdPlayLinkId } });
      const edits = await prisma.playReleaseEdit.findMany({
        where: { playAppLinkId: createdPlayLinkId },
        select: { id: true },
      });
      if (edits.length > 0) {
        await prisma.approvalRequest.deleteMany({
          where: { entityType: 'PLAY_RELEASE_EDIT', entityId: { in: edits.map((e) => e.id) } },
        });
      }
      await prisma.playReleaseEdit.deleteMany({ where: { playAppLinkId: createdPlayLinkId } });
      await prisma.playAppLink.delete({ where: { id: createdPlayLinkId } });
    }

    if (createdGameId) {
      await prisma.rewardTransaction.deleteMany({ where: { gameId: createdGameId } });
      await prisma.syncJobRun.deleteMany({ where: { gameId: createdGameId } });
      await prisma.auditLog.deleteMany({ where: { gameId: createdGameId } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId: createdGameId } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId: createdGameId } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId: createdGameId } });
      await prisma.game.delete({ where: { id: createdGameId } });
    }

    const conns = await prisma.googleConnection.findMany({
      where: { OR: [{ googleAccountEmail: 'play-console-test@ess.local' }, { googleSubjectId: playSub }] },
      select: { id: true },
    });
    if (conns.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { resourceType: 'GoogleConnection', resourceId: { in: conns.map((c) => c.id) } },
      });
    }
    await prisma.googleConnection.deleteMany({
      where: { OR: [{ googleAccountEmail: 'play-console-test@ess.local' }, { googleSubjectId: playSub }] },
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

  it('connects Google Play, links package, syncs reviews & vitals, replies to review, gates production release commit behind approval, verifies IAP purchase, and enforces RBAC', async () => {
    const admin = await loginAs(
      process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local',
      process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345',
    );

    const gRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey,
        displayName: 'Play Test Arena',
        packageName,
        platform: 'ANDROID',
      },
    });
    expect(gRes.statusCode).toBe(201);
    createdGameId = gRes.json().game.id as string;

    // 1a. Missing required Play scope rejects cleanly and routes back to /google-play?oauth=error
    const deniedPlayStart = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/play/connections/start',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
    });
    expect(deniedPlayStart.statusCode).toBe(200);
    const deniedAuthUrl = new URL(deniedPlayStart.json().authorizationUrl as string);
    expect(deniedAuthUrl.searchParams.get('client_id')).toBe('play-isolated-client.apps.googleusercontent.com');
    expect(deniedAuthUrl.searchParams.get('prompt')).toBe('select_account consent');
    omitPlayScopeOnce = true;
    const deniedCb = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/google-auth/callback?code=missing-scope&state=${encodeURIComponent(deniedAuthUrl.searchParams.get('state')!)}`,
    });
    expect(deniedCb.statusCode).toBe(302);
    expect(deniedCb.headers.location).toContain('/super-admin/publisher/google-play?oauth=error');

    // 1b. Connect Play OAuth with isolated Play OAuth client credentials
    const startPlay = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/play/connections/start',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
    });
    expect(startPlay.statusCode).toBe(200);
    const playState = new URL(startPlay.json().authorizationUrl as string).searchParams.get('state')!;
    const cbPlay = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/google-auth/callback?code=play-code&state=${encodeURIComponent(playState)}`,
    });
    expect(cbPlay.statusCode).toBe(302);
    expect(cbPlay.headers.location).toContain('/super-admin/publisher/google-play?oauth=connected');
    expect(lastTokenExchangeBody).toContain('client_id=play-isolated-client.apps.googleusercontent.com');

    const ovRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/play/overview',
      headers: { cookie: admin.cookies },
    });
    expect(ovRes.statusCode).toBe(200);
    const connectionId = ovRes.json().connections[0].id as string;

    // 2. Link package & sync reviews + Android Vitals
    const linkRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publisher/play/apps/link',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { gameId: createdGameId, connectionId, packageName },
    });
    expect(linkRes.statusCode).toBe(200);
    createdPlayLinkId = linkRes.json().id as string;

    const syncRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/apps/${createdPlayLinkId}/sync`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {},
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().appTitle).toBe('Play Test Arena');
    expect(syncRes.json().reviewsSynced).toBe(2);
    expect(syncRes.json().vitalsSynced).toBe(1);
    expect(syncRes.json().tracks.length).toBe(2);

    // 3. Filter unanswered 2-star review & submit reply
    const reviewsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/play/apps/${createdPlayLinkId}/reviews?starRating=2&unansweredOnly=true`,
      headers: { cookie: admin.cookies },
    });
    expect(reviewsRes.statusCode).toBe(200);
    expect(reviewsRes.json().items).toHaveLength(1);
    const rev2Id = reviewsRes.json().items[0].id as string;

    const replyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/reviews/${rev2Id}/reply`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { replyText: 'Fixed in v1.0.2, thanks for reporting!' },
    });
    expect(replyRes.statusCode).toBe(200);
    expect(replyRes.json().developerReplyText).toContain('Fixed in v1.0.2');

    // 4. Verify Android Vitals percentages
    const vitalsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/play/apps/${createdPlayLinkId}/vitals`,
      headers: { cookie: admin.cookies },
    });
    expect(vitalsRes.statusCode).toBe(200);
    expect(vitalsRes.json().items[0].crashRatePct).toBe('1.200');
    expect(vitalsRes.json().items[0].anrRatePct).toBe('0.400');

    // 5. Draft & validate production release -> 409 APPROVAL_REQUIRED before approval
    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/apps/${createdPlayLinkId}/releases/draft`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        track: 'production',
        versionCode: 102,
        versionName: '1.0.2',
        releaseNotesText: 'Stability fix for round 3',
        submitForApproval: true,
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const releaseEditId = draftRes.json().id as string;
    const approvalId = draftRes.json().approvalId as string;
    expect(draftRes.json().status).toBe('PENDING_APPROVAL');
    expect(approvalId).toBeTruthy();

    const blockedCommitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/releases/${releaseEditId}/commit`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {},
    });
    expect(blockedCommitRes.statusCode).toBe(409);
    expect(blockedCommitRes.json().code).toBe('APPROVAL_REQUIRED');

    // RBAC check: RELEASE_MANAGER cannot commit production release even if attempting directly (403 FORBIDDEN)
    const relRole = await prisma.role.findUniqueOrThrow({ where: { key: 'RELEASE_MANAGER' } });
    const relEmail = `relmgr-phase6-${Date.now()}@ess.local`;
    createdUserEmails.push(relEmail);
    const relHash = await argon2.hash('ReleasePass!12345', {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    const relUser = await prisma.user.create({
      data: { email: relEmail, name: 'Release Manager', passwordHash: relHash, status: 'ACTIVE' },
    });
    await prisma.userRole.create({ data: { userId: relUser.id, roleId: relRole.id } });
    const relMgr = await loginAs(relEmail, 'ReleasePass!12345');

    const relMgrCommitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/releases/${releaseEditId}/commit`,
      headers: { cookie: relMgr.cookies, 'x-csrf-token': relMgr.csrf },
      payload: {},
    });
    expect(relMgrCommitRes.statusCode).toBe(403);
    expect(relMgrCommitRes.json().code).toBe('FORBIDDEN');

    // Approve in queue -> SUPER_ADMIN commits production release
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/approvals/${approvalId}/review`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { decision: 'APPROVED', reviewNotes: 'Play Store launch cleared' },
    });
    expect(approveRes.statusCode).toBe(200);

    const commitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/releases/${releaseEditId}/commit`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: { approvalNotes: 'Shipped to production' },
    });
    expect(commitRes.statusCode).toBe(200);
    expect(commitRes.json().status).toBe('COMMITTED');

    // 6. Monetization catalog & IAP purchase verification
    const monoRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/play/apps/${createdPlayLinkId}/monetization`,
      headers: { cookie: admin.cookies },
    });
    expect(monoRes.statusCode).toBe(200);
    expect(monoRes.json().inAppProducts[0].sku).toBe('coins_500');
    expect(monoRes.json().subscriptions[0].productId).toBe('vip_pass_monthly');

    const verifyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/play/apps/${createdPlayLinkId}/purchases/verify`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        productId: 'coins_500',
        purchaseToken: 'tok-play-999',
        acknowledge: true,
        isSubscription: false,
        playerId: 'player-phase6-1',
      },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json().acknowledged).toBe(true);
    expect(verifyRes.json().orderId).toBe('GPA.1234-5678-9012');

    const txRow = await prisma.rewardTransaction.findUnique({
      where: { idempotencyKey: 'play:GPA.1234-5678-9012' },
    });
    expect(txRow?.source).toBe('PLAY_PURCHASE');
    expect(txRow?.status).toBe('VERIFIED');

    // 7. Disconnect audits specifically as GOOGLE_PLAY_DISCONNECTED
    const disconnectPlayRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/publisher/google-auth/connections/${connectionId}`,
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
    });
    expect(disconnectPlayRes.statusCode).toBe(200);
    expect(disconnectPlayRes.json().status).toBe('REVOKED');
    const playDisconnectAudit = await prisma.auditLog.findFirst({
      where: { resourceId: connectionId, action: 'GOOGLE_PLAY_DISCONNECTED' },
    });
    expect(playDisconnectAudit).toBeTruthy();
  });
});
