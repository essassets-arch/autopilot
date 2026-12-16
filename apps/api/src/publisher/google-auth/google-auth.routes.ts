import type { FastifyInstance } from 'fastify';
import { PERMISSIONS, StartAdMobOAuthSchema } from '@ess/shared';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import type { AuthService } from '../../core/auth/auth.service.js';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import {
  GoogleOAuthError,
  GoogleOAuthService,
  OAuthConfigurationError,
} from './google-oauth.service.js';
import type { AdMobService } from '../admob/admob.service.js';

const ConnectionIdParamSchema = z.object({ connectionId: z.string().uuid() });

export async function registerGoogleAuthRoutes(
  app: FastifyInstance,
  deps: {
    env: AppEnv;
    authService: AuthService;
    oauthService: GoogleOAuthService;
    adMobService: AdMobService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { env, authService, oauthService, adMobService, guards } = deps;

  app.post(
    '/api/v1/publisher/admob/connections/start',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT),
      ],
    },
    async (request, reply) => {
      const parsed = StartAdMobOAuthSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid OAuth start parameters.',
          details: parsed.error.flatten(),
        });
      }

      const principal = request.principal!;
      try {
        return await oauthService.createAdMobAuthorizationUrl({
          actorUserId: principal.userId,
          actorEmail: principal.email,
          scopeTier: parsed.data.scopeTier,
        });
      } catch (err) {
        if (err instanceof OAuthConfigurationError) {
          return reply.code(400).send({
            code: err.code,
            message: err.message,
          });
        }
        throw err;
      }
    },
  );

  app.post(
    '/api/v1/publisher/ga4/connections/start',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT),
      ],
    },
    async (request, reply) => {
      const principal = request.principal!;
      try {
        return await oauthService.createProviderAuthorizationUrl({
          provider: 'GA4',
          actorUserId: principal.userId,
          actorEmail: principal.email,
        });
      } catch (err) {
        if (err instanceof OAuthConfigurationError) {
          return reply.code(400).send({ code: err.code, message: err.message });
        }
        throw err;
      }
    },
  );

  app.post(
    '/api/v1/publisher/play/connections/start',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT),
      ],
    },
    async (request, reply) => {
      const principal = request.principal!;
      try {
        return await oauthService.createProviderAuthorizationUrl({
          provider: 'PLAY',
          actorUserId: principal.userId,
          actorEmail: principal.email,
        });
      } catch (err) {
        if (err instanceof OAuthConfigurationError) {
          return reply.code(400).send({ code: err.code, message: err.message });
        }
        throw err;
      }
    },
  );

  app.get('/api/v1/publisher/google-auth/callback', async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };
    const webBase = env.WEB_ORIGIN.replace(/\/+$/, '');

    try {
      const rawSession = request.cookies[env.SESSION_COOKIE_NAME];
      const sessionPrincipal = rawSession ? await authService.resolveSession(rawSession) : null;
      if (rawSession && !sessionPrincipal) {
        throw new GoogleOAuthError(
          'Your administrator session expired during OAuth. Sign in again and retry.',
          'OAUTH_SESSION_EXPIRED',
          401,
        );
      }

      const result = await oauthService.handleOAuthCallback({
        code: query.code,
        state: query.state,
        error: query.error,
        expectedActorUserId: sessionPrincipal?.userId ?? null,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });

      const pagePath =
        result.provider === 'GA4'
          ? '/super-admin/publisher/analytics'
          : result.provider === 'PLAY'
            ? '/super-admin/publisher/google-play'
            : '/super-admin/publisher/admob';

      let syncNotice = result.provider === 'ADMOB' ? 'synced' : 'connected';
      if (result.provider === 'ADMOB') {
        try {
          await adMobService.syncConnection(result.connectionId, {
            userId: result.actorUserId,
            email: result.actorEmail,
            ipAddress: request.ip,
            userAgent: request.headers['user-agent'],
          });
        } catch {
          syncNotice = 'sync_pending';
        }
      }

      const target = new URL(`${webBase}${pagePath}`);
      target.searchParams.set('oauth', 'connected');
      target.searchParams.set('sync', syncNotice);
      return reply.redirect(target.toString());
    } catch (err) {
      const errProvider =
        err instanceof GoogleOAuthError || err instanceof OAuthConfigurationError
          ? err.provider
          : undefined;
      const errPath =
        errProvider === 'GA4'
          ? '/super-admin/publisher/analytics'
          : errProvider === 'PLAY'
            ? '/super-admin/publisher/google-play'
            : '/super-admin/publisher/admob';
      const target = new URL(`${webBase}${errPath}`);
      target.searchParams.set('oauth', 'error');
      target.searchParams.set(
        'reason',
        err instanceof GoogleOAuthError || err instanceof OAuthConfigurationError
          ? err.message
          : 'Google authorization failed.',
      );
      return reply.redirect(target.toString());
    }
  });

  app.post(
    '/api/v1/publisher/admob/connections/:connectionId/verify',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_READ),
      ],
    },
    async (request, reply) => {
      const params = ConnectionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid connectionId.' });
      }
      const principal = request.principal!;
      try {
        const result = await adMobService.syncConnection(params.data.connectionId, {
          userId: principal.userId,
          email: principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        return { verified: true, ...result };
      } catch (err) {
        if (err instanceof GoogleOAuthError || err instanceof OAuthConfigurationError) {
          return reply.code(400).send({ code: err.code, message: err.message });
        }
        throw err;
      }
    },
  );

  app.delete(
    '/api/v1/publisher/admob/connections/:connectionId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT),
      ],
    },
    async (request, reply) => {
      const params = ConnectionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid connectionId.' });
      }
      const principal = request.principal!;
      const disconnected = await oauthService.disconnectConnection(params.data.connectionId, {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
      if (!disconnected) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Connection not found.' });
      }
      return { disconnected: true, id: disconnected.id, status: disconnected.status };
    },
  );

  app.delete(
    '/api/v1/publisher/google-auth/connections/:connectionId',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT),
      ],
    },
    async (request, reply) => {
      const params = ConnectionIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Invalid connectionId.' });
      }
      const principal = request.principal!;
      const disconnected = await oauthService.disconnectConnection(params.data.connectionId, {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
      if (!disconnected) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Connection not found.' });
      }
      return { disconnected: true, id: disconnected.id, status: disconnected.status };
    },
  );
}
