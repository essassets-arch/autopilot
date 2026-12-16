import type { FastifyInstance } from 'fastify';
import { PERMISSIONS } from '@ess/shared';
import type { Redis } from 'ioredis';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { checkRedisHealth } from '../../config/redis.js';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { serializeGameSummary } from '../../core/games/games.service.js';
import type { BackgroundSchedulerService } from '../scheduler/background-scheduler.service.js';

export async function registerPublisherOverviewRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    redis: Redis;
    guards: ReturnType<typeof buildAuthGuards>;
    scheduler?: BackgroundSchedulerService;
  },
): Promise<void> {
  const { prisma, redis, guards, scheduler } = deps;

  async function buildOverviewPayload() {
    const [
      totalGames,
      activeGames,
      connectedProviders,
      totalAdMobApps,
      linkedAdMobApps,
      totalAdUnits,
      pendingApprovals,
      globalPolicy,
      lastSucceededSync,
      recentGames,
      recentAudit,
      connections,
      todayEarningsByCurrency,
      podAgg,
      activeTablesCount,
      walletTxCount,
      pendingChatReportsCount,
      activeBansCount,
      blockedAabGatesCount,
      unityAdsConnections,
      unityAdsAppsCount,
      unityAdsPlacementsCount,
    ] = await Promise.all([
      prisma.game.count(),
      prisma.game.count({ where: { status: 'ACTIVE' } }),
      prisma.googleConnection.count({ where: { status: 'CONNECTED' } }),
      prisma.adMobApp.count(),
      prisma.adMobApp.count({ where: { gameId: { not: null } } }),
      prisma.adMobAdUnit.count(),
      prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      prisma.globalAdPolicy.findUnique({ where: { singletonKey: 'GLOBAL' } }),
      prisma.syncJobRun.findFirst({
        where: { status: 'SUCCEEDED' },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true, provider: true, jobType: true },
      }),
      prisma.game.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 8,
        include: {
          publisherProfile: true,
          adPolicy: { select: { adsEnabled: true, killSwitchActive: true, intensityPreset: true } },
          _count: { select: { adMobApps: true, adPlacements: true, remoteConfigVersions: true } },
        },
      }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.googleConnection.findMany({
        select: {
          id: true,
          provider: true,
          googleAccountEmail: true,
          status: true,
          lastVerifiedAt: true,
          lastErrorCode: true,
        },
      }),
      prisma.adMobDailyMetric.groupBy({
        by: ['currencyCode'],
        where: {
          reportType: 'NETWORK',
          reportDate: new Date(new Date().toISOString().slice(0, 10)),
        },
        _sum: { estimatedEarningsMicros: true },
      }),
      prisma.gameServerPod.aggregate({
        where: { status: { in: ['HEALTHY', 'DEGRADED'] } },
        _sum: { activePlayers: true },
        _count: { id: true },
      }),
      prisma.liveTableSession.count({
        where: { status: { in: ['WAITING', 'ACTIVE'] } },
      }),
      prisma.walletLedgerEntry.count(),
      prisma.chatModerationReport.count({
        where: { status: 'PENDING' },
      }),
      prisma.banRecord.count({
        where: { status: 'ACTIVE' },
      }),
      prisma.preAabReleaseGate.count({
        where: { releaseBlocked: true },
      }),
      prisma.unityAdsConnection.findMany({
        select: {
          id: true,
          organizationId: true,
          organizationName: true,
          status: true,
          lastVerifiedAt: true,
          lastErrorCode: true,
        },
      }),
      prisma.unityAdsApp.count(),
      prisma.unityAdsPlacement.count({ where: { status: 'ACTIVE' } }),
    ]);

    const { buildOverviewBusinessSnapshot } = await import('./business-overview.service.js');
    const businessSnapshot = await buildOverviewBusinessSnapshot(prisma);

    const todayRevenueSummary =
      todayEarningsByCurrency.length > 0
        ? todayEarningsByCurrency
            .map((r) => {
              const micros = r._sum.estimatedEarningsMicros ?? 0n;
              const whole = micros / 1_000_000n;
              const frac = (micros % 1_000_000n).toString().padStart(6, '0').slice(0, 2);
              return `${r.currencyCode} ${whole.toString()}.${frac}`;
            })
            .join(' + ')
        : null;

    return {
      summary: {
        totalGames,
        activeGames,
        connectedGoogleProviders: connectedProviders,
        totalAdMobApps,
        linkedAdMobApps,
        totalAdUnits,
        pendingApprovals,
        globalKillSwitchActive: globalPolicy?.killSwitchActive ?? false,
        adsEnabledGlobally: globalPolicy?.adsEnabled ?? true,
        lastSyncAt: lastSucceededSync?.finishedAt?.toISOString() ?? null,
        onlinePlayersCount: podAgg._sum.activePlayers ?? 0,
        healthyPodsCount: podAgg._count.id ?? 0,
        activeTablesCount,
        walletTransactionsCount: walletTxCount,
        pendingChatReportsCount,
        activeBansCount,
        blockedAabGatesCount,
        unityAdsAppsCount,
        unityAdsPlacementsCount,
      },
      businessOverview: businessSnapshot.businessOverview,
      integrationCoverage: businessSnapshot.integrationCoverage,
      revenueReadiness: {
        adMobConnected: connections.some((c) => c.provider === 'ADMOB' && c.status === 'CONNECTED'),
        playConnected: connections.some((c) => c.provider === 'PLAY' && c.status === 'CONNECTED'),
        ga4Connected: connections.some((c) => c.provider === 'GA4' && c.status === 'CONNECTED'),
        unityAdsConnected: unityAdsConnections.some((c) => c.status === 'CONNECTED'),
        todayEstimatedRevenue: todayRevenueSummary,
        note: todayRevenueSummary
          ? 'Estimated daily AdMob revenue (reconciles until settlement).'
          : 'Connect Google AdMob and run an Analytics sync for live estimated earnings.',
      },
      connections: connections.map((c) => ({
        ...c,
        lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
      })),
      games: recentGames.map(serializeGameSummary),
      recentActivity: recentAudit.map((entry) => ({
        id: entry.id,
        actorEmail: entry.actorEmail,
        action: entry.action,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        gameId: entry.gameId,
        status: entry.status,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  app.get(
    '/api/v1/publisher/overview',
    { preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_READ)] },
    async () => buildOverviewPayload(),
  );

  app.get(
    '/api/v1/publisher/dashboard',
    { preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_READ)] },
    async () => buildOverviewPayload(),
  );

  app.get(
    '/api/v1/publisher/health',
    { preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_READ)] },
    async () => {
      let dbHealthy = false;
      const dbStart = Date.now();
      let dbLatencyMs: number | null = null;
      try {
        await prisma.$queryRaw`SELECT 1`;
        dbHealthy = true;
        dbLatencyMs = Date.now() - dbStart;
      } catch {
        dbHealthy = false;
      }

      const redisStatus = await checkRedisHealth(redis);
      const connections = await prisma.googleConnection.findMany({
        select: {
          id: true,
          provider: true,
          googleAccountEmail: true,
          status: true,
          lastVerifiedAt: true,
          lastErrorCode: true,
          lastErrorMessage: true,
        },
      });
      const unityConnections = await prisma.unityAdsConnection.findMany({
        select: {
          id: true,
          organizationId: true,
          organizationName: true,
          status: true,
          lastVerifiedAt: true,
          lastErrorCode: true,
          lastErrorMessage: true,
        },
      });

      return {
        status: dbHealthy ? 'HEALTHY' : 'DEGRADED',
        checkedAt: new Date().toISOString(),
        dependencies: {
          postgres: { healthy: dbHealthy, latencyMs: dbLatencyMs },
          redis: redisStatus,
        },
        googleConnections: connections.map((c) => ({
          ...c,
          lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
        })),
        unityConnections: unityConnections.map((c) => ({
          ...c,
          lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
        })),
        ...(scheduler ? { scheduler: scheduler.getStatus() } : {}),
      };
    },
  );
}
