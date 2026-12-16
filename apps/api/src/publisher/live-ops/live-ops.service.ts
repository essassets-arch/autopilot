import {
  type LiveTablesQuery,
  type PodsQuery,
  type SdkPodHeartbeatInput,
  type SdkSyncTablesInput,
  type SdkTelemetryEventInput,
  type ServerPodStatus,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { authenticateSdkGame } from '../shared/sdk-auth.js';

export interface LiveOpsActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class LiveOpsError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'VALIDATION_ERROR',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'LiveOpsError';
  }
}

export class LiveOpsService {
  constructor(private readonly prisma: PrismaClient) {}

  async getOverview(gameId?: string) {
    const now = new Date();
    const staleThreshold = new Date(now.getTime() - 2 * 60_000);
    const podWhere: Prisma.GameServerPodWhereInput = gameId ? { gameId } : {};
    const tableWhere: Prisma.LiveTableSessionWhereInput = gameId ? { gameId } : {};

    const [
      allPods,
      activeTablesCount,
      waitingTablesCount,
      recentTables,
      trafficSummary,
      subscriptionPlans,
    ] = await Promise.all([
      this.prisma.gameServerPod.findMany({
        where: podWhere,
        orderBy: { lastHeartbeatAt: 'desc' },
        take: 30,
        include: { game: { select: { id: true, gameKey: true, displayName: true, iconUrl: true } } },
      }),
      this.prisma.liveTableSession.count({
        where: { ...tableWhere, status: 'ACTIVE' },
      }),
      this.prisma.liveTableSession.count({
        where: { ...tableWhere, status: 'WAITING' },
      }),
      this.prisma.liveTableSession.findMany({
        where: { ...tableWhere, status: { in: ['WAITING', 'ACTIVE'] } },
        orderBy: { updatedAt: 'desc' },
        take: 25,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true, iconUrl: true } },
          pod: { select: { id: true, podKey: true, region: true, status: true } },
        },
      }),
      this.getTrafficAndSocialSummary(gameId),
      this.getMrrSummary(gameId),
    ]);

    const onlinePlayersTotal = allPods
      .filter((p) => p.status !== 'OFFLINE')
      .reduce((acc, p) => acc + p.activePlayers, 0);

    const unresponsivePods = allPods.filter(
      (p) =>
        p.status === 'UNRESPONSIVE' ||
        p.status === 'DEGRADED' ||
        (p.status !== 'OFFLINE' && p.lastHeartbeatAt < staleThreshold),
    );

    return {
      summary: {
        onlinePlayersTotal,
        activeTablesCount,
        waitingTablesCount,
        totalPodsCount: allPods.length,
        healthyPodsCount: allPods.filter(
          (p) => p.status === 'HEALTHY' && p.lastHeartbeatAt >= staleThreshold,
        ).length,
        unresponsivePodsCount: unresponsivePods.length,
      },
      pods: allPods.map((p) => this.serializePod(p, staleThreshold)),
      activeTables: recentTables.map((t) => ({
        id: t.id,
        gameId: t.gameId,
        gameKey: t.game.gameKey,
        gameName: t.game.displayName,
        podId: t.podId,
        podKey: t.pod?.podKey ?? null,
        region: t.pod?.region ?? null,
        tableKey: t.tableKey,
        modeKey: t.modeKey,
        status: t.status,
        playerCount: t.playerCount,
        maxPlayers: t.maxPlayers,
        startedAt: t.startedAt.toISOString(),
        endedAt: t.endedAt?.toISOString() ?? null,
        updatedAt: t.updatedAt.toISOString(),
      })),
      traffic: trafficSummary,
      recurringMrr: subscriptionPlans,
    };
  }

  private serializePod(
    pod: {
      id: string;
      gameId: string;
      podKey: string;
      region: string;
      status: ServerPodStatus;
      activePlayers: number;
      activeTables: number;
      cpuPercent: Prisma.Decimal | null;
      memoryPercent: Prisma.Decimal | null;
      latencyMs: number | null;
      appVersion: string | null;
      lastHeartbeatAt: Date;
      updatedAt: Date;
      game: { id: string; gameKey: string; displayName: string; iconUrl: string | null };
    },
    staleThreshold: Date,
  ) {
    const stale = pod.status !== 'OFFLINE' && pod.lastHeartbeatAt < staleThreshold;
    return {
      id: pod.id,
      gameId: pod.gameId,
      gameKey: pod.game.gameKey,
      gameName: pod.game.displayName,
      gameIconUrl: pod.game.iconUrl,
      podKey: pod.podKey,
      region: pod.region,
      status: stale && pod.status === 'HEALTHY' ? 'UNRESPONSIVE' : pod.status,
      reportedStatus: pod.status,
      staleHeartbeat: stale,
      activePlayers: pod.activePlayers,
      activeTables: pod.activeTables,
      cpuPercent: pod.cpuPercent !== null ? Number(pod.cpuPercent) : null,
      memoryPercent: pod.memoryPercent !== null ? Number(pod.memoryPercent) : null,
      latencyMs: pod.latencyMs,
      appVersion: pod.appVersion,
      lastHeartbeatAt: pod.lastHeartbeatAt.toISOString(),
      updatedAt: pod.updatedAt.toISOString(),
    };
  }

  async listPods(query: PodsQuery) {
    const where: Prisma.GameServerPodWhereInput = {};
    if (query.gameId) where.gameId = query.gameId;
    if (query.status) where.status = query.status;
    if (query.region) where.region = query.region;

    const skip = (query.page - 1) * query.pageSize;
    const staleThreshold = new Date(Date.now() - 2 * 60_000);

    const [total, rows] = await Promise.all([
      this.prisma.gameServerPod.count({ where }),
      this.prisma.gameServerPod.findMany({
        where,
        orderBy: { lastHeartbeatAt: 'desc' },
        skip,
        take: query.pageSize,
        include: { game: { select: { id: true, gameKey: true, displayName: true, iconUrl: true } } },
      }),
    ]);

    return {
      items: rows.map((r) => this.serializePod(r, staleThreshold)),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async listTables(query: LiveTablesQuery) {
    const where: Prisma.LiveTableSessionWhereInput = {};
    if (query.gameId) where.gameId = query.gameId;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { tableKey: { contains: query.search, mode: 'insensitive' } },
        { modeKey: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.liveTableSession.count({ where }),
      this.prisma.liveTableSession.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
          pod: { select: { id: true, podKey: true, region: true } },
        },
      }),
    ]);

    return {
      items: rows.map((t) => ({
        id: t.id,
        gameId: t.gameId,
        gameKey: t.game.gameKey,
        gameName: t.game.displayName,
        podId: t.podId,
        podKey: t.pod?.podKey ?? null,
        region: t.pod?.region ?? null,
        tableKey: t.tableKey,
        modeKey: t.modeKey,
        status: t.status,
        playerCount: t.playerCount,
        maxPlayers: t.maxPlayers,
        startedAt: t.startedAt.toISOString(),
        endedAt: t.endedAt?.toISOString() ?? null,
        updatedAt: t.updatedAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async setPodStatus(podId: string, status: ServerPodStatus, actor: LiveOpsActor) {
    const existing = await this.prisma.gameServerPod.findUnique({ where: { id: podId } });
    if (!existing) {
      throw new LiveOpsError('NOT_FOUND', 404, 'Game server pod not found.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const pod = await tx.gameServerPod.update({
        where: { id: podId },
        data: { status },
      });
      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'SERVER_POD_STATUS_UPDATED',
        resourceType: 'GameServerPod',
        resourceId: pod.id,
        gameId: pod.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        previousState: { status: existing.status },
        newState: { status: pod.status },
      });
      return pod;
    });

    return { id: updated.id, status: updated.status, updatedAt: updated.updatedAt.toISOString() };
  }

  async getTrafficAndSocialSummary(gameId?: string, days = 30) {
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - days);
    const where: Prisma.GameMatchStatDailyWhereInput = {
      date: { gte: new Date(since.toISOString().slice(0, 10)) },
      ...(gameId ? { gameId } : {}),
    };

    const [dailyRows, byGame] = await Promise.all([
      this.prisma.gameMatchStatDaily.findMany({
        where,
        orderBy: { date: 'desc' },
        include: { game: { select: { id: true, gameKey: true, displayName: true } } },
      }),
      this.prisma.gameMatchStatDaily.groupBy({
        by: ['gameId'],
        where,
        _sum: {
          downloads: true,
          matchesPlayed: true,
          adsWatched: true,
        },
        _max: {
          activePlayers: true,
        },
      }),
    ]);

    const socialTotals: Record<string, number> = {};
    let totalDownloads = 0;
    let totalMatches = 0;
    let totalAdsWatched = 0;
    let peakActivePlayers = 0;

    for (const row of dailyRows) {
      totalDownloads += row.downloads;
      totalMatches += row.matchesPlayed;
      totalAdsWatched += row.adsWatched;
      if (row.activePlayers > peakActivePlayers) peakActivePlayers = row.activePlayers;
      if (row.socialLoginsJson && typeof row.socialLoginsJson === 'object' && !Array.isArray(row.socialLoginsJson)) {
        for (const [provider, count] of Object.entries(row.socialLoginsJson as Record<string, unknown>)) {
          const num = Number(count);
          if (Number.isFinite(num) && num >= 0) {
            socialTotals[provider] = (socialTotals[provider] ?? 0) + num;
          }
        }
      }
    }

    const gameNames = await this.prisma.game.findMany({
      where: gameId ? { id: gameId } : undefined,
      select: { id: true, gameKey: true, displayName: true },
    });
    const gameMap = new Map(gameNames.map((g) => [g.id, g]));

    return {
      totals: {
        downloads: totalDownloads,
        matchesPlayed: totalMatches,
        adsWatched: totalAdsWatched,
        peakActivePlayers,
        socialLogins: socialTotals,
      },
      byGame: byGame.map((g) => {
        const meta = gameMap.get(g.gameId);
        return {
          gameId: g.gameId,
          gameKey: meta?.gameKey ?? '',
          displayName: meta?.displayName ?? 'Unknown Game',
          downloads: g._sum.downloads ?? 0,
          matchesPlayed: g._sum.matchesPlayed ?? 0,
          adsWatched: g._sum.adsWatched ?? 0,
          peakActivePlayers: g._max.activePlayers ?? 0,
        };
      }),
      dailySeries: dailyRows.slice(0, 60).map((r) => ({
        id: r.id,
        gameId: r.gameId,
        gameName: r.game.displayName,
        date: r.date.toISOString().slice(0, 10),
        downloads: r.downloads,
        matchesPlayed: r.matchesPlayed,
        adsWatched: r.adsWatched,
        activePlayers: r.activePlayers,
        socialLogins: (r.socialLoginsJson as Record<string, number> | null) ?? {},
      })),
    };
  }

  async getMrrSummary(gameId?: string) {
    const where: Prisma.SubscriptionPlanMetricWhereInput = gameId ? { gameId } : {};
    const plans = await this.prisma.subscriptionPlanMetric.findMany({
      where,
      orderBy: [{ mrrMinorUnits: 'desc' }, { updatedAt: 'desc' }],
      include: { game: { select: { id: true, gameKey: true, displayName: true } } },
    });

    const totalsByCurrency: Record<
      string,
      {
        currencyCode: string;
        activeSubscribers: number;
        monthlyMrrMinorUnits: string;
        annualizedArrMinorUnits: string;
      }
    > = {};

    for (const plan of plans) {
      const curr = plan.currencyCode;
      if (!totalsByCurrency[curr]) {
        totalsByCurrency[curr] = {
          currencyCode: curr,
          activeSubscribers: 0,
          monthlyMrrMinorUnits: '0',
          annualizedArrMinorUnits: '0',
        };
      }
      totalsByCurrency[curr].activeSubscribers += plan.activeSubscribers;
      const prevMrr = BigInt(totalsByCurrency[curr].monthlyMrrMinorUnits);
      const nextMrr = prevMrr + plan.mrrMinorUnits;
      totalsByCurrency[curr].monthlyMrrMinorUnits = nextMrr.toString();
      totalsByCurrency[curr].annualizedArrMinorUnits = (nextMrr * 12n).toString();
    }

    return {
      totalsByCurrency: Object.values(totalsByCurrency),
      totalVipSubscribers: plans.reduce((acc, p) => acc + p.activeSubscribers, 0),
      plans: plans.map((p) => ({
        id: p.id,
        gameId: p.gameId,
        gameKey: p.game.gameKey,
        gameName: p.game.displayName,
        planKey: p.planKey,
        planName: p.planName,
        currencyCode: p.currencyCode,
        activeSubscribers: p.activeSubscribers,
        mrrMinorUnits: p.mrrMinorUnits.toString(),
        annualizedArrMinorUnits: (p.mrrMinorUnits * 12n).toString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
    };
  }

  async ingestPodHeartbeat(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkPodHeartbeatInput,
  ) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);
    const now = new Date();

    const [pod] = await this.prisma.$transaction([
      this.prisma.gameServerPod.upsert({
        where: { gameId_podKey: { gameId: game.id, podKey: input.podKey } },
        create: {
          gameId: game.id,
          podKey: input.podKey,
          region: input.region,
          status: input.status,
          activePlayers: input.activePlayers,
          activeTables: input.activeTables,
          cpuPercent: input.cpuPercent ?? null,
          memoryPercent: input.memoryPercent ?? null,
          latencyMs: input.latencyMs ?? null,
          appVersion: input.appVersion ?? null,
          lastHeartbeatAt: now,
          metadata: input.metadata ? (input.metadata as Prisma.InputJsonValue) : undefined,
        },
        update: {
          region: input.region,
          status: input.status,
          activePlayers: input.activePlayers,
          activeTables: input.activeTables,
          cpuPercent: input.cpuPercent ?? undefined,
          memoryPercent: input.memoryPercent ?? undefined,
          latencyMs: input.latencyMs ?? undefined,
          appVersion: input.appVersion ?? undefined,
          lastHeartbeatAt: now,
          ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
        },
      }),
      this.prisma.game.update({
        where: { id: game.id },
        data: { lastHeartbeatAt: now },
      }),
    ]);

    return {
      ok: true,
      podId: pod.id,
      podKey: pod.podKey,
      status: pod.status,
      lastHeartbeatAt: pod.lastHeartbeatAt.toISOString(),
    };
  }

  async syncLiveTables(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkSyncTablesInput,
  ) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);

    return this.prisma.$transaction(async (tx) => {
      const pod = await tx.gameServerPod.upsert({
        where: { gameId_podKey: { gameId: game.id, podKey: input.podKey } },
        create: {
          gameId: game.id,
          podKey: input.podKey,
          status: 'HEALTHY',
          lastHeartbeatAt: new Date(),
        },
        update: { lastHeartbeatAt: new Date() },
      });

      const synced = [];
      for (const t of input.tables) {
        const row = await tx.liveTableSession.upsert({
          where: { gameId_tableKey: { gameId: game.id, tableKey: t.tableKey } },
          create: {
            gameId: game.id,
            podId: pod.id,
            tableKey: t.tableKey,
            modeKey: t.modeKey,
            status: t.status,
            playerCount: t.playerCount,
            maxPlayers: t.maxPlayers,
            startedAt: t.startedAt ? new Date(t.startedAt) : new Date(),
            endedAt: t.endedAt ? new Date(t.endedAt) : null,
          },
          update: {
            podId: pod.id,
            modeKey: t.modeKey,
            status: t.status,
            playerCount: t.playerCount,
            maxPlayers: t.maxPlayers,
            ...(t.endedAt !== undefined
              ? { endedAt: t.endedAt ? new Date(t.endedAt) : null }
              : {}),
          },
        });
        synced.push({ id: row.id, tableKey: row.tableKey, status: row.status });
      }

      return { ok: true, podId: pod.id, tablesSynced: synced.length };
    });
  }

  async ingestTelemetry(
    gameKey: string,
    sdkKeyHeader: string | undefined,
    input: SdkTelemetryEventInput,
  ) {
    const game = await authenticateSdkGame(this.prisma, gameKey, sdkKeyHeader);
    const dateStr = input.date ?? new Date().toISOString().slice(0, 10);
    const statDate = new Date(`${dateStr}T00:00:00.000Z`);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.gameMatchStatDaily.findUnique({
        where: { gameId_date: { gameId: game.id, date: statDate } },
      });

      const mergedLogins: Record<string, number> =
        existing?.socialLoginsJson &&
        typeof existing.socialLoginsJson === 'object' &&
        !Array.isArray(existing.socialLoginsJson)
          ? { ...(existing.socialLoginsJson as Record<string, number>) }
          : {};

      if (input.socialLogins) {
        for (const [provider, count] of Object.entries(input.socialLogins)) {
          mergedLogins[provider] = (mergedLogins[provider] ?? 0) + count;
        }
      }

      const stat = await tx.gameMatchStatDaily.upsert({
        where: { gameId_date: { gameId: game.id, date: statDate } },
        create: {
          gameId: game.id,
          date: statDate,
          downloads: input.downloads,
          matchesPlayed: input.matchesPlayed,
          adsWatched: input.adsWatched,
          activePlayers: input.activePlayers,
          socialLoginsJson: mergedLogins as Prisma.InputJsonValue,
        },
        update: {
          downloads: { increment: input.downloads },
          matchesPlayed: { increment: input.matchesPlayed },
          adsWatched: { increment: input.adsWatched },
          activePlayers: Math.max(existing?.activePlayers ?? 0, input.activePlayers),
          socialLoginsJson: mergedLogins as Prisma.InputJsonValue,
        },
      });

      if (input.subscriptionPlanKey) {
        const existingPlan = await tx.subscriptionPlanMetric.findUnique({
          where: {
            gameId_planKey: { gameId: game.id, planKey: input.subscriptionPlanKey },
          },
        });
        const nextSubs = Math.max(
          0,
          (existingPlan?.activeSubscribers ?? 0) + (input.activeSubscribersDelta ?? 0),
        );
        const nextMrrRaw =
          (existingPlan?.mrrMinorUnits ?? 0n) + BigInt(input.mrrMinorDelta ?? 0);
        const nextMrr = nextMrrRaw < 0n ? 0n : nextMrrRaw;

        await tx.subscriptionPlanMetric.upsert({
          where: {
            gameId_planKey: { gameId: game.id, planKey: input.subscriptionPlanKey },
          },
          create: {
            gameId: game.id,
            planKey: input.subscriptionPlanKey,
            planName: input.subscriptionPlanName ?? input.subscriptionPlanKey,
            currencyCode: input.currencyCode,
            activeSubscribers: nextSubs,
            mrrMinorUnits: nextMrr,
          },
          update: {
            ...(input.subscriptionPlanName ? { planName: input.subscriptionPlanName } : {}),
            currencyCode: input.currencyCode,
            activeSubscribers: nextSubs,
            mrrMinorUnits: nextMrr,
          },
        });
      }

      return {
        ok: true,
        statId: stat.id,
        date: dateStr,
        downloads: stat.downloads,
        matchesPlayed: stat.matchesPlayed,
        adsWatched: stat.adsWatched,
      };
    });
  }
}
