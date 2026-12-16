import { type PreAabGateQuery, type RunPreAabGateInput } from '@ess/shared';
import type { AabGateStatus, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';

export interface AabGateActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface GateCheckResult {
  key: string;
  label: string;
  passed: boolean;
  blocking: boolean;
  detail: string;
}

export class AabGateError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'VALIDATION_ERROR',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AabGateError';
  }
}

const MAX_PLAY_BASE_AAB_BYTES = 200 * 1024 * 1024;
const WARN_PLAY_AAB_BYTES = 150 * 1024 * 1024;

export class AabGatesService {
  constructor(private readonly prisma: PrismaClient) {}

  async listGates(query: PreAabGateQuery) {
    const where: Prisma.PreAabReleaseGateWhereInput = {};
    if (query.gameId) where.gameId = query.gameId;
    if (query.status) where.status = query.status;

    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.preAabReleaseGate.count({ where }),
      this.prisma.preAabReleaseGate.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          game: { select: { id: true, gameKey: true, displayName: true, packageName: true } },
          checkedByUser: { select: { email: true } },
        },
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        gameId: r.gameId,
        gameKey: r.game.gameKey,
        gameName: r.game.displayName,
        packageName: r.game.packageName,
        track: r.track,
        versionCode: r.versionCode,
        versionName: r.versionName,
        aabSizeBytes: r.aabSizeBytes.toString(),
        aabSizeMb: Number((Number(r.aabSizeBytes) / (1024 * 1024)).toFixed(2)),
        status: r.status,
        checks: Array.isArray(r.checksJson) ? r.checksJson : [],
        blockingReasons: r.blockingReasons,
        releaseBlocked: r.releaseBlocked,
        checkedByEmail: r.checkedByUser?.email ?? null,
        notes: r.notes,
        createdAt: r.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async evaluateAndRecordGate(input: RunPreAabGateInput, actor: AabGateActor) {
    const game = await this.prisma.game.findUnique({
      where: { id: input.gameId },
      include: {
        adPolicy: true,
        playAppLink: {
          include: {
            releases: {
              where: { status: 'COMMITTED' },
              orderBy: { versionCode: 'desc' },
              take: 1,
            },
          },
        },
        adMobApps: {
          include: { _count: { select: { adUnits: true } } },
        },
        remoteConfigVersions: {
          where: { status: 'PUBLISHED' },
          orderBy: { versionNumber: 'desc' },
          take: 1,
        },
      },
    });
    if (!game) {
      throw new AabGateError('NOT_FOUND', 404, 'Game not found.');
    }

    const globalPolicy = await this.prisma.globalAdPolicy.findUnique({
      where: { singletonKey: 'GLOBAL' },
    });

    const checks: GateCheckResult[] = [];
    const latestCommittedCode = game.playAppLink?.releases[0]?.versionCode ?? null;
    const isProduction = input.track === 'production';

    // 1. Package identity check
    const hasPackage = Boolean(game.packageName || game.playAppLink?.packageName);
    checks.push({
      key: 'android_package_identity',
      label: 'Android package name registered',
      passed: hasPackage,
      blocking: isProduction,
      detail: hasPackage
        ? `Package: ${game.playAppLink?.packageName ?? game.packageName}`
        : 'Missing Android package name on game record.',
    });

    // 2. Monotonic version code check
    const versionMonotonic =
      latestCommittedCode === null || BigInt(input.versionCode) > latestCommittedCode;
    checks.push({
      key: 'version_code_monotonic',
      label: 'Version code strictly above last committed Play build',
      passed: versionMonotonic,
      blocking: isProduction,
      detail:
        latestCommittedCode === null
          ? `Initial tracked versionCode ${input.versionCode}`
          : versionMonotonic
            ? `v${input.versionCode} > committed v${latestCommittedCode.toString()}`
            : `Version code ${input.versionCode} is not higher than committed v${latestCommittedCode.toString()}`,
    });

    // 3. AAB bundle file size check
    const aabMb = Number((input.aabSizeBytes / (1024 * 1024)).toFixed(2));
    const withinMax = input.aabSizeBytes <= MAX_PLAY_BASE_AAB_BYTES;
    const underWarn = input.aabSizeBytes <= WARN_PLAY_AAB_BYTES;
    checks.push({
      key: 'aab_size_budget',
      label: 'AAB size within Play Store 200 MB base download limit',
      passed: withinMax && underWarn,
      blocking: !withinMax,
      detail: withinMax
        ? `${aabMb} MB (Play base limit: 200 MB)`
        : `${aabMb} MB exceeds Play base limit of 200 MB.`,
    });

    // 4. Signed remote configuration check
    const latestPublishedConfig = game.remoteConfigVersions[0] ?? null;
    const configValid =
      latestPublishedConfig !== null &&
      (!latestPublishedConfig.expiresAt || latestPublishedConfig.expiresAt > new Date());
    checks.push({
      key: 'published_remote_config',
      label: 'Active signed Remote Configuration published',
      passed: configValid,
      blocking: isProduction,
      detail:
        configValid && latestPublishedConfig
          ? `Published config v${latestPublishedConfig.versionNumber.toString()}`
          : 'No active published Remote Configuration snapshot found.',
    });

    // 5. Emergency Kill Switch check
    const killSwitchActive = Boolean(
      globalPolicy?.killSwitchActive || game.adPolicy?.killSwitchActive,
    );
    checks.push({
      key: 'kill_switch_clear',
      label: 'No active Emergency Ad Kill Switch blocking monetization',
      passed: !killSwitchActive,
      blocking: killSwitchActive,
      detail: killSwitchActive
        ? 'An active Emergency Ad Kill Switch is disabling ads for this build.'
        : 'Monetization kill switches are clear.',
    });

    // 6. AdMob inventory readiness check
    const unitCount = game.adMobApps.reduce((acc, a) => acc + a._count.adUnits, 0);
    checks.push({
      key: 'admob_inventory_mapped',
      label: 'AdMob app and ad units mapped',
      passed: unitCount > 0,
      blocking: false,
      detail:
        unitCount > 0
          ? `${unitCount} AdMob unit(s) linked across ${game.adMobApps.length} app(s).`
          : 'No AdMob ad units linked to this game yet (non-blocking warning).',
    });

    const blockingReasons = checks.filter((c) => !c.passed && c.blocking).map((c) => c.detail);
    const hasWarnings = checks.some((c) => !c.passed && !c.blocking);
    const releaseBlocked = blockingReasons.length > 0 && !input.overrideBlock;

    let status: AabGateStatus = 'PASSED';
    if (releaseBlocked) {
      status = 'BLOCKED';
    } else if (blockingReasons.length > 0 && input.overrideBlock) {
      status = 'WARNING';
    } else if (hasWarnings) {
      status = 'WARNING';
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const gate = await tx.preAabReleaseGate.create({
        data: {
          gameId: game.id,
          track: input.track,
          versionCode: input.versionCode,
          versionName: input.versionName,
          aabSizeBytes: BigInt(input.aabSizeBytes),
          status,
          checksJson: checks as unknown as Prisma.InputJsonValue,
          blockingReasons,
          releaseBlocked,
          checkedByUserId: actor.userId,
          notes: input.notes ?? null,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'PRE_AAB_RELEASE_GATE_EVALUATED',
        resourceType: 'PreAabReleaseGate',
        resourceId: gate.id,
        gameId: game.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          track: gate.track,
          versionCode: gate.versionCode,
          versionName: gate.versionName,
          aabSizeMb: aabMb,
          status: gate.status,
          releaseBlocked: gate.releaseBlocked,
        },
      });

      return gate;
    });

    return {
      id: saved.id,
      gameId: saved.gameId,
      gameName: game.displayName,
      track: saved.track,
      versionCode: saved.versionCode,
      versionName: saved.versionName,
      aabSizeBytes: saved.aabSizeBytes.toString(),
      aabSizeMb: aabMb,
      status: saved.status,
      checks,
      blockingReasons: saved.blockingReasons,
      releaseBlocked: saved.releaseBlocked,
      createdAt: saved.createdAt.toISOString(),
    };
  }
}
