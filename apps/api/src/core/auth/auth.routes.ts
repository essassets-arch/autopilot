import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  LoginSchema,
  MfaChallengeVerifySchema,
  MfaDisableSchema,
  MfaEnableSchema,
} from '@ess/shared';
import type { AppEnv } from '../../config/env.js';
import { randomTokenHex } from '../secrets/crypto.service.js';
import {
  AuthService,
  signCsrfTokenValue,
} from './auth.service.js';
import { CSRF_COOKIE_NAME, buildAuthGuards } from './auth.middleware.js';
import { MfaService, MfaServiceError } from './mfa.service.js';
import { RateLimitService } from './rate-limiter.service.js';

function handleMfaError(err: unknown, reply: FastifyReply) {
  if (err instanceof MfaServiceError) {
    return reply.code(err.statusCode).send({ code: err.code, message: err.message });
  }
  throw err;
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    env: AppEnv;
    authService: AuthService;
    mfaService: MfaService;
    rateLimiter: RateLimitService;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { env, authService, mfaService, rateLimiter, guards } = deps;
  const isProd = env.NODE_ENV === 'production';

  function sendAuthenticatedCookiesAndBody(
    reply: FastifyReply,
    issued: Awaited<ReturnType<AuthService['issueSessionForUserId']>>,
    extra: Record<string, unknown> = {},
  ) {
    reply.setCookie(env.SESSION_COOKIE_NAME, issued.sessionToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      expires: issued.expiresAt,
    });

    const signedCsrf = signCsrfTokenValue(issued.csrfToken, env.CSRF_SECRET);
    reply.setCookie(CSRF_COOKIE_NAME, signedCsrf, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      expires: issued.expiresAt,
    });

    return {
      user: {
        id: issued.principal.userId,
        email: issued.principal.email,
        name: issued.principal.name,
        mfaEnabled: issued.principal.mfaEnabled,
      },
      roles: issued.principal.roles,
      permissions: issued.principal.permissions,
      csrfToken: issued.csrfToken,
      ...extra,
    };
  }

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

      const step = await authService.verifyPasswordStep({
        email: parsed.data.email,
        password: parsed.data.password,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });

      if (!step.ok) {
        const status = step.reason === 'ACCOUNT_DISABLED' ? 403 : 401;
        return reply.code(status).send({
          code: step.reason,
          message:
            step.reason === 'ACCOUNT_DISABLED'
              ? 'This administrator account is disabled.'
              : 'Invalid email or password.',
        });
      }

      let usedBackupCode = false;
      if (step.mfaEnabled) {
        if (!parsed.data.totpCode) {
          const mfaChallengeToken = mfaService.createLoginChallengeToken(step.userId);
          return reply.code(200).send({
            mfaRequired: true,
            mfaChallengeToken,
            email: step.email,
          });
        }
        const mfaLimit = await rateLimiter.consumeMfaAttempt(request.ip, step.userId);
        if (!mfaLimit.allowed) {
          reply.header('Retry-After', String(mfaLimit.retryAfterSeconds));
          return reply.code(429).send({
            code: 'RATE_LIMITED',
            message: `Too many MFA verification attempts. Retry after ${mfaLimit.retryAfterSeconds} seconds.`,
          });
        }
        const mfaCheck = await mfaService.verifyCodeForUser({
          userId: step.userId,
          code: parsed.data.totpCode,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
        if (!mfaCheck.ok) {
          return reply.code(401).send({
            code: 'INVALID_MFA_CODE',
            message: 'Invalid 6-digit authenticator code or recovery code.',
          });
        }
        await rateLimiter.resetMfaAttempt(request.ip, step.userId);
        usedBackupCode = mfaCheck.usedBackupCode;
      }

      await rateLimiter.resetLoginAttempt(request.ip, parsed.data.email);

      const issued = await authService.issueSessionForUserId(step.userId, {
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
        mfaVerified: step.mfaEnabled,
      });

      return sendAuthenticatedCookiesAndBody(
        reply,
        issued,
        usedBackupCode ? { usedBackupCode: true } : {},
      );
    },
  );

  app.post(
    '/api/v1/auth/login/mfa',
    { preHandler: [guards.verifyCsrf] },
    async (request, reply) => {
      const parsed = MfaChallengeVerifySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Enter a valid 6-digit authenticator code or recovery code.',
          details: parsed.error.flatten(),
        });
      }

      const challengeUserId =
        mfaService.peekChallengeUserId(parsed.data.mfaChallengeToken) ?? 'invalid-challenge';
      const limit = await rateLimiter.consumeMfaAttempt(request.ip, challengeUserId);
      if (!limit.allowed) {
        reply.header('Retry-After', String(limit.retryAfterSeconds));
        return reply.code(429).send({
          code: 'RATE_LIMITED',
          message: `Too many MFA verification attempts. Retry after ${limit.retryAfterSeconds} seconds.`,
        });
      }

      const verified = await mfaService.verifyLoginChallenge({
        mfaChallengeToken: parsed.data.mfaChallengeToken,
        code: parsed.data.code,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
      if (!verified.ok) {
        return reply.code(401).send({
          code: 'INVALID_MFA_CODE',
          message: 'Invalid or expired authenticator code or recovery code.',
        });
      }

      await rateLimiter.resetLoginAttempt(request.ip, verified.email);
      await rateLimiter.resetMfaAttempt(request.ip, verified.userId);

      const issued = await authService.issueSessionForUserId(verified.userId, {
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
        mfaVerified: true,
      });

      return sendAuthenticatedCookiesAndBody(
        reply,
        issued,
        verified.usedBackupCode ? { usedBackupCode: true } : {},
      );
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
          mfaEnabled: principal.mfaEnabled,
        },
        roles: principal.roles,
        permissions: principal.permissions,
        csrfToken,
      };
    },
  );

  app.get(
    '/api/v1/auth/mfa/status',
    { preHandler: [guards.authenticateSession] },
    async (request, reply) => {
      try {
        return await mfaService.getMfaStatus(request.principal!.userId);
      } catch (err) {
        return handleMfaError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/auth/mfa/setup',
    { preHandler: [guards.verifyCsrf, guards.authenticateSession] },
    async (request, reply) => {
      try {
        return await mfaService.beginEnrollment(request.principal!.userId, request.principal!.email);
      } catch (err) {
        return handleMfaError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/auth/mfa/enable',
    { preHandler: [guards.verifyCsrf, guards.authenticateSession] },
    async (request, reply) => {
      const parsed = MfaEnableSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Enter a valid 6-digit authenticator code.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await mfaService.confirmEnrollment({
          userId: request.principal!.userId,
          email: request.principal!.email,
          setupToken: parsed.data.setupToken,
          code: parsed.data.code,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleMfaError(err, reply);
      }
    },
  );

  app.post(
    '/api/v1/auth/mfa/disable',
    { preHandler: [guards.verifyCsrf, guards.authenticateSession] },
    async (request, reply) => {
      const parsed = MfaDisableSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Provide your password and current authenticator code.',
          details: parsed.error.flatten(),
        });
      }
      try {
        return await mfaService.disableMfa({
          userId: request.principal!.userId,
          email: request.principal!.email,
          password: parsed.data.password,
          code: parsed.data.code,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        return handleMfaError(err, reply);
      }
    },
  );
}
