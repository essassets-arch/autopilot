import type { FastifyInstance } from 'fastify';
import { ListGamesQuerySchema, PERMISSIONS, UuidParamSchema } from '@ess/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import type { CoreGamesService } from '../../core/games/games.service.js';
import { enrichGamesWithPortfolioMetrics } from './games-readiness.service.js';

export async function registerPublisherGamesRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    gamesService: CoreGamesService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { prisma, gamesService, guards } = deps;

  app.get(
    '/api/v1/publisher/games',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_READ)],
    },
    async (request, reply) => {
      const parsed = ListGamesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid filter parameters.',
          details: parsed.error.flatten(),
        });
      }
      const result = await gamesService.listGames(parsed.data);
      const { byGameId, portfolioComparison } = await enrichGamesWithPortfolioMetrics(prisma);

      return {
        ...result,
        items: result.items.map((item) => ({
          ...item,
          monetizationSnapshot: byGameId.get(item.id) ?? null,
        })),
        portfolioComparison,
      };
    },
  );

  app.get(
    '/api/v1/publisher/games/:gameId',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_READ)],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const [detail, enrichment, unityAdsApps] = await Promise.all([
        gamesService.getGameById(params.data.gameId),
        enrichGamesWithPortfolioMetrics(prisma, [params.data.gameId]),
        prisma.unityAdsApp.findMany({
          where: { gameId: params.data.gameId },
          include: { _count: { select: { placements: true } } },
        }),
      ]);
      if (!detail) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      return {
        ...detail,
        unityAdsApps: unityAdsApps.map((u) => ({
          id: u.id,
          unityAppId: u.unityAppId,
          unityGameId: u.unityGameId,
          displayName: u.displayName,
          platform: u.platform,
          storeId: u.storeId,
          testMode: u.testMode,
          placementsCount: u._count.placements,
          lastSyncedAt: u.lastSyncedAt?.toISOString() ?? null,
        })),
        monetizationSnapshot: enrichment.byGameId.get(detail.id) ?? null,
      };
    },
  );

  app.get(
    '/api/v1/publisher/games/:gameId/integrations',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_READ)],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const [detail, enrichment, unityAdsApps] = await Promise.all([
        gamesService.getGameById(params.data.gameId),
        enrichGamesWithPortfolioMetrics(prisma, [params.data.gameId]),
        prisma.unityAdsApp.findMany({
          where: { gameId: params.data.gameId },
          include: { _count: { select: { placements: true } } },
        }),
      ]);
      if (!detail) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      const snap = enrichment.byGameId.get(detail.id) ?? null;
      return {
        gameId: detail.id,
        gameKey: detail.gameKey,
        publisherProfile: detail.publisherProfile,
        adMobApps: detail.adMobApps,
        playAppLink: detail.playAppLink,
        unityAdsApps: unityAdsApps.map((u) => ({
          id: u.id,
          unityAppId: u.unityAppId,
          unityGameId: u.unityGameId,
          displayName: u.displayName,
          platform: u.platform,
          storeId: u.storeId,
          testMode: u.testMode,
          placementsCount: u._count.placements,
          lastSyncedAt: u.lastSyncedAt?.toISOString() ?? null,
        })),
        readinessChecklist: snap?.readinessChecklist ?? null,
        fixActions: snap?.fixActions ?? [],
      };
    },
  );

  app.get(
    '/api/v1/publisher/games/:gameId/monetization',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_READ)],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const detail = await gamesService.getGameById(params.data.gameId);
      if (!detail) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      return {
        gameId: detail.id,
        adPolicy: detail.adPolicyDetail,
        adPlacements: detail.adPlacements,
        recentConfigs: detail.recentConfigs,
      };
    },
  );

  app.post(
    '/api/v1/publisher/games/sync-icons',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_MANAGE),
      ],
    },
    async (request) => {
      const principal = request.principal!;
      const body = (request.body ?? {}) as { gameId?: string };
      const gameId =
        typeof body.gameId === 'string' && UuidParamSchema.safeParse({ gameId: body.gameId }).success
          ? body.gameId
          : undefined;
      return gamesService.syncPlayStoreIcons(
        {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        },
        gameId,
      );
    },
  );
}
