import type {
  AnalyticsDatePreset,
  CreateScheduledReportInput,
  ReportScheduleCadence,
  ScheduledReportFormat,
  ScheduledReportScope,
  UpdateScheduledReportInput,
} from '@ess/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import {
  AnalyticsService,
  AnalyticsServiceError,
  type AnalyticsActor,
  type SystemAnalyticsActor,
} from './analytics.service.js';

const MAX_SNAPSHOT_BYTES = 512_000;

export function computeNextRunAt(cadence: ReportScheduleCadence, from: Date = new Date()): Date {
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 6, 0, 0, 0));
  if (cadence === 'DAILY') {
    next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }
  if (cadence === 'WEEKLY') {
    next.setUTCDate(next.getUTCDate() + 7);
    return next;
  }
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

export class ScheduledReportsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly analyticsService: AnalyticsService,
  ) {}

  async listSchedules() {
    const schedules = await this.prisma.scheduledReport.findMany({
      orderBy: [{ createdAt: 'desc' }],
      include: {
        game: { select: { id: true, gameKey: true, displayName: true } },
        createdByUser: { select: { id: true, email: true, name: true } },
        runs: {
          orderBy: { startedAt: 'desc' },
          take: 5,
          select: {
            id: true,
            status: true,
            rowCount: true,
            fileName: true,
            contentType: true,
            errorMessage: true,
            triggeredByEmail: true,
            startedAt: true,
            finishedAt: true,
          },
        },
      },
    });

    return {
      items: schedules.map((s) => ({
        id: s.id,
        name: s.name,
        scope: s.scope as ScheduledReportScope,
        format: s.format as ScheduledReportFormat,
        cadence: s.cadence,
        datePreset: s.datePreset as AnalyticsDatePreset,
        gameId: s.gameId,
        game: s.game,
        isEnabled: s.isEnabled,
        recipientNote: s.recipientNote,
        nextRunAt: s.nextRunAt?.toISOString() ?? null,
        lastRunAt: s.lastRunAt?.toISOString() ?? null,
        createdByEmail: s.createdByUser?.email ?? null,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
        recentRuns: s.runs.map((r) => ({
          ...r,
          startedAt: r.startedAt.toISOString(),
          finishedAt: r.finishedAt?.toISOString() ?? null,
        })),
      })),
    };
  }

  async createSchedule(input: CreateScheduledReportInput, actor: AnalyticsActor) {
    if (input.gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: input.gameId }, select: { id: true } });
      if (!game) {
        throw new AnalyticsServiceError('GAME_NOT_FOUND', 404, 'Selected game does not exist.');
      }
    }

    const nextRunAt = input.isEnabled ? computeNextRunAt(input.cadence) : null;
    const created = await this.prisma.scheduledReport.create({
      data: {
        name: input.name,
        scope: input.scope,
        format: input.format,
        cadence: input.cadence,
        datePreset: input.datePreset,
        gameId: input.gameId ?? null,
        isEnabled: input.isEnabled,
        recipientNote: input.recipientNote ?? null,
        nextRunAt,
        createdByUserId: actor.userId,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'SCHEDULED_REPORT_CREATED',
      resourceType: 'ScheduledReport',
      resourceId: created.id,
      gameId: created.gameId ?? null,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      metadata: {
        name: created.name,
        scope: created.scope,
        format: created.format,
        cadence: created.cadence,
      },
    });

    return {
      ...created,
      nextRunAt: created.nextRunAt?.toISOString() ?? null,
      lastRunAt: created.lastRunAt?.toISOString() ?? null,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async updateSchedule(reportId: string, input: UpdateScheduledReportInput, actor: AnalyticsActor) {
    const existing = await this.prisma.scheduledReport.findUnique({ where: { id: reportId } });
    if (!existing) {
      throw new AnalyticsServiceError('NOT_FOUND', 404, 'Scheduled report not found.');
    }

    if (input.gameId) {
      const game = await this.prisma.game.findUnique({ where: { id: input.gameId }, select: { id: true } });
      if (!game) {
        throw new AnalyticsServiceError('GAME_NOT_FOUND', 404, 'Selected game does not exist.');
      }
    }

    const nextCadence = input.cadence ?? existing.cadence;
    const nextEnabled = input.isEnabled ?? existing.isEnabled;
    const nextRunAt = nextEnabled
      ? existing.nextRunAt && input.cadence === undefined
        ? existing.nextRunAt
        : computeNextRunAt(nextCadence)
      : null;

    const updated = await this.prisma.scheduledReport.update({
      where: { id: reportId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.format !== undefined ? { format: input.format } : {}),
        ...(input.cadence !== undefined ? { cadence: input.cadence } : {}),
        ...(input.datePreset !== undefined ? { datePreset: input.datePreset } : {}),
        ...(input.gameId !== undefined ? { gameId: input.gameId } : {}),
        ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
        ...(input.recipientNote !== undefined ? { recipientNote: input.recipientNote } : {}),
        nextRunAt,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'SCHEDULED_REPORT_UPDATED',
      resourceType: 'ScheduledReport',
      resourceId: updated.id,
      gameId: updated.gameId ?? null,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      metadata: { isEnabled: updated.isEnabled, cadence: updated.cadence },
    });

    return {
      ...updated,
      nextRunAt: updated.nextRunAt?.toISOString() ?? null,
      lastRunAt: updated.lastRunAt?.toISOString() ?? null,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteSchedule(reportId: string, actor: AnalyticsActor) {
    const existing = await this.prisma.scheduledReport.findUnique({ where: { id: reportId } });
    if (!existing) {
      throw new AnalyticsServiceError('NOT_FOUND', 404, 'Scheduled report not found.');
    }

    await this.prisma.scheduledReport.delete({ where: { id: reportId } });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'SCHEDULED_REPORT_DELETED',
      resourceType: 'ScheduledReport',
      resourceId: existing.id,
      gameId: existing.gameId ?? null,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      metadata: { name: existing.name },
    });

    return { deleted: true, id: existing.id };
  }

  async triggerScheduleRun(reportId: string, actor: AnalyticsActor | SystemAnalyticsActor) {
    const schedule = await this.prisma.scheduledReport.findUnique({ where: { id: reportId } });
    if (!schedule) {
      throw new AnalyticsServiceError('NOT_FOUND', 404, 'Scheduled report not found.');
    }

    const startedAt = new Date();
    try {
      const exported = await this.analyticsService.exportReport(
        {
          datePreset: schedule.datePreset as AnalyticsDatePreset,
          compare: 'none',
          groupBy: 'daily',
          format: schedule.format as ScheduledReportFormat,
          scope: schedule.scope as ScheduledReportScope,
          ...(schedule.gameId ? { gameId: schedule.gameId } : {}),
        },
        actor,
      );

      if (Buffer.byteLength(exported.body, 'utf8') > MAX_SNAPSHOT_BYTES) {
        throw new Error(`Snapshot exceeds ${MAX_SNAPSHOT_BYTES} byte snapshot storage cap.`);
      }

      const finishedAt = new Date();
      const nextRunAt = schedule.isEnabled ? computeNextRunAt(schedule.cadence, finishedAt) : null;

      const [run] = await this.prisma.$transaction([
        this.prisma.scheduledReportRun.create({
          data: {
            reportId: schedule.id,
            status: 'SUCCEEDED',
            rowCount: exported.rowCount,
            fileName: exported.filename,
            contentType: exported.contentType,
            payloadText: exported.body,
            triggeredByEmail: actor.email,
            startedAt,
            finishedAt,
          },
        }),
        this.prisma.scheduledReport.update({
          where: { id: schedule.id },
          data: {
            lastRunAt: finishedAt,
            nextRunAt,
          },
        }),
      ]);

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'SCHEDULED_REPORT_RUN_EXECUTED',
        resourceType: 'ScheduledReportRun',
        resourceId: run.id,
        gameId: schedule.gameId ?? null,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        metadata: {
          reportId: schedule.id,
          rowCount: run.rowCount,
          fileName: run.fileName,
        },
      });

      return {
        run: {
          id: run.id,
          reportId: run.reportId,
          status: run.status,
          rowCount: run.rowCount,
          fileName: run.fileName,
          contentType: run.contentType,
          triggeredByEmail: run.triggeredByEmail,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
        },
        nextRunAt: nextRunAt?.toISOString() ?? null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Scheduled report generation failed.';
      const finishedAt = new Date();
      const nextRunAt = schedule.isEnabled ? computeNextRunAt(schedule.cadence, finishedAt) : null;

      const [failedRun] = await this.prisma.$transaction([
        this.prisma.scheduledReportRun.create({
          data: {
            reportId: schedule.id,
            status: 'FAILED',
            rowCount: 0,
            errorMessage: message,
            triggeredByEmail: actor.email,
            startedAt,
            finishedAt,
          },
        }),
        this.prisma.scheduledReport.update({
          where: { id: schedule.id },
          data: {
            lastRunAt: finishedAt,
            nextRunAt,
          },
        }),
      ]);

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'SCHEDULED_REPORT_RUN_EXECUTED',
        resourceType: 'ScheduledReportRun',
        resourceId: failedRun.id,
        gameId: schedule.gameId ?? null,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'FAILED',
        metadata: { reportId: schedule.id, error: message },
      });

      throw new AnalyticsServiceError('SCHEDULED_REPORT_RUN_FAILED', 500, message);
    }
  }

  async runDueSchedules(actor: AnalyticsActor | SystemAnalyticsActor, now: Date = new Date()) {
    const due = await this.prisma.scheduledReport.findMany({
      where: {
        isEnabled: true,
        OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
      },
      orderBy: [{ nextRunAt: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true },
    });

    let executedCount = 0;
    let failedCount = 0;
    const results: Array<{ reportId: string; status: 'SUCCEEDED' | 'FAILED'; runId?: string; error?: string }> = [];

    for (const schedule of due) {
      try {
        const res = await this.triggerScheduleRun(schedule.id, actor);
        executedCount++;
        results.push({ reportId: schedule.id, status: 'SUCCEEDED', runId: res.run.id });
      } catch (err) {
        failedCount++;
        results.push({
          reportId: schedule.id,
          status: 'FAILED',
          error: err instanceof Error ? err.message : 'Scheduled report failed.',
        });
      }
    }

    return {
      dueCount: due.length,
      executedCount,
      failedCount,
      results,
    };
  }

  async getRunDownload(runId: string) {
    const run = await this.prisma.scheduledReportRun.findUnique({
      where: { id: runId },
    });
    if (!run || run.status !== 'SUCCEEDED' || !run.payloadText) {
      throw new AnalyticsServiceError(
        'RUN_SNAPSHOT_UNAVAILABLE',
        404,
        'Generated snapshot not found or failed during execution.',
      );
    }
    return {
      fileName: run.fileName || `ess-scheduled-report-${run.id}.csv`,
      contentType: run.contentType || 'text/csv; charset=utf-8',
      body: run.payloadText,
    };
  }
}
