import {
  ESS_INTENSITY_DEFAULTS,
  type CreateGameInput,
  type ListGamesQuery,
  type SdkHeartbeatInput,
  type UpdateGameInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import {
  canonicalJsonStringify,
  randomTokenHex,
  sha256Hex,
  timingSafeEqualStrings,
} from '../secrets/crypto.service.js';
import { fetchGooglePlayStoreIconUrl } from '../../publisher/google-play/play-icon.service.js';

export interface GameActorContext {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export function serializeGameSummary(game: {
  id: string;
  gameKey: string;
  displayName: string;
  packageName: string | null;
  bundleId: string | null;
  platform: string;
  environment: string;
  status: string;
  unityVersion: string | null;
  iconUrl: string | null;
  lastHeartbeatAt: Date | null;
  lastConfigAckVersion: bigint | null;
  lastConfigAckAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  publisherProfile: {
    monetizationEnabled: boolean;
    integrationHealth: string;
    adMobReady: boolean;
    playReady: boolean;
    analyticsReady: boolean;
    ga4PropertyId: string | null;
    lastSyncedAt: Date | null;
  } | null;
  adPolicy: {
    adsEnabled: boolean;
    killSwitchActive: boolean;
    intensityPreset: string;
  } | null;
  _count?: {
    adMobApps: number;
    adPlacements: number;
    remoteConfigVersions: number;
  };
}) {
  return {
    id: game.id,
    gameKey: game.gameKey,
    displayName: game.displayName,
    packageName: game.packageName,
    bundleId: game.bundleId,
    platform: game.platform,
    environment: game.environment,
    status: game.status,
    unityVersion: game.unityVersion,
    iconUrl: game.iconUrl,
    lastHeartbeatAt: game.lastHeartbeatAt?.toISOString() ?? null,
    lastConfigAckVersion: game.lastConfigAckVersion?.toString() ?? null,
    lastConfigAckAt: game.lastConfigAckAt?.toISOString() ?? null,
    createdAt: game.createdAt.toISOString(),
    updatedAt: game.updatedAt.toISOString(),
    publisherProfile: game.publisherProfile
      ? {
          ...game.publisherProfile,
          lastSyncedAt: game.publisherProfile.lastSyncedAt?.toISOString() ?? null,
        }
      : null,
    adPolicy: game.adPolicy,
    counts: game._count ?? null,
  };
}

export class CoreGamesService {
  constructor(private readonly prisma: PrismaClient) {}

  async registerGame(input: CreateGameInput, actor: GameActorContext) {
    const rawSdkKey = `ess_sdk_${randomTokenHex(24)}`;
    const sdkClientKeyHash = sha256Hex(rawSdkKey);

    const created = await this.prisma.$transaction(async (tx) => {
      const globalPolicy = await tx.globalAdPolicy.findUnique({
        where: { singletonKey: 'GLOBAL' },
      });

      const defaultMedium = ESS_INTENSITY_DEFAULTS.MEDIUM;
      const clampedSessionCap = Math.min(
        defaultMedium.sessionCap,
        globalPolicy?.maxAdsPerSession ?? defaultMedium.sessionCap,
      );
      const clampedCooldown = Math.max(
        defaultMedium.cooldownSeconds,
        globalPolicy?.minCooldownSeconds ?? defaultMedium.cooldownSeconds,
      );
      const clampedRounds = Math.max(
        defaultMedium.interstitialIntervalRounds,
        globalPolicy?.minGameplayIntervalRounds ?? defaultMedium.interstitialIntervalRounds,
      );

      const game = await tx.game.create({
        data: {
          gameKey: input.gameKey,
          displayName: input.displayName,
          packageName: input.packageName || null,
          bundleId: input.bundleId || null,
          platform: input.platform,
          environment: input.environment,
          status: 'ACTIVE',
          unityVersion: input.unityVersion || null,
          iconUrl: input.iconUrl || null,
          sdkClientKeyHash,
        },
      });

      await tx.publisherGameProfile.create({
        data: {
          gameId: game.id,
          monetizationEnabled: false,
          integrationHealth: 'NOT_CONFIGURED',
          adMobReady: false,
          playReady: false,
          analyticsReady: false,
        },
      });

      await tx.gameAdPolicy.create({
        data: {
          gameId: game.id,
          adsEnabled: false,
          killSwitchActive: false,
          intensityPreset: 'MEDIUM',
          enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'],
          interstitialIntervalRounds: clampedRounds,
          cooldownSeconds: clampedCooldown,
          sessionCap: clampedSessionCap,
          blockedCountries: [],
          allowedCountries: [],
          excludePremiumUsers: true,
          requireConsent: true,
          updatedByUserId: actor.userId,
        },
      });

      const initialPayload = {
        schemaVersion: 1,
        gameKey: game.gameKey,
        gameId: game.id,
        adsEnabled: false,
        killSwitchActive: false,
        policy: {
          intensityPreset: 'MEDIUM',
          enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'],
          interstitialIntervalRounds: clampedRounds,
          cooldownSeconds: clampedCooldown,
          sessionCap: clampedSessionCap,
          excludePremiumUsers: true,
          requireConsent: true,
        },
        placements: {},
      };

      const canonicalPayload = canonicalJsonStringify(initialPayload);

      await tx.remoteConfigVersion.create({
        data: {
          gameId: game.id,
          versionNumber: 1n,
          status: 'DRAFT',
          payloadJson: initialPayload as Prisma.InputJsonValue,
          payloadSha256: sha256Hex(canonicalPayload),
          createdByUserId: actor.userId,
          notes: 'Initial draft automatically created upon Platform Core game registration.',
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'CORE_GAME_REGISTERED',
        resourceType: 'Game',
        resourceId: game.id,
        gameId: game.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          gameKey: game.gameKey,
          displayName: game.displayName,
          platform: game.platform,
          environment: game.environment,
        },
      });

      return tx.game.findUniqueOrThrow({
        where: { id: game.id },
        include: {
          publisherProfile: true,
          adPolicy: true,
          _count: {
            select: { adMobApps: true, adPlacements: true, remoteConfigVersions: true },
          },
        },
      });
    });

    return {
      game: serializeGameSummary(created),
      issuedSdkClientKey: rawSdkKey,
    };
  }

  async listGames(query: ListGamesQuery) {
    const where: Prisma.GameWhereInput = {};
    if (query.platform) {
      where.platform = query.platform;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.environment) {
      where.environment = query.environment;
    }
    if (query.search) {
      where.OR = [
        { displayName: { contains: query.search, mode: 'insensitive' } },
        { gameKey: { contains: query.search, mode: 'insensitive' } },
        { packageName: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const orderBy: Prisma.GameOrderByWithRelationInput = {
      [query.sortBy]: query.sortOrder,
    };

    const skip = (query.page - 1) * query.pageSize;

    const [total, items] = await Promise.all([
      this.prisma.game.count({ where }),
      this.prisma.game.findMany({
        where,
        orderBy,
        skip,
        take: query.pageSize,
        include: {
          publisherProfile: true,
          adPolicy: {
            select: {
              adsEnabled: true,
              killSwitchActive: true,
              intensityPreset: true,
            },
          },
          _count: {
            select: { adMobApps: true, adPlacements: true, remoteConfigVersions: true },
          },
        },
      }),
    ]);

    return {
      items: items.map(serializeGameSummary),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async getGameById(gameId: string) {
    const game = await this.prisma.game.findUnique({
      where: { id: gameId },
      include: {
        publisherProfile: true,
        adPolicy: true,
        adPlacements: {
          include: {
            mappings: {
              include: { adMobAdUnit: true },
            },
          },
          orderBy: { placementKey: 'asc' },
        },
        adMobApps: {
          include: {
            adMobAccount: {
              select: { id: true, publisherId: true, currencyCode: true, writeAccessStatus: true },
            },
            _count: { select: { adUnits: true } },
          },
        },
        playAppLink: true,
        remoteConfigVersions: {
          orderBy: { versionNumber: 'desc' },
          take: 5,
          select: {
            id: true,
            versionNumber: true,
            status: true,
            signingKeyId: true,
            publishedAt: true,
            createdAt: true,
            notes: true,
          },
        },
        _count: {
          select: { adMobApps: true, adPlacements: true, remoteConfigVersions: true },
        },
      },
    });

    if (!game) {
      return null;
    }

    const latestAudit = await this.prisma.auditLog.findMany({
      where: { gameId: game.id },
      orderBy: { createdAt: 'desc' },
      take: 15,
    });

    return {
      ...serializeGameSummary(game),
      adPolicyDetail: game.adPolicy,
      adMobApps: game.adMobApps.map((app) => ({
        ...app,
        lastSyncedAt: app.lastSyncedAt?.toISOString() ?? null,
        createdAt: app.createdAt.toISOString(),
        updatedAt: app.updatedAt.toISOString(),
      })),
      adPlacements: game.adPlacements.map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
      playAppLink: game.playAppLink
        ? {
            ...game.playAppLink,
            lastSyncedAt: game.playAppLink.lastSyncedAt?.toISOString() ?? null,
            createdAt: game.playAppLink.createdAt.toISOString(),
            updatedAt: game.playAppLink.updatedAt.toISOString(),
          }
        : null,
      recentConfigs: game.remoteConfigVersions.map((cfg) => ({
        ...cfg,
        versionNumber: cfg.versionNumber.toString(),
        publishedAt: cfg.publishedAt?.toISOString() ?? null,
        createdAt: cfg.createdAt.toISOString(),
      })),
      recentActivity: latestAudit.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async updateGame(gameId: string, input: UpdateGameInput, actor: GameActorContext) {
    const existing = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!existing) {
      return null;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const game = await tx.game.update({
        where: { id: gameId },
        data: {
          displayName: input.displayName,
          packageName: input.packageName,
          bundleId: input.bundleId,
          platform: input.platform,
          environment: input.environment,
          status: input.status,
          unityVersion: input.unityVersion,
          ...(input.iconUrl !== undefined ? { iconUrl: input.iconUrl } : {}),
        },
        include: {
          publisherProfile: true,
          adPolicy: {
            select: { adsEnabled: true, killSwitchActive: true, intensityPreset: true },
          },
          _count: {
            select: { adMobApps: true, adPlacements: true, remoteConfigVersions: true },
          },
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'CORE_GAME_UPDATED',
        resourceType: 'Game',
        resourceId: game.id,
        gameId: game.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: {
          displayName: existing.displayName,
          packageName: existing.packageName,
          status: existing.status,
          environment: existing.environment,
        },
        newState: {
          displayName: game.displayName,
          packageName: game.packageName,
          status: game.status,
          environment: game.environment,
        },
      });

      return game;
    });

    return serializeGameSummary(updated);
  }

  async recordSdkHeartbeat(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    payload: SdkHeartbeatInput,
  ): Promise<{ ok: true; gameId: string; recordedAt: string } | { ok: false; code: 'NOT_FOUND' | 'UNAUTHORIZED' }> {
    const game = await this.prisma.game.findUnique({ where: { gameKey } });
    if (!game) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    if (!sdkKeyHeader || !game.sdkClientKeyHash) {
      return { ok: false, code: 'UNAUTHORIZED' };
    }
    const providedHash = sha256Hex(sdkKeyHeader);
    if (!timingSafeEqualStrings(providedHash, game.sdkClientKeyHash)) {
      return { ok: false, code: 'UNAUTHORIZED' };
    }

    const now = new Date();
    await this.prisma.game.update({
      where: { id: game.id },
      data: {
        lastHeartbeatAt: now,
        unityVersion: payload.unityVersion ?? game.unityVersion,
        lastConfigAckVersion:
          payload.configVersion !== undefined ? payload.configVersion : game.lastConfigAckVersion,
        lastConfigAckAt: payload.configVersion !== undefined ? now : game.lastConfigAckAt,
      },
    });

    return {
      ok: true,
      gameId: game.id,
      recordedAt: now.toISOString(),
    };
  }

  async syncPlayStoreIcons(actor: GameActorContext, gameId?: string) {
    const games = await this.prisma.game.findMany({
      where: gameId ? { id: gameId } : undefined,
      orderBy: { displayName: 'asc' },
      include: {
        playAppLink: { select: { packageName: true } },
      },
    });

    const items: Array<{
      gameId: string;
      gameKey: string;
      displayName: string;
      packageName: string | null;
      iconUrl: string | null;
      updated: boolean;
    }> = [];

    let updatedCount = 0;
    for (const g of games) {
      const pkg = g.playAppLink?.packageName ?? g.packageName;
      if (!pkg) {
        items.push({
          gameId: g.id,
          gameKey: g.gameKey,
          displayName: g.displayName,
          packageName: null,
          iconUrl: g.iconUrl,
          updated: false,
        });
        continue;
      }

      const resolved = await fetchGooglePlayStoreIconUrl(pkg);
      const changed = Boolean(resolved && resolved !== g.iconUrl);
      if (resolved && changed) {
        await this.prisma.game.update({
          where: { id: g.id },
          data: { iconUrl: resolved },
        });
        updatedCount++;
      }

      items.push({
        gameId: g.id,
        gameKey: g.gameKey,
        displayName: g.displayName,
        packageName: pkg,
        iconUrl: resolved ?? g.iconUrl,
        updated: changed,
      });
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'PUBLISHER_GAME_ICONS_SYNCED',
      resourceType: 'Game',
      gameId: gameId ?? null,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      metadata: { checked: games.length, updated: updatedCount },
    });

    return {
      checked: games.length,
      updated: updatedCount,
      items,
    };
  }
}
