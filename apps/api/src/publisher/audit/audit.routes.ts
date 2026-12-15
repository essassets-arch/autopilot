import type { FastifyInstance } from 'fastify';
import { ListAuditQuerySchema, PERMISSIONS } from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { buildAuthGuards } from '../../core/auth/auth.middleware.js';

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
      const runs = await prisma.syncJobRun.findMany({
        orderBy: { startedAt: 'desc' },
        take: 50,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true } },
        },
      });

      return {
        items: runs.map((run) => ({
          ...run,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
        })),
      };
    },
  );
}
