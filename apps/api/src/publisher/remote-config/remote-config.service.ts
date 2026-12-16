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
import { checkGovernanceAdminMfa, getGovernanceSummary } from '../../core/auth/governance.service.js';
import {
  canonicalJsonStringify,
  sha256Hex,
  signPayloadEd25519,
  timingSafeEqualStrings,
  verifyPayloadEd25519,
} from '../../core/secrets/crypto.service.js';
import { AdControlsService } from '../ad-controls/ad-controls.service.js';
import { authenticateSdkGame } from '../shared/sdk-auth.js';
import {
  buildPlacementPayloadMap,
  buildUnityAdsConfigSection,
  isGameplayBannerPlacement,
} from '../shared/placement-payload.js';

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
      | 'SELF_APPROVAL_BLOCKED'
      | 'MFA_REQUIRED_BY_GOVERNANCE'
      | 'SIGNING_KEY_NOT_CONFIGURED'
      | 'APPROVAL_REQUIRED'
      | 'NO_PUBLISHED_CONFIG'
      | 'CONFIG_EXPIRED'
      | 'UNAUTHORIZED'
      | 'GAMEPLAY_BANNER_LOCK_VIOLATION',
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

    const [dbPlacements, unityApps] = await Promise.all([
      this.prisma.adPlacement.findMany({
        where: { gameId },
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
      }),
      this.prisma.unityAdsApp.findMany({
        where: { gameId },
        select: {
          platform: true,
          unityGameId: true,
          testMode: true,
          placements: {
            select: { placementKey: true, adFormat: true, status: true },
          },
        },
      }),
    ]);
    const effective = detail.game.effectivePolicy;
    const placementMap = buildPlacementPayloadMap(dbPlacements, effective);
    const unityAdsSection = buildUnityAdsConfigSection(unityApps, effective);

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
        gameplayBannerLocked: true,
        rewardedRules: effective.customRules,
      },
      placements: placementMap,
      ...(unityAdsSection ? { unityAds: unityAdsSection } : {}),
      liveOps: detail.game.adPolicy.liveOpsConfig,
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
    const [total, versions, latestPublished, deviceAcks, ackGroups, allAcksForAdoption] = await Promise.all([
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
          payloadJson: true,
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
      this.prisma.deviceConfigAck.findMany({
        where: { gameId },
        select: {
          deviceIdHash: true,
          configVersion: true,
          status: true,
          platform: true,
          acknowledgedAt: true,
        },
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

    const distinctDevices = new Set(allAcksForAdoption.map((a) => a.deviceIdHash));
    const latestPublishedStr = latestPublished?.versionNumber.toString() ?? null;
    const adoptedDevicesOnLatest = latestPublishedStr
      ? new Set(
          allAcksForAdoption
            .filter(
              (a) =>
                a.configVersion.toString() === latestPublishedStr && a.status === 'APPLIED',
            )
            .map((a) => a.deviceIdHash),
        ).size
      : 0;

    const acksByVersionMap = new Map<
      string,
      {
        configVersion: string;
        totalAcks: number;
        applied: number;
        rejectedSignature: number;
        rejectedSchema: number;
        offlineCache: number;
        platforms: Set<string>;
        lastAckAt: Date;
      }
    >();
    for (const ack of allAcksForAdoption) {
      const ver = ack.configVersion.toString();
      const entry = acksByVersionMap.get(ver) ?? {
        configVersion: ver,
        totalAcks: 0,
        applied: 0,
        rejectedSignature: 0,
        rejectedSchema: 0,
        offlineCache: 0,
        platforms: new Set<string>(),
        lastAckAt: ack.acknowledgedAt,
      };
      entry.totalAcks++;
      if (ack.status === 'APPLIED') entry.applied++;
      else if (ack.status === 'REJECTED_SIGNATURE') entry.rejectedSignature++;
      else if (ack.status === 'REJECTED_SCHEMA') entry.rejectedSchema++;
      else if (ack.status === 'OFFLINE_CACHE') entry.offlineCache++;
      entry.platforms.add(ack.platform);
      if (ack.acknowledgedAt > entry.lastAckAt) {
        entry.lastAckAt = ack.acknowledgedAt;
      }
      acksByVersionMap.set(ver, entry);
    }

    const topCandidate = versions[0] ?? null;
    let rolloutStage:
      | 'NO_CONFIG'
      | 'DRAFT_ONLY'
      | 'PENDING_APPROVAL'
      | 'APPROVED_READY_TO_PUBLISH'
      | 'PUBLISHED_AWAITING_DEVICES'
      | 'ADOPTED' = 'NO_CONFIG';
    if (latestPublished) {
      rolloutStage = adoptedDevicesOnLatest > 0 ? 'ADOPTED' : 'PUBLISHED_AWAITING_DEVICES';
    } else if (topCandidate) {
      if (topCandidate.status === 'PENDING_APPROVAL') rolloutStage = 'PENDING_APPROVAL';
      else if (topCandidate.status === 'APPROVED') rolloutStage = 'APPROVED_READY_TO_PUBLISH';
      else rolloutStage = 'DRAFT_ONLY';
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
            id: latestPublished.id,
            versionNumber: latestPublished.versionNumber.toString(),
            signingKeyId: latestPublished.signingKeyId,
            payloadSha256: latestPublished.payloadSha256,
            payloadJson: latestPublished.payloadJson,
            publishedAt: latestPublished.publishedAt?.toISOString() ?? null,
            expiresAt: latestPublished.expiresAt?.toISOString() ?? null,
          }
        : null,
      rolloutSummary: {
        rolloutStage,
        latestVersionNumber: topCandidate?.versionNumber.toString() ?? null,
        latestPublishedVersion: latestPublishedStr,
        totalAckReports: allAcksForAdoption.length,
        distinctDevicesAcked: distinctDevices.size,
        latestPublishedAdoptedDevices: adoptedDevicesOnLatest,
        adoptionRatePct:
          distinctDevices.size > 0 && latestPublished
            ? ((adoptedDevicesOnLatest / distinctDevices.size) * 100).toFixed(1)
            : null,
        byVersion: Array.from(acksByVersionMap.values())
          .sort((a, b) => Number(b.configVersion) - Number(a.configVersion))
          .map((e) => ({
            configVersion: e.configVersion,
            totalAcks: e.totalAcks,
            applied: e.applied,
            rejectedSignature: e.rejectedSignature,
            rejectedSchema: e.rejectedSchema,
            offlineCache: e.offlineCache,
            platforms: Array.from(e.platforms),
            lastAckAt: e.lastAckAt.toISOString(),
          })),
      },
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
    const [total, items, governance] = await Promise.all([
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
      getGovernanceSummary(this.prisma),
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
          requestedByUserId: item.requestedByUserId,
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
      governance,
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
    let blockedReason:
      | {
          type: 'SELF_APPROVAL';
          approvalId: string;
          entityType: string;
          mode: string;
          activeApproverCount: number;
        }
      | {
          type: 'MFA_REQUIRED';
          approvalId: string;
          entityType: string;
        }
      | null = null;

    const txResult = await this.prisma.$transaction(async (tx) => {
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

      if (input.decision === 'APPROVED') {
        const mfaCheck = await checkGovernanceAdminMfa(tx, actor.userId);
        if (!mfaCheck.allowed) {
          blockedReason = {
            type: 'MFA_REQUIRED',
            approvalId: approval.id,
            entityType: approval.entityType,
          };
          return null;
        }

        if (approval.requestedByUserId === actor.userId) {
          const governance = await getGovernanceSummary(tx);
          if (governance.dualOperatorEnforcedNow) {
            blockedReason = {
              type: 'SELF_APPROVAL',
              approvalId: approval.id,
              entityType: approval.entityType,
              mode: governance.dualOperatorMode,
              activeApproverCount: governance.activeApproverCount,
            };
            return null;
          }
        }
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

    if (blockedReason) {
      const reason = blockedReason as
        | {
            type: 'SELF_APPROVAL';
            approvalId: string;
            entityType: string;
            mode: string;
            activeApproverCount: number;
          }
        | {
            type: 'MFA_REQUIRED';
            approvalId: string;
            entityType: string;
          };
      if (reason.type === 'MFA_REQUIRED') {
        await recordAuditEvent(this.prisma, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'APPROVAL_MFA_REQUIRED_BLOCKED',
          resourceType: 'ApprovalRequest',
          resourceId: reason.approvalId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          status: 'DENIED',
          metadata: { entityType: reason.entityType },
        });
        throw new RemoteConfigError(
          'MFA_REQUIRED_BY_GOVERNANCE',
          403,
          'Organization governance requires TOTP MFA enabled on your account before approving requests. Enable 2-Step Verification in Settings -> Security.',
        );
      }
      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'APPROVAL_SELF_APPROVAL_BLOCKED',
        resourceType: 'ApprovalRequest',
        resourceId: reason.approvalId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'DENIED',
        metadata: {
          entityType: reason.entityType,
          mode: reason.mode,
          activeApproverCount: reason.activeApproverCount,
        },
      });
      throw new RemoteConfigError(
        'SELF_APPROVAL_BLOCKED',
        403,
        `Dual-operator approval policy (${reason.mode}) prohibits approving your own request when ${reason.activeApproverCount} approver(s) are active or enforcement is locked ON. Ask a second authorized administrator to approve.`,
      );
    }

    return txResult!;
  }

  async publishVersion(
    versionId: string,
    input: PublishRemoteConfigInput,
    actor: RemoteConfigActor,
    callerPermissions: readonly string[],
  ) {
    const keys = this.assertSigningKeysConfigured();
    const mfaCheck = await checkGovernanceAdminMfa(this.prisma, actor.userId);
    if (!mfaCheck.allowed) {
      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'REMOTE_CONFIG_PUBLISH_MFA_BLOCKED',
        resourceType: 'RemoteConfigVersion',
        resourceId: versionId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'DENIED',
      });
      throw new RemoteConfigError(
        'MFA_REQUIRED_BY_GOVERNANCE',
        403,
        'Organization governance requires TOTP MFA enabled on your account before publishing live remote configurations.',
      );
    }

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

      // Enforce hard-locked gameplay banner OFF rule prior to signing/publishing
      const payloadObj =
        version.payloadJson && typeof version.payloadJson === 'object' && !Array.isArray(version.payloadJson)
          ? (version.payloadJson as Record<string, unknown>)
          : null;
      const placementsObj =
        payloadObj?.placements &&
        typeof payloadObj.placements === 'object' &&
        !Array.isArray(payloadObj.placements)
          ? (payloadObj.placements as Record<string, Record<string, unknown>>)
          : {};
      for (const [key, cfg] of Object.entries(placementsObj)) {
        const fmt = typeof cfg?.format === 'string' ? cfg.format : '';
        if (isGameplayBannerPlacement(key, fmt) && cfg?.enabled === true) {
          throw new RemoteConfigError(
            'GAMEPLAY_BANNER_LOCK_VIOLATION',
            409,
            `Gameplay banner placement '${key}' violates hard-locked gameplay banner OFF policy.`,
          );
        }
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

  async getPublishedConfigForSdk(gameKey: string, sdkKeyHeader: string | undefined) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);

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
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);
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

  async getPublishValidationPreview(gameId: string) {
    const [game, latestCandidate, latestPublished, latestAppliedAck, globalPolicy] = await Promise.all([
      this.prisma.game.findUnique({
        where: { id: gameId },
        include: {
          adPolicy: true,
          adMobApps: { select: { id: true, platform: true, googleAppId: true } },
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
      this.prisma.remoteConfigVersion.findFirst({
        where: { gameId, status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] } },
        orderBy: { versionNumber: 'desc' },
      }),
      this.prisma.remoteConfigVersion.findFirst({
        where: { gameId, status: 'PUBLISHED' },
        orderBy: { versionNumber: 'desc' },
      }),
      this.prisma.deviceConfigAck.findFirst({
        where: { gameId, status: 'APPLIED' },
        orderBy: { configVersion: 'desc' },
      }),
      this.prisma.globalAdPolicy.findUnique({ where: { singletonKey: 'GLOBAL' } }),
    ]);

    if (!game) {
      throw new RemoteConfigError('NOT_FOUND', 404, 'Game not found.');
    }

    const activeUnits = game.adPlacements.flatMap((p) =>
      p.mappings.filter((m) => m.active).map((m) => m.adMobAdUnit.googleAdUnitId),
    );
    const hasMappedPlacement = game.adPlacements.some((p) => p.mappings.some((m) => m.active));
    const allUnitsRealFormat =
      activeUnits.length > 0 && activeUnits.every((id) => /^ca-app-pub-\d+\/\d+$/.test(id));
    const killSwitchActive = Boolean(
      globalPolicy?.killSwitchActive || game.adPolicy?.killSwitchActive,
    );

    const inspectVersion = latestCandidate ?? latestPublished;
    const payloadObj =
      inspectVersion?.payloadJson &&
      typeof inspectVersion.payloadJson === 'object' &&
      !Array.isArray(inspectVersion.payloadJson)
        ? (inspectVersion.payloadJson as Record<string, unknown>)
        : {};
    const placementsObj =
      payloadObj.placements &&
      typeof payloadObj.placements === 'object' &&
      !Array.isArray(payloadObj.placements)
        ? (payloadObj.placements as Record<string, Record<string, unknown>>)
        : {};

    let gameplayBannerViolation = false;
    for (const [key, cfg] of Object.entries(placementsObj)) {
      const fmt = typeof cfg?.format === 'string' ? cfg.format : '';
      if (isGameplayBannerPlacement(key, fmt) && cfg?.enabled === true) {
        gameplayBannerViolation = true;
      }
    }

    const signingInfo = this.getSigningKeyInfo();
    const runtimeVerified = Boolean(
      latestPublished &&
        latestAppliedAck &&
        latestAppliedAck.configVersion >= latestPublished.versionNumber,
    );

    const blockingReasons: string[] = [];
    if (game.status === 'ARCHIVED') blockingReasons.push('Game is archived.');
    if (!signingInfo.configured) blockingReasons.push('Server Ed25519 signing keys are not configured.');
    if (gameplayBannerViolation) {
      blockingReasons.push('Gameplay banner ad placement must remain locked OFF.');
    }
    if (!latestCandidate) {
      blockingReasons.push('No pending draft configuration available to publish. Generate a draft first.');
    }

    return {
      game: {
        id: game.id,
        gameKey: game.gameKey,
        displayName: game.displayName,
        status: game.status,
      },
      checks: {
        gameRegistered: game.status !== 'ARCHIVED',
        gameMappingOk: hasMappedPlacement && game.adMobApps.length > 0,
        adUnitIdsValid: allUnitsRealFormat,
        adMobPolicyOk: Boolean(game.adPolicy) && !killSwitchActive,
        gameplayBannerLockedOff: !gameplayBannerViolation,
        signingReady: signingInfo.configured,
      },
      canPublish: blockingReasons.length === 0,
      blockingReasons,
      runtimeVerification: runtimeVerified ? ('VERIFIED' as const) : ('NOT_VERIFIED' as const),
      lastAppliedAck: latestAppliedAck
        ? {
            version: latestAppliedAck.configVersion.toString(),
            platform: latestAppliedAck.platform,
            appVersion: latestAppliedAck.appVersion,
            acknowledgedAt: latestAppliedAck.acknowledgedAt.toISOString(),
          }
        : null,
      candidateVersion: latestCandidate
        ? {
            id: latestCandidate.id,
            versionNumber: latestCandidate.versionNumber.toString(),
            status: latestCandidate.status,
            notes: latestCandidate.notes,
            payloadJson: latestCandidate.payloadJson,
            createdAt: latestCandidate.createdAt.toISOString(),
          }
        : null,
      latestPublished: latestPublished
        ? {
            id: latestPublished.id,
            versionNumber: latestPublished.versionNumber.toString(),
            status: latestPublished.status,
            publishedAt: latestPublished.publishedAt?.toISOString() ?? null,
            payloadJson: latestPublished.payloadJson,
          }
        : null,
    };
  }
}
