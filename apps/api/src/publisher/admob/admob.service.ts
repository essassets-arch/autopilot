import type {
  CreateAdMobAdUnitInput,
  CreateAdMobAppInput,
  CreateAdUnitMappingInput,
  CreateMediationGroupInput,
  MapAdUnitPlacementInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import {
  canonicalJsonStringify,
  randomTokenHex,
  sha256Hex,
} from '../../core/secrets/crypto.service.js';
import type { GoogleOAuthService } from '../google-auth/google-oauth.service.js';
import { AdMobApiClient, AdMobApiError } from './admob-api.client.js';

export interface PublisherActor {
  userId: string;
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

  async syncConnection(connectionId: string, actor: PublisherActor) {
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
        const storedAcc = await this.prisma.adMobAccount.upsert({
          where: { publisherId: acc.publisherId },
          update: {
            connectionId: connection.id,
            resourceName: acc.name,
            currencyCode: acc.currencyCode,
            reportingTimeZone: acc.reportingTimeZone,
            accountStatus: 'ACTIVE',
            lastSyncedAt: new Date(),
          },
          create: {
            connectionId: connection.id,
            publisherId: acc.publisherId,
            resourceName: acc.name,
            currencyCode: acc.currencyCode,
            reportingTimeZone: acc.reportingTimeZone,
            accountStatus: 'ACTIVE',
            writeAccessStatus: hasMonetizationScope ? 'UNKNOWN' : 'LIMITED_403',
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

  async listAdUnits(filters?: { gameId?: string; adMobAppId?: string; search?: string }) {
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

    const units = await this.prisma.adMobAdUnit.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      include: {
        adMobAccount: {
          select: {
            id: true,
            publisherId: true,
            currencyCode: true,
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
        placementMappings: {
          include: {
            placement: true,
          },
        },
      },
    });

    return {
      items: units.map((u) => ({
        ...u,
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
      })),
    };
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
            lastSyncedAt: new Date(),
          },
        });

        const placement = await tx.adPlacement.upsert({
          where: { gameId_placementKey: { gameId: game.id, placementKey: input.placementKey } },
          update: {
            adFormat: input.adFormat,
            displayName: input.displayName,
            description: input.description ?? null,
            enabled: true,
          },
          create: {
            gameId: game.id,
            placementKey: input.placementKey,
            displayName: input.displayName,
            adFormat: input.adFormat,
            description: input.description ?? null,
            enabled: true,
          },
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

        // Create remote configuration draft reflecting updated placements
        const latestVersion = await tx.remoteConfigVersion.findFirst({
          where: { gameId: game.id },
          orderBy: { versionNumber: 'desc' },
        });
        const nextVersionNumber = (latestVersion?.versionNumber ?? 0n) + 1n;

        const allPlacements = await tx.adPlacement.findMany({
          where: { gameId: game.id },
          include: {
            mappings: {
              where: { active: true },
              include: { adMobAdUnit: true },
            },
          },
        });

        const placementMap: Record<string, unknown> = {};
        for (const p of allPlacements) {
          const primary = p.mappings.find((m) => m.isPrimary) ?? p.mappings[0];
          placementMap[p.placementKey] = {
            format: p.adFormat,
            enabled: p.enabled,
            adUnitId: primary?.adMobAdUnit.googleAdUnitId ?? null,
            rewardItem: primary?.adMobAdUnit.rewardItem ?? null,
            rewardAmount: primary?.adMobAdUnit.rewardAmount ?? null,
          };
        }

        const draftPayload = {
          schemaVersion: 1,
          gameKey: game.gameKey,
          gameId: game.id,
          adsEnabled: game.adPolicy?.adsEnabled ?? false,
          killSwitchActive: game.adPolicy?.killSwitchActive ?? false,
          policy: {
            intensityPreset: game.adPolicy?.intensityPreset ?? 'MEDIUM',
            enabledFormats: game.adPolicy?.enabledFormats ?? ['BANNER', 'INTERSTITIAL', 'REWARDED'],
            interstitialIntervalRounds: game.adPolicy?.interstitialIntervalRounds ?? 3,
            cooldownSeconds: game.adPolicy?.cooldownSeconds ?? 120,
            sessionCap: game.adPolicy?.sessionCap ?? 5,
            excludePremiumUsers: game.adPolicy?.excludePremiumUsers ?? true,
            requireConsent: game.adPolicy?.requireConsent ?? true,
          },
          placements: placementMap,
        };

        const configDraft = await tx.remoteConfigVersion.create({
          data: {
            gameId: game.id,
            versionNumber: nextVersionNumber,
            status: 'DRAFT',
            payloadJson: draftPayload as Prisma.InputJsonValue,
            payloadSha256: sha256Hex(canonicalJsonStringify(draftPayload)),
            createdByUserId: actor.userId,
            notes: `Auto-generated draft after creating AdMob unit ${googleUnit.adUnitId} (${input.placementKey}).`,
          },
        });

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
            displayName: adUnit.displayName,
            adFormat: adUnit.adFormat,
            adTypes: adUnit.adTypes,
            rewardItem: adUnit.rewardItem,
            rewardAmount: adUnit.rewardAmount,
          },
          placement: {
            id: placement.id,
            placementKey: placement.placementKey,
            gameId: game.id,
            gameKey: game.gameKey,
          },
          configDraft: {
            id: configDraft.id,
            versionNumber: configDraft.versionNumber.toString(),
            status: configDraft.status,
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
      throw err;
    }
  }

  async mapAdUnitToPlacement(
    adUnitId: string,
    input: MapAdUnitPlacementInput,
    actor: PublisherActor,
  ) {
    const [adUnit, game] = await Promise.all([
      this.prisma.adMobAdUnit.findUnique({ where: { id: adUnitId } }),
      this.prisma.game.findUnique({ where: { id: input.gameId }, include: { adPolicy: true } }),
    ]);

    if (!adUnit || !game) {
      return null;
    }

    const mapped = await this.prisma.$transaction(async (tx) => {
      const placement = await tx.adPlacement.upsert({
        where: { gameId_placementKey: { gameId: game.id, placementKey: input.placementKey } },
        update: {
          adFormat: adUnit.adFormat,
          displayName: input.placementDisplayName ?? adUnit.displayName,
          description: input.description ?? null,
        },
        create: {
          gameId: game.id,
          placementKey: input.placementKey,
          displayName: input.placementDisplayName ?? adUnit.displayName,
          adFormat: adUnit.adFormat,
          description: input.description ?? null,
          enabled: true,
        },
      });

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
          googleAdUnitId: adUnit.googleAdUnitId,
        },
      });

      return { placement, mapping };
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

    return {
      mediationGroups: groups.map((g) => ({
        ...g,
        lastSyncedAt: g.lastSyncedAt?.toISOString() ?? null,
        createdAt: g.createdAt.toISOString(),
        updatedAt: g.updatedAt.toISOString(),
      })),
      adSourcesByAccount,
      capabilities: {
        listGroups: 'AUTHORIZED_WITH_MONETIZATION_SCOPE',
        createAndPatchGroups: 'LIMITED_ACCESS_403_HANDLED',
        listAdSources: 'SUPPORTED',
        createAdUnitMappings: 'LIMITED_ACCESS_403_HANDLED',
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
