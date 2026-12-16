import crypto from 'node:crypto';
import {
  type AdjustPlayerWalletInput,
  type CurrencyType,
  type PlayersQuery,
  type SdkPlayerSyncInput,
  type WalletLedgerQuery,
} from '@ess/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { sha256Hex } from '../../core/secrets/crypto.service.js';
import { authenticateSdkGame } from '../shared/sdk-auth.js';

export interface PlayerActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class PlayersError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'VALIDATION_ERROR' | 'INSUFFICIENT_BALANCE' | 'CONFLICT',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'PlayersError';
  }
}

interface LockedWalletRow {
  id: string;
  coinsBalance: bigint | string;
  gemsBalance: bigint | string;
  goldenKeysBalance: bigint | string;
}

export class PlayersService {
  constructor(private readonly prisma: PrismaClient) {}

  async listPlayers(query: PlayersQuery) {
    const now = new Date();
    const andClauses: Prisma.PlayerProfileWhereInput[] = [];
    if (query.gameId) andClauses.push({ gameId: query.gameId });
    if (query.loginProvider) andClauses.push({ loginProvider: query.loginProvider });
    if (query.countryCode) andClauses.push({ countryCode: query.countryCode });
    if (query.search) {
      andClauses.push({
        OR: [
          { externalPlayerId: { contains: query.search, mode: 'insensitive' } },
          { displayName: { contains: query.search, mode: 'insensitive' } },
          { countryCode: { contains: query.search, mode: 'insensitive' } },
          { game: { displayName: { contains: query.search, mode: 'insensitive' } } },
        ],
      });
    }
    if (query.standing === 'BANNED') {
      andClauses.push({ bans: { some: { status: 'ACTIVE' } } });
    } else if (query.standing === 'MUTED') {
      andClauses.push({
        bans: { none: { status: 'ACTIVE' } },
        OR: [{ isShadowMuted: true }, { isMutedUntil: { gt: now } }],
      });
    } else if (query.standing === 'GOOD') {
      andClauses.push({
        bans: { none: { status: 'ACTIVE' } },
        isShadowMuted: false,
        OR: [{ isMutedUntil: null }, { isMutedUntil: { lte: now } }],
      });
    }

    const where: Prisma.PlayerProfileWhereInput = andClauses.length ? { AND: andClauses } : {};
    const skip = (query.page - 1) * query.pageSize;

    const [
      total,
      allGames,
      playersByGame,
      walletSumsByGame,
      portfolioPlayersTotal,
    ] = await Promise.all([
      this.prisma.playerProfile.count({ where }),
      this.prisma.game.findMany({
        where: { status: { in: ['ACTIVE', 'PAUSED'] } },
        orderBy: { displayName: 'asc' },
        select: {
          id: true,
          gameKey: true,
          displayName: true,
          iconUrl: true,
          platform: true,
        },
      }),
      this.prisma.playerProfile.groupBy({
        by: ['gameId'],
        _count: { _all: true },
        _max: { lastSeenAt: true },
      }),
      this.prisma.playerWallet.groupBy({
        by: ['gameId'],
        _sum: {
          coinsBalance: true,
          gemsBalance: true,
          goldenKeysBalance: true,
        },
      }),
      this.prisma.playerProfile.count(),
    ]);

    const playerAggByGame = new Map(
      playersByGame.map((r) => [
        r.gameId,
        {
          playerCount: r._count._all,
          lastSeenAt: r._max.lastSeenAt?.toISOString() ?? null,
        },
      ]),
    );
    const walletAggByGame = new Map(
      walletSumsByGame.map((w) => [
        w.gameId,
        {
          totalCoins: (w._sum.coinsBalance ?? 0n).toString(),
          totalGems: (w._sum.gemsBalance ?? 0n).toString(),
          totalKeys: (w._sum.goldenKeysBalance ?? 0n).toString(),
        },
      ]),
    );

    const gamesCoverage = allGames.map((g) => {
      const pAgg = playerAggByGame.get(g.id);
      const wAgg = walletAggByGame.get(g.id);
      return {
        gameId: g.id,
        gameKey: g.gameKey,
        displayName: g.displayName,
        iconUrl: g.iconUrl,
        platform: g.platform,
        playerCount: pAgg?.playerCount ?? 0,
        lastSeenAt: pAgg?.lastSeenAt ?? null,
        totalCoins: wAgg?.totalCoins ?? '0',
        totalGems: wAgg?.totalGems ?? '0',
        totalKeys: wAgg?.totalKeys ?? '0',
      };
    });

    const playerInclude = {
      game: { select: { id: true, gameKey: true, displayName: true, iconUrl: true } },
      wallets: true,
      bans: { where: { status: 'ACTIVE' as const }, select: { id: true, scope: true } },
    } satisfies Prisma.PlayerProfileInclude;

    type PlayerRowWithRelations = Prisma.PlayerProfileGetPayload<{
      include: typeof playerInclude;
    }>;

    let rows: PlayerRowWithRelations[] = [];
    if (total > 0) {
      if (query.sortBy === 'coins') {
        const matchingRows = await this.prisma.playerProfile.findMany({
          where,
          select: { id: true },
        });
        const matchingIds = matchingRows.map((m) => m.id);
        if (matchingIds.length > 0) {
          const orderedIdsRows = await this.prisma.$queryRaw<Array<{ id: string }>>`
            SELECT p.id
            FROM "PlayerProfile" p
            LEFT JOIN "PlayerWallet" w ON w."playerId" = p.id AND w."gameId" = p."gameId"
            WHERE p.id = ANY(${matchingIds}::uuid[])
            ORDER BY COALESCE(w."coinsBalance", 0) ${Prisma.raw(
              query.sortOrder === 'asc' ? 'ASC' : 'DESC',
            )}, p."lastSeenAt" DESC
            LIMIT ${query.pageSize} OFFSET ${skip}
          `;
          const pageIds = orderedIdsRows.map((r) => r.id);
          if (pageIds.length > 0) {
            const fetched = await this.prisma.playerProfile.findMany({
              where: { id: { in: pageIds } },
              include: playerInclude,
            });
            const byId = new Map(fetched.map((f) => [f.id, f]));
            rows = pageIds
              .map((id) => byId.get(id))
              .filter((r): r is PlayerRowWithRelations => Boolean(r));
          }
        }
      } else {
        const orderBy: Prisma.PlayerProfileOrderByWithRelationInput =
          query.sortBy === 'level'
            ? { level: query.sortOrder }
            : query.sortBy === 'trophies'
              ? { trophies: query.sortOrder }
              : { lastSeenAt: query.sortOrder };

        rows = await this.prisma.playerProfile.findMany({
          where,
          orderBy,
          skip,
          take: query.pageSize,
          include: playerInclude,
        });
      }
    }

    const serialized = rows.map((p) => {
      const wallet = p.wallets.find((w) => w.gameId === p.gameId) ?? p.wallets[0];
      return {
        id: p.id,
        gameId: p.gameId,
        gameKey: p.game.gameKey,
        gameName: p.game.displayName,
        gameIconUrl: p.game.iconUrl,
        externalPlayerId: p.externalPlayerId,
        displayName: p.displayName,
        loginProvider: p.loginProvider,
        countryCode: p.countryCode,
        level: p.level,
        trophies: p.trophies,
        ranking: p.ranking,
        appVersion: p.appVersion,
        isMutedUntil: p.isMutedUntil?.toISOString() ?? null,
        isShadowMuted: p.isShadowMuted,
        activeBansCount: p.bans.length,
        wallet: {
          coinsBalance: (wallet?.coinsBalance ?? 0n).toString(),
          gemsBalance: (wallet?.gemsBalance ?? 0n).toString(),
          goldenKeysBalance: (wallet?.goldenKeysBalance ?? 0n).toString(),
        },
        lastSeenAt: p.lastSeenAt.toISOString(),
        createdAt: p.createdAt.toISOString(),
      };
    });

    return {
      items: serialized,
      portfolioPlayersTotal,
      gamesCoverage,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async getPlayer360(playerId: string) {
    const player = await this.prisma.playerProfile.findUnique({
      where: { id: playerId },
      include: {
        game: { select: { id: true, gameKey: true, displayName: true } },
        wallets: true,
        ledgerEntries: {
          orderBy: { createdAt: 'desc' },
          take: 40,
          include: { actorUser: { select: { email: true } } },
        },
        bans: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            issuedByUser: { select: { email: true } },
            revokedByUser: { select: { email: true } },
          },
        },
        chatReports: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });

    if (!player) {
      throw new PlayersError('NOT_FOUND', 404, 'Player profile not found.');
    }

    const wallet = player.wallets.find((w) => w.gameId === player.gameId) ?? player.wallets[0];

    return {
      player: {
        id: player.id,
        gameId: player.gameId,
        gameKey: player.game.gameKey,
        gameName: player.game.displayName,
        externalPlayerId: player.externalPlayerId,
        displayName: player.displayName,
        loginProvider: player.loginProvider,
        countryCode: player.countryCode,
        level: player.level,
        trophies: player.trophies,
        ranking: player.ranking,
        appVersion: player.appVersion,
        hasDeviceHash: Boolean(player.lastDeviceHash),
        isMutedUntil: player.isMutedUntil?.toISOString() ?? null,
        isShadowMuted: player.isShadowMuted,
        lastSeenAt: player.lastSeenAt.toISOString(),
        createdAt: player.createdAt.toISOString(),
      },
      wallet: {
        coinsBalance: (wallet?.coinsBalance ?? 0n).toString(),
        gemsBalance: (wallet?.gemsBalance ?? 0n).toString(),
        goldenKeysBalance: (wallet?.goldenKeysBalance ?? 0n).toString(),
      },
      ledger: player.ledgerEntries.map((e) => ({
        id: e.id,
        currencyType: e.currencyType,
        txType: e.txType,
        amountDelta: e.amountDelta.toString(),
        balanceAfter: e.balanceAfter.toString(),
        reason: e.reason,
        idempotencyKey: e.idempotencyKey,
        actorEmail: e.actorUser?.email ?? 'SDK / Game Server',
        createdAt: e.createdAt.toISOString(),
      })),
      bans: player.bans.map((b) => ({
        id: b.id,
        scope: b.scope,
        status: b.status,
        targetDisplayMasked: b.targetDisplayMasked,
        reason: b.reason,
        expiresAt: b.expiresAt?.toISOString() ?? null,
        issuedByEmail: b.issuedByUser?.email ?? null,
        revokedAt: b.revokedAt?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
      })),
      chatReports: player.chatReports.map((r) => ({
        id: r.id,
        messageText: r.messageText,
        reportReason: r.reportReason,
        status: r.status,
        actionTaken: r.actionTaken,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async adjustWallet(playerId: string, input: AdjustPlayerWalletInput, actor: PlayerActor) {
    const idempKey =
      input.idempotencyKey ?? `admin-wallet-${playerId}-${crypto.randomUUID()}`;

    return this.prisma.$transaction(async (tx) => {
      const existingEntry = await tx.walletLedgerEntry.findUnique({
        where: { idempotencyKey: idempKey },
      });
      if (existingEntry) {
        const wallet = await tx.playerWallet.findUnique({
          where: {
            playerId_gameId: {
              playerId: existingEntry.playerId,
              gameId: existingEntry.gameId,
            },
          },
        });
        return {
          idempotentReplay: true,
          ledgerEntry: {
            id: existingEntry.id,
            currencyType: existingEntry.currencyType,
            txType: existingEntry.txType,
            amountDelta: existingEntry.amountDelta.toString(),
            balanceAfter: existingEntry.balanceAfter.toString(),
            reason: existingEntry.reason,
            createdAt: existingEntry.createdAt.toISOString(),
          },
          wallet: {
            coinsBalance: (wallet?.coinsBalance ?? 0n).toString(),
            gemsBalance: (wallet?.gemsBalance ?? 0n).toString(),
            goldenKeysBalance: (wallet?.goldenKeysBalance ?? 0n).toString(),
          },
        };
      }

      const player = await tx.playerProfile.findUnique({ where: { id: playerId } });
      if (!player) {
        throw new PlayersError('NOT_FOUND', 404, 'Player profile not found.');
      }

      const targetGameId = input.gameId ?? player.gameId;

      // Ensure wallet row exists before acquiring exclusive SELECT ... FOR UPDATE row lock
      await tx.playerWallet.upsert({
        where: { playerId_gameId: { playerId, gameId: targetGameId } },
        create: { playerId, gameId: targetGameId },
        update: {},
      });

      const lockedRows = await tx.$queryRaw<LockedWalletRow[]>`
        SELECT id, "coinsBalance", "gemsBalance", "goldenKeysBalance"
        FROM "PlayerWallet"
        WHERE "playerId" = ${playerId}::uuid AND "gameId" = ${targetGameId}::uuid
        FOR UPDATE
      `;
      const locked = lockedRows[0];
      if (!locked) {
        throw new PlayersError('NOT_FOUND', 404, 'Player wallet row could not be locked.');
      }

      const delta = input.txType === 'ADMIN_GRANT' ? BigInt(input.amount) : -BigInt(input.amount);
      const columnField = this.getBalanceFieldName(input.currencyType);
      const currentBalance = BigInt(locked[columnField]);
      const nextBalance = currentBalance + delta;

      if (nextBalance < 0n) {
        throw new PlayersError(
          'INSUFFICIENT_BALANCE',
          409,
          `Cannot deduct ${input.amount} ${input.currencyType}: current balance is ${currentBalance.toString()}.`,
        );
      }

      const updatedWallet = await tx.playerWallet.update({
        where: { id: locked.id },
        data: { [columnField]: nextBalance },
      });

      const entry = await tx.walletLedgerEntry.create({
        data: {
          playerId,
          gameId: targetGameId,
          currencyType: input.currencyType,
          txType: input.txType,
          amountDelta: delta,
          balanceAfter: nextBalance,
          reason: input.reason,
          idempotencyKey: idempKey,
          actorUserId: actor.userId,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'PLAYER_WALLET_ADJUSTED',
        resourceType: 'PlayerWallet',
        resourceId: updatedWallet.id,
        gameId: targetGameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { [columnField]: currentBalance.toString() },
        newState: {
          [columnField]: nextBalance.toString(),
          amountDelta: delta.toString(),
          txType: input.txType,
          reason: input.reason,
        },
      });

      return {
        idempotentReplay: false,
        ledgerEntry: {
          id: entry.id,
          currencyType: entry.currencyType,
          txType: entry.txType,
          amountDelta: entry.amountDelta.toString(),
          balanceAfter: entry.balanceAfter.toString(),
          reason: entry.reason,
          createdAt: entry.createdAt.toISOString(),
        },
        wallet: {
          coinsBalance: updatedWallet.coinsBalance.toString(),
          gemsBalance: updatedWallet.gemsBalance.toString(),
          goldenKeysBalance: updatedWallet.goldenKeysBalance.toString(),
        },
      };
    });
  }

  private getBalanceFieldName(
    currencyType: CurrencyType,
  ): 'coinsBalance' | 'gemsBalance' | 'goldenKeysBalance' {
    switch (currencyType) {
      case 'COINS':
        return 'coinsBalance';
      case 'GEMS':
        return 'gemsBalance';
      case 'GOLDEN_KEYS':
        return 'goldenKeysBalance';
    }
  }

  async listLedger(query: WalletLedgerQuery) {
    const where: Prisma.WalletLedgerEntryWhereInput = {};
    if (query.gameId) where.gameId = query.gameId;
    if (query.playerId) where.playerId = query.playerId;
    if (query.currencyType) where.currencyType = query.currencyType;
    if (query.txType) where.txType = query.txType;
    if (query.search) {
      where.OR = [
        { reason: { contains: query.search, mode: 'insensitive' } },
        { idempotencyKey: { contains: query.search, mode: 'insensitive' } },
        { player: { externalPlayerId: { contains: query.search, mode: 'insensitive' } } },
        { player: { displayName: { contains: query.search, mode: 'insensitive' } } },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.walletLedgerEntry.count({ where }),
      this.prisma.walletLedgerEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
          player: { select: { id: true, externalPlayerId: true, displayName: true } },
          actorUser: { select: { email: true } },
        },
      }),
    ]);

    return {
      items: rows.map((e) => ({
        id: e.id,
        gameId: e.gameId,
        gameName: e.game.displayName,
        playerId: e.playerId,
        externalPlayerId: e.player.externalPlayerId,
        playerDisplayName: e.player.displayName,
        currencyType: e.currencyType,
        txType: e.txType,
        amountDelta: e.amountDelta.toString(),
        balanceAfter: e.balanceAfter.toString(),
        reason: e.reason,
        idempotencyKey: e.idempotencyKey,
        actorEmail: e.actorUser?.email ?? 'SDK / Game Server',
        createdAt: e.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async syncPlayerFromSdk(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkPlayerSyncInput,
    ipAddress?: string,
  ) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);
    const now = new Date();
    const deviceHash = input.deviceId
      ? /^[a-f0-9]{64}$/i.test(input.deviceId)
        ? input.deviceId.toLowerCase()
        : sha256Hex(input.deviceId)
      : undefined;
    const rawIp = input.ipAddress ?? ipAddress;
    const ipHash = rawIp ? sha256Hex(rawIp) : undefined;

    return this.prisma.$transaction(async (tx) => {
      const player = await tx.playerProfile.upsert({
        where: {
          gameId_externalPlayerId: {
            gameId: game.id,
            externalPlayerId: input.externalPlayerId,
          },
        },
        create: {
          gameId: game.id,
          externalPlayerId: input.externalPlayerId,
          displayName: input.displayName ?? input.externalPlayerId,
          loginProvider: input.loginProvider,
          countryCode: input.countryCode ?? null,
          level: input.level ?? 1,
          trophies: input.trophies ?? 0,
          ranking: input.ranking ?? null,
          appVersion: input.appVersion ?? null,
          lastDeviceHash: deviceHash ?? null,
          lastIpHash: ipHash ?? null,
          lastSeenAt: now,
        },
        update: {
          ...(input.displayName ? { displayName: input.displayName } : {}),
          loginProvider: input.loginProvider,
          ...(input.countryCode !== undefined ? { countryCode: input.countryCode } : {}),
          ...(input.level !== undefined ? { level: input.level } : {}),
          ...(input.trophies !== undefined ? { trophies: input.trophies } : {}),
          ...(input.ranking !== undefined ? { ranking: input.ranking } : {}),
          ...(input.appVersion !== undefined ? { appVersion: input.appVersion } : {}),
          ...(deviceHash ? { lastDeviceHash: deviceHash } : {}),
          ...(ipHash ? { lastIpHash: ipHash } : {}),
          lastSeenAt: now,
        },
      });

      const wallet = await tx.playerWallet.upsert({
        where: { playerId_gameId: { playerId: player.id, gameId: game.id } },
        create: { playerId: player.id, gameId: game.id },
        update: {},
      });

      return {
        ok: true,
        playerId: player.id,
        externalPlayerId: player.externalPlayerId,
        isMutedUntil: player.isMutedUntil?.toISOString() ?? null,
        isShadowMuted: player.isShadowMuted,
        wallet: {
          coinsBalance: wallet.coinsBalance.toString(),
          gemsBalance: wallet.gemsBalance.toString(),
          goldenKeysBalance: wallet.goldenKeysBalance.toString(),
        },
      };
    });
  }
}
