import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  AdjustPlayerWalletSchema,
  PERMISSIONS,
  PlayersQuerySchema,
  WalletLedgerQuerySchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { PlayersError, PlayersService } from './players.service.js';

const PlayerIdParamSchema = z.object({ playerId: z.string().uuid() });

function handlePlayersError(err: unknown, reply: FastifyReply) {
  if (err instanceof PlayersError) {
    return reply.code(err.statusCode).send({ code: err.code, message: err.message });
  }
  throw err;
}

export async function registerPlayersRoutes(
  app: FastifyInstance,
  deps: {
    playersService: PlayersService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { playersService, guards } = deps;

  app.get(
    '/api/v1/publisher/players',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAYERS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = PlayersQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid players query.',
          details: parsed.error.flatten(),
        });
      }
      return playersService.listPlayers(parsed.data);
    },
  );

  app.get(
    '/api/v1/publisher/players/ledger',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAYERS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = WalletLedgerQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid wallet ledger query.',
          details: parsed.error.flatten(),
        });
      }
      return playersService.listLedger(parsed.data);
    },
  );

  app.get(
    '/api/v1/publisher/players/:playerId',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAYERS_READ),
      ],
    },
    async (request, reply) => {
      const params = PlayerIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playerId.' });
      }
      try {
        return await playersService.getPlayer360(params.data.playerId);
      } catch (err) {
        return handlePlayersError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/players/:playerId/wallet/adjust',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAYERS_WALLET_ADJUST),
      ],
    },
    async (request, reply) => {
      const params = PlayerIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playerId.' });
      }
      const parsed = AdjustPlayerWalletSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid wallet adjustment payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await playersService.adjustWallet(params.data.playerId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handlePlayersError(err, reply);
      }
    },
  );
}
