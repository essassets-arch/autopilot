import crypto from 'node:crypto';
import {
  PERMISSIONS,
  type ListApprovalsQuery,
  type PublishRemoteConfigInput,
  type RollbackRemoteConfigInput,
  type ReviewApprovalInput,
  type SdkConfigAckInput,
  type SubmitRemoteConfigApprovalInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { AppEnv } from '../../config/env.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import {
  canonicalJsonStringify,
  sha256Hex,
  signPayloadEd25519,
  timingSafeEqualStrings,
  verifyPayloadEd25519,
} from '../../core/secrets/crypto.service.js';
import { AdControlsService } from '../ad-controls/ad-controls.service.js';

export interface RemoteConfigActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class RemoteConfigError extends Error {
  constructor(
    public readonly code:
      | 'NOT_FOUND'
      | 'CONFLICT'
      | 'VALIDATION_ERROR'
      | 'FORBIDDEN'
      | 'SIGNING_KEY_NOT_CONFIGURED'
      | 'APPROVAL_REQUIRED'
      | 'NO_PUBLISHED_CONFIG'
      | 'CONFIG_EXPIRED'
      | 'UNAUTHORIZED',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'RemoteConfigError';
  }
}

export function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

export function extractRawEd25519PublicKeyBase64(publicKeyPem: string): string {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  const spkiDer = keyObj.export({ type: 'spki', format: 'der' });
  // RFC 8410 Ed25519 SPKI DER header is 12 bytes followed by 32-byte raw public key
  if (spkiDer.length !== 44) {
    throw new Error(`Unexpected Ed25519 SPKI DER length: ${spkiDer.length}`);
  }
  return spkiDer.subarray(12).toString('base64');
}

export class RemoteConfigService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: AppEnv,
  ) {}

  getSigningKeyInfo() {
    const privPem = normalizePem(this.env.REMOTE_CONFIG_PRIVATE_KEY_PEM);
    const pubPem = normalizePem(this.env.REMOTE_CONFIG_PUBLIC_KEY_PEM);
    const configured = privPem.length > 0 && pubPem.length > 0;

    let publicKeyRawBase64: string | null = null;
    if (configured) {
      try {
        publicKeyRawBase64 = extractRawEd25519PublicKeyBase64(pubPem);
      } catch {
        publicKeyRawBase64 = null;
      }
    }

    return {
      configured: configured && publicKeyRawBase64 !== null,
      keyId: this.env.REMOTE_CONFIG_KEY_ID,
      algorithm: 'Ed25519',
      publicKeyPem: configured ? pubPem : null,
      publicKeyRawBase64,
    };
  }

  private assertSigningKeysConfigured(): {
    keyId: string;
    privateKeyPem: string;
    publicKeyPem: string;
  } {
    const privPem = normalizePem(this.env.REMOTE_CONFIG_PRIVATE_KEY_PEM);
    const pubPem = normalizePem(this.env.REMOTE_CONFIG_PUBLIC_KEY_PEM);
    if (!privPem || !pubPem) {
      throw new RemoteConfigError(
        'SIGNING_KEY_NOT_CONFIGURED',
        503,
        'Server Ed25519 remote configuration signing keys (REMOTE_CONFIG_PRIVATE_KEY_PEM / REMOTE_CONFIG_PUBLIC_KEY_PEM) are not configured.',
      );
    }
    return {
      keyId: this.env.REMOTE_CONFIG_KEY_ID,
      privateKeyPem: privPem,
      publicKeyPem: pubPem,
    };
  }

  async createDraftSnapshot(gameId: string, actor: RemoteConfigActor, notes?: string) {
    const adControls = new AdControlsService(this.prisma);
    const detail = await adControls.getGameControl(gameId);

    const effective = detail.game.effectivePolicy;
    const placementMap: Record<string, unknown> = {};
    for (const p of detail.game.placements) {
      const primary = p.mappedUnits.find((m) => m.isPrimary) ?? p.mappedUnits[0];
      const formatKilled =
        effective.killedFormats.includes(p.adFormat) ||
        !effective.enabledFormats.includes(p.adFormat);
      placementMap[p.placementKey] = {
        format: p.adFormat,
        enabled: effective.adsEnabled && p.enabled && !formatKilled,
        adUnitId: primary?.googleAdUnitId ?? null,
        rewardItem: null,
        rewardAmount: null,
        cooldownSeconds:
          p.cooldownSeconds !== null
            ? Math.max(p.cooldownSeconds, effective.cooldownSeconds)
            : effective.cooldownSeconds,
        maxPerSession:
          p.maxPerSession !== null
            ? Math.min(p.maxPerSession, effective.sessionCap)
            : effective.sessionCap,
      };
    }

    // Re-read reward info from placements with full unit metadata
    const dbPlacements = await this.prisma.adPlacement.findMany({
      where: { gameId },
      orderBy: { placementKey: 'asc' },
      include: {
        mappings: {
          where: { active: true },
          include: { adMobAdUnit: true },
        },
      },
    });
    for (const p of dbPlacements) {
      const primary = p.mappings.find((m) => m.isPrimary) ?? p.mappings[0];
      const existingEntry = (placementMap[p.placementKey] ?? {}) as Record<string, unknown>;
      placementMap[p.placementKey] = {
        ...existingEntry,
        rewardItem: primary?.adMobAdUnit.rewardItem ?? null,
        rewardAmount: primary?.adMobAdUnit.rewardAmount ?? null,
      };
    }

    const payloadJson = {
      schemaVersion: 1,
      gameKey: detail.game.gameKey,
      gameId: detail.game.gameId,
      adsEnabled: effective.adsEnabled,
      killSwitchActive:
        detail.globalPolicy.killSwitchActive || detail.game.adPolicy.killSwitchActive,
      policy: {
        intensityPreset: detail.game.adPolicy.intensityPreset,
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
        rewardedRules: effective.customRules,
      },
      placements: placementMap,
    };

    const canonical = canonicalJsonStringify(payloadJson);
    const payloadSha256 = sha256Hex(canonical);

    return this.prisma.$transaction(async (tx) => {
      const latest = await tx.remoteConfigVersion.findFirst({
        where: { gameId },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });
      const nextVer = (latest?.versionNumber ?? 0n) + 1n;

      const created = await tx.remoteConfigVersion.create({
        data: {
          gameId,
          versionNumber: nextVer,
          status: 'DRAFT',
          payloadJson: JSON.parse(canonical) as Prisma.InputJsonValue,
          payloadSha256,
          createdByUserId: actor.userId,
          notes: notes?.trim() || 'Manual snapshot created from Publisher Hub.',
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'REMOTE_CONFIG_DRAFT_CREATED',
        resourceType: 'RemoteConfigVersion',
        resourceId: created.id,
        gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: { versionNumber: created.versionNumber.toString(), payloadSha256 },
      });

      return {
        ...created,
        versionNumber: created.versionNumber.toString(),
        expiresAt: created.expiresAt?.toISOString() ?? null,
        publishedAt: created.publishedAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async listGameConfigs(gameId: string, page = 1, pageSize = 20) {
    const game = await this.prisma.game.findUnique({
      where: { id: gameId },
      select: {
        id: true,
        gameKey: true,
        displayName: true,
        lastConfigAckVersion: true,
        lastConfigAckAt: true,
      },
    });
    if (!game) {
      throw new RemoteConfigError('NOT_FOUND', 404, 'Game not found.');
    }

    const skip = (page - 1) * pageSize;
    const [total, versions, latestPublished, deviceAcks, ackGroups] = await Promise.all([
      this.prisma.remoteConfigVersion.count({ where: { gameId } }),
      this.prisma.remoteConfigVersion.findMany({
        where: { gameId },
        orderBy: { versionNumber: 'desc' },
        skip,
        take: pageSize,
        include: {
          createdByUser: { select: { email: true } },
          approvedByUser: { select: { email: true } },
          publishedByUser: { select: { email: true } },
        },
      }),
      this.prisma.remoteConfigVersion.findFirst({
        where: { gameId, status: 'PUBLISHED' },
        orderBy: { versionNumber: 'desc' },
        select: {
          id: true,
          versionNumber: true,
          signingKeyId: true,
          publishedAt: true,
          expiresAt: true,
          payloadSha256: true,
        },
      }),
      this.prisma.deviceConfigAck.findMany({
        where: { gameId },
        orderBy: { acknowledgedAt: 'desc' },
        take: 25,
      }),
      this.prisma.deviceConfigAck.groupBy({
        by: ['status'],
        where: { gameId },
        _count: { _all: true },
      }),
    ]);

    const versionIds = versions.map((v) => v.id);
    const approvals =
      versionIds.length > 0
        ? await this.prisma.approvalRequest.findMany({
            where: {
              entityType: 'REMOTE_CONFIG_VERSION',
              entityId: { in: versionIds },
            },
            orderBy: { createdAt: 'desc' },
            include: {
              requestedByUser: { select: { email: true } },
              reviewedByUser: { select: { email: true } },
            },
          })
        : [];

    const approvalByEntity = new Map<string, (typeof approvals)[number]>();
    for (const a of approvals) {
      if (!approvalByEntity.has(a.entityId)) {
        approvalByEntity.set(a.entityId, a);
      }
    }

    const ackSummary: Record<string, number> = {
      APPLIED: 0,
      REJECTED_SIGNATURE: 0,
      REJECTED_SCHEMA: 0,
      OFFLINE_CACHE: 0,
    };
    for (const row of ackGroups) {
      ackSummary[row.status] = row._count._all;
    }

    return {
      game: {
        ...game,
        lastConfigAckVersion: game.lastConfigAckVersion?.toString() ?? null,
        lastConfigAckAt: game.lastConfigAckAt?.toISOString() ?? null,
      },
      signingKey: this.getSigningKeyInfo(),
      latestPublished: latestPublished
        ? {
            ...latestPublished,
            versionNumber: latestPublished.versionNumber.toString(),
            publishedAt: latestPublished.publishedAt?.toISOString() ?? null,
            expiresAt: latestPublished.expiresAt?.toISOString() ?? null,
          }
        : null,
      items: versions.map((v) => {
        const appr = approvalByEntity.get(v.id);
        return {
          id: v.id,
          gameId: v.gameId,
          versionNumber: v.versionNumber.toString(),
          status: v.status,
          payloadJson: v.payloadJson,
          payloadSha256: v.payloadSha256,
          signatureEd25519: v.signatureEd25519,
          signingKeyId: v.signingKeyId,
          expiresAt: v.expiresAt?.toISOString() ?? null,
          publishedAt: v.publishedAt?.toISOString() ?? null,
          rollbackFromVersionId: v.rollbackFromVersionId,
          notes: v.notes,
          createdByEmail: v.createdByUser?.email ?? null,
          approvedByEmail: v.approvedByUser?.email ?? null,
          publishedByEmail: v.publishedByUser?.email ?? null,
          latestApproval: appr
            ? {
                id: appr.id,
                status: appr.status,
                reason: appr.reason,
                reviewNotes: appr.reviewNotes,
                requestedByEmail: appr.requestedByUser.email,
                reviewedByEmail: appr.reviewedByUser?.email ?? null,
                createdAt: appr.createdAt.toISOString(),
                reviewedAt: appr.reviewedAt?.toISOString() ?? null,
              }
            : null,
          createdAt: v.createdAt.toISOString(),
          updatedAt: v.updatedAt.toISOString(),
        };
      }),
      deviceAcks: deviceAcks.map((a) => ({
        ...a,
        configVersion: a.configVersion.toString(),
        acknowledgedAt: a.acknowledgedAt.toISOString(),
      })),
      ackSummary,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async submitForApproval(
    versionId: string,
    input: SubmitRemoteConfigApprovalInput,
    actor: RemoteConfigActor,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const version = await tx.remoteConfigVersion.findUnique({
        where: { id: versionId },
        include: { game: { select: { id: true, gameKey: true, displayName: true } } },
      });
      if (!version) {
        throw new RemoteConfigError('NOT_FOUND', 404, 'Remote configuration version not found.');
      }
      if (version.status !== 'DRAFT' && version.status !== 'REJECTED') {
        throw new RemoteConfigError(
          'CONFLICT',
          409,
          `Only DRAFT or REJECTED configurations can be submitted for approval (current status: ${version.status}).`,
        );
      }

      const updated = await tx.remoteConfigVersion.update({
        where: { id: version.id },
        data: {
          status: 'PENDING_APPROVAL',
          notes: input.notes ?? version.notes,
        },
      });

      const approval = await tx.approvalRequest.create({
        data: {
          entityType: 'REMOTE_CONFIG_VERSION',
          entityId: version.id,
          action: 'PUBLISH_REMOTE_CONFIG',
          status: 'PENDING',
          requestedByUserId: actor.userId,
          reason: input.reason,
          payloadSnapshot: version.payloadJson as Prisma.InputJsonValue,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'REMOTE_CONFIG_APPROVAL_REQUESTED',
        resourceType: 'ApprovalRequest',
        resourceId: approval.id,
        gameId: version.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          versionId: version.id,
          versionNumber: version.versionNumber.toString(),
          reason: input.reason,
        },
      });

      return {
        approvalId: approval.id,
        status: updated.status,
        versionNumber: updated.versionNumber.toString(),
      };
    });
  }

  async listApprovals(query: ListApprovalsQuery) {
    const where: Prisma.ApprovalRequestWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.entityType) {
      where.entityType = query.entityType;
    }

    if (query.gameId) {
      const gameVersions = await this.prisma.remoteConfigVersion.findMany({
        where: { gameId: query.gameId },
        select: { id: true },
      });
      where.entityType = 'REMOTE_CONFIG_VERSION';
      where.entityId = { in: gameVersions.map((v) => v.id) };
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, items] = await Promise.all([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: query.pageSize,
        include: {
          requestedByUser: { select: { email: true, name: true } },
          reviewedByUser: { select: { email: true, name: true } },
        },
      }),
    ]);

    const configIds = items
      .filter((i) => i.entityType === 'REMOTE_CONFIG_VERSION')
      .map((i) => i.entityId);
    const playReleaseIds = items
      .filter((i) => i.entityType === 'PLAY_RELEASE_EDIT')
      .map((i) => i.entityId);

    const [configs, playReleases] = await Promise.all([
      configIds.length > 0
        ? this.prisma.remoteConfigVersion.findMany({
            where: { id: { in: configIds } },
            select: {
              id: true,
              versionNumber: true,
              status: true,
              game: { select: { id: true, gameKey: true, displayName: true } },
            },
          })
        : Promise.resolve([]),
      playReleaseIds.length > 0
        ? this.prisma.playReleaseEdit.findMany({
            where: { id: { in: playReleaseIds } },
            select: {
              id: true,
              track: true,
              versionName: true,
              versionCode: true,
              playAppLink: {
                select: {
                  packageName: true,
                  game: { select: { id: true, gameKey: true, displayName: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);
    const configById = new Map(configs.map((c) => [c.id, c]));
    const playById = new Map(playReleases.map((p) => [p.id, p]));

    return {
      items: items.map((item) => {
        const cfg = configById.get(item.entityId);
        const play = playById.get(item.entityId);
        return {
          id: item.id,
          entityType: item.entityType,
          entityId: item.entityId,
          action: item.action,
          status: item.status,
          reason: item.reason,
          reviewNotes: item.reviewNotes,
          requestedByEmail: item.requestedByUser.email,
          reviewedByEmail: item.reviewedByUser?.email ?? null,
          createdAt: item.createdAt.toISOString(),
          reviewedAt: item.reviewedAt?.toISOString() ?? null,
          payloadSnapshot: item.payloadSnapshot,
          targetConfig: cfg
            ? {
                gameId: cfg.game.id,
                gameKey: cfg.game.gameKey,
                displayName: cfg.game.displayName,
                versionNumber: cfg.versionNumber.toString(),
                configStatus: cfg.status,
              }
            : null,
          targetPlayRelease: play
            ? {
                gameId: play.playAppLink.game.id,
                displayName: play.playAppLink.game.displayName,
                packageName: play.playAppLink.packageName,
                track: play.track,
                versionName: play.versionName,
                versionCode: play.versionCode?.toString() ?? null,
              }
            : null,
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

  async reviewApproval(
    approvalId: string,
    input: ReviewApprovalInput,
    actor: RemoteConfigActor,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.findUnique({
        where: { id: approvalId },
      });
      if (!approval) {
        throw new RemoteConfigError('NOT_FOUND', 404, 'Approval request not found.');
      }
      if (approval.status !== 'PENDING') {
        throw new RemoteConfigError(
          'CONFLICT',
          409,
          `Approval request has already been reviewed (${approval.status}).`,
        );
      }

      const now = new Date();
      const updatedApproval = await tx.approvalRequest.update({
        where: { id: approval.id },
        data: {
          status: input.decision,
          reviewedByUserId: actor.userId,
          reviewNotes: input.reviewNotes,
          reviewedAt: now,
        },
      });

      let linkedGameId: string | null = null;
      if (approval.entityType === 'REMOTE_CONFIG_VERSION') {
        const cfg = await tx.remoteConfigVersion.findUnique({
          where: { id: approval.entityId },
        });
        if (cfg) {
          linkedGameId = cfg.gameId;
          await tx.remoteConfigVersion.update({
            where: { id: cfg.id },
            data: {
              status: input.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
              approvedByUserId: input.decision === 'APPROVED' ? actor.userId : null,
            },
          });
        }
      } else if (approval.entityType === 'PLAY_RELEASE_EDIT') {
        const rel = await tx.playReleaseEdit.findUnique({
          where: { id: approval.entityId },
          include: { playAppLink: { select: { gameId: true } } },
        });
        if (rel) {
          linkedGameId = rel.playAppLink.gameId;
          await tx.playReleaseEdit.update({
            where: { id: rel.id },
            data: {
              status: input.decision === 'APPROVED' ? 'VALIDATED' : 'DISCARDED',
              approvedByUserId: input.decision === 'APPROVED' ? actor.userId : null,
            },
          });
        }
      }

      const auditActionPrefix =
        approval.entityType === 'PLAY_RELEASE_EDIT' ? 'PLAY_RELEASE' : 'REMOTE_CONFIG';

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action:
          input.decision === 'APPROVED'
            ? `${auditActionPrefix}_APPROVED`
            : `${auditActionPrefix}_REJECTED`,
        resourceType: 'ApprovalRequest',
        resourceId: approval.id,
        gameId: linkedGameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { status: 'PENDING' },
        newState: { status: updatedApproval.status, reviewNotes: input.reviewNotes },
      });

      return {
        id: updatedApproval.id,
        status: updatedApproval.status,
        reviewedAt: updatedApproval.reviewedAt?.toISOString() ?? null,
      };
    });
  }

  async publishVersion(
    versionId: string,
    input: PublishRemoteConfigInput,
    actor: RemoteConfigActor,
    callerPermissions: readonly string[],
  ) {
    const keys = this.assertSigningKeysConfigured();

    return this.prisma.$transaction(async (tx) => {
      const version = await tx.remoteConfigVersion.findUnique({
        where: { id: versionId },
        include: { game: { select: { id: true, gameKey: true, displayName: true } } },
      });
      if (!version) {
        throw new RemoteConfigError('NOT_FOUND', 404, 'Remote configuration version not found.');
      }

      if (version.status === 'PUBLISHED') {
        throw new RemoteConfigError('CONFLICT', 409, 'This configuration version is already published.');
      }

      if (version.status !== 'APPROVED') {
        const canBypass =
          input.emergencyBypassApproval &&
          callerPermissions.includes(PERMISSIONS.PUBLISHER_APPROVALS_MANAGE);

        if (!canBypass) {
          throw new RemoteConfigError(
            'APPROVAL_REQUIRED',
            409,
            `Version v${version.versionNumber} must be APPROVED before publishing (current status: ${version.status}).`,
          );
        }
      }

      const canonicalPayload = canonicalJsonStringify(version.payloadJson);
      const payloadSha256 = sha256Hex(canonicalPayload);
      const signatureEd25519 = signPayloadEd25519(canonicalPayload, keys.privateKeyPem);

      if (!verifyPayloadEd25519(canonicalPayload, signatureEd25519, keys.publicKeyPem)) {
        throw new Error('Ed25519 signing self-verification failed');
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + input.ttlHours * 3_600_000);

      const published = await tx.remoteConfigVersion.update({
        where: { id: version.id },
        data: {
          status: 'PUBLISHED',
          payloadSha256,
          signatureEd25519,
          signingKeyId: keys.keyId,
          expiresAt,
          approvedByUserId: version.approvedByUserId ?? actor.userId,
          publishedByUserId: actor.userId,
          publishedAt: now,
          notes: input.notes ?? version.notes,
        },
      });

      await tx.approvalRequest.updateMany({
        where: {
          entityType: 'REMOTE_CONFIG_VERSION',
          entityId: version.id,
          status: 'PENDING',
        },
        data: {
          status: 'APPROVED',
          reviewedByUserId: actor.userId,
          reviewedAt: now,
          reviewNotes: 'Approved via emergency publish override.',
        },
      });

      // Update any open KillSwitchEvents targeting this game whose config draft has now shipped
      const pendingKillEvents = await tx.killSwitchEvent.findMany({
        where: {
          publicationStatus: 'DRAFT_PENDING_PUBLISH',
          affectedGameIds: { has: version.gameId },
          createdAt: { lte: now },
        },
      });

      for (const ev of pendingKillEvents) {
        const publishedAfterEventCount = await tx.remoteConfigVersion.findMany({
          where: {
            gameId: { in: ev.affectedGameIds },
            status: 'PUBLISHED',
            publishedAt: { gte: ev.createdAt },
          },
          distinct: ['gameId'],
          select: { gameId: true },
        });
        if (publishedAfterEventCount.length >= ev.affectedGameIds.length) {
          await tx.killSwitchEvent.update({
            where: { id: ev.id },
            data: { publicationStatus: 'PUBLISHED' },
          });
        }
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'REMOTE_CONFIG_PUBLISHED',
        resourceType: 'RemoteConfigVersion',
        resourceId: published.id,
        gameId: version.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { status: version.status },
        newState: {
          versionNumber: published.versionNumber.toString(),
          signingKeyId: keys.keyId,
          payloadSha256,
          expiresAt: expiresAt.toISOString(),
        },
      });

      return {
        id: published.id,
        gameId: published.gameId,
        versionNumber: published.versionNumber.toString(),
        status: published.status,
        signingKeyId: published.signingKeyId,
        payloadSha256: published.payloadSha256,
        publishedAt: published.publishedAt?.toISOString() ?? null,
        expiresAt: published.expiresAt?.toISOString() ?? null,
      };
    });
  }

  async rollbackToVersion(
    targetVersionId: string,
    input: RollbackRemoteConfigInput,
    actor: RemoteConfigActor,
  ) {
    const keys = this.assertSigningKeysConfigured();

    return this.prisma.$transaction(async (tx) => {
      const target = await tx.remoteConfigVersion.findUnique({
        where: { id: targetVersionId },
      });
      if (!target) {
        throw new RemoteConfigError('NOT_FOUND', 404, 'Target rollback version not found.');
      }

      const latest = await tx.remoteConfigVersion.findFirst({
        where: { gameId: target.gameId },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });
      const nextVersionNumber = (latest?.versionNumber ?? 0n) + 1n;

      const canonicalPayload = canonicalJsonStringify(target.payloadJson);
      const payloadSha256 = sha256Hex(canonicalPayload);
      const signatureEd25519 = signPayloadEd25519(canonicalPayload, keys.privateKeyPem);

      const now = new Date();
      const expiresAt = new Date(now.getTime() + input.ttlHours * 3_600_000);

      // Mark currently active published versions as ROLLED_BACK
      await tx.remoteConfigVersion.updateMany({
        where: { gameId: target.gameId, status: 'PUBLISHED' },
        data: { status: 'ROLLED_BACK' },
      });

      // Publish strictly higher monotonic version number to preserve downgrade protection
      const rolledForward = await tx.remoteConfigVersion.create({
        data: {
          gameId: target.gameId,
          versionNumber: nextVersionNumber,
          status: 'PUBLISHED',
          payloadJson: target.payloadJson as Prisma.InputJsonValue,
          payloadSha256,
          signatureEd25519,
          signingKeyId: keys.keyId,
          expiresAt,
          rollbackFromVersionId: target.id,
          createdByUserId: actor.userId,
          approvedByUserId: actor.userId,
          publishedByUserId: actor.userId,
          publishedAt: now,
          notes: `Rollback to v${target.versionNumber} payload: ${input.reason}`,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'REMOTE_CONFIG_ROLLED_BACK',
        resourceType: 'RemoteConfigVersion',
        resourceId: rolledForward.id,
        gameId: target.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          publishedVersionNumber: rolledForward.versionNumber.toString(),
          rolledBackFromVersion: target.versionNumber.toString(),
          reason: input.reason,
        },
      });

      return {
        id: rolledForward.id,
        versionNumber: rolledForward.versionNumber.toString(),
        rolledBackFromVersionNumber: target.versionNumber.toString(),
        status: rolledForward.status,
        publishedAt: rolledForward.publishedAt?.toISOString() ?? null,
      };
    });
  }

  private async authenticateSdkGame(gameKey: string, sdkKeyHeader: string | undefined) {
    const game = await this.prisma.game.findUnique({ where: { gameKey } });
    if (!game) {
      throw new RemoteConfigError('NOT_FOUND', 404, 'Unknown gameKey.');
    }
    if (!sdkKeyHeader || !game.sdkClientKeyHash) {
      throw new RemoteConfigError('UNAUTHORIZED', 401, 'Invalid or missing SDK client key.');
    }
    const providedHash = sha256Hex(sdkKeyHeader);
    if (!timingSafeEqualStrings(providedHash, game.sdkClientKeyHash)) {
      throw new RemoteConfigError('UNAUTHORIZED', 401, 'Invalid SDK client key.');
    }
    return game;
  }

  async getPublishedConfigForSdk(gameKey: string, sdkKeyHeader: string | undefined) {
    const game = await this.authenticateSdkGame(gameKey, sdkKeyHeader);

    const published = await this.prisma.remoteConfigVersion.findFirst({
      where: { gameId: game.id, status: 'PUBLISHED' },
      orderBy: { versionNumber: 'desc' },
    });

    if (!published || !published.signatureEd25519 || !published.signingKeyId) {
      throw new RemoteConfigError(
        'NO_PUBLISHED_CONFIG',
        404,
        'No signed remote configuration has been published for this game yet.',
      );
    }

    const now = new Date();
    if (published.expiresAt && published.expiresAt < now) {
      throw new RemoteConfigError(
        'CONFIG_EXPIRED',
        410,
        'The latest published remote configuration has expired.',
      );
    }

    const canonicalPayload = canonicalJsonStringify(published.payloadJson);

    return {
      gameId: game.id,
      gameKey: game.gameKey,
      versionNumber: published.versionNumber.toString(),
      payloadSha256: published.payloadSha256,
      signingKeyId: published.signingKeyId,
      signatureEd25519: published.signatureEd25519,
      publishedAt: published.publishedAt?.toISOString() ?? null,
      expiresAt: published.expiresAt?.toISOString() ?? null,
      canonicalPayload,
      payload: published.payloadJson,
    };
  }

  async recordSdkConfigAck(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkConfigAckInput,
    ipAddress?: string,
  ) {
    const game = await this.authenticateSdkGame(gameKey, sdkKeyHeader);
    const now = new Date();
    const deviceIdHash = /^[a-f0-9]{64}$/i.test(input.deviceIdHash)
      ? input.deviceIdHash.toLowerCase()
      : sha256Hex(input.deviceIdHash);

    const ack = await this.prisma.deviceConfigAck.create({
      data: {
        gameId: game.id,
        deviceIdHash,
        playerId: input.playerId ?? null,
        appVersion: input.appVersion,
        platform: input.platform,
        configVersion: input.configVersion,
        status: input.status,
        acknowledgedAt: now,
        ipHash: ipAddress ? sha256Hex(ipAddress) : null,
      },
    });

    if (input.status === 'APPLIED') {
      await this.prisma.game.update({
        where: { id: game.id },
        data: {
          lastConfigAckVersion: input.configVersion,
          lastConfigAckAt: now,
          lastHeartbeatAt: now,
        },
      });
    } else if (input.status === 'REJECTED_SIGNATURE' || input.status === 'REJECTED_SCHEMA') {
      await recordAuditEvent(this.prisma, {
        actorEmail: `sdk:${game.gameKey}`,
        action: 'SDK_CONFIG_VERIFICATION_REJECTED',
        resourceType: 'DeviceConfigAck',
        resourceId: ack.id,
        gameId: game.id,
        ipAddress,
        status: 'FAILED',
        newState: {
          status: input.status,
          configVersion: input.configVersion.toString(),
          appVersion: input.appVersion,
          platform: input.platform,
        },
      });
    }

    return {
      ok: true,
      ackId: ack.id,
      status: ack.status,
      configVersion: ack.configVersion.toString(),
      acknowledgedAt: ack.acknowledgedAt.toISOString(),
    };
  }
}
