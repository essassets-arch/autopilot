import crypto from 'node:crypto';
import type {
  CreateAlertRuleInput,
  NotificationsQuery,
  UpdateAlertRuleInput,
  UpdateNotificationStatusInput,
} from '@ess/shared';
import type { AlertSeverity, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';

export interface AlertsActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class AlertsServiceError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'CONFLICT' | 'VALIDATION_ERROR' | 'FORBIDDEN',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AlertsServiceError';
  }
}

interface CandidateAlert {
  dedupKey: string;
  gameId: string | null;
  provider: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  actionHref: string;
  evidenceJson: Prisma.InputJsonValue;
}

function addUtcDays(d: Date, days: number): Date {
  const copy = new Date(d.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export class AlertsService {
  constructor(private readonly prisma: PrismaClient) {}

  async listRules() {
    const rules = await this.prisma.alertRule.findMany({
      orderBy: [{ isSystem: 'desc' }, { severity: 'asc' }, { createdAt: 'desc' }],
      include: {
        game: { select: { id: true, gameKey: true, displayName: true } },
        createdByUser: { select: { email: true } },
        _count: {
          select: {
            events: { where: { status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } } },
          },
        },
      },
    });

    return {
      items: rules.map((r) => ({
        id: r.id,
        ruleKey: r.ruleKey,
        name: r.name,
        description: r.description,
        metricType: r.metricType,
        severity: r.severity,
        gameId: r.gameId,
        game: r.game,
        thresholdNumeric: r.thresholdNumeric,
        lookbackHours: r.lookbackHours,
        cooldownMinutes: r.cooldownMinutes,
        isEnabled: r.isEnabled,
        isSystem: r.isSystem,
        activeAlertCount: r._count.events,
        createdByEmail: r.createdByUser?.email ?? null,
        lastEvaluatedAt: r.lastEvaluatedAt?.toISOString() ?? null,
        lastTriggeredAt: r.lastTriggeredAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    };
  }

  async createRule(input: CreateAlertRuleInput, actor: AlertsActor) {
    if (input.gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: input.gameId } });
      if (!game) throw new AlertsServiceError('NOT_FOUND', 404, 'Target game not found.');
    }

    const ruleKey = `custom_${crypto.randomUUID().slice(0, 18)}`;
    const created = await this.prisma.$transaction(async (tx) => {
      const rule = await tx.alertRule.create({
        data: {
          ruleKey,
          name: input.name,
          description: input.description ?? null,
          metricType: input.metricType,
          severity: input.severity,
          gameId: input.gameId ?? null,
          thresholdNumeric: input.thresholdNumeric,
          lookbackHours: input.lookbackHours,
          cooldownMinutes: input.cooldownMinutes,
          isEnabled: input.isEnabled,
          isSystem: false,
          createdByUserId: actor.userId,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ALERT_RULE_CREATED',
        resourceType: 'AlertRule',
        resourceId: rule.id,
        gameId: rule.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        newState: {
          ruleKey: rule.ruleKey,
          name: rule.name,
          metricType: rule.metricType,
          severity: rule.severity,
          thresholdNumeric: rule.thresholdNumeric,
        },
      });
      return rule;
    });

    return {
      ...created,
      lastEvaluatedAt: null,
      lastTriggeredAt: null,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async updateRule(ruleId: string, input: UpdateAlertRuleInput, actor: AlertsActor) {
    const existing = await this.prisma.alertRule.findUnique({ where: { id: ruleId } });
    if (!existing) throw new AlertsServiceError('NOT_FOUND', 404, 'Alert rule not found.');

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.alertRule.update({
        where: { id: ruleId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.severity !== undefined ? { severity: input.severity } : {}),
          ...(input.thresholdNumeric !== undefined ? { thresholdNumeric: input.thresholdNumeric } : {}),
          ...(input.lookbackHours !== undefined ? { lookbackHours: input.lookbackHours } : {}),
          ...(input.cooldownMinutes !== undefined ? { cooldownMinutes: input.cooldownMinutes } : {}),
          ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ALERT_RULE_UPDATED',
        resourceType: 'AlertRule',
        resourceId: next.id,
        gameId: next.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        previousState: {
          severity: existing.severity,
          thresholdNumeric: existing.thresholdNumeric,
          isEnabled: existing.isEnabled,
        },
        newState: {
          severity: next.severity,
          thresholdNumeric: next.thresholdNumeric,
          isEnabled: next.isEnabled,
        },
      });
      return next;
    });

    return {
      ...updated,
      lastEvaluatedAt: updated.lastEvaluatedAt?.toISOString() ?? null,
      lastTriggeredAt: updated.lastTriggeredAt?.toISOString() ?? null,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteRule(ruleId: string, actor: AlertsActor) {
    const existing = await this.prisma.alertRule.findUnique({ where: { id: ruleId } });
    if (!existing) throw new AlertsServiceError('NOT_FOUND', 404, 'Alert rule not found.');
    if (existing.isSystem) {
      throw new AlertsServiceError(
        'CONFLICT',
        409,
        'System alert rules cannot be deleted; disable the rule instead.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.alertRule.delete({ where: { id: ruleId } });
      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ALERT_RULE_DELETED',
        resourceType: 'AlertRule',
        resourceId: ruleId,
        gameId: existing.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        previousState: { name: existing.name, metricType: existing.metricType },
      });
    });

    return { deleted: true, ruleId };
  }

  async listNotifications(query: NotificationsQuery) {
    const where: Prisma.NotificationEventWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.unreadOnly ? { isRead: false } : {}),
      ...(query.gameId ? { gameId: query.gameId } : {}),
    };

    const [items, unreadCount, openBySeverity] = await Promise.all([
      this.prisma.notificationEvent.findMany({
        where,
        orderBy: [{ triggeredAt: 'desc' }],
        take: query.limit,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
          rule: { select: { id: true, name: true, metricType: true } },
          acknowledgedByUser: { select: { email: true } },
        },
      }),
      this.prisma.notificationEvent.count({
        where: { isRead: false, status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } },
      }),
      this.prisma.notificationEvent.groupBy({
        by: ['severity'],
        where: { status: { in: ['ACTIVE', 'ACKNOWLEDGED'] } },
        _count: { _all: true },
      }),
    ]);

    const severityCounts = {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      INFO: 0,
    };
    let activeCount = 0;
    for (const row of openBySeverity) {
      severityCounts[row.severity] = row._count._all;
      activeCount += row._count._all;
    }

    return {
      unreadCount,
      activeCount,
      severityCounts,
      items: items.map((e) => ({
        id: e.id,
        ruleId: e.ruleId,
        ruleName: e.rule?.name ?? null,
        metricType: e.rule?.metricType ?? null,
        gameId: e.gameId,
        game: e.game,
        provider: e.provider,
        severity: e.severity,
        status: e.status,
        title: e.title,
        message: e.message,
        actionHref: e.actionHref,
        evidence: e.evidenceJson,
        isRead: e.isRead,
        readAt: e.readAt?.toISOString() ?? null,
        acknowledgedByEmail: e.acknowledgedByUser?.email ?? null,
        acknowledgedAt: e.acknowledgedAt?.toISOString() ?? null,
        resolvedAt: e.resolvedAt?.toISOString() ?? null,
        triggeredAt: e.triggeredAt.toISOString(),
      })),
    };
  }

  async updateNotification(
    eventId: string,
    input: UpdateNotificationStatusInput,
    actor: AlertsActor,
  ) {
    const existing = await this.prisma.notificationEvent.findUnique({ where: { id: eventId } });
    if (!existing) throw new AlertsServiceError('NOT_FOUND', 404, 'Notification event not found.');

    const now = new Date();
    const data: Prisma.NotificationEventUpdateInput = {};

    if (input.isRead !== undefined) {
      data.isRead = input.isRead;
      data.readAt = input.isRead ? (existing.readAt ?? now) : null;
    }

    if (input.status === 'ACKNOWLEDGED') {
      data.status = 'ACKNOWLEDGED';
      data.acknowledgedByUser = { connect: { id: actor.userId } };
      data.acknowledgedAt = existing.acknowledgedAt ?? now;
      data.isRead = true;
      data.readAt = existing.readAt ?? now;
    } else if (input.status === 'RESOLVED') {
      data.status = 'RESOLVED';
      data.resolvedAt = existing.resolvedAt ?? now;
      data.acknowledgedByUser = { connect: { id: actor.userId } };
      data.acknowledgedAt = existing.acknowledgedAt ?? now;
      data.isRead = true;
      data.readAt = existing.readAt ?? now;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.notificationEvent.update({
        where: { id: eventId },
        data,
      });

      if (input.status) {
        await recordAuditEvent(tx, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: `NOTIFICATION_${input.status}`,
          resourceType: 'NotificationEvent',
          resourceId: next.id,
          gameId: next.gameId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          previousState: { status: existing.status },
          newState: { status: next.status },
        });
      }

      return next;
    });

    return {
      id: updated.id,
      status: updated.status,
      isRead: updated.isRead,
      readAt: updated.readAt?.toISOString() ?? null,
      acknowledgedAt: updated.acknowledgedAt?.toISOString() ?? null,
      resolvedAt: updated.resolvedAt?.toISOString() ?? null,
    };
  }

  async markAllRead() {
    const now = new Date();
    const res = await this.prisma.notificationEvent.updateMany({
      where: { isRead: false },
      data: { isRead: true, readAt: now },
    });
    return { markedReadCount: res.count };
  }

  private async upsertIncident(ruleId: string, cooldownMinutes: number, cand: CandidateAlert, now: Date) {
    const existing = await this.prisma.notificationEvent.findUnique({
      where: { dedupKey: cand.dedupKey },
    });

    if (existing) {
      if (existing.status === 'ACTIVE' || existing.status === 'ACKNOWLEDGED') {
        await this.prisma.notificationEvent.update({
          where: { id: existing.id },
          data: {
            severity: cand.severity,
            title: cand.title,
            message: cand.message,
            actionHref: cand.actionHref,
            evidenceJson: cand.evidenceJson,
          },
        });
        return { opened: false, updatedOpen: true };
      }

      if (existing.status === 'RESOLVED' && existing.resolvedAt) {
        const cooldownEnd = existing.resolvedAt.getTime() + cooldownMinutes * 60_000;
        if (now.getTime() < cooldownEnd) {
          return { opened: false, updatedOpen: false };
        }
      }

      await this.prisma.notificationEvent.update({
        where: { id: existing.id },
        data: {
          ruleId,
          gameId: cand.gameId,
          provider: cand.provider,
          severity: cand.severity,
          status: 'ACTIVE',
          title: cand.title,
          message: cand.message,
          actionHref: cand.actionHref,
          evidenceJson: cand.evidenceJson,
          isRead: false,
          readAt: null,
          acknowledgedByUserId: null,
          acknowledgedAt: null,
          resolvedAt: null,
          triggeredAt: now,
        },
      });
      return { opened: true, updatedOpen: false };
    }

    await this.prisma.notificationEvent.create({
      data: {
        ruleId,
        gameId: cand.gameId,
        provider: cand.provider,
        severity: cand.severity,
        status: 'ACTIVE',
        dedupKey: cand.dedupKey,
        title: cand.title,
        message: cand.message,
        actionHref: cand.actionHref,
        evidenceJson: cand.evidenceJson,
        isRead: false,
        triggeredAt: now,
      },
    });
    return { opened: true, updatedOpen: false };
  }

  async evaluateAlerts(actor?: AlertsActor) {
    const now = new Date();
    const rules = await this.prisma.alertRule.findMany({
      where: { isEnabled: true },
      orderBy: { createdAt: 'asc' },
    });

    const [
      googleConnections,
      unityConnections,
      latestUnitySyncRun,
      latestSyncJobs,
      games,
    ] = await Promise.all([
      this.prisma.googleConnection.findMany({
        select: {
          id: true,
          provider: true,
          googleAccountEmail: true,
          status: true,
          lastVerifiedAt: true,
          lastErrorCode: true,
          lastErrorMessage: true,
        },
      }),
      this.prisma.unityAdsConnection.findMany({
        select: {
          id: true,
          organizationId: true,
          organizationName: true,
          status: true,
          lastSyncedAt: true,
          lastStatsSyncedAt: true,
          lastErrorCode: true,
          lastErrorMessage: true,
        },
      }),
      this.prisma.unityAdsSyncRun.findFirst({
        orderBy: { startedAt: 'desc' },
        select: {
          id: true,
          status: true,
          errorCode: true,
          errorMessage: true,
          startedAt: true,
          finishedAt: true,
        },
      }),
      this.prisma.syncJobRun.findMany({
        orderBy: { startedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          provider: true,
          jobType: true,
          gameId: true,
          status: true,
          errorCode: true,
          errorMessage: true,
          startedAt: true,
          finishedAt: true,
        },
      }),
      this.prisma.game.findMany({
        where: { status: { in: ['ACTIVE', 'PAUSED'] } },
        select: {
          id: true,
          gameKey: true,
          displayName: true,
          status: true,
          lastHeartbeatAt: true,
          adMobApps: { select: { id: true } },
          unityAdsApps: { select: { id: true } },
          remoteConfigVersions: {
            where: { status: 'PUBLISHED' },
            take: 1,
            select: { id: true },
          },
          playAppLink: { select: { id: true, packageName: true, lastSyncedAt: true } },
        },
      }),
    ]);

    const gameMap = new Map(games.map((g) => [g.id, g]));
    let evaluatedRules = 0;
    let openedEvents = 0;
    let resolvedEvents = 0;

    for (const rule of rules) {
      evaluatedRules++;
      const lookbackSince = new Date(now.getTime() - rule.lookbackHours * 3_600_000);
      const candidates: CandidateAlert[] = [];

      if (rule.metricType === 'ADMOB_DISCONNECTED') {
        for (const conn of googleConnections.filter((c) => c.provider === 'ADMOB')) {
          if (conn.status !== 'CONNECTED') {
            candidates.push({
              dedupKey: `rule:${rule.id}:admob-conn:${conn.id}`,
              gameId: null,
              provider: 'ADMOB',
              severity: rule.severity,
              title: `AdMob OAuth ${conn.status}: ${conn.googleAccountEmail}`,
              message:
                conn.lastErrorMessage ??
                `Connected AdMob account ${conn.googleAccountEmail} is ${conn.status}. Reauthorize OAuth to resume reporting sync.`,
              actionHref: '/super-admin/publisher/admob',
              evidenceJson: {
                connectionId: conn.id,
                email: conn.googleAccountEmail,
                status: conn.status,
                lastErrorCode: conn.lastErrorCode,
              },
            });
          }
        }
      } else if (rule.metricType === 'UNITY_ADS_SYNC_ERROR') {
        for (const uc of unityConnections) {
          const runFailed = latestUnitySyncRun?.status === 'FAILED';
          if (uc.status !== 'CONNECTED' || uc.lastErrorCode || runFailed) {
            candidates.push({
              dedupKey: `rule:${rule.id}:unity:${uc.id}`,
              gameId: null,
              provider: 'UNITY_ADS',
              severity: rule.severity,
              title: `Unity Ads Org ${uc.organizationId} Sync Error`,
              message:
                uc.lastErrorMessage ??
                latestUnitySyncRun?.errorMessage ??
                `Unity Ads organization ${uc.organizationId} reported status ${uc.status}. Check credentials and retry stats sync.`,
              actionHref: '/super-admin/publisher/unity-ads?tab=sync',
              evidenceJson: {
                organizationId: uc.organizationId,
                status: uc.status,
                lastErrorCode: uc.lastErrorCode ?? latestUnitySyncRun?.errorCode ?? null,
              },
            });
          }
        }
      } else if (rule.metricType === 'PLAY_SYNC_ERROR') {
        const latestByPlayGame = new Map<string, (typeof latestSyncJobs)[number]>();
        for (const job of latestSyncJobs) {
          if (job.provider !== 'PLAY') continue;
          const k = job.gameId ?? 'portfolio';
          if (!latestByPlayGame.has(k)) latestByPlayGame.set(k, job);
        }
        const partialGames: string[] = [];
        for (const [key, job] of latestByPlayGame.entries()) {
          const g = job.gameId ? gameMap.get(job.gameId) : null;
          if (rule.gameId && job.gameId !== rule.gameId) continue;
          if (job.status === 'FAILED') {
            candidates.push({
              dedupKey: `rule:${rule.id}:play-fail:${key}`,
              gameId: job.gameId,
              provider: 'PLAY',
              severity: rule.severity,
              title: `Play Sync Failed${g ? `: ${g.displayName}` : ''}`,
              message: job.errorMessage ?? 'Google Play sync job failed. Inspect Play connection and retry sync.',
              actionHref: '/super-admin/publisher/google-play',
              evidenceJson: { jobId: job.id, status: job.status, errorCode: job.errorCode },
            });
          } else if (job.status === 'PARTIAL') {
            partialGames.push(g?.displayName ?? key);
          }
        }
        if (partialGames.length > 0) {
          candidates.push({
            dedupKey: `rule:${rule.id}:play-partial-summary`,
            gameId: null,
            provider: 'PLAY',
            severity: 'MEDIUM',
            title: `Play Vitals Partial Freshness on ${partialGames.length} App(s)`,
            message: `Store tracks & reviews synced, while Play Reporting Vitals returned a freshness lag note for: ${partialGames.slice(0, 4).join(', ')}${partialGames.length > 4 ? ` (+${partialGames.length - 4} more)` : ''}.`,
            actionHref: '/super-admin/publisher/google-play?tab=portfolio',
            evidenceJson: { partialCount: partialGames.length, games: partialGames },
          });
        }
      } else if (rule.metricType === 'SYNC_DELAYED_HOURS') {
        const cutoffMs = now.getTime() - rule.thresholdNumeric * 3_600_000;
        const providerLastSuccess = new Map<string, Date>();
        for (const j of latestSyncJobs) {
          if (j.status === 'SUCCEEDED' || j.status === 'PARTIAL') {
            const dt = j.finishedAt ?? j.startedAt;
            const prev = providerLastSuccess.get(j.provider);
            if (!prev || dt > prev) providerLastSuccess.set(j.provider, dt);
          }
        }
        if (googleConnections.some((c) => c.provider === 'ADMOB' && c.status === 'CONNECTED')) {
          const dt = providerLastSuccess.get('ADMOB') ?? null;
          if (!dt || dt.getTime() < cutoffMs) {
            candidates.push({
              dedupKey: `rule:${rule.id}:delayed:ADMOB`,
              gameId: null,
              provider: 'ADMOB',
              severity: rule.severity,
              title: `AdMob Sync Delayed (>${rule.thresholdNumeric}h)`,
              message: dt
                ? `Last successful AdMob sync finished at ${dt.toISOString()}. Trigger a manual sync to refresh daily reporting.`
                : 'No recorded AdMob sync run found yet.',
              actionHref: '/super-admin/settings?tab=health',
              evidenceJson: { lastSuccessAt: dt?.toISOString() ?? null, thresholdHours: rule.thresholdNumeric },
            });
          }
        }
        for (const uc of unityConnections.filter((u) => u.status === 'CONNECTED')) {
          const dt = uc.lastSyncedAt ?? uc.lastStatsSyncedAt;
          if (!dt || dt.getTime() < cutoffMs) {
            candidates.push({
              dedupKey: `rule:${rule.id}:delayed:UNITY:${uc.id}`,
              gameId: null,
              provider: 'UNITY_ADS',
              severity: rule.severity,
              title: `Unity Ads Sync Delayed (>${rule.thresholdNumeric}h)`,
              message: dt
                ? `Unity Ads Org ${uc.organizationId} last synced at ${dt.toISOString()}.`
                : `Unity Ads Org ${uc.organizationId} has not completed a sync yet.`,
              actionHref: '/super-admin/settings?tab=health',
              evidenceJson: { lastSyncedAt: dt?.toISOString() ?? null, thresholdHours: rule.thresholdNumeric },
            });
          }
        }
      } else if (rule.metricType === 'GAME_HEARTBEAT_STALE_HOURS') {
        const cutoffMs = now.getTime() - rule.thresholdNumeric * 3_600_000;
        for (const g of games) {
          if (rule.gameId && g.id !== rule.gameId) continue;
          if (g.lastHeartbeatAt && g.lastHeartbeatAt.getTime() < cutoffMs) {
            candidates.push({
              dedupKey: `rule:${rule.id}:hb:${g.id}`,
              gameId: g.id,
              provider: 'SDK',
              severity: rule.severity,
              title: `Stale Unity SDK Heartbeat: ${g.displayName}`,
              message: `Last runtime heartbeat was ${g.lastHeartbeatAt.toISOString()}, exceeding ${rule.thresholdNumeric}h threshold.`,
              actionHref: `/super-admin/publisher/games/${g.id}?tab=activity`,
              evidenceJson: { lastHeartbeatAt: g.lastHeartbeatAt.toISOString(), thresholdHours: rule.thresholdNumeric },
            });
          }
        }
      } else if (rule.metricType === 'CONFIG_ACK_REJECTION_COUNT') {
        const ackRejects = await this.prisma.deviceConfigAck.groupBy({
          by: ['gameId', 'status'],
          where: {
            acknowledgedAt: { gte: lookbackSince },
            status: { in: ['REJECTED_SIGNATURE', 'REJECTED_SCHEMA'] },
            ...(rule.gameId ? { gameId: rule.gameId } : {}),
          },
          _count: { _all: true },
        });
        const totalByGame = new Map<string, number>();
        for (const row of ackRejects) {
          totalByGame.set(row.gameId, (totalByGame.get(row.gameId) ?? 0) + row._count._all);
        }
        for (const [gameId, count] of totalByGame.entries()) {
          if (count >= rule.thresholdNumeric) {
            const g = gameMap.get(gameId);
            candidates.push({
              dedupKey: `rule:${rule.id}:ack-reject:${gameId}`,
              gameId,
              provider: 'REMOTE_CONFIG',
              severity: rule.severity,
              title: `Remote Config Signature/Schema Rejections: ${g?.displayName ?? gameId}`,
              message: `${count} device ACK rejection(s) reported in the last ${rule.lookbackHours}h. Verify Ed25519 public key & schema compatibility.`,
              actionHref: `/super-admin/publisher/games/${gameId}?tab=config`,
              evidenceJson: { rejectionCount: count, lookbackHours: rule.lookbackHours },
            });
          }
        }
      } else if (rule.metricType === 'CRASH_RATE_PPM' || rule.metricType === 'ANR_RATE_PPM') {
        const vitalsRows = await this.prisma.playVitalsDaily.findMany({
          where: {
            metricDate: { gte: lookbackSince },
            ...(rule.gameId ? { playAppLink: { gameId: rule.gameId } } : {}),
          },
          orderBy: { metricDate: 'desc' },
          include: {
            playAppLink: { select: { gameId: true, packageName: true } },
          },
        });
        const worstByGame = new Map<string, { ppm: number; packageName: string; date: string }>();
        for (const v of vitalsRows) {
          const ppm =
            rule.metricType === 'CRASH_RATE_PPM'
              ? Math.max(v.crashRatePpm ?? 0, v.userPerceivedCrashRatePpm ?? 0)
              : Math.max(v.anrRatePpm ?? 0, v.userPerceivedAnrRatePpm ?? 0);
          const gid = v.playAppLink.gameId;
          const prev = worstByGame.get(gid);
          if (!prev || ppm > prev.ppm) {
            worstByGame.set(gid, {
              ppm,
              packageName: v.playAppLink.packageName,
              date: v.metricDate.toISOString().slice(0, 10),
            });
          }
        }
        for (const [gid, worst] of worstByGame.entries()) {
          if (worst.ppm >= rule.thresholdNumeric) {
            const g = gameMap.get(gid);
            const pct = (worst.ppm / 10_000).toFixed(2);
            const label = rule.metricType === 'CRASH_RATE_PPM' ? 'Crash Rate' : 'ANR Rate';
            candidates.push({
              dedupKey: `rule:${rule.id}:vitals:${rule.metricType}:${gid}`,
              gameId: gid,
              provider: 'PLAY',
              severity: rule.severity,
              title: `${label} Alert (${pct}%): ${g?.displayName ?? worst.packageName}`,
              message: `Synced Android Vitals ${label.toLowerCase()} reached ${pct}% (${worst.ppm} PPM) on ${worst.date}.`,
              actionHref: '/super-admin/publisher/google-play?tab=vitals',
              evidenceJson: { ppm: worst.ppm, thresholdPpm: rule.thresholdNumeric, metricDate: worst.date },
            });
          }
        }
      } else if (rule.metricType === 'ZERO_IMPRESSIONS_HOURS') {
        const sinceDate = new Date(Date.UTC(lookbackSince.getUTCFullYear(), lookbackSince.getUTCMonth(), lookbackSince.getUTCDate()));
        const publishedGames = games.filter(
          (g) =>
            (!rule.gameId || g.id === rule.gameId) &&
            g.remoteConfigVersions.length > 0 &&
            (g.adMobApps.length > 0 || g.unityAdsApps.length > 0),
        );
        if (publishedGames.length > 0) {
          const [adMobSums, unitySums] = await Promise.all([
            this.prisma.adMobDailyMetric.groupBy({
              by: ['gameId'],
              where: {
                reportType: 'NETWORK',
                reportDate: { gte: sinceDate },
                gameId: { in: publishedGames.map((g) => g.id) },
              },
              _sum: { impressions: true },
            }),
            this.prisma.unityAdsDailyMetric.groupBy({
              by: ['gameId'],
              where: {
                reportDate: { gte: sinceDate },
                gameId: { in: publishedGames.map((g) => g.id) },
              },
              _sum: { starts: true },
            }),
          ]);
          const imprByGame = new Map(adMobSums.map((r) => [r.gameId!, r._sum.impressions ?? 0n]));
          const startByGame = new Map(unitySums.map((r) => [r.gameId!, r._sum.starts ?? 0n]));
          for (const g of publishedGames) {
            const totalDelivery = (imprByGame.get(g.id) ?? 0n) + (startByGame.get(g.id) ?? 0n);
            if (totalDelivery === 0n) {
              candidates.push({
                dedupKey: `rule:${rule.id}:zero-impr:${g.id}`,
                gameId: g.id,
                provider: 'ADMOB',
                severity: rule.severity,
                title: `Zero Ad Delivery (${rule.lookbackHours}h): ${g.displayName}`,
                message: `${g.displayName} has a PUBLISHED config & linked ad network, yet recorded 0 AdMob impressions and 0 Unity starts over the last ${rule.lookbackHours}h.`,
                actionHref: `/super-admin/publisher/games/${g.id}?tab=monetization`,
                evidenceJson: { lookbackHours: rule.lookbackHours },
              });
            }
          }
        }
      } else if (rule.metricType === 'REVENUE_DROP_PCT') {
        // Compare the latest completed UTC day against trailing 7-day average prior to it
        const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const start10d = addUtcDays(todayUtc, -10);
        const yesterdayUtc = addUtcDays(todayUtc, -1);

        const [adMobDaily, unityDaily] = await Promise.all([
          this.prisma.adMobDailyMetric.groupBy({
            by: ['reportDate'],
            where: {
              reportType: 'NETWORK',
              currencyCode: 'USD',
              reportDate: { gte: start10d, lte: yesterdayUtc },
              ...(rule.gameId ? { gameId: rule.gameId } : {}),
            },
            _sum: { estimatedEarningsMicros: true },
          }),
          this.prisma.unityAdsDailyMetric.groupBy({
            by: ['reportDate'],
            where: {
              reportDate: { gte: start10d, lte: yesterdayUtc },
              ...(rule.gameId ? { gameId: rule.gameId } : {}),
            },
            _sum: { estimatedRevenueMicros: true },
          }),
        ]);

        const dayMap = new Map<string, bigint>();
        for (const r of adMobDaily) {
          const iso = r.reportDate.toISOString().slice(0, 10);
          dayMap.set(iso, (dayMap.get(iso) ?? 0n) + (r._sum.estimatedEarningsMicros ?? 0n));
        }
        for (const r of unityDaily) {
          const iso = r.reportDate.toISOString().slice(0, 10);
          dayMap.set(iso, (dayMap.get(iso) ?? 0n) + (r._sum.estimatedRevenueMicros ?? 0n));
        }

        const sortedDays = Array.from(dayMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        if (sortedDays.length >= 4) {
          const latest = sortedDays[sortedDays.length - 1]!;
          const baselineDays = sortedDays.slice(-8, -1);
          const baselineSum = baselineDays.reduce((acc, item) => acc + item[1], 0n);
          const baselineAvgMicros = Number(baselineSum) / baselineDays.length;
          // Require meaningful baseline >= $1.00/day to prevent false alerts on micro noise
          if (baselineAvgMicros >= 1_000_000) {
            const latestMicros = Number(latest[1]);
            const dropPct = ((baselineAvgMicros - latestMicros) / baselineAvgMicros) * 100;
            if (dropPct >= rule.thresholdNumeric) {
              candidates.push({
                dedupKey: `rule:${rule.id}:rev-drop:${rule.gameId ?? 'portfolio'}`,
                gameId: rule.gameId,
                provider: 'ADMOB',
                severity: rule.severity,
                title: `Revenue Drop ${dropPct.toFixed(1)}% on ${latest[0]}`,
                message: `Combined AdMob + Unity USD revenue on ${latest[0]} was $${(latestMicros / 1_000_000).toFixed(2)} vs trailing daily avg $${(baselineAvgMicros / 1_000_000).toFixed(2)}.`,
                actionHref: '/super-admin/publisher/analytics?tab=networks',
                evidenceJson: {
                  reportDate: latest[0],
                  latestUsd: Number((latestMicros / 1_000_000).toFixed(2)),
                  baselineAvgUsd: Number((baselineAvgMicros / 1_000_000).toFixed(2)),
                  dropPct: Number(dropPct.toFixed(1)),
                },
              });
            }
          }
        }
      }

      const activeDedupKeys = new Set(candidates.map((c) => c.dedupKey));
      let anyTriggeredForRule = false;
      for (const cand of candidates) {
        const res = await this.upsertIncident(rule.id, rule.cooldownMinutes, cand, now);
        if (res.opened) openedEvents++;
        anyTriggeredForRule = true;
      }

      // Auto-resolve previously open alerts for this rule when conditions clear
      const openForRule = await this.prisma.notificationEvent.findMany({
        where: {
          ruleId: rule.id,
          status: { in: ['ACTIVE', 'ACKNOWLEDGED'] },
        },
        select: { id: true, dedupKey: true },
      });
      const toResolveIds = openForRule
        .filter((e) => !activeDedupKeys.has(e.dedupKey))
        .map((e) => e.id);
      if (toResolveIds.length > 0) {
        const res = await this.prisma.notificationEvent.updateMany({
          where: { id: { in: toResolveIds } },
          data: { status: 'RESOLVED', resolvedAt: now },
        });
        resolvedEvents += res.count;
      }

      await this.prisma.alertRule.update({
        where: { id: rule.id },
        data: {
          lastEvaluatedAt: now,
          ...(anyTriggeredForRule ? { lastTriggeredAt: now } : {}),
        },
      });
    }

    if (actor) {
      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'ALERTS_EVALUATED',
        resourceType: 'AlertRule',
        metadata: { evaluatedRules, openedEvents, resolvedEvents },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
    }

    return {
      evaluatedRules,
      openedEvents,
      resolvedEvents,
      evaluatedAt: now.toISOString(),
    };
  }
}
