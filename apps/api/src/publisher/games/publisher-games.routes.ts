import type { FastifyInstance } from 'fastify';
import { ListGamesQuerySchema, PERMISSIONS, UuidParamSchema } from '@ess/shared';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import type { CoreGamesService } from '../../core/games/games.service.js';

export async function registerPublisherGamesRoutes(
  app: FastifyInstance,
  deps: {
    gamesService: CoreGamesService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { gamesService, guards } = deps;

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
      return gamesService.listGames(parsed.data);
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
      const detail = await gamesService.getGameById(params.data.gameId);
      if (!detail) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      return detail;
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
      const detail = await gamesService.getGameById(params.data.gameId);
      if (!detail) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      return {
        gameId: detail.id,
        gameKey: detail.gameKey,
        publisherProfile: detail.publisherProfile,
        adMobApps: detail.adMobApps,
        playAppLink: detail.playAppLink,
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
}
