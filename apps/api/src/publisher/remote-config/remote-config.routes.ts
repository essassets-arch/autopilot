import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  ListApprovalsQuerySchema,
  PERMISSIONS,
  PublishRemoteConfigSchema,
  ReviewApprovalSchema,
  RollbackRemoteConfigSchema,
  SubmitRemoteConfigApprovalSchema,
  UuidParamSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { AdControlsError } from '../ad-controls/ad-controls.service.js';
import { RemoteConfigError, RemoteConfigService } from './remote-config.service.js';

const VersionIdParamSchema = z.object({ versionId: z.string().uuid() });
const ApprovalIdParamSchema = z.object({ approvalId: z.string().uuid() });
const GameConfigsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const CreateSnapshotBodySchema = z.object({
  notes: z.string().trim().max(400).optional(),
});

function handleRemoteConfigError(err: unknown, reply: FastifyReply) {
  if (err instanceof RemoteConfigError || err instanceof AdControlsError) {
    return reply.code(err.statusCode).send({
      code: err.code,
      message: err.message,
    });
  }
  throw err;
}

export async function registerRemoteConfigRoutes(
  app: FastifyInstance,
  deps: {
    remoteConfigService: RemoteConfigService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { remoteConfigService, guards } = deps;

  app.get(
    '/api/v1/publisher/remote-config/signing-key',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ),
      ],
    },
    async () => remoteConfigService.getSigningKeyInfo(),
  );

  app.get(
    '/api/v1/publisher/remote-config/games/:gameId/versions',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const query = GameConfigsQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid pagination query.' });
      }

      try {
        return await remoteConfigService.listGameConfigs(
          params.data.gameId,
          query.data.page,
          query.data.pageSize,
        );
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/remote-config/games/:gameId/publish-preview',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      try {
        return await remoteConfigService.getPublishValidationPreview(params.data.gameId);
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/remote-config/games/:gameId/draft',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requireAnyPermission([
          PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE,
          PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH,
        ]),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const body = CreateSnapshotBodySchema.safeParse(request.body ?? {});
      if (!body.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid snapshot notes.' });
      }
      const principal = request.principal!;
      try {
        const draft = await remoteConfigService.createDraftSnapshot(
          params.data.gameId,
          {
            userId: principal.userId,
            email: principal.email,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          },
          body.data.notes,
        );
        return reply.code(201).send(draft);
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/remote-config/versions/:versionId/submit-approval',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requireAnyPermission([
          PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE,
          PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH,
        ]),
      ],
    },
    async (request, reply) => {
      const params = VersionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid versionId.' });
      }
      const parsed = SubmitRemoteConfigApprovalSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid approval submission payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await remoteConfigService.submitForApproval(params.data.versionId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/remote-config/versions/:versionId/publish',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH),
      ],
    },
    async (request, reply) => {
      const params = VersionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid versionId.' });
      }
      const parsed = PublishRemoteConfigSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid publish configuration payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await remoteConfigService.publishVersion(
          params.data.versionId,
          parsed.data,
          {
            userId: principal.userId,
            email: principal.email,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          },
          principal.permissions,
        );
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/remote-config/versions/:versionId/rollback',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH),
      ],
    },
    async (request, reply) => {
      const params = VersionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid versionId.' });
      }
      const parsed = RollbackRemoteConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid rollback payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await remoteConfigService.rollbackToVersion(params.data.versionId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/approvals',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requireAnyPermission([
          PERMISSIONS.PUBLISHER_APPROVALS_MANAGE,
          PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ,
        ]),
      ],
    },
    async (request, reply) => {
      const query = ListApprovalsQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid approval queue filters.',
          details: query.error.flatten(),
        });
      }
      return remoteConfigService.listApprovals(query.data);
    },
  );

  app.post(
    '/api/v1/publisher/approvals/:approvalId/review',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_APPROVALS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = ApprovalIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid approvalId.' });
      }
      const parsed = ReviewApprovalSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid approval decision payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await remoteConfigService.reviewApproval(params.data.approvalId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleRemoteConfigError(err, reply);
      }
    },
  );
}
