import {
  type BanScope,
  type BansQuery,
  type ChatReportsQuery,
  type CreateBanInput,
  type ResolveChatReportInput,
  type SdkBanCheckInput,
  type SdkChatReportInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { sha256Hex } from '../../core/secrets/crypto.service.js';
import { authenticateSdkGame } from '../shared/sdk-auth.js';

export interface SafetyActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class SafetyError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CONFLICT',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'SafetyError';
  }
}

export class SafetyService {
  constructor(private readonly prisma: PrismaClient) {}

  private normalizeTarget(scope: BanScope, rawValue: string) {
    const trimmed = rawValue.trim();
    const isPreHashed = /^[a-f0-9]{64}$/i.test(trimmed);
    const hash = isPreHashed ? trimmed.toLowerCase() : sha256Hex(trimmed);

    if (scope === 'PLAYER') {
      return {
        targetValueHash: hash,
        targetDisplayMasked: trimmed.length > 64 ? `${trimmed.slice(0, 64)}...` : trimmed,
      };
    }

    return {
      targetValueHash: hash,
      targetDisplayMasked: `${hash.slice(0, 8)}...${hash.slice(-6)}`,
    };
  }

  async listBans(query: BansQuery) {
    const where: Prisma.BanRecordWhereInput = {};
    if (query.gameId) where.gameId = query.gameId;
    if (query.scope) where.scope = query.scope;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { targetDisplayMasked: { contains: query.search, mode: 'insensitive' } },
        { reason: { contains: query.search, mode: 'insensitive' } },
        { targetValueHash: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.banRecord.count({ where }),
      this.prisma.banRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
          player: { select: { id: true, externalPlayerId: true, displayName: true } },
          issuedByUser: { select: { email: true } },
          revokedByUser: { select: { email: true } },
        },
      }),
    ]);

    return {
      items: rows.map((b) => ({
        id: b.id,
        gameId: b.gameId,
        gameName: b.game?.displayName ?? 'All Games (Global)',
        playerId: b.playerId,
        playerDisplayName: b.player?.displayName ?? null,
        externalPlayerId: b.player?.externalPlayerId ?? null,
        scope: b.scope,
        status: b.status,
        targetDisplayMasked: b.targetDisplayMasked,
        targetValueHash: b.targetValueHash,
        reason: b.reason,
        expiresAt: b.expiresAt?.toISOString() ?? null,
        issuedByEmail: b.issuedByUser?.email ?? null,
        revokedByEmail: b.revokedByUser?.email ?? null,
        revokedAt: b.revokedAt?.toISOString() ?? null,
        revokeReason: b.revokeReason,
        createdAt: b.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async createBan(input: CreateBanInput, actor: SafetyActor) {
    const normalized = this.normalizeTarget(input.scope, input.targetValue);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;

    if (input.gameId) {
      const gameExists = await this.prisma.game.findUnique({
        where: { id: input.gameId },
        select: { id: true },
      });
      if (!gameExists) {
        throw new SafetyError('NOT_FOUND', 404, 'Referenced game not found.');
      }
    }

    let linkedPlayerId = input.playerId ?? null;
    if (linkedPlayerId) {
      const p = await this.prisma.playerProfile.findUnique({
        where: { id: linkedPlayerId },
        select: { id: true },
      });
      if (!p) {
        throw new SafetyError('NOT_FOUND', 404, 'Referenced player profile not found.');
      }
    } else if (input.scope === 'PLAYER') {
      const matched = await this.prisma.playerProfile.findFirst({
        where: {
          externalPlayerId: input.targetValue.trim(),
          ...(input.gameId ? { gameId: input.gameId } : {}),
        },
        select: { id: true },
      });
      linkedPlayerId = matched?.id ?? null;
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const ban = await tx.banRecord.create({
        data: {
          gameId: input.gameId ?? null,
          playerId: linkedPlayerId,
          scope: input.scope,
          status: 'ACTIVE',
          targetValueHash: normalized.targetValueHash,
          targetDisplayMasked: normalized.targetDisplayMasked,
          reason: input.reason,
          expiresAt,
          issuedByUserId: actor.userId,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'SAFETY_BAN_CREATED',
        resourceType: 'BanRecord',
        resourceId: ban.id,
        gameId: ban.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          scope: ban.scope,
          targetDisplayMasked: ban.targetDisplayMasked,
          reason: ban.reason,
          expiresAt: ban.expiresAt?.toISOString() ?? null,
        },
      });

      return ban;
    });

    return {
      id: created.id,
      scope: created.scope,
      status: created.status,
      targetDisplayMasked: created.targetDisplayMasked,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async revokeBan(banId: string, reason: string, actor: SafetyActor) {
    const existing = await this.prisma.banRecord.findUnique({ where: { id: banId } });
    if (!existing) {
      throw new SafetyError('NOT_FOUND', 404, 'Ban record not found.');
    }
    if (existing.status !== 'ACTIVE') {
      throw new SafetyError('CONFLICT', 409, 'Only active bans can be revoked.');
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const ban = await tx.banRecord.update({
        where: { id: banId },
        data: {
          status: 'REVOKED',
          revokedByUserId: actor.userId,
          revokedAt: now,
          revokeReason: reason,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'SAFETY_BAN_REVOKED',
        resourceType: 'BanRecord',
        resourceId: ban.id,
        gameId: ban.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { status: existing.status },
        newState: { status: ban.status, revokeReason: reason },
      });

      return ban;
    });

    return {
      id: updated.id,
      status: updated.status,
      revokedAt: updated.revokedAt?.toISOString() ?? null,
    };
  }

  async checkBanForSdk(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkBanCheckInput,
    ipAddress?: string,
  ) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);
    const now = new Date();
    const candidateConditions: Prisma.BanRecordWhereInput[] = [];

    if (input.externalPlayerId) {
      candidateConditions.push({
        scope: 'PLAYER',
        targetValueHash: sha256Hex(input.externalPlayerId.trim()),
      });
    }
    const rawDevice = input.deviceIdHash ?? input.deviceId;
    if (rawDevice) {
      const devHash = /^[a-f0-9]{64}$/i.test(rawDevice.trim())
        ? rawDevice.trim().toLowerCase()
        : sha256Hex(rawDevice.trim());
      candidateConditions.push({
        scope: 'DEVICE_HASH',
        targetValueHash: devHash,
      });
    }
    const rawIp = input.ipAddress ?? ipAddress;
    if (rawIp) {
      candidateConditions.push({
        scope: 'IP_HASH',
        targetValueHash: sha256Hex(rawIp.trim()),
      });
    }

    const activeBans =
      candidateConditions.length > 0
        ? await this.prisma.banRecord.findMany({
            where: {
              status: 'ACTIVE',
              OR: candidateConditions,
              AND: [
                { OR: [{ gameId: game.id }, { gameId: null }] },
                { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
              ],
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];

    const playerProfile = input.externalPlayerId
      ? await this.prisma.playerProfile.findUnique({
          where: {
            gameId_externalPlayerId: {
              gameId: game.id,
              externalPlayerId: input.externalPlayerId.trim(),
            },
          },
          select: { isMutedUntil: true, isShadowMuted: true },
        })
      : null;

    const muted = Boolean(
      playerProfile?.isMutedUntil && playerProfile.isMutedUntil > now,
    );

    return {
      banned: activeBans.length > 0,
      bans: activeBans.map((b) => ({
        id: b.id,
        scope: b.scope,
        reason: b.reason,
        expiresAt: b.expiresAt?.toISOString() ?? null,
      })),
      chatMuted: muted,
      chatMutedUntil: muted ? playerProfile?.isMutedUntil?.toISOString() ?? null : null,
      chatShadowMuted: playerProfile?.isShadowMuted ?? false,
    };
  }

  async listChatReports(query: ChatReportsQuery) {
    const where: Prisma.ChatModerationReportWhereInput = {};
    if (query.gameId) where.gameId = query.gameId;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { messageText: { contains: query.search, mode: 'insensitive' } },
        { reportedPlayerId: { contains: query.search, mode: 'insensitive' } },
        { reportedPlayerName: { contains: query.search, mode: 'insensitive' } },
        { reportReason: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.chatModerationReport.count({ where }),
      this.prisma.chatModerationReport.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
          resolvedByUser: { select: { email: true } },
        },
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        gameId: r.gameId,
        gameName: r.game.displayName,
        playerId: r.playerId,
        reporterPlayerId: r.reporterPlayerId,
        reportedPlayerId: r.reportedPlayerId,
        reportedPlayerName: r.reportedPlayerName,
        tableKey: r.tableKey,
        messageText: r.messageText,
        reportReason: r.reportReason,
        chatContext: Array.isArray(r.chatContextJson) ? r.chatContextJson : [],
        status: r.status,
        actionTaken: r.actionTaken,
        resolutionNotes: r.resolutionNotes,
        resolvedByEmail: r.resolvedByUser?.email ?? null,
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async resolveChatReport(
    reportId: string,
    input: ResolveChatReportInput,
    actor: SafetyActor,
  ) {
    const existing = await this.prisma.chatModerationReport.findUnique({
      where: { id: reportId },
    });
    if (!existing) {
      throw new SafetyError('NOT_FOUND', 404, 'Chat moderation report not found.');
    }

    const now = new Date();
    const statusMap = {
      MUTE: 'MUTED',
      SHADOW_MUTE: 'SHADOW_MUTED',
      BAN: 'BANNED',
      DISMISS: 'DISMISSED',
    } as const;
    const targetStatus = statusMap[input.action];

    const updated = await this.prisma.$transaction(async (tx) => {
      const report = await tx.chatModerationReport.update({
        where: { id: reportId },
        data: {
          status: targetStatus,
          actionTaken: input.action,
          resolutionNotes: input.resolutionNotes ?? null,
          resolvedByUserId: actor.userId,
          resolvedAt: now,
        },
      });

      const player = existing.playerId
        ? await tx.playerProfile.findUnique({ where: { id: existing.playerId } })
        : await tx.playerProfile.findUnique({
            where: {
              gameId_externalPlayerId: {
                gameId: existing.gameId,
                externalPlayerId: existing.reportedPlayerId,
              },
            },
          });

      if (input.action === 'MUTE' && player) {
        const minutes = input.muteMinutes ?? 60 * 24;
        await tx.playerProfile.update({
          where: { id: player.id },
          data: { isMutedUntil: new Date(now.getTime() + minutes * 60_000) },
        });
      } else if (input.action === 'SHADOW_MUTE' && player) {
        await tx.playerProfile.update({
          where: { id: player.id },
          data: { isShadowMuted: true },
        });
      } else if (input.action === 'BAN') {
        await tx.banRecord.create({
          data: {
            gameId: existing.gameId,
            playerId: player?.id ?? null,
            scope: 'PLAYER',
            status: 'ACTIVE',
            targetValueHash: sha256Hex(existing.reportedPlayerId),
            targetDisplayMasked: existing.reportedPlayerId,
            reason:
              input.resolutionNotes?.trim() ||
              `Chat moderation ban: ${existing.reportReason}`,
            issuedByUserId: actor.userId,
          },
        });
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'CHAT_MODERATION_REPORT_RESOLVED',
        resourceType: 'ChatModerationReport',
        resourceId: report.id,
        gameId: report.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { status: existing.status, actionTaken: existing.actionTaken },
        newState: {
          status: report.status,
          actionTaken: report.actionTaken,
          resolutionNotes: report.resolutionNotes,
        },
      });

      return report;
    });

    return {
      id: updated.id,
      status: updated.status,
      actionTaken: updated.actionTaken,
      resolvedAt: updated.resolvedAt?.toISOString() ?? null,
    };
  }

  async ingestChatReportFromSdk(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkChatReportInput,
  ) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);

    const player = await this.prisma.playerProfile.findUnique({
      where: {
        gameId_externalPlayerId: {
          gameId: game.id,
          externalPlayerId: input.reportedPlayerId.trim(),
        },
      },
      select: { id: true, displayName: true },
    });

    const created = await this.prisma.chatModerationReport.create({
      data: {
        gameId: game.id,
        playerId: player?.id ?? null,
        reporterPlayerId: input.reporterPlayerId.trim(),
        reportedPlayerId: input.reportedPlayerId.trim(),
        reportedPlayerName: input.reportedPlayerName ?? player?.displayName ?? null,
        tableKey: input.tableKey ?? null,
        messageText: input.messageText,
        reportReason: input.reportReason,
        chatContextJson: input.chatContext
          ? (input.chatContext as Prisma.InputJsonValue)
          : undefined,
        status: 'PENDING',
        actionTaken: 'NONE',
      },
    });

    return {
      ok: true,
      reportId: created.id,
      status: created.status,
      createdAt: created.createdAt.toISOString(),
    };
  }
}
