import crypto from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AppEnv } from '../../config/env.js';
import type { AdMobService } from '../admob/admob.service.js';
import type { AlertsService } from '../alerts/alerts.service.js';
import type { AnalyticsService } from '../analytics/analytics.service.js';
import type { ScheduledReportsService } from '../analytics/scheduled-reports.service.js';
import type { GooglePlayService } from '../google-play/play.service.js';

export type SchedulerJobKey = 'providerSync' | 'alerts' | 'scheduledReports';

export interface SchedulerJobSnapshot {
  intervalMinutes: number;
  runningNow: boolean;
  totalRuns: number;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastStatus: 'IDLE' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'SKIPPED_LOCKED';
  lastError: string | null;
  lastSummary: Record<string, unknown> | null;
}

export interface BackgroundSchedulerStatus {
  enabled: boolean;
  active: boolean;
  jobs: Record<SchedulerJobKey, SchedulerJobSnapshot>;
}

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const SYSTEM_ACTOR = {
  userId: null,
  email: 'scheduler@ess-publisher.local',
};

export interface BackgroundSchedulerDeps {
  prisma: PrismaClient;
  redis: Redis;
  env: AppEnv;
  adMobService: AdMobService;
  analyticsService: AnalyticsService;
  playService: GooglePlayService;
  alertsService: AlertsService;
  scheduledReportsService: ScheduledReportsService;
  logger?: FastifyBaseLogger;
}

export class BackgroundSchedulerService {
  private readonly timers: NodeJS.Timeout[] = [];
  private active = false;
  private readonly inProcessLocks = new Set<SchedulerJobKey>();
  private readonly status: Record<SchedulerJobKey, SchedulerJobSnapshot>;

  constructor(private readonly deps: BackgroundSchedulerDeps) {
    this.status = {
      providerSync: {
        intervalMinutes: deps.env.SCHEDULER_PROVIDER_SYNC_INTERVAL_MINUTES,
        runningNow: false,
        totalRuns: 0,
        lastStartedAt: null,
        lastFinishedAt: null,
        lastStatus: 'IDLE',
        lastError: null,
        lastSummary: null,
      },
      alerts: {
        intervalMinutes: deps.env.SCHEDULER_ALERTS_INTERVAL_MINUTES,
        runningNow: false,
        totalRuns: 0,
        lastStartedAt: null,
        lastFinishedAt: null,
        lastStatus: 'IDLE',
        lastError: null,
        lastSummary: null,
      },
      scheduledReports: {
        intervalMinutes: deps.env.SCHEDULER_REPORTS_INTERVAL_MINUTES,
        runningNow: false,
        totalRuns: 0,
        lastStartedAt: null,
        lastFinishedAt: null,
        lastStatus: 'IDLE',
        lastError: null,
        lastSummary: null,
      },
    };
  }

  start(): void {
    if (this.active) return;
    if (!this.deps.env.ENABLE_BACKGROUND_SCHEDULER || this.deps.env.NODE_ENV === 'test') {
      return;
    }

    this.active = true;

    const providerMs = this.deps.env.SCHEDULER_PROVIDER_SYNC_INTERVAL_MINUTES * 60_000;
    const alertsMs = this.deps.env.SCHEDULER_ALERTS_INTERVAL_MINUTES * 60_000;
    const reportsMs = this.deps.env.SCHEDULER_REPORTS_INTERVAL_MINUTES * 60_000;

    const tSync = setInterval(() => {
      void this.runProviderSyncCycle();
    }, providerMs);
    tSync.unref();

    const tAlerts = setInterval(() => {
      void this.runAlertEvaluationCycle();
    }, alertsMs);
    tAlerts.unref();

    const tReports = setInterval(() => {
      void this.runDueScheduledReportsCycle();
    }, reportsMs);
    tReports.unref();

    this.timers.push(tSync, tAlerts, tReports);

    this.deps.logger?.info(
      {
        providerSyncMinutes: this.deps.env.SCHEDULER_PROVIDER_SYNC_INTERVAL_MINUTES,
        alertsMinutes: this.deps.env.SCHEDULER_ALERTS_INTERVAL_MINUTES,
        scheduledReportsMinutes: this.deps.env.SCHEDULER_REPORTS_INTERVAL_MINUTES,
      },
      'ESS background scheduler started',
    );
  }

  stop(): void {
    for (const t of this.timers) {
      clearInterval(t);
    }
    this.timers.length = 0;
    this.active = false;
  }

  getStatus(): BackgroundSchedulerStatus {
    return {
      enabled: this.deps.env.ENABLE_BACKGROUND_SCHEDULER && this.deps.env.NODE_ENV !== 'test',
      active: this.active,
      jobs: {
        providerSync: { ...this.status.providerSync },
        alerts: { ...this.status.alerts },
        scheduledReports: { ...this.status.scheduledReports },
      },
    };
  }

  private async runWithLock<T>(
    job: SchedulerJobKey,
    ttlSeconds: number,
    work: () => Promise<{ status: 'SUCCEEDED' | 'PARTIAL'; summary: Record<string, unknown>; error?: string | null }>,
  ): Promise<T | null> {
    if (this.inProcessLocks.has(job)) {
      this.status[job].lastStatus = 'SKIPPED_LOCKED';
      return null;
    }

    const lockKey = `ess_pub:sched_lock:${job}`;
    const lockToken = crypto.randomUUID();
    let redisAcquired = false;

    if (this.deps.redis && this.deps.redis.status === 'ready') {
      try {
        const res = await this.deps.redis.set(lockKey, lockToken, 'EX', ttlSeconds, 'NX');
        if (res !== 'OK') {
          this.status[job].lastStatus = 'SKIPPED_LOCKED';
          return null;
        }
        redisAcquired = true;
      } catch {
        // Fallback to local lock cleanly when Redis cache is temporarily unavailable
      }
    }

    this.inProcessLocks.add(job);
    this.status[job].runningNow = true;
    this.status[job].lastStartedAt = new Date().toISOString();

    try {
      const outcome = await work();
      this.status[job].totalRuns += 1;
      this.status[job].lastFinishedAt = new Date().toISOString();
      this.status[job].lastStatus = outcome.status;
      this.status[job].lastSummary = outcome.summary;
      this.status[job].lastError = outcome.error ?? null;
      return outcome as unknown as T;
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Scheduler job ${job} failed`;
      this.status[job].totalRuns += 1;
      this.status[job].lastFinishedAt = new Date().toISOString();
      this.status[job].lastStatus = 'FAILED';
      this.status[job].lastError = msg;
      this.deps.logger?.error({ err, job }, 'Background scheduler cycle failed');
      return null;
    } finally {
      this.status[job].runningNow = false;
      this.inProcessLocks.delete(job);
      if (redisAcquired && this.deps.redis && this.deps.redis.status === 'ready') {
        await this.deps.redis.eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken).catch(() => undefined);
      }
    }
  }

  async runProviderSyncCycle() {
    return this.runWithLock('providerSync', 3300, async () => {
      const errors: string[] = [];
      let adMobConnectionsSynced = 0;
      let analyticsResult: Record<string, unknown> | null = null;
      let playResult: Record<string, unknown> | null = null;

      // 1. Sync AdMob inventory & accounts
      const adMobConns = await this.deps.prisma.googleConnection.findMany({
        where: { provider: 'ADMOB', status: 'CONNECTED' },
        select: { id: true },
      });
      for (const conn of adMobConns) {
        try {
          await this.deps.adMobService.syncConnection(conn.id, SYSTEM_ACTOR);
          adMobConnectionsSynced += 1;
        } catch (err) {
          errors.push(`admob_inventory: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }

      // 2. Sync AdMob reporting, GA4 audience & Unity Ads org/stats
      try {
        const res = await this.deps.analyticsService.syncAnalytics(
          { datePreset: 'last_7_days', includeGa4: true, includeUnity: true },
          SYSTEM_ACTOR,
        );
        analyticsResult = {
          totalAdMobRows: res.totalAdMobRows,
          ga4RowsSynced: res.ga4RowsSynced,
          unityAppsSynced: res.unityAppsSynced,
          unityStatsRowsSynced: res.unityStatsRowsSynced,
          unityWarning: res.unityWarning,
        };
        if (res.unityWarning) errors.push(`unity_ads: ${res.unityWarning}`);
      } catch (err) {
        errors.push(`analytics: ${err instanceof Error ? err.message : 'failed'}`);
      }

      // 3. Sync linked Google Play apps if Play OAuth is connected
      const playConnected = await this.deps.prisma.googleConnection.count({
        where: { provider: 'PLAY', status: 'CONNECTED' },
      });
      const playLinksCount = playConnected > 0 ? await this.deps.prisma.playAppLink.count() : 0;
      if (playConnected > 0 && playLinksCount > 0) {
        try {
          const res = await this.deps.playService.syncAllPlayApps({}, SYSTEM_ACTOR);
          playResult = {
            totalAttempted: res.totalAttempted,
            succeededCount: res.succeededCount,
            partialCount: res.partialCount,
            failedCount: res.failedCount,
          };
          if (res.failedCount > 0) errors.push(`play: ${res.failedCount} app(s) failed`);
        } catch (err) {
          errors.push(`play: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }

      return {
        status: errors.length > 0 ? 'PARTIAL' : 'SUCCEEDED',
        summary: {
          adMobConnectionsSynced,
          analytics: analyticsResult,
          play: playResult,
        },
        error: errors.length > 0 ? errors.join(' | ').slice(0, 1000) : null,
      };
    });
  }

  async runAlertEvaluationCycle() {
    return this.runWithLock('alerts', 240, async () => {
      const res = await this.deps.alertsService.evaluateAlerts();
      return {
        status: 'SUCCEEDED',
        summary: res,
      };
    });
  }

  async runDueScheduledReportsCycle(now: Date = new Date()) {
    return this.runWithLock('scheduledReports', 600, async () => {
      const res = await this.deps.scheduledReportsService.runDueSchedules(SYSTEM_ACTOR, now);
      return {
        status: res.failedCount > 0 && res.executedCount === 0 ? 'PARTIAL' : 'SUCCEEDED',
        summary: {
          dueCount: res.dueCount,
          executedCount: res.executedCount,
          failedCount: res.failedCount,
        },
        error: res.failedCount > 0 ? `${res.failedCount} scheduled report(s) failed` : null,
      };
    });
  }
}
