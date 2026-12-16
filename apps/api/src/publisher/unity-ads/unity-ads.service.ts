import crypto from 'node:crypto';
import type {
  ConnectUnityAdsOrgInput,
  CreateUnityAdsAppInput,
  CreateUnityAdsPlacementInput,
  UnityAdsStatsQuery,
  UpdateUnityAdsAppTestModeInput,
} from '@ess/shared';
import type {
  Prisma,
  PrismaClient,
  UnityAdsFormat,
  UnityAdsPlacementStatus,
} from '../../generated/prisma/client.js';
import type { AppEnv } from '../../config/env.js';
import { addUtcDays, formatMicrosToDecimal, utcTodayBounds } from '../analytics/reporting-math.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import {
  canonicalJsonStringify,
  decryptSecret,
  encryptSecret,
  sha256Hex,
} from '../../core/secrets/crypto.service.js';
import {
  UnityAdsApiClient,
  UnityAdsApiError,
  type UnityServiceAccountCredentials,
} from './unity-ads-api.client.js';

export interface UnityAdsActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface SystemUnityAdsActor {
  userId?: string | null;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

interface StoredUnityCredentials {
  keyId?: string;
  secretKey?: string;
  statsApiKey?: string;
}

export class UnityAdsServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly guidance?: string;

  constructor(statusCode: number, code: string, message: string, guidance?: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.guidance = guidance;
  }
}

function mapUnityFormatToEnum(format: string): UnityAdsFormat {
  const normalized = format.trim().toLowerCase();
  switch (normalized) {
    case 'banner':
      return 'BANNER';
    case 'interstitial':
      return 'INTERSTITIAL';
    case 'rewarded':
    case 'rewarded_video':
      return 'REWARDED';
    case 'native':
      return 'NATIVE';
    case 'rewarded_offers':
      return 'REWARDED_OFFERS';
    default:
      return 'REWARDED';
  }
}

function mapUnityStatusToEnum(status: string, archivedAt: string | null): UnityAdsPlacementStatus {
  if (archivedAt) return 'ARCHIVED';
  if (status.trim().toLowerCase() === 'paused') return 'PAUSED';
  return 'ACTIVE';
}

function maskKeyId(keyId: string | null | undefined): string | null {
  if (!keyId) return null;
  if (keyId.length <= 10) return `${keyId.slice(0, 3)}••••`;
  return `${keyId.slice(0, 6)}••••${keyId.slice(-4)}`;
}

function parseDateInput(dateStr: string | undefined, fallbackOffsetDays: number): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }
  const d = new Date(Date.now() + fallbackOffsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export class UnityAdsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: AppEnv,
    private readonly apiClient: UnityAdsApiClient,
  ) {}

  private buildAad(organizationId: string): string {
    return `unity_ads:${organizationId}`;
  }

  private encryptCreds(organizationId: string, creds: StoredUnityCredentials): string {
    return encryptSecret(
      JSON.stringify(creds),
      this.env.ENCRYPTION_MASTER_KEY,
      this.env.ENCRYPTION_KEY_VERSION,
      this.buildAad(organizationId),
    );
  }

  private decryptCreds(connection: {
    organizationId: string;
    encryptedCredentials: string;
  }): StoredUnityCredentials {
    try {
      const { plaintext } = decryptSecret(
        connection.encryptedCredentials,
        this.env.ENCRYPTION_MASTER_KEY,
        this.buildAad(connection.organizationId),
        this.env.ENCRYPTION_PREVIOUS_MASTER_KEY,
      );
      return JSON.parse(plaintext) as StoredUnityCredentials;
    } catch {
      throw new UnityAdsServiceError(
        500,
        'UNITY_CREDENTIALS_DECRYPT_FAILED',
        'Unable to decrypt Unity Ads credentials. Re-save your API credentials.',
      );
    }
  }

  private requireManageCreds(connection: {
    organizationId: string;
    encryptedCredentials: string;
    hasManageCredentials: boolean;
  }): UnityServiceAccountCredentials {
    const creds = this.decryptCreds(connection);
    if (!connection.hasManageCredentials || !creds.keyId || !creds.secretKey) {
      throw new UnityAdsServiceError(
        400,
        'UNITY_MANAGE_CREDENTIALS_MISSING',
        'Unity Service Account Key ID and Secret Key are required for this operation.',
        'Connect your Unity Cloud Service Account with Ads Publisher Automation role first.',
      );
    }
    return { keyId: creds.keyId, secretKey: creds.secretKey };
  }

  private serializeConnection(conn: {
    id: string;
    organizationId: string;
    organizationName: string | null;
    serviceAccountKeyId: string | null;
    hasManageCredentials: boolean;
    hasStatsApiKey: boolean;
    status: string;
    lastVerifiedAt: Date | null;
    lastSyncedAt: Date | null;
    lastStatsSyncedAt: Date | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    createdAt: Date;
    updatedAt: Date;
    _count?: { apps: number };
  }) {
    return {
      id: conn.id,
      organizationId: conn.organizationId,
      organizationName: conn.organizationName,
      keyIdMasked: maskKeyId(conn.serviceAccountKeyId),
      hasManageCredentials: conn.hasManageCredentials,
      hasStatsApiKey: conn.hasStatsApiKey,
      status: conn.status,
      lastVerifiedAt: conn.lastVerifiedAt?.toISOString() ?? null,
      lastSyncedAt: conn.lastSyncedAt?.toISOString() ?? null,
      lastStatsSyncedAt: conn.lastStatsSyncedAt?.toISOString() ?? null,
      lastErrorCode: conn.lastErrorCode,
      lastErrorMessage: conn.lastErrorMessage,
      appsCount: conn._count?.apps ?? 0,
      createdAt: conn.createdAt.toISOString(),
      updatedAt: conn.updatedAt.toISOString(),
    };
  }

  private async reconcileGameUnityReadiness(gameIds: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(gameIds.filter(Boolean)));
    for (const gameId of uniqueIds) {
      const appCount = await this.prisma.unityAdsApp.count({ where: { gameId } });
      await this.prisma.publisherGameProfile.upsert({
        where: { gameId },
        update: { unityAdsReady: appCount > 0 },
        create: {
          gameId,
          monetizationEnabled: false,
          unityAdsReady: appCount > 0,
        },
      });
    }
  }

  async listOverview() {
    const { start: todayDate } = utcTodayBounds();
    const start30Date = addUtcDays(todayDate, -29);

    const [
      connections,
      apps,
      placements,
      recentSyncs,
      metrics30Grouped,
      totalActiveGames,
      essPlacements,
      publishedConfigs,
    ] = await Promise.all([
      this.prisma.unityAdsConnection.findMany({
        orderBy: { updatedAt: 'desc' },
        include: { _count: { select: { apps: true } } },
      }),
      this.prisma.unityAdsApp.findMany({
        orderBy: [{ displayName: 'asc' }, { platform: 'asc' }],
        include: {
          connection: { select: { id: true, organizationId: true, organizationName: true, status: true } },
          game: { select: { id: true, gameKey: true, displayName: true, status: true, packageName: true, bundleId: true } },
          _count: { select: { placements: true } },
        },
      }),
      this.prisma.unityAdsPlacement.findMany({
        orderBy: [{ status: 'asc' }, { placementKey: 'asc' }],
        include: {
          unityAdsApp: {
            select: {
              id: true,
              unityAppId: true,
              unityGameId: true,
              displayName: true,
              platform: true,
              storeId: true,
              gameId: true,
              game: { select: { id: true, gameKey: true, displayName: true } },
            },
          },
        },
      }),
      this.prisma.unityAdsSyncRun.findMany({
        orderBy: { startedAt: 'desc' },
        take: 25,
        include: {
          connection: { select: { organizationId: true, organizationName: true } },
        },
      }),
      this.prisma.unityAdsDailyMetric.groupBy({
        by: ['unityAdsAppId', 'placementKey'],
        where: {
          reportDate: { gte: start30Date, lte: todayDate },
          unityAdsAppId: { not: null },
        },
        _count: { _all: true },
        _sum: {
          estimatedRevenueMicros: true,
          adRequests: true,
          availableCount: true,
          starts: true,
          views: true,
        },
      }),
      this.prisma.game.count({ where: { status: { in: ['ACTIVE', 'PAUSED'] } } }),
      this.prisma.adPlacement.findMany({
        select: { gameId: true, placementKey: true, adFormat: true, enabled: true },
      }),
      this.prisma.remoteConfigVersion.findMany({
        where: { status: 'PUBLISHED' },
        distinct: ['gameId'],
        select: { gameId: true },
      }),
    ]);

    const statsByAppPlacement = new Map<string, (typeof metrics30Grouped)[number]>();
    for (const m of metrics30Grouped) {
      if (m.unityAdsAppId) {
        statsByAppPlacement.set(`${m.unityAdsAppId}::${m.placementKey}`, m);
      }
    }

    const essPlacementsByGame = new Map<string, Array<{ placementKey: string; adFormat: string }>>();
    for (const ep of essPlacements) {
      const list = essPlacementsByGame.get(ep.gameId) ?? [];
      list.push(ep);
      essPlacementsByGame.set(ep.gameId, list);
    }

    const publishedGameSet = new Set(publishedConfigs.map((c) => c.gameId));
    const linkedGameIds = new Set(apps.map((a) => a.gameId).filter((id): id is string => Boolean(id)));

    const serializedPlacements = placements.map((p) => {
      const m = statsByAppPlacement.get(`${p.unityAdsAppId}::${p.placementKey}`);
      const hasStatsRows = Boolean(m && m._count._all > 0);
      const starts30d = m?._sum.starts ?? 0n;
      const requests30d = m?._sum.adRequests ?? 0n;
      const views30d = m?._sum.views ?? 0n;
      const revenueMicros30d = m?._sum.estimatedRevenueMicros ?? 0n;
      const linkedGameId = p.unityAdsApp.gameId ?? null;
      const gameEssPlacements = linkedGameId ? essPlacementsByGame.get(linkedGameId) ?? [] : [];
      const essPlacementMatched = gameEssPlacements.some(
        (ep) => ep.placementKey.toLowerCase() === p.placementKey.toLowerCase(),
      );

      return {
        id: p.id,
        unityAdsAppId: p.unityAdsAppId,
        unityPlacementUuid: p.unityPlacementUuid,
        placementKey: p.placementKey,
        displayName: p.displayName,
        adFormat: p.adFormat,
        status: p.status,
        bannerRefreshRateSec: p.bannerRefreshRateSec,
        archivedAt: p.archivedAt?.toISOString() ?? null,
        lastSyncedAt: p.lastSyncedAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        app: p.unityAdsApp,
        integrationAssessment: {
          linkedToEssGame: Boolean(linkedGameId),
          essPlacementMatched,
          essConfigPublished: linkedGameId ? publishedGameSet.has(linkedGameId) : false,
          hasStatsRows,
          isZeroDelivery: starts30d === 0n,
          requests30d: requests30d.toString(),
          starts30d: starts30d.toString(),
          views30d: views30d.toString(),
          revenueUsd30d: hasStatsRows ? formatMicrosToDecimal(revenueMicros30d) : null,
        },
      };
    });

    const portfolioAssessment = {
      totalActiveGames,
      linkedGamesCount: linkedGameIds.size,
      unlinkedGamesCount: Math.max(0, totalActiveGames - linkedGameIds.size),
      totalPlacements: serializedPlacements.length,
      activePlacementsCount: serializedPlacements.filter((p) => p.status === 'ACTIVE').length,
      archivedPlacementsCount: serializedPlacements.filter((p) => p.status === 'ARCHIVED').length,
      placementsWithStatsCount: serializedPlacements.filter((p) => p.integrationAssessment.hasStatsRows).length,
      zeroDeliveryPlacementsCount: serializedPlacements.filter((p) => p.integrationAssessment.isZeroDelivery).length,
      unlinkedPlacementsCount: serializedPlacements.filter((p) => !p.integrationAssessment.linkedToEssGame).length,
    };

    return {
      connections: connections.map((c) => this.serializeConnection(c)),
      apps: apps.map((a) => ({
        ...a,
        lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
        placementsCount: a._count.placements,
      })),
      placements: serializedPlacements,
      portfolioAssessment,
      syncRuns: recentSyncs.map((run) => ({
        ...run,
        durationMs: run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
      })),
    };
  }

  async connectOrganization(input: ConnectUnityAdsOrgInput, actor: UnityAdsActor) {
    const existing = await this.prisma.unityAdsConnection.findUnique({
      where: { organizationId: input.organizationId },
    });

    const existingCreds: StoredUnityCredentials = existing ? this.decryptCreds(existing) : {};

    if (input.keyId && !input.secretKey && (!existingCreds.secretKey || existingCreds.keyId !== input.keyId)) {
      throw new UnityAdsServiceError(
        400,
        'UNITY_SECRET_KEY_REQUIRED',
        'Secret Key is required alongside a new Service Account Key ID.',
      );
    }

    const nextCreds: StoredUnityCredentials = {
      keyId: input.keyId ?? existingCreds.keyId,
      secretKey: input.secretKey ?? existingCreds.secretKey,
      statsApiKey: input.statsApiKey ?? existingCreds.statsApiKey,
    };

    const hasManage = Boolean(nextCreds.keyId && nextCreds.secretKey);
    const hasStats = Boolean(nextCreds.statsApiKey);

    if (!hasManage && !hasStats) {
      throw new UnityAdsServiceError(
        400,
        'UNITY_CREDENTIALS_REQUIRED',
        'Provide either Service Account credentials (Key ID + Secret Key) or a Monetization Stats API Key.',
      );
    }

    // Live credential verification before persisting CONNECTED state
    if (hasManage) {
      await this.apiClient.listApplications(input.organizationId, {
        keyId: nextCreds.keyId!,
        secretKey: nextCreds.secretKey!,
      });
    } else if (hasStats) {
      const today = parseDateInput(undefined, 0);
      const yesterday = parseDateInput(undefined, -1);
      await this.apiClient.queryMonetizationStats(input.organizationId, nextCreds.statsApiKey!, {
        startDate: yesterday,
        endDate: today,
      });
    }

    const encryptedCredentials = this.encryptCreds(input.organizationId, nextCreds);
    const now = new Date();

    const saved = existing
      ? await this.prisma.unityAdsConnection.update({
          where: { id: existing.id },
          data: {
            organizationName: input.organizationName ?? existing.organizationName,
            serviceAccountKeyId: nextCreds.keyId ?? null,
            encryptedCredentials,
            encryptionKeyVersion: this.env.ENCRYPTION_KEY_VERSION,
            hasManageCredentials: hasManage,
            hasStatsApiKey: hasStats,
            status: 'CONNECTED',
            connectedByUserId: actor.userId,
            lastVerifiedAt: now,
            lastErrorCode: null,
            lastErrorMessage: null,
          },
          include: { _count: { select: { apps: true } } },
        })
      : await this.prisma.unityAdsConnection.create({
          data: {
            organizationId: input.organizationId,
            organizationName: input.organizationName ?? null,
            serviceAccountKeyId: nextCreds.keyId ?? null,
            encryptedCredentials,
            encryptionKeyVersion: this.env.ENCRYPTION_KEY_VERSION,
            hasManageCredentials: hasManage,
            hasStatsApiKey: hasStats,
            status: 'CONNECTED',
            connectedByUserId: actor.userId,
            lastVerifiedAt: now,
          },
          include: { _count: { select: { apps: true } } },
        });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: existing ? 'UNITY_ADS_CREDENTIALS_UPDATED' : 'UNITY_ADS_ORG_CONNECTED',
      resourceType: 'UnityAdsConnection',
      resourceId: saved.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      newState: {
        organizationId: saved.organizationId,
        organizationName: saved.organizationName,
        hasManageCredentials: hasManage,
        hasStatsApiKey: hasStats,
        status: 'CONNECTED',
      },
    });

    const syncResult = await this.syncConnection(
      saved.id,
      { includeStats: hasStats },
      actor,
    );

    const refreshed = await this.prisma.unityAdsConnection.findUniqueOrThrow({
      where: { id: saved.id },
      include: { _count: { select: { apps: true } } },
    });

    return {
      connection: this.serializeConnection(refreshed),
      sync: syncResult,
    };
  }

  async disconnectOrganization(connectionId: string, actor: UnityAdsActor) {
    const existing = await this.prisma.unityAdsConnection.findUnique({
      where: { id: connectionId },
    });
    if (!existing) {
      throw new UnityAdsServiceError(404, 'UNITY_CONNECTION_NOT_FOUND', 'Unity Ads connection not found.');
    }

    const updated = await this.prisma.unityAdsConnection.update({
      where: { id: connectionId },
      data: {
        status: 'REVOKED',
        serviceAccountKeyId: null,
        encryptedCredentials: this.encryptCreds(existing.organizationId, {}),
        hasManageCredentials: false,
        hasStatsApiKey: false,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
      include: { _count: { select: { apps: true } } },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_ORG_DISCONNECTED',
      resourceType: 'UnityAdsConnection',
      resourceId: connectionId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      previousState: { status: existing.status, organizationId: existing.organizationId },
      newState: { status: 'REVOKED' },
    });

    return this.serializeConnection(updated);
  }

  async syncConnection(
    connectionId: string,
    opts: { includeStats?: boolean; startDate?: string; endDate?: string },
    actor: UnityAdsActor | SystemUnityAdsActor,
  ) {
    const conn = await this.prisma.unityAdsConnection.findUnique({
      where: { id: connectionId },
    });
    if (!conn || conn.status === 'REVOKED') {
      throw new UnityAdsServiceError(
        404,
        'UNITY_CONNECTION_INACTIVE',
        'Active Unity Ads connection not found.',
      );
    }

    const creds = this.decryptCreds(conn);
    const syncRun = await this.prisma.unityAdsSyncRun.create({
      data: {
        unityAdsConnectionId: conn.id,
        jobType: opts.includeStats ? 'UNITY_ADS_FULL_SYNC' : 'UNITY_ADS_INVENTORY_SYNC',
        status: 'RUNNING',
      },
    });

    let appsSynced = 0;
    let placementsSynced = 0;
    let statsRowsSynced = 0;
    const touchedGameIds: string[] = [];

    try {
      const essGames = await this.prisma.game.findMany({
        select: { id: true, packageName: true, bundleId: true, displayName: true },
      });

      const normTitle = (s: string | null | undefined) =>
        (s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');

      const matchEssGameId = (
        storeId: string | null | undefined,
        displayName?: string | null,
      ): string | null => {
        const normalized = storeId?.trim().toLowerCase();
        if (normalized) {
          const byPkg = essGames.find(
            (g) =>
              g.packageName?.trim().toLowerCase() === normalized ||
              g.bundleId?.trim().toLowerCase() === normalized,
          );
          if (byPkg) return byPkg.id;
        }
        const targetTitle = normTitle(displayName);
        if (targetTitle) {
          const byTitle = essGames.find((g) => normTitle(g.displayName) === targetTitle);
          if (byTitle) return byTitle.id;
        }
        return null;
      };

      const manageCreds =
        conn.hasManageCredentials && creds.keyId && creds.secretKey
          ? { keyId: creds.keyId, secretKey: creds.secretKey }
          : null;

      if (manageCreds) {
        const remoteApps = await this.apiClient.listApplications(conn.organizationId, manageCreds);
        const now = new Date();

        for (const rApp of remoteApps) {
          const existingApp = await this.prisma.unityAdsApp.findUnique({
            where: { unityAppId: rApp.id },
          });
          const resolvedGameId = existingApp?.gameId ?? matchEssGameId(rApp.storeId, rApp.name);
          if (resolvedGameId) touchedGameIds.push(resolvedGameId);

          const upsertedApp = await this.prisma.unityAdsApp.upsert({
            where: { unityAppId: rApp.id },
            update: {
              connectionId: conn.id,
              gameId: resolvedGameId,
              unityProjectId: rApp.projectId ?? null,
              unityGameId: rApp.gameId !== null && rApp.gameId !== undefined ? String(rApp.gameId) : null,
              displayName: rApp.name,
              platform: rApp.platform,
              store: rApp.store ?? null,
              storeId: rApp.storeId ?? null,
              testMode: rApp.testMode ?? null,
              kidsSettings: Boolean(rApp.kidsSettings),
              coppa: rApp.coppa ?? null,
              mixedAudience: rApp.mixedAudience ?? null,
              lastSyncedAt: now,
            },
            create: {
              connectionId: conn.id,
              gameId: resolvedGameId,
              unityAppId: rApp.id,
              unityProjectId: rApp.projectId ?? null,
              unityGameId: rApp.gameId !== null && rApp.gameId !== undefined ? String(rApp.gameId) : null,
              displayName: rApp.name,
              platform: rApp.platform,
              store: rApp.store ?? null,
              storeId: rApp.storeId ?? null,
              testMode: rApp.testMode ?? null,
              kidsSettings: Boolean(rApp.kidsSettings),
              coppa: rApp.coppa ?? null,
              mixedAudience: rApp.mixedAudience ?? null,
              lastSyncedAt: now,
            },
          });
          appsSynced += 1;

          const [activePlacements, archivedPlacements] = await Promise.all([
            this.apiClient.listApplicationPlacements(conn.organizationId, rApp.id, manageCreds, false),
            this.apiClient
              .listApplicationPlacements(conn.organizationId, rApp.id, manageCreds, true)
              .catch(() => []),
          ]);

          const mergedById = new Map<string, (typeof activePlacements)[number]>();
          for (const p of [...activePlacements, ...archivedPlacements]) {
            mergedById.set(p.id, p);
          }

          for (const rp of mergedById.values()) {
            const refreshRateRaw = rp.adFormatConfigurations?.bannerRefreshRate;
            const refreshRate =
              typeof refreshRateRaw === 'number' && Number.isFinite(refreshRateRaw)
                ? Math.round(refreshRateRaw)
                : null;

            await this.prisma.unityAdsPlacement.upsert({
              where: { unityPlacementUuid: rp.id },
              update: {
                unityAdsAppId: upsertedApp.id,
                placementKey: rp.key,
                displayName: rp.name,
                adFormat: mapUnityFormatToEnum(rp.adFormat),
                status: mapUnityStatusToEnum(rp.status, rp.archivedAt),
                bannerRefreshRateSec: refreshRate,
                rawConfig: (rp.adFormatConfigurations ?? {}) as Prisma.InputJsonValue,
                archivedAt: rp.archivedAt ? new Date(rp.archivedAt) : null,
                lastSyncedAt: now,
              },
              create: {
                unityAdsAppId: upsertedApp.id,
                unityPlacementUuid: rp.id,
                placementKey: rp.key,
                displayName: rp.name,
                adFormat: mapUnityFormatToEnum(rp.adFormat),
                status: mapUnityStatusToEnum(rp.status, rp.archivedAt),
                bannerRefreshRateSec: refreshRate,
                rawConfig: (rp.adFormatConfigurations ?? {}) as Prisma.InputJsonValue,
                archivedAt: rp.archivedAt ? new Date(rp.archivedAt) : null,
                lastSyncedAt: now,
              },
            });
            placementsSynced += 1;
          }
        }
      }

      if (opts.includeStats !== false && conn.hasStatsApiKey && creds.statsApiKey) {
        const startDate = parseDateInput(opts.startDate, -29);
        const endDate = parseDateInput(opts.endDate, 0);
        const rows = await this.apiClient.queryMonetizationStats(
          conn.organizationId,
          creds.statsApiKey,
          { startDate, endDate },
        );

        const knownApps = await this.prisma.unityAdsApp.findMany({
          where: { connectionId: conn.id },
          select: { id: true, unityGameId: true, gameId: true },
        });
        const appByUnityGameId = new Map<string, { id: string; gameId: string | null }>();
        for (const a of knownApps) {
          if (a.unityGameId) {
            appByUnityGameId.set(a.unityGameId, { id: a.id, gameId: a.gameId });
          }
        }

        const now = new Date();
        for (const r of rows) {
          const matched = r.unityGameId ? appByUnityGameId.get(r.unityGameId) : undefined;
          const dimHash = sha256Hex(
            `${r.unityGameId}|${r.platform}|${r.countryCode}|${r.placementKey}`,
          );
          const revenueMicros = BigInt(Math.round(r.revenueUsd * 1_000_000));

          await this.prisma.unityAdsDailyMetric.upsert({
            where: {
              connectionId_reportDate_dimensionHash: {
                connectionId: conn.id,
                reportDate: new Date(r.reportDate),
                dimensionHash: dimHash,
              },
            },
            update: {
              gameId: matched?.gameId ?? null,
              unityAdsAppId: matched?.id ?? null,
              unityGameId: r.unityGameId.slice(0, 32),
              platform: r.platform.slice(0, 32),
              countryCode: r.countryCode.slice(0, 8),
              placementKey: r.placementKey.slice(0, 120),
              estimatedRevenueMicros: revenueMicros,
              adRequests: BigInt(Math.max(0, r.adRequests)),
              availableCount: BigInt(Math.max(0, r.availableCount)),
              starts: BigInt(Math.max(0, r.starts)),
              views: BigInt(Math.max(0, r.views)),
              syncedAt: now,
            },
            create: {
              connectionId: conn.id,
              gameId: matched?.gameId ?? null,
              unityAdsAppId: matched?.id ?? null,
              reportDate: new Date(r.reportDate),
              unityGameId: r.unityGameId.slice(0, 32),
              platform: r.platform.slice(0, 32),
              countryCode: r.countryCode.slice(0, 8),
              placementKey: r.placementKey.slice(0, 120),
              dimensionHash: dimHash,
              estimatedRevenueMicros: revenueMicros,
              adRequests: BigInt(Math.max(0, r.adRequests)),
              availableCount: BigInt(Math.max(0, r.availableCount)),
              starts: BigInt(Math.max(0, r.starts)),
              views: BigInt(Math.max(0, r.views)),
              syncedAt: now,
            },
          });
          statsRowsSynced += 1;
        }
      }

      if (touchedGameIds.length > 0) {
        await this.reconcileGameUnityReadiness(touchedGameIds);
      }

      const now = new Date();
      await this.prisma.unityAdsConnection.update({
        where: { id: conn.id },
        data: {
          status: 'CONNECTED',
          lastVerifiedAt: now,
          lastSyncedAt: manageCreds ? now : conn.lastSyncedAt,
          lastStatsSyncedAt: opts.includeStats !== false && conn.hasStatsApiKey ? now : conn.lastStatsSyncedAt,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });

      const totalProcessed = appsSynced + placementsSynced + statsRowsSynced;
      await this.prisma.unityAdsSyncRun.update({
        where: { id: syncRun.id },
        data: {
          status: 'SUCCEEDED',
          rowsProcessed: totalProcessed,
          finishedAt: now,
        },
      });

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'UNITY_ADS_SYNC_COMPLETED',
        resourceType: 'UnityAdsConnection',
        resourceId: conn.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        metadata: { appsSynced, placementsSynced, statsRowsSynced },
      });

      return { appsSynced, placementsSynced, statsRowsSynced, syncRunId: syncRun.id };
    } catch (err) {
      const code = err instanceof UnityAdsApiError || err instanceof UnityAdsServiceError ? err.code : 'SYNC_ERROR';
      const msg = err instanceof Error ? err.message : 'Unity Ads sync failed.';
      await this.prisma.unityAdsSyncRun.update({
        where: { id: syncRun.id },
        data: {
          status: 'FAILED',
          errorCode: code.slice(0, 64),
          errorMessage: msg.slice(0, 1000),
          finishedAt: new Date(),
        },
      });
      await this.prisma.unityAdsConnection.update({
        where: { id: conn.id },
        data: {
          status: code === 'UNITY_HTTP_401' ? 'ERROR' : conn.status,
          lastErrorCode: code.slice(0, 64),
          lastErrorMessage: msg.slice(0, 1000),
        },
      });
      throw err;
    }
  }

  async createApplication(input: CreateUnityAdsAppInput, actor: UnityAdsActor) {
    const conn = input.connectionId
      ? await this.prisma.unityAdsConnection.findUnique({ where: { id: input.connectionId } })
      : await this.prisma.unityAdsConnection.findFirst({
          where: { status: 'CONNECTED', hasManageCredentials: true },
          orderBy: { updatedAt: 'desc' },
        });
    if (!conn || conn.status !== 'CONNECTED') {
      throw new UnityAdsServiceError(
        400,
        'UNITY_CONNECTION_REQUIRED',
        'Connect an active Unity Cloud organization with Service Account credentials first.',
      );
    }

    const creds = this.requireManageCreds(conn);

    if (input.gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: input.gameId } });
      if (!game) {
        throw new UnityAdsServiceError(404, 'GAME_NOT_FOUND', 'Target ESS game not found.');
      }
    }

    const createdRemote = await this.apiClient.createApplication(
      conn.organizationId,
      creds,
      {
        name: input.name,
        platform: input.platform,
        store: input.store,
        storeId: input.storeId,
        iconUrl: input.iconUrl,
        projectId: input.projectId,
        projectName: input.projectName,
        privacy:
          typeof input.coppa === 'boolean' || typeof input.mixedAudience === 'boolean'
            ? {
                coppa: Boolean(input.coppa),
                mixedAudience: Boolean(input.mixedAudience),
              }
            : undefined,
      },
      input.dryrun,
    );

    if (input.dryrun) {
      return {
        dryRun: true,
        validatedApp: createdRemote,
      };
    }

    let resolvedGameId: string | null = input.gameId ?? null;
    if (!resolvedGameId && (createdRemote.storeId || input.storeId)) {
      const storeVal = (createdRemote.storeId ?? input.storeId ?? '').trim().toLowerCase();
      if (storeVal) {
        const matched = await this.prisma.game.findFirst({
          where: {
            OR: [
              { packageName: { equals: storeVal, mode: 'insensitive' } },
              { bundleId: { equals: storeVal, mode: 'insensitive' } },
            ],
          },
          select: { id: true },
        });
        resolvedGameId = matched?.id ?? null;
      }
    }

    const saved = await this.prisma.unityAdsApp.create({
      data: {
        connectionId: conn.id,
        gameId: resolvedGameId,
        unityAppId: createdRemote.id,
        unityProjectId: createdRemote.projectId ?? null,
        unityGameId:
          createdRemote.gameId !== null && createdRemote.gameId !== undefined
            ? String(createdRemote.gameId)
            : null,
        displayName: createdRemote.name,
        platform: createdRemote.platform,
        store: createdRemote.store ?? null,
        storeId: createdRemote.storeId ?? null,
        testMode: createdRemote.testMode ?? null,
        kidsSettings: Boolean(createdRemote.kidsSettings),
        coppa: createdRemote.coppa ?? null,
        mixedAudience: createdRemote.mixedAudience ?? null,
        lastSyncedAt: new Date(),
      },
      include: {
        game: { select: { id: true, gameKey: true, displayName: true, status: true } },
      },
    });

    if (resolvedGameId) {
      await this.reconcileGameUnityReadiness([resolvedGameId]);
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_APP_CREATED',
      resourceType: 'UnityAdsApp',
      resourceId: saved.id,
      gameId: resolvedGameId ?? undefined,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      newState: {
        unityAppId: saved.unityAppId,
        unityGameId: saved.unityGameId,
        displayName: saved.displayName,
        platform: saved.platform,
        storeId: saved.storeId,
      },
    });

    return {
      dryRun: false,
      app: {
        ...saved,
        lastSyncedAt: saved.lastSyncedAt?.toISOString() ?? null,
        createdAt: saved.createdAt.toISOString(),
        updatedAt: saved.updatedAt.toISOString(),
      },
    };
  }

  async updateAppTestMode(
    appId: string,
    input: UpdateUnityAdsAppTestModeInput,
    actor: UnityAdsActor,
  ) {
    const appRecord = await this.prisma.unityAdsApp.findUnique({
      where: { id: appId },
      include: { connection: true },
    });
    if (!appRecord) {
      throw new UnityAdsServiceError(404, 'UNITY_APP_NOT_FOUND', 'Unity Ads app not found.');
    }

    const creds = this.requireManageCreds(appRecord.connection);
    const remote = await this.apiClient.updateApplicationTestMode(
      appRecord.connection.organizationId,
      appRecord.unityAppId,
      creds,
      input.testMode,
      input.dryrun,
    );

    if (input.dryrun) {
      return { dryRun: true, testMode: remote.testMode };
    }

    const updated = await this.prisma.unityAdsApp.update({
      where: { id: appRecord.id },
      data: { testMode: remote.testMode ?? null, lastSyncedAt: new Date() },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_APP_TEST_MODE_UPDATED',
      resourceType: 'UnityAdsApp',
      resourceId: appRecord.id,
      gameId: appRecord.gameId ?? undefined,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      previousState: { testMode: appRecord.testMode },
      newState: { testMode: updated.testMode },
    });

    return { dryRun: false, appId: updated.id, testMode: updated.testMode };
  }

  async mapAppToGame(appId: string, gameId: string | null, actor: UnityAdsActor) {
    const appRecord = await this.prisma.unityAdsApp.findUnique({
      where: { id: appId },
    });
    if (!appRecord) {
      throw new UnityAdsServiceError(404, 'UNITY_APP_NOT_FOUND', 'Unity Ads app not found.');
    }

    if (gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: gameId } });
      if (!game) {
        throw new UnityAdsServiceError(404, 'GAME_NOT_FOUND', 'Target ESS game not found.');
      }
    }

    const updated = await this.prisma.unityAdsApp.update({
      where: { id: appRecord.id },
      data: { gameId },
      include: {
        game: { select: { id: true, gameKey: true, displayName: true, status: true } },
      },
    });

    await this.prisma.unityAdsDailyMetric.updateMany({
      where: { unityAdsAppId: appRecord.id },
      data: { gameId },
    });

    const affectedGames = [appRecord.gameId, gameId].filter((x): x is string => Boolean(x));
    await this.reconcileGameUnityReadiness(affectedGames);

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_APP_MAPPED',
      resourceType: 'UnityAdsApp',
      resourceId: appRecord.id,
      gameId: gameId ?? appRecord.gameId ?? undefined,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      previousState: { gameId: appRecord.gameId },
      newState: { gameId },
    });

    return {
      ...updated,
      lastSyncedAt: updated.lastSyncedAt?.toISOString() ?? null,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async createPlacement(input: CreateUnityAdsPlacementInput, actor: UnityAdsActor) {
    const appRecord = await this.prisma.unityAdsApp.findUnique({
      where: { id: input.unityAdsAppId },
      include: { connection: true },
    });
    if (!appRecord) {
      throw new UnityAdsServiceError(404, 'UNITY_APP_NOT_FOUND', 'Unity Ads app not found.');
    }

    const idempotencyKey = !input.dryrun
      ? `unity_plc:${
          input.idempotencyKey ??
          sha256Hex(
            canonicalJsonStringify({
              unityAdsAppId: input.unityAdsAppId,
              name: input.name,
              adFormat: input.adFormat,
              bannerRefreshRate: input.bannerRefreshRate ?? null,
              bucket: crypto.randomUUID(),
            }),
          )
        }`
      : null;

    const requestHash = sha256Hex(
      canonicalJsonStringify({
        unityAdsAppId: input.unityAdsAppId,
        name: input.name,
        adFormat: input.adFormat,
        bannerRefreshRate: input.bannerRefreshRate ?? null,
      }),
    );

    if (idempotencyKey) {
      const prior = await this.prisma.idempotencyRecord.findUnique({
        where: { key: idempotencyKey },
      });
      if (prior && prior.expiresAt > new Date()) {
        const stored = prior.responseJson as Record<string, unknown>;
        if (stored._requestHash && stored._requestHash !== requestHash) {
          throw new UnityAdsServiceError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Idempotency key reused with a different placement payload.',
          );
        }
        const { _requestHash: _ignored, ...rest } = stored;
        return {
          idempotentReplay: true,
          ...rest,
        };
      }
    }

    const creds = this.requireManageCreds(appRecord.connection);
    const body: {
      name: string;
      adFormat: string;
      adFormatConfigurations?: { bannerRefreshRate: number };
    } = {
      name: input.name,
      adFormat: input.adFormat,
    };

    if (input.adFormat === 'banner' && typeof input.bannerRefreshRate === 'number') {
      body.adFormatConfigurations = { bannerRefreshRate: input.bannerRefreshRate };
    }

    const createdRemote = await this.apiClient.createPlacement(
      appRecord.connection.organizationId,
      appRecord.unityAppId,
      creds,
      body,
      input.dryrun,
    );

    if (input.dryrun) {
      return {
        dryRun: true,
        validatedPlacement: createdRemote,
      };
    }

    const refreshRate =
      typeof createdRemote.adFormatConfigurations?.bannerRefreshRate === 'number'
        ? Math.round(createdRemote.adFormatConfigurations.bannerRefreshRate)
        : input.adFormat === 'banner' && input.bannerRefreshRate
          ? input.bannerRefreshRate
          : null;

    const saved = await this.prisma.unityAdsPlacement.create({
      data: {
        unityAdsAppId: appRecord.id,
        unityPlacementUuid: createdRemote.id,
        placementKey: createdRemote.key,
        displayName: createdRemote.name,
        adFormat: mapUnityFormatToEnum(createdRemote.adFormat),
        status: mapUnityStatusToEnum(createdRemote.status, createdRemote.archivedAt),
        bannerRefreshRateSec: refreshRate,
        rawConfig: (createdRemote.adFormatConfigurations ?? {}) as Prisma.InputJsonValue,
        archivedAt: createdRemote.archivedAt ? new Date(createdRemote.archivedAt) : null,
        lastSyncedAt: new Date(),
      },
      include: {
        unityAdsApp: {
          select: {
            id: true,
            unityAppId: true,
            unityGameId: true,
            displayName: true,
            platform: true,
            storeId: true,
            gameId: true,
          },
        },
      },
    });

    const responsePayload = {
      dryRun: false,
      placement: {
        ...saved,
        archivedAt: saved.archivedAt?.toISOString() ?? null,
        lastSyncedAt: saved.lastSyncedAt?.toISOString() ?? null,
        createdAt: saved.createdAt.toISOString(),
        updatedAt: saved.updatedAt.toISOString(),
      },
    };

    if (idempotencyKey) {
      await this.prisma.idempotencyRecord.upsert({
        where: { key: idempotencyKey },
        update: {
          scope: 'UNITY_ADS_CREATE_PLACEMENT',
          statusCode: 201,
          responseJson: { ...responsePayload, _requestHash: requestHash } as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        create: {
          key: idempotencyKey,
          scope: 'UNITY_ADS_CREATE_PLACEMENT',
          statusCode: 201,
          responseJson: { ...responsePayload, _requestHash: requestHash } as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_PLACEMENT_CREATED',
      resourceType: 'UnityAdsPlacement',
      resourceId: saved.id,
      gameId: appRecord.gameId ?? undefined,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      newState: {
        unityPlacementUuid: saved.unityPlacementUuid,
        placementKey: saved.placementKey,
        adFormat: saved.adFormat,
        unityAppId: appRecord.unityAppId,
      },
    });

    return responsePayload;
  }

  async archivePlacement(placementId: string, dryrun: boolean, actor: UnityAdsActor) {
    const placement = await this.prisma.unityAdsPlacement.findUnique({
      where: { id: placementId },
      include: { unityAdsApp: { include: { connection: true } } },
    });
    if (!placement) {
      throw new UnityAdsServiceError(404, 'UNITY_PLACEMENT_NOT_FOUND', 'Unity Ads placement not found.');
    }

    const creds = this.requireManageCreds(placement.unityAdsApp.connection);
    await this.apiClient.archivePlacement(
      placement.unityAdsApp.connection.organizationId,
      placement.unityAdsApp.unityAppId,
      placement.unityPlacementUuid,
      creds,
      dryrun,
    );

    if (dryrun) {
      return { dryRun: true, archived: true, placementId };
    }

    const updated = await this.prisma.unityAdsPlacement.update({
      where: { id: placement.id },
      data: {
        status: 'ARCHIVED',
        archivedAt: new Date(),
        lastSyncedAt: new Date(),
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_PLACEMENT_ARCHIVED',
      resourceType: 'UnityAdsPlacement',
      resourceId: placement.id,
      gameId: placement.unityAdsApp.gameId ?? undefined,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      previousState: { status: placement.status },
      newState: { status: updated.status },
    });

    return { dryRun: false, id: updated.id, status: updated.status };
  }

  async restorePlacement(placementId: string, dryrun: boolean, actor: UnityAdsActor) {
    const placement = await this.prisma.unityAdsPlacement.findUnique({
      where: { id: placementId },
      include: { unityAdsApp: { include: { connection: true } } },
    });
    if (!placement) {
      throw new UnityAdsServiceError(404, 'UNITY_PLACEMENT_NOT_FOUND', 'Unity Ads placement not found.');
    }

    const creds = this.requireManageCreds(placement.unityAdsApp.connection);
    await this.apiClient.restorePlacement(
      placement.unityAdsApp.connection.organizationId,
      placement.unityAdsApp.unityAppId,
      placement.unityPlacementUuid,
      creds,
      dryrun,
    );

    if (dryrun) {
      return { dryRun: true, restored: true, placementId };
    }

    const updated = await this.prisma.unityAdsPlacement.update({
      where: { id: placement.id },
      data: {
        status: 'ACTIVE',
        archivedAt: null,
        lastSyncedAt: new Date(),
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'UNITY_ADS_PLACEMENT_RESTORED',
      resourceType: 'UnityAdsPlacement',
      resourceId: placement.id,
      gameId: placement.unityAdsApp.gameId ?? undefined,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      previousState: { status: placement.status },
      newState: { status: updated.status },
    });

    return { dryRun: false, id: updated.id, status: updated.status };
  }

  async listTestDevices(connectionId?: string) {
    const conn = connectionId
      ? await this.prisma.unityAdsConnection.findUnique({ where: { id: connectionId } })
      : await this.prisma.unityAdsConnection.findFirst({
          where: { status: 'CONNECTED', hasManageCredentials: true },
          orderBy: { updatedAt: 'desc' },
        });
    if (!conn || conn.status !== 'CONNECTED' || !conn.hasManageCredentials) {
      return { connected: false, devices: [] };
    }

    const creds = this.requireManageCreds(conn);
    const devices = await this.apiClient.listTestDevices(conn.organizationId, creds);
    return { connected: true, organizationId: conn.organizationId, devices };
  }

  async getStatsReport(query: UnityAdsStatsQuery) {
    const startDate = parseDateInput(query.startDate, -29);
    const endDate = parseDateInput(query.endDate, 0);

    const where: Prisma.UnityAdsDailyMetricWhereInput = {
      reportDate: {
        gte: new Date(startDate),
        lte: new Date(endDate),
      },
      ...(query.connectionId ? { connectionId: query.connectionId } : {}),
      ...(query.gameId ? { gameId: query.gameId } : {}),
      ...(query.platform ? { platform: { equals: query.platform, mode: 'insensitive' } } : {}),
      ...(query.countryCode ? { countryCode: query.countryCode } : {}),
    };

    const rows = await this.prisma.unityAdsDailyMetric.findMany({
      where,
      include: {
        game: { select: { id: true, gameKey: true, displayName: true } },
        unityAdsApp: { select: { id: true, displayName: true, unityGameId: true } },
      },
      orderBy: { reportDate: 'asc' },
    });

    let totalRevenueMicros = 0n;
    let totalRequests = 0n;
    let totalAvailable = 0n;
    let totalStarts = 0n;
    let totalViews = 0n;

    const byDateMap = new Map<
      string,
      { revenueMicros: bigint; requests: bigint; starts: bigint; views: bigint }
    >();
    const byGameMap = new Map<
      string,
      {
        key: string;
        label: string;
        unityGameId: string;
        gameId: string | null;
        revenueMicros: bigint;
        requests: bigint;
        starts: bigint;
        views: bigint;
      }
    >();
    const byPlacementMap = new Map<
      string,
      {
        placementKey: string;
        platform: string;
        revenueMicros: bigint;
        requests: bigint;
        starts: bigint;
        views: bigint;
      }
    >();
    const byCountryMap = new Map<
      string,
      { countryCode: string; revenueMicros: bigint; requests: bigint; starts: bigint; views: bigint }
    >();

    for (const r of rows) {
      totalRevenueMicros += r.estimatedRevenueMicros;
      totalRequests += r.adRequests;
      totalAvailable += r.availableCount;
      totalStarts += r.starts;
      totalViews += r.views;

      const dKey = r.reportDate.toISOString().slice(0, 10);
      const dEntry = byDateMap.get(dKey) ?? { revenueMicros: 0n, requests: 0n, starts: 0n, views: 0n };
      dEntry.revenueMicros += r.estimatedRevenueMicros;
      dEntry.requests += r.adRequests;
      dEntry.starts += r.starts;
      dEntry.views += r.views;
      byDateMap.set(dKey, dEntry);

      const gKey = r.game?.id ?? r.unityAdsApp?.id ?? (r.unityGameId || 'unmapped');
      const gLabel =
        r.game?.displayName ??
        r.unityAdsApp?.displayName ??
        (r.unityGameId ? `Unity Game ${r.unityGameId}` : 'Unmapped');
      const gEntry = byGameMap.get(gKey) ?? {
        key: gKey,
        label: gLabel,
        unityGameId: r.unityGameId,
        gameId: r.game?.id ?? null,
        revenueMicros: 0n,
        requests: 0n,
        starts: 0n,
        views: 0n,
      };
      gEntry.revenueMicros += r.estimatedRevenueMicros;
      gEntry.requests += r.adRequests;
      gEntry.starts += r.starts;
      gEntry.views += r.views;
      byGameMap.set(gKey, gEntry);

      const pKey = `${r.placementKey || 'default'}::${r.platform || 'unknown'}`;
      const pEntry = byPlacementMap.get(pKey) ?? {
        placementKey: r.placementKey || 'default',
        platform: r.platform || 'Unknown',
        revenueMicros: 0n,
        requests: 0n,
        starts: 0n,
        views: 0n,
      };
      pEntry.revenueMicros += r.estimatedRevenueMicros;
      pEntry.requests += r.adRequests;
      pEntry.starts += r.starts;
      pEntry.views += r.views;
      byPlacementMap.set(pKey, pEntry);

      const cKey = r.countryCode || 'XX';
      const cEntry = byCountryMap.get(cKey) ?? {
        countryCode: cKey,
        revenueMicros: 0n,
        requests: 0n,
        starts: 0n,
        views: 0n,
      };
      cEntry.revenueMicros += r.estimatedRevenueMicros;
      cEntry.requests += r.adRequests;
      cEntry.starts += r.starts;
      cEntry.views += r.views;
      byCountryMap.set(cKey, cEntry);
    }

    const formatUsd = (micros: bigint) => (Number(micros) / 1_000_000).toFixed(2);
    const computeEcpm = (micros: bigint, starts: bigint) =>
      starts > 0n ? ((Number(micros) / 1_000_000 / Number(starts)) * 1000).toFixed(2) : null;
    const computeFillRate = (available: bigint, requests: bigint) =>
      requests > 0n ? ((Number(available) / Number(requests)) * 100).toFixed(1) : null;

    return {
      period: { startDate, endDate },
      totals: {
        revenueUsd: formatUsd(totalRevenueMicros),
        revenueMicros: totalRevenueMicros.toString(),
        adRequests: totalRequests.toString(),
        availableCount: totalAvailable.toString(),
        starts: totalStarts.toString(),
        views: totalViews.toString(),
        eCpmUsd: computeEcpm(totalRevenueMicros, totalStarts),
        fillRatePct: computeFillRate(totalAvailable, totalRequests),
      },
      byDate: Array.from(byDateMap.entries()).map(([date, m]) => ({
        date,
        revenueUsd: formatUsd(m.revenueMicros),
        adRequests: m.requests.toString(),
        starts: m.starts.toString(),
        views: m.views.toString(),
        eCpmUsd: computeEcpm(m.revenueMicros, m.starts),
      })),
      byGame: Array.from(byGameMap.values())
        .sort((a, b) => (b.revenueMicros > a.revenueMicros ? 1 : -1))
        .map((m) => ({
          key: m.key,
          label: m.label,
          gameId: m.gameId,
          unityGameId: m.unityGameId,
          revenueUsd: formatUsd(m.revenueMicros),
          adRequests: m.requests.toString(),
          starts: m.starts.toString(),
          views: m.views.toString(),
          eCpmUsd: computeEcpm(m.revenueMicros, m.starts),
        })),
      byPlacement: Array.from(byPlacementMap.values())
        .sort((a, b) => (b.revenueMicros > a.revenueMicros ? 1 : -1))
        .map((m) => ({
          placementKey: m.placementKey,
          platform: m.platform,
          revenueUsd: formatUsd(m.revenueMicros),
          adRequests: m.requests.toString(),
          starts: m.starts.toString(),
          views: m.views.toString(),
          eCpmUsd: computeEcpm(m.revenueMicros, m.starts),
        })),
      byCountry: Array.from(byCountryMap.values())
        .sort((a, b) => (b.revenueMicros > a.revenueMicros ? 1 : -1))
        .slice(0, 25)
        .map((m) => ({
          countryCode: m.countryCode,
          revenueUsd: formatUsd(m.revenueMicros),
          adRequests: m.requests.toString(),
          starts: m.starts.toString(),
          views: m.views.toString(),
          eCpmUsd: computeEcpm(m.revenueMicros, m.starts),
        })),
    };
  }
}
