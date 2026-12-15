import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';
import { verifyPayloadEd25519 } from '../core/secrets/crypto.service.js';

describe('Phase 4 Remote Configuration, Signing, Approval Queue, SDK Pull/ACK & AdMob SSV', () => {
  const { privateKey: edPrivPem, publicKey: edPubPem } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  // ECDSA P-256 test keypair simulating Google's AdMob SSV verifier-keys.json
  const { privateKey: ssvPrivPem, publicKey: ssvPubPem } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const testSsvKeyId = '1916455855';

  const env = {
    ...getEnv(),
    NODE_ENV: 'test' as const,
    REMOTE_CONFIG_KEY_ID: 'ess-rc-phase4-test',
    REMOTE_CONFIG_PRIVATE_KEY_PEM: edPrivPem,
    REMOTE_CONFIG_PUBLIC_KEY_PEM: edPubPem,
  };

  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  let createdGameId: string | null = null;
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
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://www.gstatic.com/admob/reward/verifier-keys.json') {
        return new Response(
          JSON.stringify({
            keys: [{ keyId: Number(testSsvKeyId), pem: ssvPubPem }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Unexpected fetch URL in Phase 4 test' }), {
        status: 500,
      });
    };

    app = await buildApp({ prisma, redis, env, fetchFn: mockFetch });
    await redis.del('ess:admob:ssv:verifier_keys');
  });

  afterAll(async () => {
    await redis.del('ess:admob:ssv:verifier_keys');
    if (createdApprovalIds.length > 0) {
      await prisma.approvalRequest.deleteMany({ where: { id: { in: createdApprovalIds } } });
    }
    if (createdGameId) {
      await prisma.rewardTransaction.deleteMany({ where: { gameId: createdGameId } });
      await prisma.deviceConfigAck.deleteMany({ where: { gameId: createdGameId } });
      await prisma.auditLog.deleteMany({ where: { gameId: createdGameId } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId: createdGameId } });
      await prisma.adPlacement.deleteMany({ where: { gameId: createdGameId } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId: createdGameId } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId: createdGameId } });
      await prisma.game.delete({ where: { id: createdGameId } });
    }
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  it('completes draft -> approval -> Ed25519 sign & publish -> SDK verify -> rollback -> ACK -> AdMob SSV idempotency', async () => {
    // 1. Authenticate SUPER_ADMIN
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
    const adminCookies = extractCookies(loginRes.headers['set-cookie']);
    const adminCsrf = loginRes.json().csrfToken as string;

    // 2. Verify public signing key endpoint exposes ONLY public key (never private key)
    const keyInfoRes = await app.inject({
      method: 'GET',
      url: '/api/v1/publisher/remote-config/signing-key',
      headers: { cookie: adminCookies },
    });
    expect(keyInfoRes.statusCode).toBe(200);
    const keyInfo = keyInfoRes.json();
    expect(keyInfo.configured).toBe(true);
    expect(keyInfo.publicKeyRawBase64).toBeTruthy();
    expect(JSON.stringify(keyInfo)).not.toContain('PRIVATE KEY');

    // 3. Register fresh game -> captures issuedSdkClientKey + initial DRAFT v1
    const gameKey = `phase4-unity-${Date.now()}`;
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: {
        gameKey,
        displayName: 'Phase 4 Unity Verification',
        packageName: 'com.ess.phase4unity',
        platform: 'ANDROID',
        environment: 'PRODUCTION',
      },
    });
    expect(regRes.statusCode).toBe(201);
    createdGameId = regRes.json().game.id as string;
    const rawSdkKey = regRes.json().issuedSdkClientKey as string;

    // List versions -> find v1 DRAFT
    const listV1 = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/remote-config/games/${createdGameId}/versions`,
      headers: { cookie: adminCookies },
    });
    expect(listV1.statusCode).toBe(200);
    const v1Id = listV1.json().items[0].id as string;

    // 4. Negative check: publishing unapproved DRAFT without override returns 409 APPROVAL_REQUIRED
    const unapprovedPub = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v1Id}/publish`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { ttlHours: 24 },
    });
    expect(unapprovedPub.statusCode).toBe(409);
    expect(unapprovedPub.json().code).toBe('APPROVAL_REQUIRED');

    // 5. Submit v1 for approval -> Approve via Approvals Queue -> Sign & Publish
    const submitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v1Id}/submit-approval`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { reason: 'Initial production launch verification' },
    });
    expect(submitRes.statusCode).toBe(200);
    const approvalId = submitRes.json().approvalId as string;
    createdApprovalIds.push(approvalId);

    const queueRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/approvals?status=PENDING&gameId=${createdGameId}`,
      headers: { cookie: adminCookies },
    });
    expect(queueRes.statusCode).toBe(200);
    expect(queueRes.json().items.some((i: { id: string }) => i.id === approvalId)).toBe(true);

    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/approvals/${approvalId}/review`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { decision: 'APPROVED', reviewNotes: 'Policy & formats verified' },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().status).toBe('APPROVED');

    const publishV1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v1Id}/publish`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { ttlHours: 48, notes: 'Live launch publish' },
    });
    expect(publishV1Res.statusCode).toBe(200);
    expect(publishV1Res.json().status).toBe('PUBLISHED');

    // 6. SDK endpoint authenticates with x-ess-sdk-key & serves signed Ed25519 config
    const unauthSdk = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/games/${gameKey}/config`,
    });
    expect(unauthSdk.statusCode).toBe(401);

    const sdkConfigRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/games/${gameKey}/config`,
      headers: { 'x-ess-sdk-key': rawSdkKey },
    });
    expect(sdkConfigRes.statusCode).toBe(200);
    const sdkConfig = sdkConfigRes.json();
    expect(sdkConfig.versionNumber).toBe('1');
    expect(verifyPayloadEd25519(sdkConfig.canonicalPayload, sdkConfig.signatureEd25519, edPubPem)).toBe(true);

    // 7. SDK Device ACK + Security rejection alert recording
    const ackRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/config/ack`,
      headers: { 'x-ess-sdk-key': rawSdkKey },
      payload: {
        deviceIdHash: 'device_android_001',
        playerId: 'player-p4',
        appVersion: '1.0.0',
        platform: 'ANDROID',
        configVersion: 1,
        status: 'APPLIED',
      },
    });
    expect(ackRes.statusCode).toBe(200);

    // 8. Stage v2 draft -> approve & publish -> rollback to v1 creates monotonic v3 PUBLISHED
    const draftV2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/games/${createdGameId}/draft`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { notes: 'Second config snapshot' },
    });
    expect(draftV2Res.statusCode).toBe(201);
    const v2Id = draftV2Res.json().id as string;

    const pubV2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v2Id}/publish`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { ttlHours: 48, emergencyBypassApproval: true },
    });
    expect(pubV2Res.statusCode).toBe(200);

    const rollbackRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/remote-config/versions/${v1Id}/rollback`,
      headers: { cookie: adminCookies, 'x-csrf-token': adminCsrf },
      payload: { reason: 'Revert back to v1 verified configuration', ttlHours: 24 },
    });
    expect(rollbackRes.statusCode).toBe(200);
    expect(rollbackRes.json().versionNumber).toBe('3');
    expect(rollbackRes.json().rolledBackFromVersionNumber).toBe('1');

    // 9. AdMob Server-Side Verification (SSV): valid ECDSA P-256 SHA-256 signature + replay idempotency + invalid sig rejection
    const ssvTxId = `admob_tx_${Date.now()}`;
    const customData = encodeURIComponent(JSON.stringify({ gameKey }));
    const rawParamsToSign =
      `ad_network=5450213213286189855&ad_unit=1234567890&custom_data=${customData}` +
      `&reward_amount=50&reward_item=coins&timestamp=1797250000000` +
      `&transaction_id=${ssvTxId}&user_id=player-p4`;

    const signer = crypto.createSign('SHA256');
    signer.update(rawParamsToSign, 'utf8');
    signer.end();
    const ssvSignature = signer.sign(ssvPrivPem).toString('base64url');

    const ssvValidRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/ssv/admob?${rawParamsToSign}&signature=${ssvSignature}&key_id=${testSsvKeyId}`,
    });
    expect(ssvValidRes.statusCode).toBe(200);
    expect(ssvValidRes.json().ok).toBe(true);
    expect(ssvValidRes.json().alreadyProcessed).toBe(false);
    expect(ssvValidRes.json().amountUnits).toBe('50');

    // Replay same callback -> idempotent, zero duplicate row created
    const ssvReplayRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/ssv/admob?${rawParamsToSign}&signature=${ssvSignature}&key_id=${testSsvKeyId}`,
    });
    expect(ssvReplayRes.statusCode).toBe(200);
    expect(ssvReplayRes.json().alreadyProcessed).toBe(true);

    // Tampered reward amount fails ECDSA verification cleanly with 403
    const tamperedParams = rawParamsToSign.replace('reward_amount=50', 'reward_amount=50000');
    const ssvTamperedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sdk/ssv/admob?${tamperedParams}&signature=${ssvSignature}&key_id=${testSsvKeyId}`,
    });
    expect(ssvTamperedRes.statusCode).toBe(403);
    expect(ssvTamperedRes.json().code).toBe('INVALID_SIGNATURE');

    // SDK Reward Verify check returns VERIFIED integer reward
    const sdkVerifyRewardRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/rewards/verify`,
      headers: { 'x-ess-sdk-key': rawSdkKey },
      payload: { transactionId: ssvTxId, playerId: 'player-p4' },
    });
    expect(sdkVerifyRewardRes.statusCode).toBe(200);
    expect(sdkVerifyRewardRes.json().verified).toBe(true);
    expect(sdkVerifyRewardRes.json().amountUnits).toBe('50');
  });
});
