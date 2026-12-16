import type { FastifyInstance } from 'fastify';
import { ListAuditQuerySchema, PERMISSIONS, UpdateGovernancePolicySchema } from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';
import {
  getGovernanceSummary,
  updateGovernancePolicy,
} from '../../core/auth/governance.service.js';

export async function registerPublisherAdminRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    guards: ReturnType<typeof buildAuthGuards>;
  },
): Promise<void> {
  const { prisma, guards } = deps;

  app.get(
    '/api/v1/publisher/audit',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_AUDIT_READ)],
    },
    async (request, reply) => {
      const parsed = ListAuditQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid audit filter parameters.',
          details: parsed.error.flatten(),
        });
      }

      const { action, resourceType, gameId, status, page, pageSize } = parsed.data;
      const where: Prisma.AuditLogWhereInput = {};
      if (action) {
        where.action = { contains: action, mode: 'insensitive' };
      }
      if (resourceType) {
        where.resourceType = resourceType;
      }
      if (gameId) {
        where.gameId = gameId;
      }
      if (status) {
        where.status = status;
      }

      const skip = (page - 1) * pageSize;
      const [total, items] = await Promise.all([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: pageSize,
        }),
      ]);

      return {
        items: items.map((entry) => ({
          ...entry,
          createdAt: entry.createdAt.toISOString(),
        })),
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      };
    },
  );

  app.get(
    '/api/v1/publisher/roles',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_ROLES_MANAGE)],
    },
    async () => {
      const roles = await prisma.role.findMany({
        orderBy: { key: 'asc' },
        include: {
          rolePermissions: {
            include: { permission: true },
          },
          _count: { select: { userRoles: true } },
        },
      });

      return {
        items: roles.map((role) => ({
          id: role.id,
          key: role.key,
          name: role.name,
          description: role.description,
          isSystem: role.isSystem,
          assignedUsersCount: role._count.userRoles,
          permissions: role.rolePermissions.map((rp) => ({
            key: rp.permission.key,
            module: rp.permission.module,
            description: rp.permission.description,
          })),
        })),
      };
    },
  );

  app.get(
    '/api/v1/publisher/sync/history',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_READ)],
    },
    async () => {
      const [runs, unityRuns, googleConns, unityConns, adMobAccs] = await Promise.all([
        prisma.syncJobRun.findMany({
          orderBy: { startedAt: 'desc' },
          take: 50,
          include: {
            game: { select: { id: true, gameKey: true, displayName: true } },
          },
        }),
        prisma.unityAdsSyncRun.findMany({
          orderBy: { startedAt: 'desc' },
          take: 25,
          include: {
            connection: { select: { organizationId: true, organizationName: true } },
          },
        }),
        prisma.googleConnection.findMany({
          where: { status: 'CONNECTED' },
          select: {
            provider: true,
            googleAccountEmail: true,
            lastVerifiedAt: true,
            lastErrorCode: true,
            lastErrorMessage: true,
          },
        }),
        prisma.unityAdsConnection.findMany({
          where: { status: 'CONNECTED' },
          select: {
            organizationId: true,
            organizationName: true,
            lastSyncedAt: true,
            lastErrorCode: true,
            lastErrorMessage: true,
          },
        }),
        prisma.adMobAccount.findMany({
          select: { writeAccessStatus: true },
          take: 1,
        }),
      ]);

      const merged = [
        ...runs.map((run) => ({
          ...run,
          durationMs: run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
        })),
        ...unityRuns.map((run) => ({
          id: run.id,
          jobType: run.jobType,
          provider: 'UNITY_ADS',
          gameId: null,
          adMobAccountId: null,
          status: run.status,
          rowsProcessed: run.rowsProcessed,
          errorCode: run.errorCode,
          errorMessage: run.errorMessage,
          durationMs: run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
          game: run.connection
            ? {
                id: run.unityAdsConnectionId ?? run.id,
                gameKey: run.connection.organizationId,
                displayName: run.connection.organizationName ?? `Unity Org ${run.connection.organizationId}`,
              }
            : null,
        })),
      ]
        .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
        .slice(0, 60);

      const cutoff24h = Date.now() - 86_400_000;
      const retryEndpointMap: Record<string, { method: 'POST'; path: string; body: Record<string, unknown> } | null> = {
        ADMOB: { method: 'POST', path: '/api/v1/publisher/admob/sync', body: {} },
        UNITY_ADS: { method: 'POST', path: '/api/v1/publisher/unity-ads/sync', body: { includeStats: true } },
        GA4: { method: 'POST', path: '/api/v1/publisher/analytics/sync', body: { datePreset: 'last_30_days', includeGa4: true } },
        PLAY: null,
      };

      const providers = ['ADMOB', 'UNITY_ADS', 'PLAY', 'GA4'] as const;
      const providerSummaries = providers.map((provider) => {
        const providerRuns = merged.filter((r) => r.provider === provider);
        const latest = providerRuns[0] ?? null;
        const lastSucceeded = providerRuns.find((r) => r.status === 'SUCCEEDED') ?? null;

        let consecutiveFailures = 0;
        for (const r of providerRuns) {
          if (r.status === 'FAILED') consecutiveFailures++;
          else if (r.status === 'SUCCEEDED') break;
        }
        const failedLast24h = providerRuns.filter(
          (r) => r.status === 'FAILED' && new Date(r.startedAt).getTime() >= cutoff24h,
        ).length;

        let connected = false;
        let accountLabel: string | null = null;
        let capabilityNote: string | null = null;

        if (provider === 'UNITY_ADS') {
          const uc = unityConns[0];
          connected = Boolean(uc);
          accountLabel = uc ? `${uc.organizationName ?? 'Org'} (${uc.organizationId})` : null;
          capabilityNote = connected
            ? 'Manage + Stats v1 credentials active'
            : 'No Unity Cloud organization connected';
        } else {
          const gc = googleConns.find((c) => c.provider === provider);
          connected = Boolean(gc);
          accountLabel = gc?.googleAccountEmail ?? null;
          if (provider === 'ADMOB') {
            const wStatus = adMobAccs[0]?.writeAccessStatus ?? 'UNKNOWN';
            capabilityNote =
              wStatus === 'LIMITED_403'
                ? 'Reporting & inventory sync operational; write operations currently LIMITED_403'
                : wStatus === 'AUTHORIZED'
                  ? 'Full read & write authorization'
                  : 'OAuth connected';
          } else if (provider === 'PLAY') {
            capabilityNote = connected ? 'Per-app store sync available inside Google Play Studio' : 'Play OAuth disconnected';
          } else if (provider === 'GA4') {
            capabilityNote = connected ? 'Analytics readonly active for linked GA4 properties' : 'GA4 OAuth disconnected';
          }
        }

        return {
          provider,
          connected,
          accountLabel,
          capabilityNote,
          lastAttemptAt: latest?.startedAt ?? null,
          lastSuccessAt: lastSucceeded?.finishedAt ?? lastSucceeded?.startedAt ?? null,
          lastStatus: latest?.status ?? null,
          lastDurationMs: latest?.durationMs ?? null,
          lastRowsProcessed: latest?.rowsProcessed ?? 0,
          lastErrorCode: latest?.errorCode ?? null,
          lastErrorMessage: latest?.errorMessage ?? null,
          consecutiveFailures,
          failedLast24h,
          totalRuns: providerRuns.length,
          retryEndpoint: connected ? retryEndpointMap[provider] : null,
        };
      });

      return { items: merged, providerSummaries };
    },
  );

  app.get(
    '/api/v1/publisher/governance',
    {
      preHandler: [guards.authenticateSession, guards.requirePermission(PERMISSIONS.PUBLISHER_READ)],
    },
    async () => getGovernanceSummary(prisma),
  );

  app.put(
    '/api/v1/publisher/governance',
    {
      preHandler: [
        guards.verifyCsrf,
        guards.authenticateSession,
        guards.requirePermission(PERMISSIONS.PUBLISHER_ROLES_MANAGE),
      ],
    },
    async (request, reply) => {
      const parsed = UpdateGovernancePolicySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid governance policy payload.',
          details: parsed.error.flatten(),
        });
      }
      const principal = request.principal!;
      return updateGovernancePolicy(prisma, parsed.data, {
        userId: principal.userId,
        email: principal.email,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
    },
  );
}
