import {
  ESS_INTENSITY_DEFAULTS,
  normalizeGameCustomRules,
  normalizeLiveOpsConfig,
  resolveEffectiveAdPolicy,
  type AdIntensityPreset,
  type CreatableAdFormat,
  type ExecuteKillSwitchInput,
  type ListKillSwitchEventsQuery,
  type UpdateAdPlacementInput,
  type UpdateGameAdPolicyInput,
  type UpdateGameLiveOpsInput,
  type UpdateGlobalAdPolicyInput,
} from '@ess/shared';
import type { AdFormat, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { canonicalJsonStringify, sha256Hex } from '../../core/secrets/crypto.service.js';
import { buildPlacementPayloadMap } from '../shared/placement-payload.js';

export interface AdControlActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class AdControlsError extends Error {
  constructor(
    public readonly code:
      | 'NOT_FOUND'
      | 'GLOBAL_CEILING_VIOLATION'
      | 'VALIDATION_ERROR'
      | 'CONFLICT',
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AdControlsError';
  }
}

const ALL_FORMATS: AdFormat[] = [
  'BANNER',
  'INTERSTITIAL',
  'REWARDED',
  'REWARDED_INTERSTITIAL',
  'NATIVE',
  'APP_OPEN',
];

function dedupeFormats(list: readonly CreatableAdFormat[]): AdFormat[] {
  return Array.from(new Set(list)) as AdFormat[];
}

function dedupeCountries(list: readonly string[]): string[] {
  return Array.from(new Set(list.map((c) => c.trim().toUpperCase()).filter(Boolean))).sort();
}

export class AdControlsService {
  constructor(private readonly prisma: PrismaClient) {}

  private async ensureGlobalPolicy(db: PrismaClient | Prisma.TransactionClient) {
    return db.globalAdPolicy.upsert({
      where: { singletonKey: 'GLOBAL' },
      update: {},
      create: {
        singletonKey: 'GLOBAL',
        adsEnabled: true,
        killSwitchActive: false,
        enabledFormats: ALL_FORMATS,
        killedFormats: [],
        maxAdsPerSession: ESS_INTENSITY_DEFAULTS.HIGH.sessionCap,
        minCooldownSeconds: 60,
        minGameplayIntervalRounds: ESS_INTENSITY_DEFAULTS.HIGH.interstitialIntervalRounds,
        blockedCountries: [],
        requireUmpConsent: true,
        childDirectedDefault: false,
        excludePremiumUsers: true,
      },
      include: {
        killSwitchByUser: { select: { email: true } },
        updatedByUser: { select: { email: true } },
      },
    });
  }

  private assertWithinGlobalCeilings(
    globalPolicy: {
      enabledFormats: AdFormat[];
      killedFormats: AdFormat[];
      maxAdsPerSession: number;
      minCooldownSeconds: number;
      minGameplayIntervalRounds: number;
      blockedCountries: string[];
      requireUmpConsent: boolean;
      excludePremiumUsers: boolean;
    },
    input: UpdateGameAdPolicyInput,
  ): void {
    const violations: string[] = [];

    if (input.sessionCap > globalPolicy.maxAdsPerSession) {
      violations.push(
        `Session cap (${input.sessionCap}) exceeds global hard limit (${globalPolicy.maxAdsPerSession}).`,
      );
    }

    if (input.cooldownSeconds < globalPolicy.minCooldownSeconds) {
      violations.push(
        `Cooldown (${input.cooldownSeconds}s) cannot be less than global minimum (${globalPolicy.minCooldownSeconds}s).`,
      );
    }

    if (input.interstitialIntervalRounds < globalPolicy.minGameplayIntervalRounds) {
      violations.push(
        `Interstitial interval (${input.interstitialIntervalRounds} rounds) cannot be below global minimum (${globalPolicy.minGameplayIntervalRounds} rounds).`,
      );
    }

    const globalAllowedFormats = new Set(globalPolicy.enabledFormats);
    const globalKilledFormats = new Set(globalPolicy.killedFormats);
    for (const fmt of input.enabledFormats) {
      if (!globalAllowedFormats.has(fmt as AdFormat)) {
        violations.push(`Format ${fmt} is disabled in Global Ad Controls.`);
      } else if (globalKilledFormats.has(fmt as AdFormat)) {
        violations.push(`Format ${fmt} is currently stopped by a Global Format Kill Switch.`);
      }
    }

    const globalBlocked = new Set(globalPolicy.blockedCountries);
    const conflictingAllowed = input.allowedCountries.filter((c) => globalBlocked.has(c.toUpperCase()));
    if (conflictingAllowed.length > 0) {
      violations.push(
        `Country code(s) blocked globally cannot be allowlisted at game level: ${conflictingAllowed.join(', ')}.`,
      );
    }

    if (globalPolicy.requireUmpConsent && !input.requireConsent) {
      violations.push('Consent requirement cannot be disabled while Global UMP Consent is enforced.');
    }

    if (globalPolicy.excludePremiumUsers && !input.excludePremiumUsers) {
      violations.push(
        'Premium user ad exclusion cannot be disabled while enforced globally.',
      );
    }

    if (violations.length > 0) {
      throw new AdControlsError(
        'GLOBAL_CEILING_VIOLATION',
        400,
        violations[0] ?? 'Global advertising ceiling violation.',
        { violations },
      );
    }
  }

  private async stageDraftConfigForGame(
    tx: Prisma.TransactionClient,
    params: {
      gameId: string;
      globalPolicy: Awaited<ReturnType<AdControlsService['ensureGlobalPolicy']>>;
      actorUserId: string;
      notes: string;
    },
  ) {
    const game = await tx.game.findUnique({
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
    });
    if (!game || !game.adPolicy) {
      return null;
    }

    const effective = resolveEffectiveAdPolicy(
      {
        adsEnabled: params.globalPolicy.adsEnabled,
        killSwitchActive: params.globalPolicy.killSwitchActive,
        enabledFormats: params.globalPolicy.enabledFormats,
        killedFormats: params.globalPolicy.killedFormats,
        maxAdsPerSession: params.globalPolicy.maxAdsPerSession,
        minCooldownSeconds: params.globalPolicy.minCooldownSeconds,
        minGameplayIntervalRounds: params.globalPolicy.minGameplayIntervalRounds,
        blockedCountries: params.globalPolicy.blockedCountries,
        requireUmpConsent: params.globalPolicy.requireUmpConsent,
        childDirectedDefault: params.globalPolicy.childDirectedDefault,
        excludePremiumUsers: params.globalPolicy.excludePremiumUsers,
      },
      {
        adsEnabled: game.adPolicy.adsEnabled,
        killSwitchActive: game.adPolicy.killSwitchActive,
        intensityPreset: game.adPolicy.intensityPreset as AdIntensityPreset,
        enabledFormats: game.adPolicy.enabledFormats,
        killedFormats: game.adPolicy.killedFormats,
        interstitialIntervalRounds: game.adPolicy.interstitialIntervalRounds,
        cooldownSeconds: game.adPolicy.cooldownSeconds,
        sessionCap: game.adPolicy.sessionCap,
        blockedCountries: game.adPolicy.blockedCountries,
        allowedCountries: game.adPolicy.allowedCountries,
        excludePremiumUsers: game.adPolicy.excludePremiumUsers,
        requireConsent: game.adPolicy.requireConsent,
        customRules: game.adPolicy.customRules,
      },
    );

    const placementMap = buildPlacementPayloadMap(game.adPlacements, effective);

    const draftPayload = {
      schemaVersion: 1,
      gameKey: game.gameKey,
      gameId: game.id,
      adsEnabled: effective.adsEnabled,
      killSwitchActive:
        params.globalPolicy.killSwitchActive || game.adPolicy.killSwitchActive,
      policy: {
        intensityPreset: game.adPolicy.intensityPreset,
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
      placements: placementMap,
      liveOps: normalizeLiveOpsConfig(
        (game.adPolicy as { liveOpsConfig?: unknown }).liveOpsConfig,
      ),
    };

    const latestVersion = await tx.remoteConfigVersion.findFirst({
      where: { gameId: game.id },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersionNumber = (latestVersion?.versionNumber ?? 0n) + 1n;

    const canonicalPayload = canonicalJsonStringify(draftPayload);

    return tx.remoteConfigVersion.create({
      data: {
        gameId: game.id,
        versionNumber: nextVersionNumber,
        status: 'DRAFT',
        payloadJson: JSON.parse(canonicalPayload) as Prisma.InputJsonValue,
        payloadSha256: sha256Hex(canonicalPayload),
        createdByUserId: params.actorUserId,
        notes: params.notes,
      },
      select: { id: true, versionNumber: true, status: true, createdAt: true },
    });
  }

  private serializeGlobalPolicy(
    row: Awaited<ReturnType<AdControlsService['ensureGlobalPolicy']>>,
  ) {
    return {
      id: row.id,
      adsEnabled: row.adsEnabled,
      killSwitchActive: row.killSwitchActive,
      killSwitchReason: row.killSwitchReason,
      killSwitchByEmail: row.killSwitchByUser?.email ?? null,
      killSwitchAt: row.killSwitchAt?.toISOString() ?? null,
      enabledFormats: row.enabledFormats,
      killedFormats: row.killedFormats,
      maxAdsPerSession: row.maxAdsPerSession,
      minCooldownSeconds: row.minCooldownSeconds,
      minGameplayIntervalRounds: row.minGameplayIntervalRounds,
      blockedCountries: row.blockedCountries,
      requireUmpConsent: row.requireUmpConsent,
      childDirectedDefault: row.childDirectedDefault,
      excludePremiumUsers: row.excludePremiumUsers,
      updatedByEmail: row.updatedByUser?.email ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private buildGameControlEntry(
    globalPolicy: Awaited<ReturnType<AdControlsService['ensureGlobalPolicy']>>,
    game: {
      id: string;
      gameKey: string;
      displayName: string;
      iconUrl: string | null;
      platform: string;
      environment: string;
      status: string;
      lastHeartbeatAt: Date | null;
      lastConfigAckVersion: bigint | null;
      lastConfigAckAt: Date | null;
      adPolicy: {
        adsEnabled: boolean;
        killSwitchActive: boolean;
        killSwitchReason: string | null;
        killSwitchAt: Date | null;
        intensityPreset: string;
        enabledFormats: AdFormat[];
        killedFormats: AdFormat[];
        interstitialIntervalRounds: number;
        cooldownSeconds: number;
        sessionCap: number;
        blockedCountries: string[];
        allowedCountries: string[];
        excludePremiumUsers: boolean;
        requireConsent: boolean;
        customRules: Prisma.JsonValue | null;
        liveOpsConfig?: Prisma.JsonValue | null;
        updatedAt: Date;
      } | null;
      adPlacements: Array<{
        id: string;
        placementKey: string;
        displayName: string;
        adFormat: AdFormat;
        enabled: boolean;
        cooldownSeconds: number | null;
        maxPerSession: number | null;
        description: string | null;
        mappings: Array<{
          isPrimary: boolean;
          active: boolean;
          adMobAdUnit: {
            id: string;
            googleAdUnitId: string;
            displayName: string;
          };
        }>;
      }>;
      remoteConfigVersions: Array<{
        id: string;
        versionNumber: bigint;
        status: string;
        notes: string | null;
        createdAt: Date;
      }>;
    },
  ) {
    const policy = game.adPolicy ?? {
      adsEnabled: false,
      killSwitchActive: false,
      killSwitchReason: null,
      killSwitchAt: null,
      intensityPreset: 'MEDIUM',
      enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'] as AdFormat[],
      killedFormats: [] as AdFormat[],
      interstitialIntervalRounds: 3,
      cooldownSeconds: 120,
      sessionCap: 5,
      blockedCountries: [],
      allowedCountries: [],
      excludePremiumUsers: true,
      requireConsent: true,
      customRules: null,
      liveOpsConfig: null,
      updatedAt: new Date(),
    };

    const effectivePolicy = resolveEffectiveAdPolicy(
      {
        adsEnabled: globalPolicy.adsEnabled,
        killSwitchActive: globalPolicy.killSwitchActive,
        enabledFormats: globalPolicy.enabledFormats,
        killedFormats: globalPolicy.killedFormats,
        maxAdsPerSession: globalPolicy.maxAdsPerSession,
        minCooldownSeconds: globalPolicy.minCooldownSeconds,
        minGameplayIntervalRounds: globalPolicy.minGameplayIntervalRounds,
        blockedCountries: globalPolicy.blockedCountries,
        requireUmpConsent: globalPolicy.requireUmpConsent,
        childDirectedDefault: globalPolicy.childDirectedDefault,
        excludePremiumUsers: globalPolicy.excludePremiumUsers,
      },
      {
        adsEnabled: policy.adsEnabled,
        killSwitchActive: policy.killSwitchActive,
        intensityPreset: policy.intensityPreset as AdIntensityPreset,
        enabledFormats: policy.enabledFormats,
        killedFormats: policy.killedFormats,
        interstitialIntervalRounds: policy.interstitialIntervalRounds,
        cooldownSeconds: policy.cooldownSeconds,
        sessionCap: policy.sessionCap,
        blockedCountries: policy.blockedCountries,
        allowedCountries: policy.allowedCountries,
        excludePremiumUsers: policy.excludePremiumUsers,
        requireConsent: policy.requireConsent,
        customRules: policy.customRules,
      },
    );

    const latestConfig = game.remoteConfigVersions[0] ?? null;

    return {
      gameId: game.id,
      gameKey: game.gameKey,
      displayName: game.displayName,
      iconUrl: game.iconUrl,
      platform: game.platform,
      environment: game.environment,
      status: game.status,
      lastHeartbeatAt: game.lastHeartbeatAt?.toISOString() ?? null,
      lastConfigAckVersion: game.lastConfigAckVersion?.toString() ?? null,
      lastConfigAckAt: game.lastConfigAckAt?.toISOString() ?? null,
      latestConfig: latestConfig
        ? {
            id: latestConfig.id,
            versionNumber: latestConfig.versionNumber.toString(),
            status: latestConfig.status,
            notes: latestConfig.notes,
            createdAt: latestConfig.createdAt.toISOString(),
          }
        : null,
      adPolicy: {
        adsEnabled: policy.adsEnabled,
        killSwitchActive: policy.killSwitchActive,
        killSwitchReason: policy.killSwitchReason,
        killSwitchAt: policy.killSwitchAt?.toISOString() ?? null,
        intensityPreset: policy.intensityPreset,
        enabledFormats: policy.enabledFormats,
        killedFormats: policy.killedFormats,
        interstitialIntervalRounds: policy.interstitialIntervalRounds,
        cooldownSeconds: policy.cooldownSeconds,
        sessionCap: policy.sessionCap,
        blockedCountries: policy.blockedCountries,
        allowedCountries: policy.allowedCountries,
        excludePremiumUsers: policy.excludePremiumUsers,
        requireConsent: policy.requireConsent,
        customRules: normalizeGameCustomRules(policy.customRules),
        liveOpsConfig: normalizeLiveOpsConfig(policy.liveOpsConfig),
        updatedAt: policy.updatedAt.toISOString(),
      },
      effectivePolicy,
      placements: game.adPlacements.map((p) => ({
        id: p.id,
        placementKey: p.placementKey,
        displayName: p.displayName,
        adFormat: p.adFormat,
        enabled: p.enabled,
        cooldownSeconds: p.cooldownSeconds,
        maxPerSession: p.maxPerSession,
        description: p.description,
        mappedUnits: p.mappings
          .filter((m) => m.active)
          .map((m) => ({
            id: m.adMobAdUnit.id,
            googleAdUnitId: m.adMobAdUnit.googleAdUnitId,
            displayName: m.adMobAdUnit.displayName,
            isPrimary: m.isPrimary,
          })),
      })),
    };
  }

  async getOverview() {
    const globalPolicy = await this.ensureGlobalPolicy(this.prisma);

    const games = await this.prisma.game.findMany({
      orderBy: [{ status: 'asc' }, { displayName: 'asc' }],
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
        remoteConfigVersions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { id: true, versionNumber: true, status: true, notes: true, createdAt: true },
        },
      },
    });

    const killEvents = await this.listKillSwitchEvents({ page: 1, pageSize: 15 });

    return {
      globalPolicy: this.serializeGlobalPolicy(globalPolicy),
      intensityPresets: ESS_INTENSITY_DEFAULTS,
      games: games.map((g) => this.buildGameControlEntry(globalPolicy, g)),
      recentKillSwitchEvents: killEvents.items,
      offlineNotice:
        'Kill switches update Platform Core policy and stage a new Remote Configuration draft immediately. Live Unity builds receive changes once published in Remote Configuration; offline devices enforce the command when they next reconnect.',
    };
  }

  async getGameControl(gameId: string) {
    const globalPolicy = await this.ensureGlobalPolicy(this.prisma);
    const game = await this.prisma.game.findUnique({
      where: { id: gameId },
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
        remoteConfigVersions: {
          orderBy: { versionNumber: 'desc' },
          take: 5,
          select: { id: true, versionNumber: true, status: true, notes: true, createdAt: true },
        },
      },
    });

    if (!game) {
      throw new AdControlsError('NOT_FOUND', 404, 'Game not found.');
    }

    const recentEvents = await this.listKillSwitchEvents({
      gameId,
      page: 1,
      pageSize: 10,
    });

    return {
      globalPolicy: this.serializeGlobalPolicy(globalPolicy),
      game: this.buildGameControlEntry(globalPolicy, game),
      recentConfigs: game.remoteConfigVersions.map((c) => ({
        id: c.id,
        versionNumber: c.versionNumber.toString(),
        status: c.status,
        notes: c.notes,
        createdAt: c.createdAt.toISOString(),
      })),
      recentKillSwitchEvents: recentEvents.items,
    };
  }

  async updateGlobalPolicy(input: UpdateGlobalAdPolicyInput, actor: AdControlActor) {
    const normalizedFormats = dedupeFormats(input.enabledFormats);
    const normalizedCountries = dedupeCountries(input.blockedCountries);

    const result = await this.prisma.$transaction(async (tx) => {
      const previous = await this.ensureGlobalPolicy(tx);

      const updated = await tx.globalAdPolicy.update({
        where: { singletonKey: 'GLOBAL' },
        data: {
          adsEnabled: input.adsEnabled,
          enabledFormats: normalizedFormats,
          maxAdsPerSession: input.maxAdsPerSession,
          minCooldownSeconds: input.minCooldownSeconds,
          minGameplayIntervalRounds: input.minGameplayIntervalRounds,
          blockedCountries: normalizedCountries,
          requireUmpConsent: input.requireUmpConsent,
          childDirectedDefault: input.childDirectedDefault,
          excludePremiumUsers: input.excludePremiumUsers,
          updatedByUserId: actor.userId,
        },
        include: {
          killSwitchByUser: { select: { email: true } },
          updatedByUser: { select: { email: true } },
        },
      });

      const activeGames = await tx.game.findMany({
        where: { status: { not: 'ARCHIVED' } },
        select: { id: true },
      });

      const draftedGameIds: string[] = [];
      for (const g of activeGames) {
        const draft = await this.stageDraftConfigForGame(tx, {
          gameId: g.id,
          globalPolicy: updated,
          actorUserId: actor.userId,
          notes: 'Auto-staged draft after Global Ad Controls update.',
        });
        if (draft) {
          draftedGameIds.push(g.id);
        }
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'GLOBAL_AD_POLICY_UPDATED',
        resourceType: 'GlobalAdPolicy',
        resourceId: updated.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: {
          adsEnabled: previous.adsEnabled,
          enabledFormats: previous.enabledFormats,
          maxAdsPerSession: previous.maxAdsPerSession,
          minCooldownSeconds: previous.minCooldownSeconds,
          minGameplayIntervalRounds: previous.minGameplayIntervalRounds,
          blockedCountries: previous.blockedCountries,
          requireUmpConsent: previous.requireUmpConsent,
          childDirectedDefault: previous.childDirectedDefault,
          excludePremiumUsers: previous.excludePremiumUsers,
        },
        newState: {
          adsEnabled: updated.adsEnabled,
          enabledFormats: updated.enabledFormats,
          maxAdsPerSession: updated.maxAdsPerSession,
          minCooldownSeconds: updated.minCooldownSeconds,
          minGameplayIntervalRounds: updated.minGameplayIntervalRounds,
          blockedCountries: updated.blockedCountries,
          requireUmpConsent: updated.requireUmpConsent,
          childDirectedDefault: updated.childDirectedDefault,
          excludePremiumUsers: updated.excludePremiumUsers,
        },
        metadata: { draftedGamesCount: draftedGameIds.length },
      });

      return {
        globalPolicy: this.serializeGlobalPolicy(updated),
        draftedGamesCount: draftedGameIds.length,
      };
    });

    return result;
  }

  async updateGamePolicy(
    gameId: string,
    input: UpdateGameAdPolicyInput,
    actor: AdControlActor,
  ) {
    const normalizedInput: UpdateGameAdPolicyInput = {
      ...input,
      enabledFormats: dedupeFormats(input.enabledFormats),
      blockedCountries: dedupeCountries(input.blockedCountries),
      allowedCountries: dedupeCountries(input.allowedCountries),
      customRules: input.customRules
        ? normalizeGameCustomRules(input.customRules)
        : undefined,
    };

    return this.prisma.$transaction(async (tx) => {
      const globalPolicy = await this.ensureGlobalPolicy(tx);
      const game = await tx.game.findUnique({
        where: { id: gameId },
        include: { adPolicy: true },
      });
      if (!game) {
        throw new AdControlsError('NOT_FOUND', 404, 'Game not found.');
      }

      this.assertWithinGlobalCeilings(globalPolicy, normalizedInput);

      const prev = game.adPolicy;
      const customRulesValue = normalizedInput.customRules
        ? (normalizedInput.customRules as unknown as Prisma.InputJsonValue)
        : prev?.customRules !== null && prev?.customRules !== undefined
          ? (prev.customRules as Prisma.InputJsonValue)
          : undefined;
      const liveOpsValue = normalizedInput.liveOpsConfig
        ? (normalizeLiveOpsConfig(normalizedInput.liveOpsConfig) as unknown as Prisma.InputJsonValue)
        : prev?.liveOpsConfig !== null && prev?.liveOpsConfig !== undefined
          ? (prev.liveOpsConfig as Prisma.InputJsonValue)
          : (normalizeLiveOpsConfig(null) as unknown as Prisma.InputJsonValue);

      const updated = await tx.gameAdPolicy.upsert({
        where: { gameId },
        create: {
          gameId,
          adsEnabled: normalizedInput.adsEnabled,
          intensityPreset: normalizedInput.intensityPreset,
          enabledFormats: normalizedInput.enabledFormats as AdFormat[],
          interstitialIntervalRounds: normalizedInput.interstitialIntervalRounds,
          cooldownSeconds: normalizedInput.cooldownSeconds,
          sessionCap: normalizedInput.sessionCap,
          blockedCountries: normalizedInput.blockedCountries,
          allowedCountries: normalizedInput.allowedCountries,
          excludePremiumUsers: normalizedInput.excludePremiumUsers,
          requireConsent: normalizedInput.requireConsent,
          customRules: customRulesValue,
          liveOpsConfig: liveOpsValue,
          updatedByUserId: actor.userId,
        },
        update: {
          adsEnabled: normalizedInput.adsEnabled,
          intensityPreset: normalizedInput.intensityPreset,
          enabledFormats: normalizedInput.enabledFormats as AdFormat[],
          interstitialIntervalRounds: normalizedInput.interstitialIntervalRounds,
          cooldownSeconds: normalizedInput.cooldownSeconds,
          sessionCap: normalizedInput.sessionCap,
          blockedCountries: normalizedInput.blockedCountries,
          allowedCountries: normalizedInput.allowedCountries,
          excludePremiumUsers: normalizedInput.excludePremiumUsers,
          requireConsent: normalizedInput.requireConsent,
          customRules: customRulesValue,
          liveOpsConfig: liveOpsValue,
          updatedByUserId: actor.userId,
        },
      });

      await tx.publisherGameProfile.updateMany({
        where: { gameId },
        data: { monetizationEnabled: normalizedInput.adsEnabled && !updated.killSwitchActive },
      });

      const stagedDraft = await this.stageDraftConfigForGame(tx, {
        gameId,
        globalPolicy,
        actorUserId: actor.userId,
        notes: `Updated game advertising policy (${normalizedInput.intensityPreset}).`,
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'GAME_AD_POLICY_UPDATED',
        resourceType: 'GameAdPolicy',
        resourceId: gameId,
        gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: prev
          ? {
              adsEnabled: prev.adsEnabled,
              intensityPreset: prev.intensityPreset,
              enabledFormats: prev.enabledFormats,
              interstitialIntervalRounds: prev.interstitialIntervalRounds,
              cooldownSeconds: prev.cooldownSeconds,
              sessionCap: prev.sessionCap,
              blockedCountries: prev.blockedCountries,
              allowedCountries: prev.allowedCountries,
              excludePremiumUsers: prev.excludePremiumUsers,
              requireConsent: prev.requireConsent,
            }
          : null,
        newState: {
          adsEnabled: updated.adsEnabled,
          intensityPreset: updated.intensityPreset,
          enabledFormats: updated.enabledFormats,
          interstitialIntervalRounds: updated.interstitialIntervalRounds,
          cooldownSeconds: updated.cooldownSeconds,
          sessionCap: updated.sessionCap,
          blockedCountries: updated.blockedCountries,
          allowedCountries: updated.allowedCountries,
          excludePremiumUsers: updated.excludePremiumUsers,
          requireConsent: updated.requireConsent,
        },
        metadata: {
          stagedConfigVersion: stagedDraft?.versionNumber.toString() ?? null,
        },
      });

      const reloaded = await tx.game.findUniqueOrThrow({
        where: { id: gameId },
        include: {
          adPolicy: true,
          adPlacements: {
            orderBy: { placementKey: 'asc' },
            include: {
              mappings: {
                where: { active: true },
                include: { adMobAdUnit: true },
              },
            },
          },
          remoteConfigVersions: {
            orderBy: { versionNumber: 'desc' },
            take: 1,
            select: { id: true, versionNumber: true, status: true, notes: true, createdAt: true },
          },
        },
      });

      return {
        game: this.buildGameControlEntry(globalPolicy, reloaded),
        stagedConfigVersion: stagedDraft?.versionNumber.toString() ?? null,
      };
    });
  }

  async updateGameLiveOps(
    gameId: string,
    input: UpdateGameLiveOpsInput,
    actor: AdControlActor,
  ) {
    const normalizedLiveOps = normalizeLiveOpsConfig(input.liveOpsConfig);

    return this.prisma.$transaction(async (tx) => {
      const globalPolicy = await this.ensureGlobalPolicy(tx);
      const game = await tx.game.findUnique({
        where: { id: gameId },
        include: { adPolicy: true },
      });
      if (!game) {
        throw new AdControlsError('NOT_FOUND', 404, 'Game not found.');
      }

      const prevLiveOps = normalizeLiveOpsConfig(game.adPolicy?.liveOpsConfig ?? null);
      const liveOpsJson = normalizedLiveOps as unknown as Prisma.InputJsonValue;

      await tx.gameAdPolicy.upsert({
        where: { gameId },
        create: {
          gameId,
          adsEnabled: true,
          intensityPreset: 'MEDIUM',
          enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'],
          interstitialIntervalRounds: ESS_INTENSITY_DEFAULTS.MEDIUM.interstitialIntervalRounds,
          cooldownSeconds: ESS_INTENSITY_DEFAULTS.MEDIUM.cooldownSeconds,
          sessionCap: ESS_INTENSITY_DEFAULTS.MEDIUM.sessionCap,
          blockedCountries: [],
          allowedCountries: [],
          excludePremiumUsers: globalPolicy.excludePremiumUsers,
          requireConsent: globalPolicy.requireUmpConsent,
          liveOpsConfig: liveOpsJson,
          updatedByUserId: actor.userId,
        },
        update: {
          liveOpsConfig: liveOpsJson,
          updatedByUserId: actor.userId,
        },
      });

      const stagedDraft = await this.stageDraftConfigForGame(tx, {
        gameId,
        globalPolicy,
        actorUserId: actor.userId,
        notes: input.publishNote?.trim() || 'Updated Zero-Upload Live-Ops configuration.',
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'GAME_LIVE_OPS_CONFIG_UPDATED',
        resourceType: 'GameAdPolicy',
        resourceId: gameId,
        gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: prevLiveOps as unknown as Prisma.InputJsonValue,
        newState: normalizedLiveOps as unknown as Prisma.InputJsonValue,
        metadata: {
          stagedConfigVersion: stagedDraft?.versionNumber.toString() ?? null,
        },
      });

      const reloaded = await tx.game.findUniqueOrThrow({
        where: { id: gameId },
        include: {
          adPolicy: true,
          adPlacements: {
            orderBy: { placementKey: 'asc' },
            include: {
              mappings: {
                where: { active: true },
                include: { adMobAdUnit: true },
              },
            },
          },
          remoteConfigVersions: {
            orderBy: { versionNumber: 'desc' },
            take: 1,
            select: { id: true, versionNumber: true, status: true, notes: true, createdAt: true },
          },
        },
      });

      return {
        game: this.buildGameControlEntry(globalPolicy, reloaded),
        stagedConfigId: stagedDraft?.id ?? null,
        stagedConfigVersion: stagedDraft?.versionNumber.toString() ?? null,
      };
    });
  }

  async updatePlacement(
    placementId: string,
    input: UpdateAdPlacementInput,
    actor: AdControlActor,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const globalPolicy = await this.ensureGlobalPolicy(tx);
      const existing = await tx.adPlacement.findUnique({
        where: { id: placementId },
      });
      if (!existing) {
        throw new AdControlsError('NOT_FOUND', 404, 'Ad placement not found.');
      }

      const violations: string[] = [];
      if (
        input.maxPerSession !== null &&
        input.maxPerSession > globalPolicy.maxAdsPerSession
      ) {
        violations.push(
          `Placement session cap (${input.maxPerSession}) exceeds global cap (${globalPolicy.maxAdsPerSession}).`,
        );
      }
      if (
        input.cooldownSeconds !== null &&
        input.cooldownSeconds < globalPolicy.minCooldownSeconds
      ) {
        violations.push(
          `Placement cooldown (${input.cooldownSeconds}s) is below global minimum (${globalPolicy.minCooldownSeconds}s).`,
        );
      }
      if (violations.length > 0) {
        throw new AdControlsError(
          'GLOBAL_CEILING_VIOLATION',
          400,
          violations[0] ?? 'Global placement ceiling violation.',
          { violations },
        );
      }

      const updated = await tx.adPlacement.update({
        where: { id: placementId },
        data: {
          displayName: input.displayName ?? existing.displayName,
          enabled: input.enabled,
          cooldownSeconds: input.cooldownSeconds,
          maxPerSession: input.maxPerSession,
          description: input.description === undefined ? existing.description : input.description,
        },
      });

      const draft = await this.stageDraftConfigForGame(tx, {
        gameId: existing.gameId,
        globalPolicy,
        actorUserId: actor.userId,
        notes: `Updated placement policy for ${existing.placementKey}.`,
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'AD_PLACEMENT_POLICY_UPDATED',
        resourceType: 'AdPlacement',
        resourceId: existing.id,
        gameId: existing.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: {
          enabled: existing.enabled,
          cooldownSeconds: existing.cooldownSeconds,
          maxPerSession: existing.maxPerSession,
        },
        newState: {
          enabled: updated.enabled,
          cooldownSeconds: updated.cooldownSeconds,
          maxPerSession: updated.maxPerSession,
        },
        metadata: {
          placementKey: updated.placementKey,
          stagedConfigVersion: draft?.versionNumber.toString() ?? null,
        },
      });

      return {
        placement: updated,
        stagedConfigVersion: draft?.versionNumber.toString() ?? null,
      };
    });
  }

  async executeKillSwitch(input: ExecuteKillSwitchInput, actor: AdControlActor) {
    const activate = input.action === 'ACTIVATE';

    return this.prisma.$transaction(async (tx) => {
      let globalPolicy = await this.ensureGlobalPolicy(tx);
      const now = new Date();

      let previousState: Record<string, unknown> = {};
      let newState: Record<string, unknown> = {};
      let affectedGameIds: string[] = [];
      let targetGameIdForEvent: string | null = input.gameId ?? null;

      if (input.scope === 'GLOBAL') {
        previousState = {
          killSwitchActive: globalPolicy.killSwitchActive,
          killSwitchReason: globalPolicy.killSwitchReason,
        };
        globalPolicy = await tx.globalAdPolicy.update({
          where: { singletonKey: 'GLOBAL' },
          data: {
            killSwitchActive: activate,
            killSwitchReason: activate ? input.reason : input.reason,
            killSwitchByUserId: actor.userId,
            killSwitchAt: now,
            updatedByUserId: actor.userId,
          },
          include: {
            killSwitchByUser: { select: { email: true } },
            updatedByUser: { select: { email: true } },
          },
        });
        newState = {
          killSwitchActive: globalPolicy.killSwitchActive,
          killSwitchReason: globalPolicy.killSwitchReason,
        };
        const games = await tx.game.findMany({
          where: { status: { not: 'ARCHIVED' } },
          select: { id: true },
        });
        affectedGameIds = games.map((g) => g.id);
      } else if (input.scope === 'GAME') {
        const game = await tx.game.findUnique({
          where: { id: input.gameId! },
          include: { adPolicy: true },
        });
        if (!game) {
          throw new AdControlsError('NOT_FOUND', 404, 'Target game not found.');
        }
        const prevPolicy = game.adPolicy;
        previousState = {
          killSwitchActive: prevPolicy?.killSwitchActive ?? false,
          adsEnabled: prevPolicy?.adsEnabled ?? false,
        };
        await tx.gameAdPolicy.upsert({
          where: { gameId: game.id },
          create: {
            gameId: game.id,
            adsEnabled: !activate,
            killSwitchActive: activate,
            killSwitchReason: input.reason,
            killSwitchByUserId: actor.userId,
            killSwitchAt: now,
            enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'],
            updatedByUserId: actor.userId,
          },
          update: {
            killSwitchActive: activate,
            killSwitchReason: input.reason,
            killSwitchByUserId: actor.userId,
            killSwitchAt: now,
            updatedByUserId: actor.userId,
          },
        });
        newState = {
          killSwitchActive: activate,
          killSwitchReason: input.reason,
        };
        affectedGameIds = [game.id];
      } else if (input.scope === 'FORMAT') {
        const fmt = input.targetFormat as AdFormat;
        if (input.gameId) {
          const game = await tx.game.findUnique({
            where: { id: input.gameId },
            include: { adPolicy: true },
          });
          if (!game || !game.adPolicy) {
            throw new AdControlsError('NOT_FOUND', 404, 'Target game policy not found.');
          }
          const prevKilled = game.adPolicy.killedFormats;
          const nextKilled = activate
            ? (Array.from(new Set([...prevKilled, fmt])) as AdFormat[])
            : prevKilled.filter((f) => f !== fmt);
          previousState = { scope: 'GAME', gameId: game.id, killedFormats: prevKilled };
          await tx.gameAdPolicy.update({
            where: { gameId: game.id },
            data: { killedFormats: nextKilled, updatedByUserId: actor.userId },
          });
          newState = { scope: 'GAME', gameId: game.id, killedFormats: nextKilled };
          affectedGameIds = [game.id];
        } else {
          const prevKilled = globalPolicy.killedFormats;
          const nextKilled = activate
            ? (Array.from(new Set([...prevKilled, fmt])) as AdFormat[])
            : prevKilled.filter((f) => f !== fmt);
          previousState = { scope: 'GLOBAL', killedFormats: prevKilled };
          globalPolicy = await tx.globalAdPolicy.update({
            where: { singletonKey: 'GLOBAL' },
            data: { killedFormats: nextKilled, updatedByUserId: actor.userId },
            include: {
              killSwitchByUser: { select: { email: true } },
              updatedByUser: { select: { email: true } },
            },
          });
          newState = { scope: 'GLOBAL', killedFormats: nextKilled };
          const games = await tx.game.findMany({
            where: { status: { not: 'ARCHIVED' } },
            select: { id: true },
          });
          affectedGameIds = games.map((g) => g.id);
        }
      } else if (input.scope === 'PLACEMENT') {
        const placement = await tx.adPlacement.findUnique({
          where: { id: input.targetPlacementId! },
        });
        if (!placement) {
          throw new AdControlsError('NOT_FOUND', 404, 'Target placement not found.');
        }
        targetGameIdForEvent = placement.gameId;
        previousState = {
          placementId: placement.id,
          placementKey: placement.placementKey,
          enabled: placement.enabled,
        };
        const updatedPlacement = await tx.adPlacement.update({
          where: { id: placement.id },
          data: { enabled: !activate },
        });
        newState = {
          placementId: updatedPlacement.id,
          placementKey: updatedPlacement.placementKey,
          enabled: updatedPlacement.enabled,
        };
        affectedGameIds = [placement.gameId];
      } else if (input.scope === 'COUNTRY') {
        const country = input.targetCountryCode!.toUpperCase();
        if (input.gameId) {
          const game = await tx.game.findUnique({
            where: { id: input.gameId },
            include: { adPolicy: true },
          });
          if (!game || !game.adPolicy) {
            throw new AdControlsError('NOT_FOUND', 404, 'Target game policy not found.');
          }
          const prevBlocked = game.adPolicy.blockedCountries;
          const prevAllowed = game.adPolicy.allowedCountries;
          const nextBlocked = activate
            ? dedupeCountries([...prevBlocked, country])
            : prevBlocked.filter((c) => c !== country);
          const nextAllowed = activate
            ? prevAllowed.filter((c) => c !== country)
            : prevAllowed;
          previousState = { scope: 'GAME', blockedCountries: prevBlocked, allowedCountries: prevAllowed };
          await tx.gameAdPolicy.update({
            where: { gameId: game.id },
            data: {
              blockedCountries: nextBlocked,
              allowedCountries: nextAllowed,
              updatedByUserId: actor.userId,
            },
          });
          newState = { scope: 'GAME', blockedCountries: nextBlocked, allowedCountries: nextAllowed };
          affectedGameIds = [game.id];
        } else {
          const prevBlocked = globalPolicy.blockedCountries;
          const nextBlocked = activate
            ? dedupeCountries([...prevBlocked, country])
            : prevBlocked.filter((c) => c !== country);
          previousState = { scope: 'GLOBAL', blockedCountries: prevBlocked };
          globalPolicy = await tx.globalAdPolicy.update({
            where: { singletonKey: 'GLOBAL' },
            data: {
              blockedCountries: nextBlocked,
              updatedByUserId: actor.userId,
            },
            include: {
              killSwitchByUser: { select: { email: true } },
              updatedByUser: { select: { email: true } },
            },
          });
          newState = { scope: 'GLOBAL', blockedCountries: nextBlocked };
          const games = await tx.game.findMany({
            where: { status: { not: 'ARCHIVED' } },
            select: { id: true },
          });
          affectedGameIds = games.map((g) => g.id);
        }
      }

      const draftedConfigs: Array<{ gameId: string; versionNumber: string }> = [];
      for (const gId of affectedGameIds) {
        const draft = await this.stageDraftConfigForGame(tx, {
          gameId: gId,
          globalPolicy,
          actorUserId: actor.userId,
          notes: `Kill switch ${input.action} (${input.scope}): ${input.reason}`,
        });
        if (draft) {
          draftedConfigs.push({ gameId: gId, versionNumber: draft.versionNumber.toString() });
        }
      }

      const publicationStatus =
        draftedConfigs.length > 0 ? 'DRAFT_PENDING_PUBLISH' : 'NO_GAMES_AFFECTED';

      const event = await tx.killSwitchEvent.create({
        data: {
          scope: input.scope,
          action: input.action,
          targetGameId: targetGameIdForEvent,
          targetFormat: (input.targetFormat as AdFormat | undefined) ?? null,
          targetPlacementId: input.targetPlacementId ?? null,
          targetCountryCode: input.targetCountryCode ?? null,
          actorUserId: actor.userId,
          reason: input.reason,
          previousState: previousState as Prisma.InputJsonValue,
          newState: newState as Prisma.InputJsonValue,
          affectedGameIds,
          affectedGamesCount: affectedGameIds.length,
          publicationStatus,
        },
        include: {
          actorUser: { select: { email: true, name: true } },
          targetGame: { select: { id: true, displayName: true, gameKey: true } },
          targetPlacement: { select: { id: true, placementKey: true, displayName: true } },
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: activate ? 'EMERGENCY_KILL_SWITCH_ACTIVATED' : 'EMERGENCY_KILL_SWITCH_DEACTIVATED',
        resourceType: 'KillSwitchEvent',
        resourceId: event.id,
        gameId: targetGameIdForEvent,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState,
        newState,
        metadata: {
          scope: input.scope,
          targetFormat: input.targetFormat ?? null,
          targetCountryCode: input.targetCountryCode ?? null,
          affectedGamesCount: affectedGameIds.length,
          publicationStatus,
          reason: input.reason,
        },
      });

      return {
        event: {
          id: event.id,
          scope: event.scope,
          action: event.action,
          targetGameId: event.targetGameId,
          targetGameName: event.targetGame?.displayName ?? null,
          targetGameKey: event.targetGame?.gameKey ?? null,
          targetFormat: event.targetFormat,
          targetPlacementId: event.targetPlacementId,
          targetPlacementKey: event.targetPlacement?.placementKey ?? null,
          targetCountryCode: event.targetCountryCode,
          actorEmail: event.actorUser.email,
          reason: event.reason,
          previousState: event.previousState,
          newState: event.newState,
          affectedGameIds: event.affectedGameIds,
          affectedGamesCount: event.affectedGamesCount,
          publicationStatus: event.publicationStatus,
          ackedGamesCount: 0,
          createdAt: event.createdAt.toISOString(),
        },
        draftedConfigs,
        offlineNotice:
          'Offline Unity devices cannot receive this remote kill command until they reconnect and fetch the published configuration.',
      };
    });
  }

  async listKillSwitchEvents(query: ListKillSwitchEventsQuery) {
    const where: Prisma.KillSwitchEventWhereInput = {};
    if (query.scope) {
      where.scope = query.scope;
    }
    if (query.action) {
      where.action = query.action;
    }
    if (query.gameId) {
      where.OR = [
        { targetGameId: query.gameId },
        { affectedGameIds: { has: query.gameId } },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;

    const [total, rows, games] = await Promise.all([
      this.prisma.killSwitchEvent.count({ where }),
      this.prisma.killSwitchEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          actorUser: { select: { email: true, name: true } },
          targetGame: { select: { id: true, displayName: true, gameKey: true } },
          targetPlacement: { select: { id: true, placementKey: true, displayName: true } },
        },
      }),
      this.prisma.game.findMany({
        select: { id: true, lastConfigAckAt: true },
      }),
    ]);

    const ackByGameId = new Map(games.map((g) => [g.id, g.lastConfigAckAt]));

    return {
      items: rows.map((row) => {
        const ackedGamesCount = row.affectedGameIds.filter((gId) => {
          const ackAt = ackByGameId.get(gId);
          return ackAt ? ackAt >= row.createdAt : false;
        }).length;

        return {
          id: row.id,
          scope: row.scope,
          action: row.action,
          targetGameId: row.targetGameId,
          targetGameName: row.targetGame?.displayName ?? null,
          targetGameKey: row.targetGame?.gameKey ?? null,
          targetFormat: row.targetFormat,
          targetPlacementId: row.targetPlacementId,
          targetPlacementKey: row.targetPlacement?.placementKey ?? null,
          targetCountryCode: row.targetCountryCode,
          actorEmail: row.actorUser.email,
          reason: row.reason,
          previousState: row.previousState,
          newState: row.newState,
          affectedGameIds: row.affectedGameIds,
          affectedGamesCount: row.affectedGamesCount,
          publicationStatus: row.publicationStatus,
          ackedGamesCount,
          createdAt: row.createdAt.toISOString(),
        };
      }),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }
}
