import {
  resolveEffectiveAdPolicy,
  type AdIntensityPreset,
  type CreatableAdFormat,
  type CreateAdMobAdUnitInput,
  type CreateAdMobAppInput,
  type CreateAdUnitMappingInput,
  type CreateMediationGroupInput,
  type MapAdUnitPlacementInput,
} from '@ess/shared';
import type { AdFormat, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import {
  canonicalJsonStringify,
  randomTokenHex,
  sha256Hex,
} from '../../core/secrets/crypto.service.js';
import type { GoogleOAuthService } from '../google-auth/google-oauth.service.js';
import { addUtcDays, formatMicrosToDecimal, utcTodayBounds } from '../analytics/reporting-math.js';
import {
  buildPlacementPayloadMap,
  isGameplayBannerPlacement,
} from '../shared/placement-payload.js';
import { AdMobApiClient, AdMobApiError } from './admob-api.client.js';

export interface PublisherActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface SystemSyncActor {
  userId?: string | null;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

const VALID_AD_FORMATS = new Set([
  'BANNER',
  'INTERSTITIAL',
  'REWARDED',
  'REWARDED_INTERSTITIAL',
  'NATIVE',
  'APP_OPEN',
]);

export class AdMobService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly oauthService: GoogleOAuthService,
    private readonly adMobClient: AdMobApiClient,
  ) {}

  async listConnectionsAndAccounts() {
    const connections = await this.prisma.googleConnection.findMany({
      where: { provider: 'ADMOB' },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        provider: true,
        googleAccountEmail: true,
        grantedScopes: true,
        status: true,
        tokenExpiresAt: true,
        lastVerifiedAt: true,
        lastErrorCode: true,
        lastErrorMessage: true,
        createdAt: true,
        adMobAccounts: {
          orderBy: { publisherId: 'asc' },
          include: {
            _count: { select: { apps: true, adUnits: true, mediationGroups: true } },
          },
        },
      },
    });

    return {
      oauthConfigured: this.oauthService.isConfigured('ADMOB'),
      connections: connections.map((c) => ({
        ...c,
        hasMonetizationScope: c.grantedScopes.includes(
          'https://www.googleapis.com/auth/admob.monetization',
        ),
        tokenExpiresAt: c.tokenExpiresAt?.toISOString() ?? null,
        lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
        adMobAccounts: c.adMobAccounts.map((acc) => ({
          ...acc,
          lastSyncedAt: acc.lastSyncedAt?.toISOString() ?? null,
          createdAt: acc.createdAt.toISOString(),
          updatedAt: acc.updatedAt.toISOString(),
        })),
      })),
    };
  }

  async syncConnection(connectionId: string, actor: PublisherActor | SystemSyncActor) {
    const syncRun = await this.prisma.syncJobRun.create({
      data: {
        jobType: 'ADMOB_FULL_INVENTORY_SYNC',
        provider: 'ADMOB',
        status: 'RUNNING',
      },
    });

    let rowsProcessed = 0;

    try {
      const { accessToken, connection } =
        await this.oauthService.getValidAccessToken(connectionId);

      const googleAccounts = await this.adMobClient.listAccounts(accessToken);
      const games = await this.prisma.game.findMany({
        select: { id: true, packageName: true, bundleId: true },
      });

      const gameByPackage = new Map<string, string>();
      for (const g of games) {
        if (g.packageName) gameByPackage.set(g.packageName.toLowerCase(), g.id);
        if (g.bundleId) gameByPackage.set(g.bundleId.toLowerCase(), g.id);
      }

      const hasMonetizationScope = connection.grantedScopes.includes(
        'https://www.googleapis.com/auth/admob.monetization',
      );

      for (const acc of googleAccounts) {
        const existingAcc = await this.prisma.adMobAccount.findUnique({
          where: { publisherId: acc.publisherId },
          select: { writeAccessStatus: true },
        });
        const nextWriteAccessStatus = !hasMonetizationScope
          ? 'LIMITED_403'
          : existingAcc?.writeAccessStatus === 'AUTHORIZED'
            ? 'AUTHORIZED'
            : existingAcc?.writeAccessStatus === 'LIMITED_403'
              ? 'LIMITED_403'
              : 'UNKNOWN';

        const storedAcc = await this.prisma.adMobAccount.upsert({
          where: { publisherId: acc.publisherId },
          update: {
            connectionId: connection.id,
            resourceName: acc.name,
            currencyCode: acc.currencyCode,
            reportingTimeZone: acc.reportingTimeZone,
            accountStatus: 'ACTIVE',
            writeAccessStatus: nextWriteAccessStatus,
            lastSyncedAt: new Date(),
          },
          create: {
            connectionId: connection.id,
            publisherId: acc.publisherId,
            resourceName: acc.name,
            currencyCode: acc.currencyCode,
            reportingTimeZone: acc.reportingTimeZone,
            accountStatus: 'ACTIVE',
            writeAccessStatus: nextWriteAccessStatus,
            lastSyncedAt: new Date(),
          },
        });
        rowsProcessed += 1;

        const googleApps = await this.adMobClient.listApps(accessToken, acc.name);
        const appIdMap = new Map<string, string>();

        for (const app of googleApps) {
          const displayName =
            app.linkedAppInfo?.displayName || app.manualAppInfo?.displayName || app.appId;
          const storeAppId = app.linkedAppInfo?.appStoreId ?? null;
          const autoGameId = storeAppId ? gameByPackage.get(storeAppId.toLowerCase()) ?? null : null;

          const existingApp = await this.prisma.adMobApp.findUnique({
            where: { googleAppId: app.appId },
          });

          const resolvedGameId = existingApp?.gameId ?? autoGameId;

          const storedApp = await this.prisma.adMobApp.upsert({
            where: { googleAppId: app.appId },
            update: {
              adMobAccountId: storedAcc.id,
              resourceName: app.name,
              displayName,
              platform: app.platform,
              storeAppId,
              approvalState: app.appApprovalState ?? null,
              gameId: resolvedGameId,
              lastSyncedAt: new Date(),
            },
            create: {
              adMobAccountId: storedAcc.id,
              gameId: resolvedGameId,
              googleAppId: app.appId,
              resourceName: app.name,
              displayName,
              platform: app.platform,
              storeAppId,
              approvalState: app.appApprovalState ?? null,
              lastSyncedAt: new Date(),
            },
          });

          if (resolvedGameId) {
            await this.prisma.publisherGameProfile.updateMany({
              where: { gameId: resolvedGameId },
              data: {
                adMobReady: true,
                integrationHealth: 'HEALTHY',
                lastSyncedAt: new Date(),
              },
            });
          }

          appIdMap.set(app.appId, storedApp.id);
          rowsProcessed += 1;
        }

        const googleUnits = await this.adMobClient.listAdUnits(accessToken, acc.name);
        for (const unit of googleUnits) {
          const dbAppId = appIdMap.get(unit.appId);
          if (!dbAppId) continue;
          if (!VALID_AD_FORMATS.has(unit.adFormat)) continue;

          const rewardAmount = unit.rewardSettings?.unitAmount
            ? Number.parseInt(unit.rewardSettings.unitAmount, 10)
            : null;

          await this.prisma.adMobAdUnit.upsert({
            where: { googleAdUnitId: unit.adUnitId },
            update: {
              adMobAccountId: storedAcc.id,
              adMobAppId: dbAppId,
              resourceName: unit.name,
              displayName: unit.displayName,
              adFormat: unit.adFormat as
                | 'BANNER'
                | 'INTERSTITIAL'
                | 'REWARDED'
                | 'REWARDED_INTERSTITIAL'
                | 'NATIVE'
                | 'APP_OPEN',
              adTypes: unit.adTypes ?? [],
              rewardItem: unit.rewardSettings?.unitType ?? null,
              rewardAmount: Number.isFinite(rewardAmount) ? rewardAmount : null,
              lastSyncedAt: new Date(),
            },
            create: {
              adMobAccountId: storedAcc.id,
              adMobAppId: dbAppId,
              googleAdUnitId: unit.adUnitId,
              resourceName: unit.name,
              displayName: unit.displayName,
              adFormat: unit.adFormat as
                | 'BANNER'
                | 'INTERSTITIAL'
                | 'REWARDED'
                | 'REWARDED_INTERSTITIAL'
                | 'NATIVE'
                | 'APP_OPEN',
              adTypes: unit.adTypes ?? [],
              rewardItem: unit.rewardSettings?.unitType ?? null,
              rewardAmount: Number.isFinite(rewardAmount) ? rewardAmount : null,
              lastSyncedAt: new Date(),
            },
          });
          rowsProcessed += 1;
        }

        // Mediation groups listing requires admob.monetization scope; fail gracefully with status if 403
        if (hasMonetizationScope) {
          try {
            const groups = await this.adMobClient.listMediationGroups(accessToken, acc.name);
            for (const grp of groups) {
              const googleGroupId = grp.mediationGroupId ?? grp.name.split('/').pop() ?? grp.name;
              await this.prisma.mediationGroup.upsert({
                where: { googleGroupId },
                update: {
                  adMobAccountId: storedAcc.id,
                  resourceName: grp.name,
                  displayName: grp.displayName ?? googleGroupId,
                  platform: grp.targeting?.platform ?? 'UNKNOWN',
                  format: grp.targeting?.format ?? 'UNKNOWN',
                  state: grp.state ?? 'UNKNOWN',
                  rawConfig: grp as unknown as Prisma.InputJsonValue,
                  lastSyncedAt: new Date(),
                },
                create: {
                  adMobAccountId: storedAcc.id,
                  googleGroupId,
                  resourceName: grp.name,
                  displayName: grp.displayName ?? googleGroupId,
                  platform: grp.targeting?.platform ?? 'UNKNOWN',
                  format: grp.targeting?.format ?? 'UNKNOWN',
                  state: grp.state ?? 'UNKNOWN',
                  rawConfig: grp as unknown as Prisma.InputJsonValue,
                  lastSyncedAt: new Date(),
                },
              });
              rowsProcessed += 1;
            }
          } catch (medErr) {
            if (medErr instanceof AdMobApiError && medErr.statusCode === 403) {
              await this.prisma.adMobAccount.update({
                where: { id: storedAcc.id },
                data: { writeAccessStatus: 'LIMITED_403' },
              });
            } else {
              throw medErr;
            }
          }
        }
      }

      await this.prisma.syncJobRun.update({
        where: { id: syncRun.id },
        data: {
          status: 'SUCCEEDED',
          rowsProcessed,
          finishedAt: new Date(),
        },
      });

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ADMOB_INVENTORY_SYNCED',
        resourceType: 'GoogleConnection',
        resourceId: connectionId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        metadata: { accountsCount: googleAccounts.length, rowsProcessed },
      });

      return {
        syncRunId: syncRun.id,
        accountsSynced: googleAccounts.length,
        rowsProcessed,
      };
    } catch (err) {
      const code =
        err instanceof AdMobApiError ? err.googleStatus : 'SYNC_FAILED';
      const msg = err instanceof Error ? err.message : 'AdMob sync failed';

      await this.prisma.syncJobRun.update({
        where: { id: syncRun.id },
        data: {
          status: 'FAILED',
          rowsProcessed,
          errorCode: code,
          errorMessage: msg,
          finishedAt: new Date(),
        },
      });

      throw err;
    }
  }

  async listApps() {
    const apps = await this.prisma.adMobApp.findMany({
      orderBy: [{ displayName: 'asc' }],
      include: {
        adMobAccount: {
          select: {
            id: true,
            publisherId: true,
            currencyCode: true,
            writeAccessStatus: true,
          },
        },
        game: { select: { id: true, gameKey: true, displayName: true, status: true } },
        _count: { select: { adUnits: true } },
      },
    });

    return {
      items: apps.map((app) => ({
        ...app,
        lastSyncedAt: app.lastSyncedAt?.toISOString() ?? null,
        createdAt: app.createdAt.toISOString(),
        updatedAt: app.updatedAt.toISOString(),
      })),
    };
  }

  async createApp(input: CreateAdMobAppInput, actor: PublisherActor) {
    const account = await this.prisma.adMobAccount.findUnique({
      where: { id: input.adMobAccountId },
      include: { connection: true },
    });
    if (!account) {
      return { ok: false as const, statusCode: 404, code: 'ACCOUNT_NOT_FOUND', message: 'AdMob account not found.' };
    }

    if (input.linkType === 'STORE_LINKED' && input.appStoreId) {
      const duplicate = await this.prisma.adMobApp.findFirst({
        where: {
          adMobAccountId: account.id,
          platform: input.platform,
          storeAppId: input.appStoreId,
        },
      });
      if (duplicate) {
        return {
          ok: false as const,
          statusCode: 409,
          code: 'DUPLICATE_APP',
          message: `An AdMob app for store ID ${input.appStoreId} (${input.platform}) already exists (${duplicate.googleAppId}).`,
        };
      }
    }

    if (input.gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: input.gameId } });
      if (!game) {
        return { ok: false as const, statusCode: 404, code: 'GAME_NOT_FOUND', message: 'ESS game not found.' };
      }
    }

    const { accessToken, connection } = await this.oauthService.getValidAccessToken(
      account.connectionId,
    );

    if (
      !connection.grantedScopes.includes('https://www.googleapis.com/auth/admob.monetization')
    ) {
      return {
        ok: false as const,
        statusCode: 403,
        code: 'MISSING_MONETIZATION_SCOPE',
        message: 'App creation unavailable: connected Google account lacks the admob.monetization OAuth scope.',
        guidance: 'Reauthorize Google AdMob with Monetization write permissions enabled.',
      };
    }

    try {
      const googleApp = await this.adMobClient.createApp(accessToken, account.resourceName, {
        platform: input.platform,
        ...(input.linkType === 'MANUAL' && input.displayName
          ? { manualAppInfo: { displayName: input.displayName } }
          : {}),
        ...(input.linkType === 'STORE_LINKED' && input.appStoreId
          ? { linkedAppInfo: { appStoreId: input.appStoreId } }
          : {}),
      });

      const stored = await this.prisma.$transaction(async (tx) => {
        await tx.adMobAccount.update({
          where: { id: account.id },
          data: { writeAccessStatus: 'AUTHORIZED' },
        });

        const app = await tx.adMobApp.create({
          data: {
            adMobAccountId: account.id,
            gameId: input.gameId ?? null,
            googleAppId: googleApp.appId,
            resourceName: googleApp.name,
            displayName:
              googleApp.linkedAppInfo?.displayName ||
              googleApp.manualAppInfo?.displayName ||
              input.displayName ||
              googleApp.appId,
            platform: googleApp.platform,
            storeAppId: googleApp.linkedAppInfo?.appStoreId ?? input.appStoreId ?? null,
            approvalState: googleApp.appApprovalState ?? null,
            lastSyncedAt: new Date(),
          },
        });

        if (input.gameId) {
          await tx.publisherGameProfile.updateMany({
            where: { gameId: input.gameId },
            data: { adMobReady: true, integrationHealth: 'HEALTHY', lastSyncedAt: new Date() },
          });
        }

        await recordAuditEvent(tx, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ADMOB_APP_CREATED',
          resourceType: 'AdMobApp',
          resourceId: app.id,
          gameId: input.gameId ?? null,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          status: 'SUCCESS',
          newState: {
            googleAppId: app.googleAppId,
            resourceName: app.resourceName,
            platform: app.platform,
          },
        });

        return app;
      });

      return { ok: true as const, app: stored };
    } catch (err) {
      if (err instanceof AdMobApiError && err.statusCode === 403) {
        await this.prisma.adMobAccount.update({
          where: { id: account.id },
          data: { writeAccessStatus: 'LIMITED_403' },
        });
        await recordAuditEvent(this.prisma, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ADMOB_APP_CREATE_DENIED_403',
          resourceType: 'AdMobAccount',
          resourceId: account.id,
          gameId: input.gameId ?? null,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          status: 'FAILED',
          metadata: { googleStatus: err.googleStatus, message: err.message },
        });
        return {
          ok: false as const,
          statusCode: 403,
          code: 'ADMOB_LIMITED_ACCESS_403',
          message: `Creation unavailable for this connected account (${err.googleStatus}): ${err.message}`,
          guidance: err.guidance,
        };
      }
      throw err;
    }
  }

  async mapAppToGame(adMobAppId: string, gameId: string | null, actor: PublisherActor) {
    const existing = await this.prisma.adMobApp.findUnique({ where: { id: adMobAppId } });
    if (!existing) return null;

    if (gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: gameId } });
      if (!game) {
        throw new Error('GAME_NOT_FOUND');
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const app = await tx.adMobApp.update({
        where: { id: adMobAppId },
        data: { gameId },
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
        },
      });

      if (gameId) {
        await tx.publisherGameProfile.updateMany({
          where: { gameId },
          data: { adMobReady: true, integrationHealth: 'HEALTHY', lastSyncedAt: new Date() },
        });
      }

      if (existing.gameId && existing.gameId !== gameId) {
        const remaining = await tx.adMobApp.count({ where: { gameId: existing.gameId } });
        if (remaining === 0) {
          await tx.publisherGameProfile.updateMany({
            where: { gameId: existing.gameId },
            data: { adMobReady: false },
          });
        }
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ADMOB_APP_MAPPED_TO_GAME',
        resourceType: 'AdMobApp',
        resourceId: app.id,
        gameId: gameId ?? existing.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { gameId: existing.gameId },
        newState: { gameId },
      });

      return app;
    });

    return updated;
  }

  async listAdUnits(filters?: {
    gameId?: string;
    adMobAppId?: string;
    search?: string;
    statusFilter?: 'ALL' | 'UNMAPPED' | 'ZERO_IMPRESSIONS' | 'ACTIVE_DELIVERY' | 'UNUSED' | 'MAPPED';
  }) {
    const where: Prisma.AdMobAdUnitWhereInput = {};
    if (filters?.adMobAppId) {
      where.adMobAppId = filters.adMobAppId;
    }
    if (filters?.gameId) {
      where.adMobApp = { gameId: filters.gameId };
    }
    if (filters?.search) {
      where.OR = [
        { displayName: { contains: filters.search, mode: 'insensitive' } },
        { googleAdUnitId: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const { start: todayDate } = utcTodayBounds();
    const start30Date = addUtcDays(todayDate, -29);

    const [units, allConfigs, appliedAcks, metrics30Raw, accounts] = await Promise.all([
      this.prisma.adMobAdUnit.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        include: {
          adMobAccount: {
            select: {
              id: true,
              publisherId: true,
              currencyCode: true,
              writeAccessStatus: true,
              connection: { select: { googleAccountEmail: true } },
            },
          },
          adMobApp: {
            select: {
              id: true,
              googleAppId: true,
              displayName: true,
              platform: true,
              game: { select: { id: true, gameKey: true, displayName: true } },
            },
          },
          createdByUser: { select: { email: true } },
          placementMappings: {
            where: { active: true },
            include: {
              placement: {
                include: {
                  game: { select: { id: true, gameKey: true, displayName: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.remoteConfigVersion.findMany({
        orderBy: [{ versionNumber: 'desc' }],
        select: {
          id: true,
          gameId: true,
          versionNumber: true,
          status: true,
          publishedAt: true,
          createdAt: true,
          payloadJson: true,
        },
      }),
      this.prisma.deviceConfigAck.findMany({
        where: { status: 'APPLIED' },
        orderBy: [{ configVersion: 'desc' }],
        select: { gameId: true, configVersion: true, acknowledgedAt: true, platform: true },
      }),
      this.prisma.adMobDailyMetric.groupBy({
        by: ['adMobAdUnitId', 'currencyCode'],
        where: {
          reportType: 'NETWORK',
          adMobAdUnitId: { not: null },
          reportDate: { gte: start30Date, lte: todayDate },
        },
        _sum: {
          estimatedEarningsMicros: true,
          impressions: true,
          adRequests: true,
          matchedRequests: true,
          clicks: true,
        },
      }),
      this.prisma.adMobAccount.findMany({
        select: { writeAccessStatus: true },
        take: 1,
      }),
    ]);

    const unitMetricsMap = new Map<
      string,
      {
        impressions: bigint;
        adRequests: bigint;
        matchedRequests: bigint;
        clicks: bigint;
        estimatedEarningsMicros: bigint;
        currencyCode: string;
      }
    >();
    for (const m of metrics30Raw) {
      if (!m.adMobAdUnitId) continue;
      const existing = unitMetricsMap.get(m.adMobAdUnitId);
      const imp = m._sum.impressions ?? 0n;
      const req = m._sum.adRequests ?? 0n;
      const matched = m._sum.matchedRequests ?? 0n;
      const clk = m._sum.clicks ?? 0n;
      const earn = m._sum.estimatedEarningsMicros ?? 0n;
      if (!existing) {
        unitMetricsMap.set(m.adMobAdUnitId, {
          impressions: imp,
          adRequests: req,
          matchedRequests: matched,
          clicks: clk,
          estimatedEarningsMicros: earn,
          currencyCode: m.currencyCode,
        });
      } else {
        existing.impressions += imp;
        existing.adRequests += req;
        existing.matchedRequests += matched;
        existing.clicks += clk;
        if (existing.currencyCode === m.currencyCode) {
          existing.estimatedEarningsMicros += earn;
        }
      }
    }

    const latestConfigByGame = new Map<string, (typeof allConfigs)[number]>();
    const latestPublishedByGame = new Map<string, (typeof allConfigs)[number]>();
    for (const cfg of allConfigs) {
      if (!latestConfigByGame.has(cfg.gameId)) {
        latestConfigByGame.set(cfg.gameId, cfg);
      }
      if (cfg.status === 'PUBLISHED' && !latestPublishedByGame.has(cfg.gameId)) {
        latestPublishedByGame.set(cfg.gameId, cfg);
      }
    }

    const latestAckByGame = new Map<string, (typeof appliedAcks)[number]>();
    for (const ack of appliedAcks) {
      if (!latestAckByGame.has(ack.gameId)) {
        latestAckByGame.set(ack.gameId, ack);
      }
    }

    const serializedItems = units.map((u) => {
      const mappedGame =
        u.placementMappings[0]?.placement.game ?? u.adMobApp.game ?? null;
      const latestCfg = mappedGame ? latestConfigByGame.get(mappedGame.id) ?? null : null;
      const latestPub = mappedGame ? latestPublishedByGame.get(mappedGame.id) ?? null : null;
      const latestAck = mappedGame ? latestAckByGame.get(mappedGame.id) ?? null : null;
      const isMapped = u.placementMappings.length > 0;
      const runtimeVerified = Boolean(
        latestPub && latestAck && latestAck.configVersion >= latestPub.versionNumber,
      );
      const m30 = unitMetricsMap.get(u.id);
      const impressions30d = m30?.impressions ?? 0n;

      return {
        ...u,
        createdByEmail: u.createdByUser?.email ?? null,
        mappingStatus: isMapped ? ('MAPPED' as const) : ('NOT_MAPPED' as const),
        isMappedToGame: Boolean(u.adMobApp.game || isMapped),
        isZeroImpressions30d: impressions30d === 0n,
        metrics30d: {
          hasData: Boolean(m30),
          impressions: impressions30d.toString(),
          adRequests: (m30?.adRequests ?? 0n).toString(),
          matchedRequests: (m30?.matchedRequests ?? 0n).toString(),
          clicks: (m30?.clicks ?? 0n).toString(),
          estimatedEarnings: m30 ? formatMicrosToDecimal(m30.estimatedEarningsMicros) : null,
          currencyCode: m30?.currencyCode ?? u.adMobAccount.currencyCode,
        },
        configStatus: latestCfg?.status ?? 'NOT_CONFIGURED',
        latestGameConfig: latestCfg
          ? {
              id: latestCfg.id,
              versionNumber: latestCfg.versionNumber.toString(),
              status: latestCfg.status,
              publishedAt: latestCfg.publishedAt?.toISOString() ?? null,
              createdAt: latestCfg.createdAt.toISOString(),
              payloadJson: latestCfg.payloadJson,
            }
          : null,
        latestPublishedConfigId: latestPub?.id ?? null,
        runtimeVerification: runtimeVerified ? ('VERIFIED' as const) : ('NOT_VERIFIED' as const),
        lastAckVersion: latestAck?.configVersion.toString() ?? null,
        lastAckAt: latestAck?.acknowledgedAt.toISOString() ?? null,
        lastSyncedAt: u.lastSyncedAt?.toISOString() ?? null,
        createdAt: u.createdAt.toISOString(),
        updatedAt: u.updatedAt.toISOString(),
        googleCapabilities: {
          canRenameRemotely: false,
          canEditRemotely: false,
          canDeleteRemotely: false,
          reason:
            'Google AdMob API exposes accounts.adUnits.list and accounts.adUnits.create only; edit/rename/delete are not available via Google API.',
        },
      };
    });

    const summary = {
      totalUnits: serializedItems.length,
      unmappedUnits: serializedItems.filter((i) => i.mappingStatus === 'NOT_MAPPED').length,
      unlinkedGameUnits: serializedItems.filter((i) => !i.isMappedToGame).length,
      zeroImpressionUnits: serializedItems.filter((i) => i.isZeroImpressions30d).length,
      activeDeliveryUnits: serializedItems.filter((i) => !i.isZeroImpressions30d).length,
      writeAccessStatus: accounts[0]?.writeAccessStatus ?? 'UNKNOWN',
    };

    const filteredByStatus = serializedItems.filter((item) => {
      switch (filters?.statusFilter) {
        case 'UNMAPPED':
          return item.mappingStatus === 'NOT_MAPPED';
        case 'MAPPED':
          return item.mappingStatus === 'MAPPED';
        case 'ZERO_IMPRESSIONS':
          return item.isZeroImpressions30d;
        case 'ACTIVE_DELIVERY':
          return !item.isZeroImpressions30d;
        case 'UNUSED':
          return item.mappingStatus === 'NOT_MAPPED' || item.isZeroImpressions30d;
        case 'ALL':
        default:
          return true;
      }
    });

    return {
      summary,
      items: filteredByStatus,
    };
  }

  async getAdUnitById(adUnitId: string) {
    const { items } = await this.listAdUnits();
    return items.find((u) => u.id === adUnitId) ?? null;
  }

  private async stageDraftConfigTx(
    tx: Prisma.TransactionClient,
    params: { gameId: string; actorUserId: string; notes: string },
  ) {
    const [globalPolicy, game] = await Promise.all([
      tx.globalAdPolicy.findUnique({ where: { singletonKey: 'GLOBAL' } }),
      tx.game.findUnique({
        where: { id: params.gameId },
        include: {
          adPolicy: true,
          adPlacements: {
            orderBy: { placementKey: 'asc' },
            include: {
              mappings: {
                where: { active: true },
                include: {
                  adMobAdUnit: {
                    include: { adMobApp: { select: { platform: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    if (!game) return null;

    const effective = resolveEffectiveAdPolicy(
      {
        adsEnabled: globalPolicy?.adsEnabled ?? true,
        killSwitchActive: globalPolicy?.killSwitchActive ?? false,
        enabledFormats: (globalPolicy?.enabledFormats ?? ['BANNER', 'INTERSTITIAL', 'REWARDED']) as CreatableAdFormat[],
        killedFormats: (globalPolicy?.killedFormats ?? []) as CreatableAdFormat[],
        maxAdsPerSession: globalPolicy?.maxAdsPerSession ?? 6,
        minCooldownSeconds: globalPolicy?.minCooldownSeconds ?? 60,
        minGameplayIntervalRounds: globalPolicy?.minGameplayIntervalRounds ?? 2,
        blockedCountries: globalPolicy?.blockedCountries ?? [],
        requireUmpConsent: globalPolicy?.requireUmpConsent ?? true,
        childDirectedDefault: globalPolicy?.childDirectedDefault ?? false,
        excludePremiumUsers: globalPolicy?.excludePremiumUsers ?? true,
      },
      {
        adsEnabled: game.adPolicy?.adsEnabled ?? false,
        killSwitchActive: game.adPolicy?.killSwitchActive ?? false,
        intensityPreset: (game.adPolicy?.intensityPreset ?? 'MEDIUM') as AdIntensityPreset,
        enabledFormats: (game.adPolicy?.enabledFormats ?? ['BANNER', 'INTERSTITIAL', 'REWARDED']) as CreatableAdFormat[],
        killedFormats: (game.adPolicy?.killedFormats ?? []) as CreatableAdFormat[],
        interstitialIntervalRounds: game.adPolicy?.interstitialIntervalRounds ?? 3,
        cooldownSeconds: game.adPolicy?.cooldownSeconds ?? 120,
        sessionCap: game.adPolicy?.sessionCap ?? 5,
        blockedCountries: game.adPolicy?.blockedCountries ?? [],
        allowedCountries: game.adPolicy?.allowedCountries ?? [],
        excludePremiumUsers: game.adPolicy?.excludePremiumUsers ?? true,
        requireConsent: game.adPolicy?.requireConsent ?? true,
        customRules: game.adPolicy?.customRules,
      },
    );

    const placementsMap = buildPlacementPayloadMap(game.adPlacements, effective);

    const draftPayload = {
      schemaVersion: 1,
      gameKey: game.gameKey,
      gameId: game.id,
      adsEnabled: effective.adsEnabled,
      killSwitchActive:
        Boolean(globalPolicy?.killSwitchActive) || Boolean(game.adPolicy?.killSwitchActive),
      policy: {
        intensityPreset: game.adPolicy?.intensityPreset ?? 'MEDIUM',
        enabledFormats: effective.enabledFormats,
        killedFormats: effective.killedFormats,
        interstitialIntervalRounds: effective.interstitialIntervalRounds,
        cooldownSeconds: effective.cooldownSeconds,
        sessionCap: effective.sessionCap,
        blockedCountries: effective.blockedCountries,
        allowedCountries: effective.allowedCountries,
        excludePremiumUsers: effective.excludePremiumUsers,
        requireConsent: effective.requireConsent,
        childDirectedDefault: effective.childDirectedDefault,
        gameplayBannerLocked: true,
        rewardedRules: effective.customRules,
      },
      placements: placementsMap,
      ...(game.adPolicy?.liveOpsConfig ? { liveOps: game.adPolicy.liveOpsConfig } : {}),
    };

    const latestVersion = await tx.remoteConfigVersion.findFirst({
      where: { gameId: game.id },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersionNumber = (latestVersion?.versionNumber ?? 0n) + 1n;
    const canonical = canonicalJsonStringify(draftPayload);

    return tx.remoteConfigVersion.create({
      data: {
        gameId: game.id,
        versionNumber: nextVersionNumber,
        status: 'DRAFT',
        payloadJson: JSON.parse(canonical) as Prisma.InputJsonValue,
        payloadSha256: sha256Hex(canonical),
        createdByUserId: params.actorUserId,
        notes: params.notes,
      },
    });
  }

  async createRealAdUnit(input: CreateAdMobAdUnitInput, actor: PublisherActor) {
    const idempotencyKey =
      input.idempotencyKey ||
      `adunit:${sha256Hex(`${input.adMobAccountId}:${input.adMobAppId}:${input.gameId}:${input.displayName}:${input.adFormat}:${input.placementKey}`)}`;

    const existingIdem = await this.prisma.idempotencyRecord.findUnique({
      where: { key: idempotencyKey },
    });
    if (existingIdem && existingIdem.expiresAt > new Date()) {
      return {
        ok: true as const,
        idempotentReplay: true,
        result: existingIdem.responseJson as Record<string, unknown>,
      };
    }

    const [account, app, game] = await Promise.all([
      this.prisma.adMobAccount.findUnique({ where: { id: input.adMobAccountId } }),
      this.prisma.adMobApp.findUnique({ where: { id: input.adMobAppId } }),
      this.prisma.game.findUnique({
        where: { id: input.gameId },
        include: { adPolicy: true },
      }),
    ]);

    if (!account) {
      return { ok: false as const, statusCode: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Connected AdMob account not found.' };
    }
    if (!app || app.adMobAccountId !== account.id) {
      return {
        ok: false as const,
        statusCode: 400,
        code: 'APP_ACCOUNT_MISMATCH',
        message: 'Selected AdMob application does not belong to the chosen AdMob account.',
      };
    }
    if (!game) {
      return { ok: false as const, statusCode: 404, code: 'GAME_NOT_FOUND', message: 'ESS game not found.' };
    }

    const existingPlacementForKey = await this.prisma.adPlacement.findUnique({
      where: { gameId_placementKey: { gameId: game.id, placementKey: input.placementKey } },
    });
    if (existingPlacementForKey && existingPlacementForKey.adFormat !== input.adFormat) {
      return {
        ok: false as const,
        statusCode: 409,
        code: 'FORMAT_MISMATCH',
        message: `Placement '${input.placementKey}' on ${game.displayName} is already registered as ${existingPlacementForKey.adFormat} and cannot map ${input.adFormat}.`,
      };
    }

    const duplicateName = await this.prisma.adMobAdUnit.findFirst({
      where: {
        adMobAppId: app.id,
        displayName: input.displayName,
        adFormat: input.adFormat,
      },
    });
    if (duplicateName) {
      return {
        ok: false as const,
        statusCode: 409,
        code: 'DUPLICATE_AD_UNIT_NAME',
        message: `An ${input.adFormat} unit named "${input.displayName}" already exists on ${app.displayName} (${duplicateName.googleAdUnitId}).`,
      };
    }

    const { accessToken, connection } = await this.oauthService.getValidAccessToken(
      account.connectionId,
    );

    if (
      !connection.grantedScopes.includes('https://www.googleapis.com/auth/admob.monetization')
    ) {
      return {
        ok: false as const,
        statusCode: 403,
        code: 'MISSING_MONETIZATION_SCOPE',
        message: 'Creation unavailable for this connected account: missing admob.monetization OAuth scope.',
        guidance:
          'Reconnect Google AdMob using the Monetization (Read + Write) authorization option. Read-only features remain available.',
      };
    }

    try {
      const googleUnit = await this.adMobClient.createAdUnit(accessToken, account.resourceName, {
        appId: app.googleAppId,
        displayName: input.displayName,
        adFormat: input.adFormat,
        adTypes: input.adTypes,
        ...(input.adFormat === 'REWARDED' && input.rewardItem && input.rewardAmount
          ? {
              rewardSettings: {
                unitAmount: String(input.rewardAmount),
                unitType: input.rewardItem,
              },
            }
          : {}),
      });

      const createdResult = await this.prisma.$transaction(async (tx) => {
        await tx.adMobAccount.update({
          where: { id: account.id },
          data: { writeAccessStatus: 'AUTHORIZED' },
        });

        if (!app.gameId) {
          await tx.adMobApp.update({
            where: { id: app.id },
            data: { gameId: game.id },
          });
        }

        const rewardAmountParsed = googleUnit.rewardSettings?.unitAmount
          ? Number.parseInt(googleUnit.rewardSettings.unitAmount, 10)
          : input.rewardAmount ?? null;

        const adUnit = await tx.adMobAdUnit.create({
          data: {
            adMobAccountId: account.id,
            adMobAppId: app.id,
            googleAdUnitId: googleUnit.adUnitId,
            resourceName: googleUnit.name,
            displayName: googleUnit.displayName,
            adFormat: input.adFormat,
            adTypes: googleUnit.adTypes ?? input.adTypes,
            rewardItem: googleUnit.rewardSettings?.unitType ?? input.rewardItem ?? null,
            rewardAmount: rewardAmountParsed,
            description: input.description ?? null,
            googleCreationStatus: 'SUCCESS',
            createdByUserId: actor.userId,
            lastSyncedAt: new Date(),
          },
        });

        const gameplayLocked = isGameplayBannerPlacement(input.placementKey, input.adFormat);

        const placement = await tx.adPlacement.upsert({
          where: { gameId_placementKey: { gameId: game.id, placementKey: input.placementKey } },
          update: {
            displayName: input.displayName,
            description: input.description ?? null,
            enabled: gameplayLocked ? false : true,
          },
          create: {
            gameId: game.id,
            placementKey: input.placementKey,
            displayName: input.displayName,
            adFormat: input.adFormat,
            description: input.description ?? null,
            enabled: gameplayLocked ? false : true,
          },
        });

        // Demote previous primary mapping only for the same platform (ANDROID vs IOS), preserving cross-platform units
        await tx.adPlacementMapping.updateMany({
          where: {
            placementId: placement.id,
            adMobAdUnit: { adMobApp: { platform: app.platform } },
          },
          data: { isPrimary: false },
        });

        await tx.adPlacementMapping.upsert({
          where: {
            placementId_adMobAdUnitId: { placementId: placement.id, adMobAdUnitId: adUnit.id },
          },
          update: { isPrimary: true, active: true },
          create: {
            placementId: placement.id,
            adMobAdUnitId: adUnit.id,
            isPrimary: true,
            active: true,
          },
        });

        await tx.publisherGameProfile.updateMany({
          where: { gameId: game.id },
          data: {
            adMobReady: true,
            integrationHealth: 'HEALTHY',
            lastSyncedAt: new Date(),
          },
        });

        const configDraft = await this.stageDraftConfigTx(tx, {
          gameId: game.id,
          actorUserId: actor.userId,
          notes: `Auto-generated draft after creating AdMob unit ${googleUnit.adUnitId} (${app.platform} · ${input.placementKey}).`,
        });

        if (!configDraft) {
          throw new Error('Failed to stage remote config draft');
        }

        await recordAuditEvent(tx, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ADMOB_AD_UNIT_CREATED',
          resourceType: 'AdMobAdUnit',
          resourceId: adUnit.id,
          gameId: game.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          status: 'SUCCESS',
          newState: {
            resourceName: adUnit.resourceName,
            adUnitId: adUnit.googleAdUnitId,
            appId: app.googleAppId,
            format: adUnit.adFormat,
            placementKey: placement.placementKey,
            configDraftVersion: configDraft.versionNumber.toString(),
          },
        });

        const responsePayload = {
          adUnit: {
            id: adUnit.id,
            resourceName: adUnit.resourceName,
            googleAdUnitId: adUnit.googleAdUnitId,
            googleAppId: app.googleAppId,
            platform: app.platform,
            displayName: adUnit.displayName,
            adFormat: adUnit.adFormat,
            adTypes: adUnit.adTypes,
            rewardItem: adUnit.rewardItem,
            rewardAmount: adUnit.rewardAmount,
            googleCreationStatus: adUnit.googleCreationStatus,
            createdByEmail: actor.email,
            createdAt: adUnit.createdAt.toISOString(),
          },
          placement: {
            id: placement.id,
            placementKey: placement.placementKey,
            gameId: game.id,
            gameKey: game.gameKey,
            gameDisplayName: game.displayName,
          },
          configDraft: {
            id: configDraft.id,
            versionNumber: configDraft.versionNumber.toString(),
            status: configDraft.status,
            payloadJson: configDraft.payloadJson,
          },
          idempotencyKey,
        };

        await tx.idempotencyRecord.create({
          data: {
            key: idempotencyKey,
            scope: 'ADMOB_CREATE_AD_UNIT',
            statusCode: 201,
            responseJson: responsePayload as unknown as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });

        return responsePayload;
      });

      return { ok: true as const, idempotentReplay: false, result: createdResult };
    } catch (err) {
      if (err instanceof AdMobApiError && err.statusCode === 403) {
        await this.prisma.adMobAccount.update({
          where: { id: account.id },
          data: { writeAccessStatus: 'LIMITED_403' },
        });
        await recordAuditEvent(this.prisma, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ADMOB_AD_UNIT_CREATE_DENIED_403',
          resourceType: 'AdMobAccount',
          resourceId: account.id,
          gameId: game.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          status: 'FAILED',
          metadata: { googleStatus: err.googleStatus, message: err.message },
        });
        return {
          ok: false as const,
          statusCode: 403,
          code: 'ADMOB_LIMITED_ACCESS_403',
          message: `Creation unavailable for this connected account (${err.googleStatus}): ${err.message}`,
          guidance: err.guidance,
        };
      }
      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ADMOB_AD_UNIT_CREATE_FAILED',
        resourceType: 'AdMobAccount',
        resourceId: account.id,
        gameId: game.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'FAILED',
        metadata: {
          googleStatus: err instanceof AdMobApiError ? err.googleStatus : 'UNKNOWN_ERROR',
          message: err instanceof Error ? err.message : 'Google API failure',
        },
      });
      throw err;
    }
  }

  async mapAdUnitToPlacement(
    adUnitId: string,
    input: MapAdUnitPlacementInput,
    actor: PublisherActor,
  ) {
    const [adUnit, game] = await Promise.all([
      this.prisma.adMobAdUnit.findUnique({
        where: { id: adUnitId },
        include: { adMobApp: { select: { id: true, platform: true, gameId: true } } },
      }),
      this.prisma.game.findUnique({ where: { id: input.gameId }, include: { adPolicy: true } }),
    ]);

    if (!adUnit || !game) {
      return null;
    }

    const existingPlacement = await this.prisma.adPlacement.findUnique({
      where: { gameId_placementKey: { gameId: game.id, placementKey: input.placementKey } },
    });
    if (existingPlacement && existingPlacement.adFormat !== adUnit.adFormat) {
      const mismatchErr = new Error(
        `Placement '${input.placementKey}' expects ${existingPlacement.adFormat} and cannot map ${adUnit.adFormat}.`,
      );
      mismatchErr.name = 'FORMAT_MISMATCH';
      throw mismatchErr;
    }

    const mapped = await this.prisma.$transaction(async (tx) => {
      const gameplayLocked = isGameplayBannerPlacement(input.placementKey, adUnit.adFormat);

      const placement = await tx.adPlacement.upsert({
        where: { gameId_placementKey: { gameId: game.id, placementKey: input.placementKey } },
        update: {
          displayName: input.placementDisplayName ?? existingPlacement?.displayName ?? adUnit.displayName,
          description: input.description ?? existingPlacement?.description ?? null,
          ...(input.cooldownSeconds !== undefined ? { cooldownSeconds: input.cooldownSeconds } : {}),
          ...(input.maxPerSession !== undefined ? { maxPerSession: input.maxPerSession } : {}),
          ...(gameplayLocked ? { enabled: false } : {}),
        },
        create: {
          gameId: game.id,
          placementKey: input.placementKey,
          displayName: input.placementDisplayName ?? adUnit.displayName,
          adFormat: adUnit.adFormat as AdFormat,
          description: input.description ?? null,
          cooldownSeconds: input.cooldownSeconds ?? null,
          maxPerSession: input.maxPerSession ?? null,
          enabled: gameplayLocked ? false : true,
        },
      });

      if (input.isPrimary) {
        await tx.adPlacementMapping.updateMany({
          where: {
            placementId: placement.id,
            adMobAdUnit: { adMobApp: { platform: adUnit.adMobApp.platform } },
          },
          data: { isPrimary: false },
        });
      }

      const mapping = await tx.adPlacementMapping.upsert({
        where: {
          placementId_adMobAdUnitId: { placementId: placement.id, adMobAdUnitId: adUnit.id },
        },
        update: { isPrimary: input.isPrimary, active: true },
        create: {
          placementId: placement.id,
          adMobAdUnitId: adUnit.id,
          isPrimary: input.isPrimary,
          active: true,
        },
      });

      await tx.publisherGameProfile.updateMany({
        where: { gameId: game.id },
        data: { adMobReady: true, integrationHealth: 'HEALTHY', lastSyncedAt: new Date() },
      });

      let configDraft: { id: string; versionNumber: string; status: string } | null = null;
      if (input.createConfigDraft) {
        const draft = await this.stageDraftConfigTx(tx, {
          gameId: game.id,
          actorUserId: actor.userId,
          notes: `Auto-generated draft after mapping ${adUnit.googleAdUnitId} (${adUnit.adMobApp.platform} · ${placement.placementKey}).`,
        });
        if (draft) {
          configDraft = {
            id: draft.id,
            versionNumber: draft.versionNumber.toString(),
            status: draft.status,
          };
        }
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ESS_PLACEMENT_MAPPED',
        resourceType: 'AdPlacementMapping',
        resourceId: mapping.id,
        gameId: game.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          placementKey: placement.placementKey,
          platform: adUnit.adMobApp.platform,
          googleAdUnitId: adUnit.googleAdUnitId,
          configDraftVersion: configDraft?.versionNumber ?? null,
        },
      });

      return { placement, mapping, configDraft };
    });

    return mapped;
  }

  async listMediationOverview() {
    const [accounts, groups] = await Promise.all([
      this.prisma.adMobAccount.findMany({
        select: {
          id: true,
          connectionId: true,
          publisherId: true,
          resourceName: true,
          writeAccessStatus: true,
          connection: { select: { grantedScopes: true, status: true } },
        },
      }),
      this.prisma.mediationGroup.findMany({
        orderBy: { displayName: 'asc' },
        include: {
          adMobAccount: { select: { publisherId: true } },
        },
      }),
    ]);

    const adSourcesByAccount: Array<{
      publisherId: string;
      sources: Array<{ name: string; adSourceId: string; title: string }>;
      error?: string;
    }> = [];

    for (const acc of accounts) {
      try {
        const { accessToken } = await this.oauthService.getValidAccessToken(acc.connectionId);
        const sources = await this.adMobClient.listAdSources(accessToken, acc.resourceName);
        adSourcesByAccount.push({ publisherId: acc.publisherId, sources });
      } catch (err) {
        adSourcesByAccount.push({
          publisherId: acc.publisherId,
          sources: [],
          error: err instanceof Error ? err.message : 'Unable to fetch ad sources',
        });
      }
    }

    const hasMonetizationScope = accounts.some((a) =>
      a.connection.grantedScopes.includes('https://www.googleapis.com/auth/admob.monetization'),
    );
    const hasVerifiedWriteAccess = accounts.some((a) => a.writeAccessStatus === 'AUTHORIZED');
    const adSourcesReady = adSourcesByAccount.some((a) => !a.error);

    return {
      mediationGroups: groups.map((g) => ({
        ...g,
        lastSyncedAt: g.lastSyncedAt?.toISOString() ?? null,
        createdAt: g.createdAt.toISOString(),
        updatedAt: g.updatedAt.toISOString(),
      })),
      adSourcesByAccount,
      capabilities: {
        listGroups: hasMonetizationScope
          ? 'AUTHORIZED_WITH_MONETIZATION_SCOPE'
          : 'REQUIRES_MONETIZATION_SCOPE',
        createAndPatchGroups: !hasMonetizationScope
          ? 'REQUIRES_MONETIZATION_SCOPE'
          : hasVerifiedWriteAccess
            ? 'SUPPORTED'
            : 'LIMITED_ACCESS_403_HANDLED',
        listAdSources: adSourcesReady ? 'SUPPORTED' : 'REQUIRES_CONNECTION',
        createAdUnitMappings: !hasMonetizationScope
          ? 'REQUIRES_MONETIZATION_SCOPE'
          : hasVerifiedWriteAccess
            ? 'SUPPORTED'
            : 'LIMITED_ACCESS_403_HANDLED',
      },
    };
  }

  async createMediationGroup(input: CreateMediationGroupInput, actor: PublisherActor) {
    const account = await this.prisma.adMobAccount.findUnique({
      where: { id: input.adMobAccountId },
    });
    if (!account) {
      return { ok: false as const, statusCode: 404, code: 'ACCOUNT_NOT_FOUND', message: 'AdMob account not found.' };
    }
    const { accessToken, connection } = await this.oauthService.getValidAccessToken(
      account.connectionId,
    );
    if (!connection.grantedScopes.includes('https://www.googleapis.com/auth/admob.monetization')) {
      return {
        ok: false as const,
        statusCode: 403,
        code: 'MISSING_MONETIZATION_SCOPE',
        message: 'Mediation group creation requires admob.monetization OAuth scope.',
        guidance: 'Reauthorize with Monetization permissions enabled.',
      };
    }

    try {
      const created = await this.adMobClient.createMediationGroup(
        accessToken,
        account.resourceName,
        {
          displayName: input.displayName,
          state: input.state,
          targeting: {
            platform: input.platform,
            format: input.format,
            adUnitIds: input.adUnitIds,
            ...(input.targetedRegionCodes ? { targetedRegionCodes: input.targetedRegionCodes } : {}),
            ...(input.excludedRegionCodes ? { excludedRegionCodes: input.excludedRegionCodes } : {}),
          },
        },
      );

      const googleGroupId =
        created.mediationGroupId ?? created.name.split('/').pop() ?? randomTokenHex(8);

      const stored = await this.prisma.mediationGroup.create({
        data: {
          adMobAccountId: account.id,
          googleGroupId,
          resourceName: created.name,
          displayName: created.displayName ?? input.displayName,
          platform: input.platform,
          format: input.format,
          state: created.state ?? input.state,
          rawConfig: created as unknown as Prisma.InputJsonValue,
          lastSyncedAt: new Date(),
        },
      });

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ADMOB_MEDIATION_GROUP_CREATED',
        resourceType: 'MediationGroup',
        resourceId: stored.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
      });

      return { ok: true as const, group: stored };
    } catch (err) {
      if (err instanceof AdMobApiError && err.statusCode === 403) {
        return {
          ok: false as const,
          statusCode: 403,
          code: 'ADMOB_LIMITED_ACCESS_403',
          message: `Mediation creation unavailable (${err.googleStatus}): ${err.message}`,
          guidance: err.guidance,
        };
      }
      throw err;
    }
  }

  async createAdUnitMapping(input: CreateAdUnitMappingInput, actor: PublisherActor) {
    const unit = await this.prisma.adMobAdUnit.findUnique({
      where: { id: input.adMobAdUnitId },
      include: { adMobAccount: true },
    });
    if (!unit) {
      return { ok: false as const, statusCode: 404, code: 'AD_UNIT_NOT_FOUND', message: 'Ad unit not found.' };
    }
    const { accessToken, connection } = await this.oauthService.getValidAccessToken(
      unit.adMobAccount.connectionId,
    );
    if (!connection.grantedScopes.includes('https://www.googleapis.com/auth/admob.monetization')) {
      return {
        ok: false as const,
        statusCode: 403,
        code: 'MISSING_MONETIZATION_SCOPE',
        message: 'Creating AdMob ad unit mappings requires admob.monetization OAuth scope.',
        guidance: 'Reauthorize with Monetization permissions enabled.',
      };
    }

    try {
      const mapping = await this.adMobClient.createAdUnitMapping(
        accessToken,
        unit.resourceName,
        {
          displayName: input.displayName,
          adapterId: input.adapterId,
          adUnitConfigurations: input.adUnitConfigurations,
        },
      );

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ADMOB_AD_UNIT_MAPPING_CREATED',
        resourceType: 'AdMobAdUnit',
        resourceId: unit.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: mapping,
      });

      return { ok: true as const, mapping };
    } catch (err) {
      if (err instanceof AdMobApiError && err.statusCode === 403) {
        return {
          ok: false as const,
          statusCode: 403,
          code: 'ADMOB_LIMITED_ACCESS_403',
          message: `Ad unit mapping unavailable (${err.googleStatus}): ${err.message}`,
          guidance: err.guidance,
        };
      }
      throw err;
    }
  }
}
