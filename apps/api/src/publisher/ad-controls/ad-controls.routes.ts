import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  ExecuteKillSwitchSchema,
  ListKillSwitchEventsQuerySchema,
  PERMISSIONS,
  UpdateAdPlacementSchema,
  UpdateGameAdPolicySchema,
  UpdateGameLiveOpsSchema,
  UpdateGlobalAdPolicySchema,
  UuidParamSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { AdControlsError, AdControlsService } from './ad-controls.service.js';

const PlacementIdParamSchema = z.object({ placementId: z.string().uuid() });

function handleAdControlsError(err: unknown, reply: FastifyReply) {
  if (err instanceof AdControlsError) {
    return reply.code(err.statusCode).send({
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
  }
  throw err;
}

export async function registerAdControlsRoutes(
  app: FastifyInstance,
  deps: {
    adControlsService: AdControlsService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { adControlsService, guards } = deps;

  app.get(
    '/api/v1/publisher/ad-controls',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_POLICY_READ),
      ],
    },
    async () => adControlsService.getOverview(),
  );

  app.put(
    '/api/v1/publisher/ad-controls/global',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = UpdateGlobalAdPolicySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid global ad policy payload.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        return await adControlsService.updateGlobalPolicy(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAdControlsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/ad-controls/games/:gameId',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_POLICY_READ),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      try {
        return await adControlsService.getGameControl(params.data.gameId);
      } catch (err) {
        return handleAdControlsError(err, reply);
      }
    },
  );

  app.put(
    '/api/v1/publisher/ad-controls/games/:gameId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }

      const parsed = UpdateGameAdPolicySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid game advertising policy payload.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        return await adControlsService.updateGamePolicy(params.data.gameId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAdControlsError(err, reply);
      }
    },
  );

  app.patch(
    '/api/v1/publisher/ad-controls/placements/:placementId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = PlacementIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid placementId.' });
      }

      const parsed = UpdateAdPlacementSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid placement policy payload.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        return await adControlsService.updatePlacement(params.data.placementId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAdControlsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/ad-controls/kill-switch',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_KILL_SWITCH),
      ],
    },
    async (request, reply) => {
      const parsed = ExecuteKillSwitchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid emergency kill switch payload.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        return await adControlsService.executeKillSwitch(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAdControlsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/ad-controls/kill-switch/events',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADS_POLICY_READ),
      ],
    },
    async (request, reply) => {
      const parsed = ListKillSwitchEventsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid filter query.',
          details: parsed.error.flatten(),
        });
      }

      return adControlsService.listKillSwitchEvents(parsed.data);
    },
  );

  app.patch(
    '/api/v1/publisher/ad-controls/games/:gameId/live-ops',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_LIVEOPS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const parsed = UpdateGameLiveOpsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Live-Ops remote configuration payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await adControlsService.updateGameLiveOps(params.data.gameId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAdControlsError(err, reply);
      }
    },
  );
}
