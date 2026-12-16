import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { getEnv } from '../config/env.js';
import { createPrismaClient } from '../config/prisma.js';
import { createRedisClient } from '../config/redis.js';

describe('Players 360 & Double-Entry Wallet Ledger Integration (ACID + Idempotency + Overdraft Guard)', () => {
  const env = { ...getEnv(), NODE_ENV: 'test' as const };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  let gameId: string | null = null;
  let playerId: string | null = null;

  function extractCookies(setCookieHeader: string | string[] | undefined): string {
    const list = Array.isArray(setCookieHeader)
      ? setCookieHeader
      : setCookieHeader
        ? [setCookieHeader]
        : [];
    return list.map((raw) => raw.split(';')[0]).join('; ');
  }

  async function loginAsAdmin() {
    const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
    const { csrfToken } = csrfRes.json() as { csrfToken: string };
    const csrfCookies = extractCookies(csrfRes.headers['set-cookie']);

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ess-publisher.local';
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'ChangeMeNow!12345';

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
    app = await buildApp({ prisma, redis, env });
  });

  afterAll(async () => {
    if (gameId) {
      await prisma.walletLedgerEntry.deleteMany({ where: { gameId } });
      await prisma.playerWallet.deleteMany({ where: { gameId } });
      await prisma.playerProfile.deleteMany({ where: { gameId } });
      await prisma.auditLog.deleteMany({ where: { gameId } });
      await prisma.remoteConfigVersion.deleteMany({ where: { gameId } });
      await prisma.gameAdPolicy.deleteMany({ where: { gameId } });
      await prisma.publisherGameProfile.deleteMany({ where: { gameId } });
      await prisma.game.delete({ where: { id: gameId } });
    }
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  it('syncs players via SDK, processes idempotent wallet grants/deductions with FOR UPDATE lock, and rejects negative balances', async () => {
    const admin = await loginAsAdmin();
    const gameKey = `players-test-${Date.now()}`;

    const gRes = await app.inject({
      method: 'POST',
      url: '/api/v1/games',
      headers: { cookie: admin.cookies, 'x-csrf-token': admin.csrf },
      payload: {
        gameKey,
        displayName: 'Wallet Ledger Arena',
        platform: 'ANDROID',
        environment: 'PRODUCTION',
      },
    });
    expect(gRes.statusCode).toBe(201);
    const created = gRes.json() as { game: { id: string }; issuedSdkClientKey: string };
    gameId = created.game.id;

    // 1. Sync player via SDK
    const syncRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/players/sync`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: {
        externalPlayerId: 'ext-player-901',
        displayName: 'Arjun',
        loginProvider: 'GOOGLE',
        countryCode: 'IN',
        level: 14,
        trophies: 1850,
        ranking: 42,
      },
    });
    expect(syncRes.statusCode).toBe(200);
    playerId = (syncRes.json() as { playerId: string }).playerId;

    // 2. Grant 500 COINS with explicit idempotency key and test idempotent replay
    const grantHeaders = { cookie: admin.cookies, 'x-csrf-token': admin.csrf };
    const idemp = `grant-500-${Date.now()}`;
    const firstGrant = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/players/${playerId}/wallet/adjust`,
      headers: grantHeaders,
      payload: {
        currencyType: 'COINS',
        txType: 'ADMIN_GRANT',
        amount: 500,
        reason: 'Tournament winner payout',
        idempotencyKey: idemp,
      },
    });
    expect(firstGrant.statusCode).toBe(200);
    expect((firstGrant.json() as { wallet: { coinsBalance: string } }).wallet.coinsBalance).toBe('500');

    const replayGrant = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/players/${playerId}/wallet/adjust`,
      headers: grantHeaders,
      payload: {
        currencyType: 'COINS',
        txType: 'ADMIN_GRANT',
        amount: 500,
        reason: 'Tournament winner payout',
        idempotencyKey: idemp,
      },
    });
    expect(replayGrant.statusCode).toBe(200);
    expect((replayGrant.json() as { idempotentReplay: boolean }).idempotentReplay).toBe(true);
    expect((replayGrant.json() as { wallet: { coinsBalance: string } }).wallet.coinsBalance).toBe('500');

    // 3. Reject overdraft deduction > 500 COINS
    const overdraft = await app.inject({
      method: 'POST',
      url: `/api/v1/publisher/players/${playerId}/wallet/adjust`,
      headers: grantHeaders,
      payload: {
        currencyType: 'COINS',
        txType: 'ADMIN_DEDUCT',
        amount: 900,
        reason: 'Invalid overdraft check',
      },
    });
    expect(overdraft.statusCode).toBe(409);

    // 4. Ledger contains 1 audited entry for 500 COINS
    const ledgerRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/players/ledger?playerId=${playerId}`,
      headers: { cookie: admin.cookies },
    });
    expect(ledgerRes.statusCode).toBe(200);
    const ledger = ledgerRes.json() as { items: Array<{ amountDelta: string; balanceAfter: string }> };
    expect(ledger.items).toHaveLength(1);
    expect(ledger.items[0]?.amountDelta).toBe('500');
    expect(ledger.items[0]?.balanceAfter).toBe('500');

    // 5. Sync second player on same game (APPLE, US, 0 coins) and verify global coins sort + all filters + gamesCoverage
    const p2SyncRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sdk/games/${gameKey}/players/sync`,
      headers: { 'x-ess-sdk-key': created.issuedSdkClientKey },
      payload: {
        externalPlayerId: 'ext-player-902',
        displayName: 'Maya',
        loginProvider: 'APPLE',
        countryCode: 'US',
        level: 5,
        trophies: 300,
      },
    });
    expect(p2SyncRes.statusCode).toBe(200);

    // Global sortBy=coins desc across pageSize=1 pagination
    const page1Coins = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/players?gameId=${gameId}&sortBy=coins&sortOrder=desc&page=1&pageSize=1`,
      headers: { cookie: admin.cookies },
    });
    expect(page1Coins.statusCode).toBe(200);
    const p1Body = page1Coins.json() as {
      items: Array<{ displayName: string; wallet: { coinsBalance: string } }>;
      portfolioPlayersTotal: number;
      gamesCoverage: Array<{ gameId: string; playerCount: number; totalCoins: string }>;
    };
    expect(p1Body.items[0]?.displayName).toBe('Arjun');
    expect(p1Body.items[0]?.wallet.coinsBalance).toBe('500');
    expect(p1Body.portfolioPlayersTotal).toBeGreaterThanOrEqual(2);
    const covRow = p1Body.gamesCoverage.find((g) => g.gameId === gameId);
    expect(covRow?.playerCount).toBe(2);
    expect(covRow?.totalCoins).toBe('500');

    const page2Coins = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/players?gameId=${gameId}&sortBy=coins&sortOrder=desc&page=2&pageSize=1`,
      headers: { cookie: admin.cookies },
    });
    expect(page2Coins.statusCode).toBe(200);
    expect((page2Coins.json() as { items: Array<{ displayName: string }> }).items[0]?.displayName).toBe('Maya');

    // Filter by loginProvider, countryCode, standing & search
    const filteredRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publisher/players?gameId=${gameId}&loginProvider=APPLE&countryCode=US&standing=GOOD&search=Maya`,
      headers: { cookie: admin.cookies },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filtered = filteredRes.json() as { items: Array<{ displayName: string }> };
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.displayName).toBe('Maya');
  });
});
