import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  ConnectUnityAdsOrgSchema,
  CreateUnityAdsAppSchema,
  CreateUnityAdsPlacementSchema,
  MapUnityAdsAppToGameSchema,
  PERMISSIONS,
  SyncUnityAdsSchema,
  UnityAdsPlacementDryRunSchema,
  UnityAdsStatsQuerySchema,
  UpdateUnityAdsAppTestModeSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { UnityAdsApiError } from './unity-ads-api.client.js';
import { UnityAdsService, UnityAdsServiceError } from './unity-ads.service.js';

const ConnectionIdParamSchema = z.object({ connectionId: z.string().uuid() });
const AppIdParamSchema = z.object({ appId: z.string().uuid() });
const PlacementIdParamSchema = z.object({ placementId: z.string().uuid() });

function handleUnityAdsError(err: unknown, reply: FastifyReply) {
  if (err instanceof UnityAdsApiError) {
    return reply.code(err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 502).send({
      code: err.code,
      message: err.message,
      guidance: err.guidance,
      isOrganizationNotMigrated: err.isOrganizationNotMigrated,
    });
  }
  if (err instanceof UnityAdsServiceError) {
    return reply.code(err.statusCode).send({
      code: err.code,
      message: err.message,
      guidance: err.guidance,
    });
  }
  throw err;
}

export async function registerUnityAdsRoutes(
  app: FastifyInstance,
  deps: {
    unityAdsService: UnityAdsService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { unityAdsService, guards } = deps;

  app.get(
    '/api/v1/publisher/unity-ads/overview',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_READ),
      ],
    },
    async () => unityAdsService.listOverview(),
  );

  app.post(
    '/api/v1/publisher/unity-ads/connections',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_CONNECT),
      ],
    },
    async (request, reply) => {
      const parsed = ConnectUnityAdsOrgSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Unity Ads connection details.',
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

      try {
        return await unityAdsService.connectOrganization(parsed.data, actor);
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/unity-ads/connections/:connectionId/disconnect',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_CONNECT),
      ],
    },
    async (request, reply) => {
      const params = ConnectionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid connection ID.' });
      }
      const principal = request.principal!;
      try {
        return await unityAdsService.disconnectOrganization(params.data.connectionId, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/unity-ads/sync',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = SyncUnityAdsSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Unity Ads sync parameters.',
          details: parsed.error.flatten(),
        });
      }

      const overview = await unityAdsService.listOverview();
      const targetConnections = parsed.data.connectionId
        ? overview.connections.filter((c) => c.id === parsed.data.connectionId)
        : overview.connections.filter((c) => c.status === 'CONNECTED');

      if (targetConnections.length === 0) {
        return reply.code(400).send({
          code: 'NO_ACTIVE_UNITY_CONNECTION',
          message: 'No active Unity Ads connection found to synchronize.',
        });
      }

      const principal = request.principal!;
      const actor = {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      };

      const results = [];
      for (const conn of targetConnections) {
        try {
          const r = await unityAdsService.syncConnection(conn.id, parsed.data, actor);
          results.push({ connectionId: conn.id, organizationId: conn.organizationId, status: 'SUCCEEDED', ...r });
        } catch (err) {
          if (err instanceof UnityAdsApiError || err instanceof UnityAdsServiceError) {
            results.push({
              connectionId: conn.id,
              organizationId: conn.organizationId,
              status: 'FAILED',
              code: err.code,
              message: err.message,
              guidance: err.guidance,
            });
          } else {
            throw err;
          }
        }
      }

      return { results };
    },
  );

  app.post(
    '/api/v1/publisher/unity-ads/apps',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateUnityAdsAppSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Unity Ads application payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const result = await unityAdsService.createApplication(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply.code(parsed.data.dryrun ? 200 : 201).send(result);
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.patch(
    '/api/v1/publisher/unity-ads/apps/:appId/test-mode',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = AppIdParamSchema.safeParse(request.params);
      const parsed = UpdateUnityAdsAppTestModeSchema.safeParse(request.body ?? {});
      if (!params.success || !parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid test-mode payload.' });
      }
      const principal = request.principal!;
      try {
        return await unityAdsService.updateAppTestMode(params.data.appId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.patch(
    '/api/v1/publisher/unity-ads/apps/:appId/map-game',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = AppIdParamSchema.safeParse(request.params);
      const parsed = MapUnityAdsAppToGameSchema.safeParse(request.body ?? {});
      if (!params.success || !parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid game mapping payload.' });
      }
      const principal = request.principal!;
      try {
        return await unityAdsService.mapAppToGame(params.data.appId, parsed.data.gameId, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/unity-ads/placements',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateUnityAdsPlacementSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid placement creation payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const result = await unityAdsService.createPlacement(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply.code(parsed.data.dryrun || 'idempotentReplay' in result ? 200 : 201).send(result);
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/unity-ads/placements/:placementId/archive',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = PlacementIdParamSchema.safeParse(request.params);
      const parsed = UnityAdsPlacementDryRunSchema.safeParse(request.body ?? {});
      if (!params.success || !parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid placement archive payload.' });
      }
      const principal = request.principal!;
      try {
        return await unityAdsService.archivePlacement(params.data.placementId, parsed.data.dryrun, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/unity-ads/placements/:placementId/restore',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = PlacementIdParamSchema.safeParse(request.params);
      const parsed = UnityAdsPlacementDryRunSchema.safeParse(request.body ?? {});
      if (!params.success || !parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid placement restore payload.' });
      }
      const principal = request.principal!;
      try {
        return await unityAdsService.restorePlacement(params.data.placementId, parsed.data.dryrun, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/unity-ads/test-devices',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_READ),
      ],
    },
    async (request, reply) => {
      const q = z.object({ connectionId: z.string().uuid().optional() }).safeParse(request.query);
      if (!q.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid query.' });
      }
      try {
        return await unityAdsService.listTestDevices(q.data.connectionId);
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/unity-ads/stats',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_UNITY_ADS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = UnityAdsStatsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Unity Ads stats query.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await unityAdsService.getStatsReport(parsed.data);
      } catch (err) {
        return handleUnityAdsError(err, reply);
      }
    },
  );
}
