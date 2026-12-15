import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PermissionKey } from '@ess/shared';
import type { AppEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import {
  AuthService,
  verifyCsrfTokenCookie,
  type AuthenticatedPrincipal,
} from './auth.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    principal?: AuthenticatedPrincipal;
  }
}

export const CSRF_COOKIE_NAME = 'ess_pub_csrf';

export function buildAuthGuards(prisma: PrismaClient, env: AppEnv, authService: AuthService) {
  async function authenticateSession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const rawToken = request.cookies[env.SESSION_COOKIE_NAME];
    if (!rawToken) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      });
    }
    const principal = await authService.resolveSession(rawToken);
    if (!principal) {
      reply.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
      return reply.code(401).send({
        code: 'SESSION_EXPIRED',
        message: 'Your session has expired or been revoked.',
      });
    }
    request.principal = principal;
  }

  async function verifyCsrf(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) {
      return;
    }
    const signedCookie = request.cookies[CSRF_COOKIE_NAME];
    const headerValue = request.headers['x-csrf-token'];
    const headerToken = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    if (!verifyCsrfTokenCookie(signedCookie, headerToken, env.CSRF_SECRET)) {
      return reply.code(403).send({
        code: 'CSRF_INVALID',
        message: 'Invalid or missing CSRF verification token.',
      });
    }
  }

  function requirePermission(permission: PermissionKey) {
    return async function permissionCheck(request: FastifyRequest, reply: FastifyReply): Promise<void> {
      const principal = request.principal;
      if (!principal) {
        return reply.code(401).send({
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        });
      }
      if (!principal.permissions.includes(permission)) {
        await recordAuditEvent(prisma, {
          actorUserId: principal.userId,
          actorEmail: principal.email,
          action: 'RBAC_PERMISSION_DENIED',
          resourceType: 'Permission',
          resourceId: permission,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
          status: 'DENIED',
          metadata: { method: request.method, url: request.url },
        });
        return reply.code(403).send({
          code: 'FORBIDDEN',
          message: `Missing required permission: ${permission}`,
        });
      }
    };
  }

  function requireAnyPermission(permissions: readonly PermissionKey[]) {
    return async function anyPermissionCheck(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<void> {
      const principal = request.principal;
      if (!principal) {
        return reply.code(401).send({
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        });
      }
      const allowed = permissions.some((perm) => principal.permissions.includes(perm));
      if (!allowed) {
        await recordAuditEvent(prisma, {
          actorUserId: principal.userId,
          actorEmail: principal.email,
          action: 'RBAC_PERMISSION_DENIED',
          resourceType: 'Permission',
          resourceId: permissions.join('|'),
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
          status: 'DENIED',
          metadata: { method: request.method, url: request.url },
        });
        return reply.code(403).send({
          code: 'FORBIDDEN',
          message: `Missing required permission (one of: ${permissions.join(', ')})`,
        });
      }
    };
  }

  return {
    authenticateSession,
    verifyCsrf,
    requirePermission,
    requireAnyPermission,
  };
}
