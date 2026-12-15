import type { FastifyInstance } from 'fastify';
import { LoginSchema } from '@ess/shared';
import type { AppEnv } from '../../config/env.js';
import { randomTokenHex } from '../secrets/crypto.service.js';
import {
  AuthService,
  signCsrfTokenValue,
} from './auth.service.js';
import { CSRF_COOKIE_NAME, buildAuthGuards } from './auth.middleware.js';
import { RateLimitService } from './rate-limiter.service.js';

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    env: AppEnv;
    authService: AuthService;
    rateLimiter: RateLimitService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { env, authService, rateLimiter, guards } = deps;
  const isProd = env.NODE_ENV === 'production';

  app.get('/api/v1/auth/csrf', async (_request, reply) => {
    const csrfToken = randomTokenHex(32);
    const signedCookie = signCsrfTokenValue(csrfToken, env.CSRF_SECRET);
    reply.setCookie(CSRF_COOKIE_NAME, signedCookie, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
    });
    return { csrfToken };
  });

  app.post(
    '/api/v1/auth/login',
    { preHandler: [guards.verifyCsrf] },
    async (request, reply) => {
      const parsed = LoginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Please provide a valid email and password.',
          details: parsed.error.flatten(),
        });
      }

      const limit = await rateLimiter.consumeLoginAttempt(request.ip, parsed.data.email);
      if (!limit.allowed) {
        reply.header('Retry-After', String(limit.retryAfterSeconds));
        return reply.code(429).send({
          code: 'RATE_LIMITED',
          message: `Too many login attempts. Retry after ${limit.retryAfterSeconds} seconds.`,
        });
      }

      const result = await authService.loginWithPassword({
        email: parsed.data.email,
        password: parsed.data.password,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });

      if (!result.ok) {
        const status = result.reason === 'ACCOUNT_DISABLED' ? 403 : 401;
        return reply.code(status).send({
          code: result.reason,
          message:
            result.reason === 'ACCOUNT_DISABLED'
              ? 'This administrator account is disabled.'
              : 'Invalid email or password.',
        });
      }

      await rateLimiter.resetLoginAttempt(request.ip, parsed.data.email);

      reply.setCookie(env.SESSION_COOKIE_NAME, result.sessionToken, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
        expires: result.expiresAt,
      });

      const signedCsrf = signCsrfTokenValue(result.csrfToken, env.CSRF_SECRET);
      reply.setCookie(CSRF_COOKIE_NAME, signedCsrf, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
        expires: result.expiresAt,
      });

      return {
        user: {
          id: result.principal.userId,
          email: result.principal.email,
          name: result.principal.name,
        },
        roles: result.principal.roles,
        permissions: result.principal.permissions,
        csrfToken: result.csrfToken,
      };
    },
  );

  app.post(
    '/api/v1/auth/logout',
    { preHandler: [guards.verifyCsrf, guards.authenticateSession] },
    async (request, reply) => {
      const rawToken = request.cookies[env.SESSION_COOKIE_NAME];
      if (rawToken && request.principal) {
        await authService.revokeSession(rawToken, {
          userId: request.principal.userId,
          email: request.principal.email,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      }
      reply.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
      reply.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/v1/auth/me',
    { preHandler: [guards.authenticateSession] },
    async (request, reply) => {
      const principal = request.principal!;
      const csrfToken = randomTokenHex(32);
      const signedCsrf = signCsrfTokenValue(csrfToken, env.CSRF_SECRET);
      reply.setCookie(CSRF_COOKIE_NAME, signedCsrf, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
      });
      return {
        user: {
          id: principal.userId,
          email: principal.email,
          name: principal.name,
        },
        roles: principal.roles,
        permissions: principal.permissions,
        csrfToken,
      };
    },
  );
}
