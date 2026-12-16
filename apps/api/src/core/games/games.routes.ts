import type { FastifyInstance } from 'fastify';
import {
  CreateGameSchema,
  ListGamesQuerySchema,
  PERMISSIONS,
  SdkHeartbeatSchema,
  UpdateGameSchema,
  UuidParamSchema,
} from '@ess/shared';
import type { buildAuthGuards } from '../auth/auth.middleware.js';
import { SdkAuthError } from '../../publisher/shared/sdk-auth.js';
import { CoreGamesService } from './games.service.js';

export async function registerCoreGamesRoutes(
  app: FastifyInstance,
  deps: {
    gamesService: CoreGamesService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { gamesService, guards } = deps;

  app.get(
    '/api/v1/games',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.CORE_GAMES_READ)],
    },
    async (request, reply) => {
      const parsed = ListGamesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid query parameters.',
          details: parsed.error.flatten(),
        });
      }
      return gamesService.listGames(parsed.data);
    },
  );

  app.post(
    '/api/v1/games',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.CORE_GAMES_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateGameSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid game registration payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      const created = await gamesService.registerGame(parsed.data, {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
      return reply.code(201).send(created);
    },
  );

  app.get(
    '/api/v1/games/:gameId',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.CORE_GAMES_READ)],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const game = await gamesService.getGameById(params.data.gameId);
      if (!game) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      return game;
    },
  );

  app.patch(
    '/api/v1/games/:gameId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.CORE_GAMES_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const parsed = UpdateGameSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid update payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      const updated = await gamesService.updateGame(params.data.gameId, parsed.data, {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
      if (!updated) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Game not found.' });
      }
      return updated;
    },
  );

  app.post('/api/v1/sdk/games/:gameKey/heartbeat', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const parsed = SdkHeartbeatSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid heartbeat payload.',
        details: parsed.error.flatten(),
      });
    }
    const headerVal = request.headers['x-ess-sdk-key'];
    const sdkKey = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    try {
      return await gamesService.recordSdkHeartbeat(gameKey, sdkKey, parsed.data);
    } catch (err) {
      if (err instanceof SdkAuthError) {
        return reply.code(err.statusCode).send({
          code: err.code,
          message: err.message,
        });
      }
      throw err;
    }
  });
}
