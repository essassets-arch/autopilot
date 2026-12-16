import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  CommitPlayReleaseSchema,
  CreatePlayReleaseDraftSchema,
  LinkPlayAppSchema,
  PERMISSIONS,
  PlayPortfolioSyncSchema,
  PlayReviewsQuerySchema,
  PreAabGateQuerySchema,
  ReplyPlayReviewSchema,
  RunPreAabGateSchema,
  VerifyPlayPurchaseSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { GoogleOAuthError } from '../google-auth/google-oauth.service.js';
import { AabGateError, AabGatesService } from './aab-gates.service.js';
import { PlayApiError } from './play-api.client.js';
import { GooglePlayService, PlayServiceError } from './play.service.js';

const PlayAppIdParamSchema = z.object({ playAppLinkId: z.string().uuid() });
const ReleaseEditIdParamSchema = z.object({ releaseEditId: z.string().uuid() });
const ReviewIdParamSchema = z.object({ reviewId: z.string().uuid() });

function handlePlayError(err: unknown, reply: FastifyReply) {
  if (
    err instanceof PlayServiceError ||
    err instanceof PlayApiError ||
    err instanceof GoogleOAuthError ||
    err instanceof AabGateError
  ) {
    return reply.code(err.statusCode).send({
      code: err.code,
      message: err.message,
    });
  }
  throw err;
}

export async function registerPlayRoutes(
  app: FastifyInstance,
  deps: {
    playService: GooglePlayService;
    aabGatesService: AabGatesService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { playService, aabGatesService, guards } = deps;

  app.get(
    '/api/v1/publisher/play/overview',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async () => playService.listOverview(),
  );

  app.post(
    '/api/v1/publisher/play/portfolio/sync',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const parsed = PlayPortfolioSyncSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid portfolio sync payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      return playService.syncAllPlayApps(parsed.data, {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
    },
  );

  app.post(
    '/api/v1/publisher/play/apps/link',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_RELEASE_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = LinkPlayAppSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Play package link payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await playService.linkApp(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/play/apps/:playAppLinkId/sync',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const params = PlayAppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playAppLinkId.' });
      }
      const principal = request.principal!;
      try {
        return await playService.syncPlayApp(params.data.playAppLinkId, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/play/apps/:playAppLinkId/releases/draft',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_RELEASE_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = PlayAppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playAppLinkId.' });
      }
      const parsed = CreatePlayReleaseDraftSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Play release draft payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const res = await playService.createReleaseDraft(params.data.playAppLinkId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply.code(201).send(res);
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/play/releases/:releaseEditId/commit',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_RELEASE_PUBLISH),
      ],
    },
    async (request, reply) => {
      const params = ReleaseEditIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid releaseEditId.' });
      }
      const parsed = CommitPlayReleaseSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid commit payload.' });
      }
      const principal = request.principal!;
      try {
        return await playService.commitRelease(
          params.data.releaseEditId,
          {
            userId: principal.userId,
            email: principal.email,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          },
          parsed.data.approvalNotes,
        );
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/play/apps/:playAppLinkId/reviews',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const params = PlayAppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playAppLinkId.' });
      }
      const parsed = PlayReviewsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid review query.' });
      }
      return playService.listReviews(params.data.playAppLinkId, parsed.data);
    },
  );

  app.post(
    '/api/v1/publisher/play/reviews/:reviewId/reply',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_REVIEW_REPLY),
      ],
    },
    async (request, reply) => {
      const params = ReviewIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid reviewId.' });
      }
      const parsed = ReplyPlayReviewSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid reply text.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await playService.replyToReview(params.data.reviewId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/play/apps/:playAppLinkId/vitals',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const params = PlayAppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playAppLinkId.' });
      }
      return playService.listVitals(params.data.playAppLinkId);
    },
  );

  app.get(
    '/api/v1/publisher/play/apps/:playAppLinkId/monetization',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const params = PlayAppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playAppLinkId.' });
      }
      try {
        return await playService.getMonetizationCatalog(params.data.playAppLinkId);
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/play/apps/:playAppLinkId/purchases/verify',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const params = PlayAppIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid playAppLinkId.' });
      }
      const parsed = VerifyPlayPurchaseSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid purchase verification request.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await playService.verifyAndAcknowledgePurchase(
          params.data.playAppLinkId,
          parsed.data,
          {
            userId: principal.userId,
            email: principal.email,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          },
        );
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/play/aab-gates',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_PLAY_READ),
      ],
    },
    async (request, reply) => {
      const parsed = PreAabGateQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Pre-AAB Release Gate query.',
          details: parsed.error.flatten(),
        });
      }
      return aabGatesService.listGates(parsed.data);
    },
  );

  app.post(
    '/api/v1/publisher/play/aab-gates/evaluate',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_RELEASES_GATES),
      ],
    },
    async (request, reply) => {
      const parsed = RunPreAabGateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid Pre-AAB Release Gate payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const res = await aabGatesService.evaluateAndRecordGate(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply.code(201).send(res);
      } catch (err) {
        return handlePlayError(err, reply);
      }
    },
  );
}
