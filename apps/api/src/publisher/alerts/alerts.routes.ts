import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  CreateAlertRuleSchema,
  NotificationsQuerySchema,
  PERMISSIONS,
  UpdateAlertRuleSchema,
  UpdateNotificationStatusSchema,
} from '@ess/shared';
import { z } from 'zod';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import { AlertsService, AlertsServiceError } from './alerts.service.js';

const RuleIdParamSchema = z.object({ ruleId: z.string().uuid() });
const EventIdParamSchema = z.object({ eventId: z.string().uuid() });

function handleAlertsError(err: unknown, reply: FastifyReply) {
  if (err instanceof AlertsServiceError) {
    return reply.code(err.statusCode).send({ code: err.code, message: err.message });
  }
  throw err;
}

export async function registerAlertsRoutes(
  app: FastifyInstance,
  deps: {
    alertsService: AlertsService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { alertsService, guards } = deps;

  app.get(
    '/api/v1/publisher/alerts/rules',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_READ),
      ],
    },
    async () => alertsService.listRules(),
  );

  app.post(
    '/api/v1/publisher/alerts/rules',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = CreateAlertRuleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid alert rule payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await alertsService.createRule(parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAlertsError(err, reply);
      }
    },
  );

  app.patch(
    '/api/v1/publisher/alerts/rules/:ruleId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = RuleIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid ruleId.' });
      }
      const parsed = UpdateAlertRuleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid alert rule update payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      try {
        return await alertsService.updateRule(params.data.ruleId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAlertsError(err, reply);
      }
    },
  );

  app.delete(
    '/api/v1/publisher/alerts/rules/:ruleId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_MANAGE),
      ],
    },
    async (request, reply) => {
      const params = RuleIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid ruleId.' });
      }
      const principal = request.principal!;
      try {
        return await alertsService.deleteRule(params.data.ruleId, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAlertsError(err, reply);
      }
    },
  );

  app.get(
    '/api/v1/publisher/alerts/notifications',
    {
      preHandler: [
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_READ),
      ],
    },
    async (request, reply) => {
      const parsed = NotificationsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid notifications filter query.',
          details: parsed.error.flatten(),
        });
      }
      return alertsService.listNotifications(parsed.data);
    },
  );

  app.post(
    '/api/v1/publisher/alerts/evaluate',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_MANAGE),
      ],
    },
    async (request) => {
      const principal = request.principal!;
      return alertsService.evaluateAlerts({
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
    },
  );

  app.post(
    '/api/v1/publisher/alerts/notifications/read-all',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_READ),
      ],
    },
    async () => alertsService.markAllRead(),
  );

  app.patch(
    '/api/v1/publisher/alerts/notifications/:eventId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ALERTS_READ),
      ],
    },
    async (request, reply) => {
      const params = EventIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid eventId.' });
      }
      const parsed = UpdateNotificationStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid notification update payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      if (
        parsed.data.status !== undefined &&
        !principal.permissions.includes(PERMISSIONS.PUBLISHER_ALERTS_MANAGE)
      ) {
        return reply.code(403).send({
          code: 'FORBIDDEN',
          message: 'Requires publisher.alerts.manage permission to acknowledge or resolve alerts.',
        });
      }
      try {
        return await alertsService.updateNotification(params.data.eventId, parsed.data, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleAlertsError(err, reply);
      }
    },
  );
}
