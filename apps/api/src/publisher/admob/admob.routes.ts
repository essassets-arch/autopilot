import type { FastifyInstance } from 'fastify';
import {
  CreateAdMobAdUnitSchema,
  CreateAdMobAppSchema,
  CreateAdUnitMappingSchema,
  CreateMediationGroupSchema,
  MapAdMobAppToGameSchema,
  MapAdUnitPlacementSchema,
  PERMISSIONS,
  SyncAdMobSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { AdMobApiError } from './admob-api.client.js';
import { AdMobService } from './admob.service.js';
import { GoogleOAuthError, OAuthConfigurationError } from '../google-auth/google-oauth.service.js';

const AppIdParamSchema = z.object({ adMobAppId: z.string().uuid() });
const AdUnitIdParamSchema = z.object({ adUnitId: z.string().uuid() });

export async function registerAdMobRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    adMobService: AdMobService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { prisma, adMobService, guards } = deps;

  app.get(
    '/api/v1/publisher/admob/accounts',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ)],
    },
    async () => adMobService.listConnectionsAndAccounts(),
  );

  app.post(
    '/api/v1/publisher/admob/sync',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ),
      ],
    },
    async (request, reply) => {
      const parsed = SyncAdMobSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid sync payload.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      const actor = {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      };

      const targetConnectionIds: string[] = [];
      if (parsed.data.connectionId) {
        targetConnectionIds.push(parsed.data.connectionId);
      } else if (parsed.data.adMobAccountId) {
        const acc = await prisma.adMobAccount.findUnique({
          where: { id: parsed.data.adMobAccountId },
          select: { connectionId: true },
        });
        if (!acc) {
          return reply.code(404).send({ code: 'NOT_FOUND', message: 'AdMob account not found.' });
        }
        targetConnectionIds.push(acc.connectionId);
      } else {
        const conns = await prisma.googleConnection.findMany({
          where: { provider: 'ADMOB', status: 'CONNECTED' },
          select: { id: true },
        });
        targetConnectionIds.push(...conns.map((c) => c.id));
      }

      if (targetConnectionIds.length === 0) {
        return reply.code(400).send({
          code: 'NO_ACTIVE_CONNECTION',
          message: 'No active Google AdMob connection found to synchronize.',
        });
      }

      const results = [];
      for (const connId of targetConnectionIds) {
        try {
          const r = await adMobService.syncConnection(connId, actor);
          results.push({ connectionId: connId, status: 'SUCCEEDED', ...r });
        } catch (err) {
          if (err instanceof AdMobApiError || err instanceof GoogleOAuthError) {
            return reply.code(err.statusCode).send({
              code: err instanceof AdMobApiError ? err.googleStatus : err.code,
              message: err.message,
              guidance: err instanceof AdMobApiError ? err.guidance : undefined,
            });
          }
          throw err;
        }
      }

      return { synced: results };
    },
  );

  app.get(
    '/api/v1/publisher/admob/apps',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ)],
    },
    async () => adMobService.listApps(),
  );

  app.post(
    '/api/v1/publisher/admob/apps',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_APPS_CREATE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateAdMobAppSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid AdMob application creation payload.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        const outcome = await adMobService.createApp(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        if (!outcome.ok) {
          return reply.code(outcome.statusCode).send({
            code: outcome.code,
            message: outcome.message,
            guidance: 'guidance' in outcome ? outcome.guidance : undefined,
          });
        }
        return reply.code(201).send(outcome.app);
      } catch (err) {
        if (err instanceof GoogleOAuthError || err instanceof OAuthConfigurationError) {
          return reply.code(400).send({ code: err.code, message: err.message });
        }
        if (err instanceof AdMobApiError) {
          return reply.code(err.statusCode).send({
            code: err.googleStatus,
            message: err.message,
            guidance: err.guidance,
          });
        }
        throw err;
      }
    },
  );

  app.patch(
    '/api/v1/publisher/admob/apps/:adMobAppId/map-game',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = AppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid adMobAppId.' });
      }
      const parsed = MapAdMobAppToGameSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const principal = request.principal!;
      try {
        const mapped = await adMobService.mapAppToGame(
          params.data.adMobAppId,
          parsed.data.gameId,
          {
            userId: principal.userId,
            email: principal.email,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          },
        );
        if (!mapped) {
          return reply.code(404).send({ code: 'NOT_FOUND', message: 'AdMob app not found.' });
        }
        return mapped;
      } catch (err) {
        if (err instanceof Error && err.message === 'GAME_NOT_FOUND') {
          return reply.code(404).send({ code: 'GAME_NOT_FOUND', message: 'Target ESS game not found.' });
        }
        throw err;
      }
    },
  );

  app.get(
    '/api/v1/publisher/admob/ad-units',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ)],
    },
    async (request) => {
      const q = request.query as {
        gameId?: string;
        adMobAppId?: string;
        search?: string;
        statusFilter?: 'ALL' | 'UNMAPPED' | 'ZERO_IMPRESSIONS' | 'ACTIVE_DELIVERY' | 'UNUSED' | 'MAPPED';
      };
      return adMobService.listAdUnits({
        gameId: q.gameId || undefined,
        adMobAppId: q.adMobAppId || undefined,
        search: q.search || undefined,
        statusFilter: q.statusFilter || undefined,
      });
    },
  );

  app.get(
    '/api/v1/publisher/admob/ad-units/:adUnitId',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ)],
    },
    async (request, reply) => {
      const params = AdUnitIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid adUnitId.' });
      }
      const unit = await adMobService.getAdUnitById(params.data.adUnitId);
      if (!unit) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Ad unit not found.' });
      }
      return unit;
    },
  );

  app.post(
    '/api/v1/publisher/admob/ad-units',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_UNITS_CREATE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateAdMobAdUnitSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid ad unit configuration.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        const outcome = await adMobService.createRealAdUnit(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });

        if (!outcome.ok) {
          return reply.code(outcome.statusCode).send({
            code: outcome.code,
            message: outcome.message,
            guidance: 'guidance' in outcome ? outcome.guidance : undefined,
          });
        }

        return reply.code(outcome.idempotentReplay ? 200 : 201).send({
          idempotentReplay: outcome.idempotentReplay,
          ...outcome.result,
        });
      } catch (err) {
        if (err instanceof GoogleOAuthError || err instanceof OAuthConfigurationError) {
          return reply.code(400).send({ code: err.code, message: err.message });
        }
        if (err instanceof AdMobApiError) {
          return reply.code(err.statusCode).send({
            code: err.googleStatus,
            message: err.message,
            guidance: err.guidance,
          });
        }
        throw err;
      }
    },
  );

  app.post(
    '/api/v1/publisher/admob/ad-units/:adUnitId/map-placement',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = AdUnitIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid adUnitId.' });
      }
      const parsed = MapAdUnitPlacementSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid placement mapping payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const mapped = await adMobService.mapAdUnitToPlacement(params.data.adUnitId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        if (!mapped) {
          return reply.code(404).send({ code: 'NOT_FOUND', message: 'Ad unit or ESS game not found.' });
        }
        return mapped;
      } catch (err) {
        if (err instanceof Error && err.name === 'FORMAT_MISMATCH') {
          return reply.code(409).send({ code: 'FORMAT_MISMATCH', message: err.message });
        }
        throw err;
      }
    },
  );

  app.get(
    '/api/v1/publisher/admob/mediation',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ)],
    },
    async () => adMobService.listMediationOverview(),
  );

  app.post(
    '/api/v1/publisher/admob/mediation-groups',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_MEDIATION_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateMediationGroupSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid mediation group payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const outcome = await adMobService.createMediationGroup(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        if (!outcome.ok) {
          return reply.code(outcome.statusCode).send({
            code: outcome.code,
            message: outcome.message,
            guidance: 'guidance' in outcome ? outcome.guidance : undefined,
          });
        }
        return reply.code(201).send(outcome.group);
      } catch (err) {
        if (err instanceof AdMobApiError) {
          return reply.code(err.statusCode).send({
            code: err.googleStatus,
            message: err.message,
            guidance: err.guidance,
          });
        }
        throw err;
      }
    },
  );

  app.post(
    '/api/v1/publisher/admob/ad-unit-mappings',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_MEDIATION_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateAdUnitMappingSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid ad unit mapping payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const outcome = await adMobService.createAdUnitMapping(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        if (!outcome.ok) {
          return reply.code(outcome.statusCode).send({
            code: outcome.code,
            message: outcome.message,
            guidance: 'guidance' in outcome ? outcome.guidance : undefined,
          });
        }
        return reply.code(201).send(outcome.mapping);
      } catch (err) {
        if (err instanceof AdMobApiError) {
          return reply.code(err.statusCode).send({
            code: err.googleStatus,
            message: err.message,
            guidance: err.guidance,
          });
        }
        throw err;
      }
    },
  );
}
