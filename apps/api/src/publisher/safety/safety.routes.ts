import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  BansQuerySchema,
  ChatReportsQuerySchema,
  CreateBanSchema,
  PERMISSIONS,
  ResolveChatReportSchema,
  RevokeBanSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { SafetyError, SafetyService } from './safety.service.js';

const BanIdParamSchema = z.object({ banId: z.string().uuid() });
const ReportIdParamSchema = z.object({ reportId: z.string().uuid() });

function handleSafetyError(err: unknown, reply: FastifyReply) {
  if (err instanceof SafetyError) {
    return reply.code(err.statusCode).send({ code: err.code, message: err.message });
  }
  throw err;
}

export async function registerSafetyRoutes(
  app: FastifyInstance,
  deps: {
    safetyService: SafetyService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { safetyService, guards } = deps;

  app.get(
    '/api/v1/publisher/safety/bans',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_SAFETY_READ),
      ],
    },
    async (request, reply) => {
      const parsed = BansQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid bans query.',
          details: parsed.error.flatten(),
        });
      }
      return safetyService.listBans(parsed.data);
    },
  );

  app.post(
    '/api/v1/publisher/safety/bans',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_SAFETY_BAN),
      ],
    },
    async (request, reply) => {
      const parsed = CreateBanSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid ban creation payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const res = await safetyService.createBan(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply.code(201).send(res);
      } catch (err) {
        return handleSafetyError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/safety/bans/:banId/revoke',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_SAFETY_BAN),
      ],
    },
    async (request, reply) => {
      const params = BanIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid banId.' });
      }
      const parsed = RevokeBanSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid revoke reason.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await safetyService.revokeBan(params.data.banId, parsed.data.reason, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleSafetyError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/safety/chat-reports',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_SAFETY_READ),
      ],
    },
    async (request, reply) => {
      const parsed = ChatReportsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid chat reports query.',
          details: parsed.error.flatten(),
        });
      }
      return safetyService.listChatReports(parsed.data);
    },
  );

  app.post(
    '/api/v1/publisher/safety/chat-reports/:reportId/resolve',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_SAFETY_MODERATE),
      ],
    },
    async (request, reply) => {
      const params = ReportIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid reportId.' });
      }
      const parsed = ResolveChatReportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid chat moderation action.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await safetyService.resolveChatReport(params.data.reportId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleSafetyError(err, reply);
      }
    },
  );
}
