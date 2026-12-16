import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  AnalyticsExportQuerySchema,
  AnalyticsFilterQuerySchema,
  AnalyticsGamesQuerySchema,
  CohortAnalyticsQuerySchema,
  ComputeReconciliationSchema,
  CreateScheduledReportSchema,
  PERMISSIONS,
  SetGameGa4PropertySchema,
  SyncAnalyticsSchema,
  UpdateScheduledReportSchema,
  UuidParamSchema,
} from '@ess/shared';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { GoogleOAuthError } from '../google-auth/google-oauth.service.js';
import { AnalyticsService, AnalyticsServiceError } from './analytics.service.js';
import type { ScheduledReportsService } from './scheduled-reports.service.js';

const ScheduleIdParamSchema = z.object({ id: z.string().uuid() });

function handleAnalyticsError(err: unknown, reply: FastifyReply) {
  if (err instanceof AnalyticsServiceError || err instanceof GoogleOAuthError) {
    return reply.code(err.statusCode).send({
      code: err.code,
      message: err.message,
    });
  }
  throw err;
}

export async function registerAnalyticsRoutes(
  app: FastifyInstance,
  deps: {
    analyticsService: AnalyticsService;
    scheduledReportsService: ScheduledReportsService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { analyticsService, scheduledReportsService, guards } = deps;

  app.get(
    '/api/v1/publisher/analytics/overview',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = AnalyticsFilterQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid analytics filter query.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await analyticsService.getOverview(parsed.data);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/games',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = AnalyticsGamesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid games analytics query.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await analyticsService.getAllGamesAnalytics(parsed.data);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/breakdowns',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = AnalyticsFilterQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid breakdown query.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await analyticsService.getBreakdowns(parsed.data);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/analytics/sync',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = SyncAnalyticsSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid analytics sync payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await analyticsService.syncAnalytics(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.put(
    '/api/v1/publisher/games/:gameId/ga4-property',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_GAMES_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = UuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid gameId.' });
      }
      const parsed = SetGameGa4PropertySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid GA4 property ID.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await analyticsService.setGameGa4Property(
          params.data.gameId,
          parsed.data.ga4PropertyId,
          {
            userId: principal.userId,
            email: principal.email,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          },
        );
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/networks',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = AnalyticsFilterQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid network comparison query.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await analyticsService.getNetworkComparison(parsed.data);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/analytics/reconcile',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = ComputeReconciliationSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid reconciliation parameters.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await analyticsService.runReconciliation(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/export',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT),
      ],
    },
    async (request, reply) => {
      const parsed = AnalyticsExportQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid export query parameters.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const result = await analyticsService.exportReport(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply
          .header('Content-Type', result.contentType)
          .header('Content-Disposition', `attachment; filename="${result.filename}"`)
          .send(result.body);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/cohorts',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = CohortAnalyticsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid cohort analytics query parameters.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await analyticsService.getCohorts(parsed.data);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/scheduled-reports',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ),
      ],
    },
    async () => scheduledReportsService.listSchedules(),
  );

  app.post(
    '/api/v1/publisher/analytics/scheduled-reports',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT),
      ],
    },
    async (request, reply) => {
      const parsed = CreateScheduledReportSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid scheduled report configuration.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        const created = await scheduledReportsService.createSchedule(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return reply.code(201).send(created);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.patch(
    '/api/v1/publisher/analytics/scheduled-reports/:id',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT),
      ],
    },
    async (request, reply) => {
      const params = ScheduleIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid schedule ID.' });
      }
      const parsed = UpdateScheduledReportSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid scheduled report update payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await scheduledReportsService.updateSchedule(params.data.id, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.delete(
    '/api/v1/publisher/analytics/scheduled-reports/:id',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT),
      ],
    },
    async (request, reply) => {
      const params = ScheduleIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid schedule ID.' });
      }
      const principal = request.principal!;
      try {
        return await scheduledReportsService.deleteSchedule(params.data.id, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/publisher/analytics/scheduled-reports/:id/run',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT),
      ],
    },
    async (request, reply) => {
      const params = ScheduleIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid schedule ID.' });
      }
      const principal = request.principal!;
      try {
        return await scheduledReportsService.triggerScheduleRun(params.data.id, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/analytics/scheduled-reports/runs/:id/download',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT),
      ],
    },
    async (request, reply) => {
      const params = ScheduleIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid run ID.' });
      }
      try {
        const dl = await scheduledReportsService.getRunDownload(params.data.id);
        return reply
          .header('Content-Type', dl.contentType)
          .header('Content-Disposition', `attachment; filename="${dl.fileName}"`)
          .send(dl.body);
      } catch (err) {
        return handleAnalyticsError(err, reply);
      }
    },
  );
}
