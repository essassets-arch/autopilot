import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  LiveTablesQuerySchema,
  PERMISSIONS,
  PodsQuerySchema,
  SERVER_POD_STATUSES,
  UuidParamSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { LiveOpsError, LiveOpsService } from './live-ops.service.js';

const PodIdParamSchema = z.object({ podId: z.string().uuid() });
const UpdatePodStatusSchema = z.object({
  status: z.enum(SERVER_POD_STATUSES),
});
const OptionalGameQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  days: z.coerce.number().int().min(1).max(365).default(30),
});

function handleLiveOpsError(err: unknown, reply: FastifyReply) {
  if (err instanceof LiveOpsError) {
    return reply.code(err.statusCode).send({ code: err.code, message: err.message });
  }
  throw err;
}

export async function registerLiveOpsRoutes(
  app: FastifyInstance,
  deps: {
    liveOpsService: LiveOpsService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { liveOpsService, guards } = deps;

  app.get(
    '/api/v1/publisher/live-ops/overview',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_LIVEOPS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = OptionalGameQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid query.' });
      }
      return liveOpsService.getOverview(parsed.data.gameId);
    },
  );

  app.get(
    '/api/v1/publisher/live-ops/pods',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_LIVEOPS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = PodsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid pod query.',
          details: parsed.error.flatten(),
        });
      }
      return liveOpsService.listPods(parsed.data);
    },
  );

  app.get(
    '/api/v1/publisher/live-ops/tables',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_LIVEOPS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = LiveTablesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid live tables query.',
          details: parsed.error.flatten(),
        });
      }
      return liveOpsService.listTables(parsed.data);
    },
  );

  app.patch(
    '/api/v1/publisher/live-ops/pods/:podId/status',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_LIVEOPS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = PodIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid podId.' });
      }
      const parsed = UpdatePodStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid pod status.' });
      }
      const principal = request.principal!;
      try {
        return await liveOpsService.setPodStatus(params.data.podId, parsed.data.status, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleLiveOpsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/live-ops/traffic',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = OptionalGameQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid traffic query.' });
      }
      return liveOpsService.getTrafficAndSocialSummary(parsed.data.gameId, parsed.data.days);
    },
  );

  app.get(
    '/api/v1/publisher/live-ops/mrr',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = UuidParamSchema.partial().safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId query.' });
      }
      return liveOpsService.getMrrSummary(parsed.data.gameId);
    },
  );
}
