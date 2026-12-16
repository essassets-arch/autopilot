import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Redis } from 'ioredis';
import type { PermissionKey } from '@ess/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AppEnv } from '../../config/env.js';
import { randomTokenHex, sha256Hex, timingSafeEqualStrings } from '../secrets/crypto.service.js';
import { recordAuditEvent } from '../audit/audit.service.js';

export interface AuthenticatedPrincipal {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  mfaEnabled: boolean;
  roles: string[];
  permissions: PermissionKey[];
}

export function signCsrfTokenValue(rawToken: string, csrfSecret: string): string {
  const mac = crypto.createHmac('sha256', csrfSecret).update(rawToken).digest('base64url');
  return `${rawToken}.${mac}`;
}

export function verifyCsrfTokenCookie(
  signedCookieValue: string | undefined,
  headerToken: string | undefined,
  csrfSecret: string,
): boolean {
  if (!signedCookieValue || !headerToken) {
    return false;
  }
  const dotIdx = signedCookieValue.indexOf('.');
  if (dotIdx <= 0) {
    return false;
  }
  const rawCookieToken = signedCookieValue.slice(0, dotIdx);
  const expectedSigned = signCsrfTokenValue(rawCookieToken, csrfSecret);
  if (!timingSafeEqualStrings(signedCookieValue, expectedSigned)) {
    return false;
  }
  return timingSafeEqualStrings(rawCookieToken, headerToken);
}

export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: AppEnv,
    private readonly redis: Redis | null = null,
  ) {}

  private idleKey(sessionId: string): string {
    return `ess_pub:sess_idle:${sessionId}`;
  }

  private getIdleSeconds(): number {
    return Math.max(300, (this.env.SESSION_IDLE_TIMEOUT_MINUTES ?? 480) * 60);
  }

  async verifyPasswordStep(params: {
    email: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<
    | { ok: true; userId: string; email: string; name: string; mfaEnabled: boolean }
    | { ok: false; reason: 'INVALID_CREDENTIALS' | 'ACCOUNT_DISABLED' }
  > {
    const normalizedEmail = params.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        email: true,
        name: true,
        passwordHash: true,
        status: true,
        mfaEnabled: true,
      },
    });

    if (!user) {
      await recordAuditEvent(this.prisma, {
        actorEmail: normalizedEmail,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'UserSession',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        status: 'FAILED',
        metadata: { reason: 'USER_NOT_FOUND' },
      });
      return { ok: false, reason: 'INVALID_CREDENTIALS' };
    }

    if (user.status !== 'ACTIVE') {
      await recordAuditEvent(this.prisma, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'AUTH_LOGIN_BLOCKED',
        resourceType: 'UserSession',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        status: 'DENIED',
        metadata: { userStatus: user.status },
      });
      return { ok: false, reason: 'ACCOUNT_DISABLED' };
    }

    const passwordValid = await argon2.verify(user.passwordHash, params.password);
    if (!passwordValid) {
      await recordAuditEvent(this.prisma, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'UserSession',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        status: 'FAILED',
        metadata: { reason: 'BAD_PASSWORD' },
      });
      return { ok: false, reason: 'INVALID_CREDENTIALS' };
    }

    return {
      ok: true,
      userId: user.id,
      email: user.email,
      name: user.name,
      mfaEnabled: user.mfaEnabled,
    };
  }

  async issueSessionForUserId(
    userId: string,
    meta: { ipAddress?: string; userAgent?: string; mfaVerified?: boolean },
  ): Promise<{
    sessionToken: string;
    csrfToken: string;
    expiresAt: Date;
    principal: AuthenticatedPrincipal;
  }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    const rawSessionToken = randomTokenHex(32);
    const rawCsrfToken = randomTokenHex(32);
    const expiresAt = new Date(Date.now() + this.env.SESSION_TTL_HOURS * 60 * 60 * 1000);

    const session = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        tokenHash: sha256Hex(`${rawSessionToken}:${this.env.SESSION_SECRET}`),
        csrfTokenHash: sha256Hex(rawCsrfToken),
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        expiresAt,
      },
    });

    const maxActiveSessions = this.env.MAX_ACTIVE_SESSIONS_PER_USER ?? 10;
    const activeSessions = await this.prisma.userSession.findMany({
      where: {
        userId: user.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: [{ createdAt: 'desc' }],
      select: { id: true },
    });
    if (activeSessions.length > maxActiveSessions) {
      const excessIds = activeSessions.slice(maxActiveSessions).map((s) => s.id);
      await this.prisma.userSession.updateMany({
        where: { id: { in: excessIds }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    if (this.redis && this.redis.status === 'ready') {
      await this.redis
        .set(this.idleKey(session.id), '1', 'EX', this.getIdleSeconds())
        .catch(() => undefined);
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const roles = user.userRoles.map((ur) => ur.role.key);
    const permissionSet = new Set<PermissionKey>();
    for (const ur of user.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        permissionSet.add(rp.permission.key as PermissionKey);
      }
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'UserSession',
      resourceId: session.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      status: 'SUCCESS',
      metadata: meta.mfaVerified ? { mfaVerified: true } : undefined,
    });

    return {
      sessionToken: rawSessionToken,
      csrfToken: rawCsrfToken,
      expiresAt,
      principal: {
        sessionId: session.id,
        userId: user.id,
        email: user.email,
        name: user.name,
        mfaEnabled: user.mfaEnabled,
        roles,
        permissions: Array.from(permissionSet),
      },
    };
  }

  async loginWithPassword(params: {
    email: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<
    | { ok: true; sessionToken: string; csrfToken: string; expiresAt: Date; principal: AuthenticatedPrincipal }
    | { ok: false; reason: 'INVALID_CREDENTIALS' | 'ACCOUNT_DISABLED' }
  > {
    const step = await this.verifyPasswordStep(params);
    if (!step.ok) {
      return step;
    }
    const issued = await this.issueSessionForUserId(step.userId, {
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    return {
      ok: true,
      ...issued,
    };
  }

  async resolveSession(rawSessionToken: string): Promise<AuthenticatedPrincipal | null> {
    const tokenHash = sha256Hex(`${rawSessionToken}:${this.env.SESSION_SECRET}`);
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            userRoles: {
              include: {
                role: {
                  include: {
                    rolePermissions: {
                      include: { permission: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      return null;
    }
    if (session.user.status !== 'ACTIVE') {
      return null;
    }

    if (this.redis && this.redis.status === 'ready') {
      const idleSec = this.getIdleSeconds();
      const idleKey = this.idleKey(session.id);
      const ageMs = Date.now() - session.createdAt.getTime();
      if (ageMs > idleSec * 1000) {
        try {
          const active = await this.redis.get(idleKey);
          if (!active) {
            await this.prisma.userSession.update({
              where: { id: session.id },
              data: { revokedAt: new Date() },
            });
            return null;
          }
        } catch {
          // Non-fatal fallback if Redis lookup temporarily fails
        }
      }
      await this.redis.set(idleKey, '1', 'EX', idleSec).catch(() => undefined);
    }

    const roles = session.user.userRoles.map((ur) => ur.role.key);
    const permissionSet = new Set<PermissionKey>();
    for (const ur of session.user.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        permissionSet.add(rp.permission.key as PermissionKey);
      }
    }

    return {
      sessionId: session.id,
      userId: session.user.id,
      email: session.user.email,
      name: session.user.name,
      mfaEnabled: session.user.mfaEnabled,
      roles,
      permissions: Array.from(permissionSet),
    };
  }

  async revokeSession(
    rawSessionToken: string,
    actor?: { userId: string; email: string; ipAddress?: string; userAgent?: string },
  ): Promise<void> {
    const tokenHash = sha256Hex(`${rawSessionToken}:${this.env.SESSION_SECRET}`);
    const existing = await this.prisma.userSession.findUnique({ where: { tokenHash } });
    if (!existing || existing.revokedAt) {
      return;
    }
    await this.prisma.userSession.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    if (actor) {
      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'AUTH_LOGOUT',
        resourceType: 'UserSession',
        resourceId: existing.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
      });
    }
  }
}
