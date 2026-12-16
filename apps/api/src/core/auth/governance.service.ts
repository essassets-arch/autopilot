import { PERMISSIONS, type DualOperatorMode, type UpdateGovernancePolicyInput } from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../audit/audit.service.js';

export type DbClientLike = PrismaClient | Prisma.TransactionClient;

export async function getGovernanceSummary(prisma: DbClientLike) {
  const [policy, activeApproverCount, mfaEnrolledApproverCount] = await Promise.all([
    prisma.governancePolicy.findUnique({
      where: { singletonKey: 'GOVERNANCE' },
      include: {
        updatedByUser: { select: { id: true, email: true, name: true } },
      },
    }),
    prisma.user.count({
      where: {
        status: 'ACTIVE',
        userRoles: {
          some: {
            role: {
              rolePermissions: {
                some: {
                  permission: { key: PERMISSIONS.PUBLISHER_APPROVALS_MANAGE },
                },
              },
            },
          },
        },
      },
    }),
    prisma.user.count({
      where: {
        status: 'ACTIVE',
        mfaEnabled: true,
        userRoles: {
          some: {
            role: {
              rolePermissions: {
                some: {
                  permission: { key: PERMISSIONS.PUBLISHER_APPROVALS_MANAGE },
                },
              },
            },
          },
        },
      },
    }),
  ]);

  const dualOperatorMode: DualOperatorMode = policy?.dualOperatorMode ?? 'AUTO_WHEN_MULTI_ADMIN';
  const requireAdminMfa = policy?.requireAdminMfa ?? false;
  const dualOperatorEnforcedNow =
    dualOperatorMode === 'ALWAYS_ENFORCE' ||
    (dualOperatorMode === 'AUTO_WHEN_MULTI_ADMIN' && activeApproverCount >= 2);

  return {
    dualOperatorMode,
    requireAdminMfa,
    activeApproverCount,
    mfaEnrolledApproverCount,
    dualOperatorEnforcedNow,
    updatedAt: policy?.updatedAt?.toISOString() ?? null,
    updatedByEmail: policy?.updatedByUser?.email ?? null,
  };
}

export async function updateGovernancePolicy(
  prisma: PrismaClient,
  input: UpdateGovernancePolicyInput,
  actor: { userId: string; email: string; ipAddress?: string; userAgent?: string },
) {
  const previous = await prisma.governancePolicy.findUnique({
    where: { singletonKey: 'GOVERNANCE' },
  });

  const updated = await prisma.governancePolicy.upsert({
    where: { singletonKey: 'GOVERNANCE' },
    update: {
      dualOperatorMode: input.dualOperatorMode,
      requireAdminMfa: input.requireAdminMfa,
      updatedByUserId: actor.userId,
    },
    create: {
      singletonKey: 'GOVERNANCE',
      dualOperatorMode: input.dualOperatorMode,
      requireAdminMfa: input.requireAdminMfa,
      updatedByUserId: actor.userId,
    },
  });

  await recordAuditEvent(prisma, {
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: 'GOVERNANCE_POLICY_UPDATED',
    resourceType: 'GovernancePolicy',
    resourceId: updated.id,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
    status: 'SUCCESS',
    previousState: previous
      ? {
          dualOperatorMode: previous.dualOperatorMode,
          requireAdminMfa: previous.requireAdminMfa,
        }
      : null,
    newState: {
      dualOperatorMode: updated.dualOperatorMode,
      requireAdminMfa: updated.requireAdminMfa,
    },
  });

  return getGovernanceSummary(prisma);
}

export async function checkGovernanceAdminMfa(
  prisma: DbClientLike,
  actorUserId: string,
): Promise<{ allowed: boolean; requireAdminMfa: boolean }> {
  const [policy, user] = await Promise.all([
    prisma.governancePolicy.findUnique({
      where: { singletonKey: 'GOVERNANCE' },
      select: { requireAdminMfa: true },
    }),
    prisma.user.findUnique({
      where: { id: actorUserId },
      select: { mfaEnabled: true },
    }),
  ]);
  const requireAdminMfa = policy?.requireAdminMfa ?? false;
  if (!requireAdminMfa) {
    return { allowed: true, requireAdminMfa: false };
  }
  return { allowed: Boolean(user?.mfaEnabled), requireAdminMfa: true };
}
