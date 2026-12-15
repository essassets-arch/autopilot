import type { AuditStatus, Prisma, PrismaClient } from '../../generated/prisma/client.js';

const SENSITIVE_KEY_PATTERN = /(password|secret|token|key|authorization|cookie|credential)/i;

function sanitizeJsonValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeJsonValue(v);
      }
    }
    return out;
  }
  return value;
}

export interface AuditEntryInput {
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  gameId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  status?: AuditStatus;
  previousState?: unknown;
  newState?: unknown;
  metadata?: unknown;
}

export async function recordAuditEvent(
  db: PrismaClient | Prisma.TransactionClient,
  entry: AuditEntryInput,
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorUserId: entry.actorUserId ?? null,
      actorEmail: entry.actorEmail ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      gameId: entry.gameId ?? null,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
      status: entry.status ?? 'SUCCESS',
      previousState: entry.previousState !== undefined ? (sanitizeJsonValue(entry.previousState) as Prisma.InputJsonValue) : undefined,
      newState: entry.newState !== undefined ? (sanitizeJsonValue(entry.newState) as Prisma.InputJsonValue) : undefined,
      metadata: entry.metadata !== undefined ? (sanitizeJsonValue(entry.metadata) as Prisma.InputJsonValue) : undefined,
    },
  });
}
