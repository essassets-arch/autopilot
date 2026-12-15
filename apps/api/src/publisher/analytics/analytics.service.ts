import type {
  AnalyticsCompareMode,
  AnalyticsDatePreset,
  AnalyticsExportQuery,
  AnalyticsFilterQuery,
  AnalyticsGamesQuery,
  AnalyticsGroupBy,
  SyncAnalyticsInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { computeDimensionHash } from '../../core/secrets/crypto.service.js';
import type { GoogleOAuthService } from '../google-auth/google-oauth.service.js';
import {
  AdMobReportingClient,
  AnalyticsUpstreamError,
  Ga4AnalyticsClient,
} from './analytics-clients.js';

export interface AnalyticsActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class AnalyticsServiceError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AnalyticsServiceError';
  }
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseUtcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export function resolveAnalyticsDateWindow(
  preset: AnalyticsDatePreset,
  customStart?: string,
  customEnd?: string,
  compare: AnalyticsCompareMode = 'none',
  now: Date = new Date(),
): {
  startDate: Date;
  endDate: Date;
  startIso: string;
  endIso: string;
  compareStartDate: Date | null;
  compareEndDate: Date | null;
  compareStartIso: string | null;
  compareEndIso: string | null;
} {
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let start: Date;
  let end: Date;

  switch (preset) {
    case 'today':
      start = todayUtc;
      end = todayUtc;
      break;
    case 'yesterday':
      start = addDays(todayUtc, -1);
      end = addDays(todayUtc, -1);
      break;
    case 'last_7_days':
      start = addDays(todayUtc, -6);
      end = todayUtc;
      break;
    case 'last_30_days':
      start = addDays(todayUtc, -29);
      end = todayUtc;
      break;
    case 'this_month':
      start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 1));
      end = todayUtc;
      break;
    case 'last_month':
      start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1));
      end = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
      break;
    case 'this_year':
      start = new Date(Date.UTC(todayUtc.getUTCFullYear(), 0, 1));
      end = todayUtc;
      break;
    case 'custom': {
      if (!customStart || !customEnd) {
        throw new AnalyticsServiceError(
          'VALIDATION_ERROR',
          400,
          'startDate and endDate are required when datePreset is custom.',
        );
      }
      start = parseUtcDate(customStart);
      end = parseUtcDate(customEnd);
      if (start > end) {
        throw new AnalyticsServiceError(
          'VALIDATION_ERROR',
          400,
          'startDate cannot be after endDate.',
        );
      }
      break;
    }
  }

  let compareStartDate: Date | null = null;
  let compareEndDate: Date | null = null;

  if (compare === 'previous_period') {
    const spanDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    compareEndDate = addDays(start, -1);
    compareStartDate = addDays(compareEndDate, -(spanDays - 1));
  } else if (compare === 'previous_year') {
    compareStartDate = new Date(
      Date.UTC(start.getUTCFullYear() - 1, start.getUTCMonth(), start.getUTCDate()),
    );
    compareEndDate = new Date(
      Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth(), end.getUTCDate()),
    );
  }

  return {
    startDate: start,
    endDate: end,
    startIso: toIsoDate(start),
    endIso: toIsoDate(end),
    compareStartDate,
    compareEndDate,
    compareStartIso: compareStartDate ? toIsoDate(compareStartDate) : null,
    compareEndIso: compareEndDate ? toIsoDate(compareEndDate) : null,
  };
}

function getBucketDate(isoDate: string, groupBy: AnalyticsGroupBy): string {
  if (groupBy === 'daily') return isoDate;
  if (groupBy === 'monthly') return `${isoDate.slice(0, 7)}-01`;
  const d = parseUtcDate(isoDate);
  const day = d.getUTCDay(); // 0 Sunday .. 6 Saturday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return toIsoDate(addDays(d, diffToMonday));
}

function sanitizeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  const needsFormulaNeutralization = /^[=+\-@\t\r]/.test(str);
  const safe = needsFormulaNeutralization ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatMicrosToDecimal(micros: bigint): string {
  const neg = micros < 0n ? '-' : '';
  const abs = micros < 0n ? -micros : micros;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0').slice(0, 2);
  return `${neg}${whole.toString()}.${frac}`;
}

function calcEcpm(micros: bigint, impressions: bigint): string | null {
  if (impressions <= 0n) return null;
  const val = (Number(micros) / 1_000_000 / Number(impressions)) * 1000;
  return val.toFixed(2);
}

function calcPct(numerator: bigint, denominator: bigint): string | null {
  if (denominator <= 0n) return null;
  return ((Number(numerator) / Number(denominator)) * 100).toFixed(2);
}

export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly oauthService: GoogleOAuthService,
    private readonly adMobReportingClient: AdMobReportingClient,
    private readonly ga4Client: Ga4AnalyticsClient,
  ) {}

  private buildMetricWhere(
    filter: AnalyticsFilterQuery,
    startDate: Date,
    endDate: Date,
    reportType: 'NETWORK' | 'MEDIATION' = filter.adSourceId ? 'MEDIATION' : 'NETWORK',
  ): Prisma.AdMobDailyMetricWhereInput {
    const where: Prisma.AdMobDailyMetricWhereInput = {
      reportType,
      reportDate: { gte: startDate, lte: endDate },
    };
    if (filter.gameId) where.gameId = filter.gameId;
    if (filter.countryCode) where.countryCode = filter.countryCode;
    if (filter.adFormat) where.adFormat = filter.adFormat;
    if (filter.adUnitId) where.adMobAdUnitId = filter.adUnitId;
    if (filter.adSourceId) where.adSourceId = filter.adSourceId;
    if (filter.adMobAppId) where.adMobAppId = filter.adMobAppId;
    if (filter.platform) where.platform = filter.platform;
    if (filter.currencyCode) where.currencyCode = filter.currencyCode;
    return where;
  }

  async setGameGa4Property(gameId: string, ga4PropertyId: string, actor: AnalyticsActor) {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!game) {
      throw new AnalyticsServiceError('NOT_FOUND', 404, 'Game not found.');
    }

    const updated = await this.prisma.publisherGameProfile.upsert({
      where: { gameId },
      create: {
        gameId,
        ga4PropertyId,
        analyticsReady: true,
      },
      update: {
        ga4PropertyId,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'GAME_GA4_PROPERTY_UPDATED',
      resourceType: 'PublisherGameProfile',
      resourceId: gameId,
      gameId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      newState: { ga4PropertyId },
    });

    return { gameId, ga4PropertyId: updated.ga4PropertyId };
  }

  async syncAnalytics(input: SyncAnalyticsInput, actor: AnalyticsActor) {
    const window = resolveAnalyticsDateWindow(input.datePreset, input.startDate, input.endDate);
    const adMobAccounts = await this.prisma.adMobAccount.findMany({
      where: {
        ...(input.adMobAccountId ? { id: input.adMobAccountId } : {}),
        connection: { status: 'CONNECTED' },
      },
      include: {
        apps: { select: { id: true, googleAppId: true, gameId: true, platform: true } },
        adUnits: { select: { id: true, googleAdUnitId: true, adMobAppId: true } },
      },
    });

    let totalAdMobRows = 0;
    const syncedAccounts: Array<{ publisherId: string; networkRows: number; mediationRows: number }> = [];

    for (const acc of adMobAccounts) {
      const syncRun = await this.prisma.syncJobRun.create({
        data: {
          jobType: 'ADMOB_REPORT_SYNC',
          provider: 'ADMOB',
          adMobAccountId: acc.id,
          gameId: input.gameId ?? null,
          status: 'RUNNING',
        },
      });

      try {
        const { accessToken } = await this.oauthService.getValidAccessToken(acc.connectionId);

        const appMap = new Map(acc.apps.map((a) => [a.googleAppId, a]));
        const unitMap = new Map(acc.adUnits.map((u) => [u.googleAdUnitId, u]));

        const networkReport = await this.adMobReportingClient.generateNetworkReport({
          accessToken,
          publisherId: acc.publisherId,
          currencyCode: acc.currencyCode,
          startDate: window.startIso,
          endDate: window.endIso,
        });

        let networkCount = 0;
        for (const row of networkReport.rows) {
          const dimDate = row.dimensionValues?.DATE?.value ?? '';
          const isoDate =
            dimDate.length === 8
              ? `${dimDate.slice(0, 4)}-${dimDate.slice(4, 6)}-${dimDate.slice(6, 8)}`
              : dimDate;
          if (!isoDate) continue;

          const appGoogleId = row.dimensionValues?.APP?.value ?? '';
          const unitGoogleId = row.dimensionValues?.AD_UNIT?.value ?? '';
          const countryCode = (row.dimensionValues?.COUNTRY?.value ?? '').toUpperCase().slice(0, 8);
          const adFormat = (row.dimensionValues?.FORMAT?.value ?? '').toUpperCase().slice(0, 64);

          const matchedApp = appMap.get(appGoogleId);
          const matchedUnit = unitMap.get(unitGoogleId);
          const gameId = matchedApp?.gameId ?? null;
          if (input.gameId && gameId !== input.gameId) continue;

          const adRequests = BigInt(row.metricValues?.AD_REQUESTS?.integerValue ?? '0');
          const matchedRequests = BigInt(row.metricValues?.MATCHED_REQUESTS?.integerValue ?? '0');
          const impressions = BigInt(row.metricValues?.IMPRESSIONS?.integerValue ?? '0');
          const clicks = BigInt(row.metricValues?.CLICKS?.integerValue ?? '0');
          const earningsMicros = BigInt(
            row.metricValues?.ESTIMATED_EARNINGS?.microsValue ??
              row.metricValues?.ESTIMATED_EARNINGS?.integerValue ??
              '0',
          );

          const matchRateBps =
            adRequests > 0n
              ? Number((matchedRequests * 10_000n) / adRequests)
              : null;
          const showRateBps =
            matchedRequests > 0n
              ? Number((impressions * 10_000n) / matchedRequests)
              : null;

          const dimensionHash = computeDimensionHash({
            appGoogleId,
            unitGoogleId,
            countryCode,
            adFormat,
            platform: matchedApp?.platform ?? '',
            currency: networkReport.currencyCode,
          });

          const reportDate = parseUtcDate(isoDate);
          await this.prisma.adMobDailyMetric.upsert({
            where: {
              adMobAccountId_reportType_reportDate_dimensionHash: {
                adMobAccountId: acc.id,
                reportType: 'NETWORK',
                reportDate,
                dimensionHash,
              },
            },
            create: {
              adMobAccountId: acc.id,
              gameId,
              adMobAppId: matchedApp?.id ?? null,
              adMobAdUnitId: matchedUnit?.id ?? null,
              reportType: 'NETWORK',
              reportDate,
              countryCode,
              platform: matchedApp?.platform ?? '',
              adFormat,
              currencyCode: networkReport.currencyCode,
              dimensionHash,
              estimatedEarningsMicros: earningsMicros,
              impressions,
              adRequests,
              matchedRequests,
              clicks,
              matchRateBps,
              showRateBps,
              isEstimated: true,
              reportingTimeZone: acc.reportingTimeZone,
              syncedAt: new Date(),
            },
            update: {
              gameId,
              adMobAppId: matchedApp?.id ?? null,
              adMobAdUnitId: matchedUnit?.id ?? null,
              estimatedEarningsMicros: earningsMicros,
              impressions,
              adRequests,
              matchedRequests,
              clicks,
              matchRateBps,
              showRateBps,
              syncedAt: new Date(),
            },
          });
          networkCount++;
        }

        let mediationCount = 0;
        const mediationReport = await this.adMobReportingClient.generateMediationReport({
          accessToken,
          publisherId: acc.publisherId,
          currencyCode: acc.currencyCode,
          startDate: window.startIso,
          endDate: window.endIso,
        });

        for (const row of mediationReport.rows) {
          const dimDate = row.dimensionValues?.DATE?.value ?? '';
          const isoDate =
            dimDate.length === 8
              ? `${dimDate.slice(0, 4)}-${dimDate.slice(4, 6)}-${dimDate.slice(6, 8)}`
              : dimDate;
          if (!isoDate) continue;

          const appGoogleId = row.dimensionValues?.APP?.value ?? '';
          const unitGoogleId = row.dimensionValues?.AD_UNIT?.value ?? '';
          const adSourceId = (row.dimensionValues?.AD_SOURCE?.value ?? '').slice(0, 64);
          const adSourceName = (row.dimensionValues?.AD_SOURCE?.displayLabel ?? adSourceId).slice(0, 160);
          const countryCode = (row.dimensionValues?.COUNTRY?.value ?? '').toUpperCase().slice(0, 8);
          const adFormat = (row.dimensionValues?.FORMAT?.value ?? '').toUpperCase().slice(0, 64);

          const matchedApp = appMap.get(appGoogleId);
          const matchedUnit = unitMap.get(unitGoogleId);
          const gameId = matchedApp?.gameId ?? null;
          if (input.gameId && gameId !== input.gameId) continue;

          const impressions = BigInt(row.metricValues?.IMPRESSIONS?.integerValue ?? '0');
          const clicks = BigInt(row.metricValues?.CLICKS?.integerValue ?? '0');
          const earningsMicros = BigInt(
            row.metricValues?.ESTIMATED_EARNINGS?.microsValue ??
              row.metricValues?.ESTIMATED_EARNINGS?.integerValue ??
              '0',
          );

          const dimensionHash = computeDimensionHash({
            appGoogleId,
            unitGoogleId,
            adSourceId,
            countryCode,
            adFormat,
            currency: mediationReport.currencyCode,
          });

          const reportDate = parseUtcDate(isoDate);
          await this.prisma.adMobDailyMetric.upsert({
            where: {
              adMobAccountId_reportType_reportDate_dimensionHash: {
                adMobAccountId: acc.id,
                reportType: 'MEDIATION',
                reportDate,
                dimensionHash,
              },
            },
            create: {
              adMobAccountId: acc.id,
              gameId,
              adMobAppId: matchedApp?.id ?? null,
              adMobAdUnitId: matchedUnit?.id ?? null,
              reportType: 'MEDIATION',
              reportDate,
              countryCode,
              platform: matchedApp?.platform ?? '',
              adFormat,
              adSourceId,
              adSourceName,
              currencyCode: mediationReport.currencyCode,
              dimensionHash,
              estimatedEarningsMicros: earningsMicros,
              impressions,
              adRequests: 0n,
              matchedRequests: 0n,
              clicks,
              isEstimated: true,
              reportingTimeZone: acc.reportingTimeZone,
              syncedAt: new Date(),
            },
            update: {
              gameId,
              adSourceName,
              estimatedEarningsMicros: earningsMicros,
              impressions,
              clicks,
              syncedAt: new Date(),
            },
          });
          mediationCount++;
        }

        totalAdMobRows += networkCount + mediationCount;
        syncedAccounts.push({
          publisherId: acc.publisherId,
          networkRows: networkCount,
          mediationRows: mediationCount,
        });

        await this.prisma.adMobAccount.update({
          where: { id: acc.id },
          data: { lastSyncedAt: new Date() },
        });
        await this.prisma.syncJobRun.update({
          where: { id: syncRun.id },
          data: {
            status: 'SUCCEEDED',
            rowsProcessed: networkCount + mediationCount,
            finishedAt: new Date(),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AdMob reporting sync failed';
        const code = err instanceof AnalyticsUpstreamError ? err.code : 'SYNC_ERROR';
        await this.prisma.syncJobRun.update({
          where: { id: syncRun.id },
          data: {
            status: 'FAILED',
            errorCode: code,
            errorMessage: msg,
            finishedAt: new Date(),
          },
        });
        throw new AnalyticsServiceError(code, 502, msg);
      }
    }

    let ga4RowsSynced = 0;
    if (input.includeGa4) {
      const ga4Conn = await this.prisma.googleConnection.findFirst({
        where: { provider: 'GA4', status: 'CONNECTED' },
      });
      if (ga4Conn) {
        const profiles = await this.prisma.publisherGameProfile.findMany({
          where: {
            ga4PropertyId: { not: null },
            ...(input.gameId ? { gameId: input.gameId } : {}),
          },
        });

        if (profiles.length > 0) {
          const { accessToken } = await this.oauthService.getValidAccessToken(ga4Conn.id);
          for (const prof of profiles) {
            if (!prof.ga4PropertyId) continue;
            const gaRun = await this.prisma.syncJobRun.create({
              data: {
                jobType: 'GA4_AUDIENCE_SYNC',
                provider: 'GA4',
                gameId: prof.gameId,
                status: 'RUNNING',
              },
            });
            try {
              const gaRows = await this.ga4Client.runAudienceReport({
                accessToken,
                propertyId: prof.ga4PropertyId,
                startDate: window.startIso,
                endDate: window.endIso,
              });
              for (const r of gaRows) {
                const dimHash = computeDimensionHash({
                  propertyId: prof.ga4PropertyId,
                  countryCode: r.countryCode,
                  platform: r.platform,
                });
                const reportDate = parseUtcDate(r.date);
                await this.prisma.audienceDailyMetric.upsert({
                  where: {
                    gameId_source_reportDate_dimensionHash: {
                      gameId: prof.gameId,
                      source: 'GA4',
                      reportDate,
                      dimensionHash: dimHash,
                    },
                  },
                  create: {
                    gameId: prof.gameId,
                    source: 'GA4',
                    propertyId: prof.ga4PropertyId,
                    reportDate,
                    countryCode: r.countryCode,
                    platform: r.platform,
                    dimensionHash: dimHash,
                    activeUsers: r.activeUsers,
                    newUsers: r.newUsers,
                    syncedAt: new Date(),
                  },
                  update: {
                    activeUsers: r.activeUsers,
                    newUsers: r.newUsers,
                    syncedAt: new Date(),
                  },
                });
                ga4RowsSynced++;
              }
              await this.prisma.publisherGameProfile.update({
                where: { gameId: prof.gameId },
                data: { analyticsReady: true, lastSyncedAt: new Date() },
              });
              await this.prisma.syncJobRun.update({
                where: { id: gaRun.id },
                data: { status: 'SUCCEEDED', rowsProcessed: gaRows.length, finishedAt: new Date() },
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'GA4 sync failed';
              await this.prisma.syncJobRun.update({
                where: { id: gaRun.id },
                data: { status: 'FAILED', errorMessage: msg, finishedAt: new Date() },
              });
              throw new AnalyticsServiceError('GA4_SYNC_FAILED', 502, msg);
            }
          }
        }
      }
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'ANALYTICS_SYNC_EXECUTED',
      resourceType: 'AdMobDailyMetric',
      gameId: input.gameId ?? null,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      metadata: { totalAdMobRows, ga4RowsSynced, dateRange: `${window.startIso}..${window.endIso}` },
    });

    return {
      totalAdMobRows,
      ga4RowsSynced,
      syncedAccounts,
      window: { startDate: window.startIso, endDate: window.endIso },
    };
  }

  private async summarizeWindowByCurrency(
    filter: AnalyticsFilterQuery,
    startDate: Date,
    endDate: Date,
  ) {
    const grouped = await this.prisma.adMobDailyMetric.groupBy({
      by: ['currencyCode'],
      where: this.buildMetricWhere(filter, startDate, endDate),
      _sum: {
        estimatedEarningsMicros: true,
        impressions: true,
        adRequests: true,
        matchedRequests: true,
        clicks: true,
      },
    });

    return grouped.map((g) => {
      const earningsMicros = g._sum.estimatedEarningsMicros ?? 0n;
      const impressions = g._sum.impressions ?? 0n;
      const requests = g._sum.adRequests ?? 0n;
      const matched = g._sum.matchedRequests ?? 0n;
      const clicks = g._sum.clicks ?? 0n;
      return {
        currencyCode: g.currencyCode,
        estimatedEarningsMicros: earningsMicros.toString(),
        estimatedEarnings: formatMicrosToDecimal(earningsMicros),
        impressions: impressions.toString(),
        adRequests: requests.toString(),
        matchedRequests: matched.toString(),
        clicks: clicks.toString(),
        matchRatePct: calcPct(matched, requests),
        showRatePct: calcPct(impressions, matched),
        ctrPct: calcPct(clicks, impressions),
        eCpm: calcEcpm(earningsMicros, impressions),
      };
    });
  }

  async getOverview(filter: AnalyticsFilterQuery) {
    const now = new Date();
    const activeWindow = resolveAnalyticsDateWindow(
      filter.datePreset,
      filter.startDate,
      filter.endDate,
      filter.compare,
      now,
    );

    const wToday = resolveAnalyticsDateWindow('today', undefined, undefined, 'none', now);
    const wYesterday = resolveAnalyticsDateWindow('yesterday', undefined, undefined, 'none', now);
    const w7 = resolveAnalyticsDateWindow('last_7_days', undefined, undefined, 'none', now);
    const w30 = resolveAnalyticsDateWindow('last_30_days', undefined, undefined, 'none', now);
    const wMonth = resolveAnalyticsDateWindow('this_month', undefined, undefined, 'none', now);

    const [
      connections,
      latestSync,
      adMobAccounts,
      currentTotals,
      compareTotals,
      todayTotals,
      yesterdayTotals,
      last7Totals,
      last30Totals,
      thisMonthTotals,
      rawSeriesRows,
      audienceAgg,
    ] = await Promise.all([
      this.prisma.googleConnection.findMany({
        where: { provider: { in: ['ADMOB', 'GA4'] } },
        select: { id: true, provider: true, googleAccountEmail: true, status: true, lastVerifiedAt: true },
      }),
      this.prisma.syncJobRun.findFirst({
        where: { provider: { in: ['ADMOB', 'GA4'] }, status: 'SUCCEEDED' },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true, provider: true },
      }),
      this.prisma.adMobAccount.findMany({
        select: { id: true, publisherId: true, currencyCode: true, reportingTimeZone: true, lastSyncedAt: true },
      }),
      this.summarizeWindowByCurrency(filter, activeWindow.startDate, activeWindow.endDate),
      activeWindow.compareStartDate && activeWindow.compareEndDate
        ? this.summarizeWindowByCurrency(filter, activeWindow.compareStartDate, activeWindow.compareEndDate)
        : Promise.resolve([]),
      this.summarizeWindowByCurrency(filter, wToday.startDate, wToday.endDate),
      this.summarizeWindowByCurrency(filter, wYesterday.startDate, wYesterday.endDate),
      this.summarizeWindowByCurrency(filter, w7.startDate, w7.endDate),
      this.summarizeWindowByCurrency(filter, w30.startDate, w30.endDate),
      this.summarizeWindowByCurrency(filter, wMonth.startDate, wMonth.endDate),
      this.prisma.adMobDailyMetric.findMany({
        where: this.buildMetricWhere(filter, activeWindow.startDate, activeWindow.endDate),
        orderBy: { reportDate: 'asc' },
        select: {
          reportDate: true,
          currencyCode: true,
          estimatedEarningsMicros: true,
          impressions: true,
          adRequests: true,
          matchedRequests: true,
          clicks: true,
        },
      }),
      this.prisma.audienceDailyMetric.aggregate({
        where: {
          reportDate: { gte: activeWindow.startDate, lte: activeWindow.endDate },
          ...(filter.gameId ? { gameId: filter.gameId } : {}),
          ...(filter.countryCode ? { countryCode: filter.countryCode } : {}),
          ...(filter.platform ? { platform: filter.platform } : {}),
        },
        _sum: { activeUsers: true, newUsers: true },
        _count: { _all: true },
      }),
    ]);

    const seriesMap = new Map<
      string,
      {
        date: string;
        currencyCode: string;
        earnings: bigint;
        impressions: bigint;
        requests: bigint;
        matched: bigint;
        clicks: bigint;
      }
    >();

    for (const row of rawSeriesRows) {
      const bucket = getBucketDate(toIsoDate(row.reportDate), filter.groupBy);
      const mapKey = `${bucket}:${row.currencyCode}`;
      const existing = seriesMap.get(mapKey) ?? {
        date: bucket,
        currencyCode: row.currencyCode,
        earnings: 0n,
        impressions: 0n,
        requests: 0n,
        matched: 0n,
        clicks: 0n,
      };
      existing.earnings += row.estimatedEarningsMicros;
      existing.impressions += row.impressions;
      existing.requests += row.adRequests;
      existing.matched += row.matchedRequests;
      existing.clicks += row.clicks;
      seriesMap.set(mapKey, existing);
    }

    const ga4Connected = connections.some((c) => c.provider === 'GA4' && c.status === 'CONNECTED');
    const adMobConnected = connections.some((c) => c.provider === 'ADMOB' && c.status === 'CONNECTED');
    const hasAudienceRows = audienceAgg._count._all > 0;

    return {
      oauthConfigured: this.oauthService.isConfigured('GA4'),
      connections: connections.map((c) => ({
        ...c,
        lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
      })),
      period: {
        datePreset: filter.datePreset,
        startDate: activeWindow.startIso,
        endDate: activeWindow.endIso,
        compare: filter.compare,
        compareStartDate: activeWindow.compareStartIso,
        compareEndDate: activeWindow.compareEndIso,
        groupBy: filter.groupBy,
      },
      status: {
        adMobConnected,
        ga4Connected,
        hasAdMobData: currentTotals.length > 0 || todayTotals.length > 0 || last30Totals.length > 0,
        hasGa4Data: hasAudienceRows,
        isEstimated: true,
        lastSyncedAt: latestSync?.finishedAt?.toISOString() ?? adMobAccounts[0]?.lastSyncedAt?.toISOString() ?? null,
        reportingTimeZone: adMobAccounts[0]?.reportingTimeZone ?? 'UTC',
        partialTodayNote:
          'AdMob earnings are estimated metrics and today values may adjust prior to settlement.',
      },
      summaryWindows: {
        today: todayTotals,
        yesterday: yesterdayTotals,
        last7Days: last7Totals,
        last30Days: last30Totals,
        thisMonth: thisMonthTotals,
      },
      filteredTotalsByCurrency: currentTotals,
      compareTotalsByCurrency: compareTotals,
      audience: {
        activeUsers: hasAudienceRows ? audienceAgg._sum.activeUsers : null,
        newUsers: hasAudienceRows ? audienceAgg._sum.newUsers : null,
        uniqueAdReach: null,
        uniqueAdReachNote: 'Not available from connected data sources (impressions are never substituted for reach).',
      },
      timeSeries: Array.from(seriesMap.values()).map((b) => ({
        date: b.date,
        currencyCode: b.currencyCode,
        estimatedEarningsMicros: b.earnings.toString(),
        estimatedEarnings: formatMicrosToDecimal(b.earnings),
        impressions: b.impressions.toString(),
        adRequests: b.requests.toString(),
        matchedRequests: b.matched.toString(),
        clicks: b.clicks.toString(),
        eCpm: calcEcpm(b.earnings, b.impressions),
      })),
    };
  }

  async getAllGamesAnalytics(query: AnalyticsGamesQuery) {
    const window = resolveAnalyticsDateWindow(
      query.datePreset,
      query.startDate,
      query.endDate,
      query.compare,
    );

    const games = await this.prisma.game.findMany({
      where: {
        ...(query.gameId ? { id: query.gameId } : {}),
        ...(query.search
          ? {
              OR: [
                { displayName: { contains: query.search, mode: 'insensitive' } },
                { gameKey: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        gameKey: true,
        displayName: true,
        platform: true,
        status: true,
        publisherProfile: { select: { lastSyncedAt: true, ga4PropertyId: true } },
      },
    });

    const grouped = await this.prisma.adMobDailyMetric.groupBy({
      by: ['gameId', 'currencyCode'],
      where: this.buildMetricWhere(query, window.startDate, window.endDate),
      _sum: {
        estimatedEarningsMicros: true,
        impressions: true,
        adRequests: true,
        matchedRequests: true,
        clicks: true,
      },
    });

    const compareGrouped =
      window.compareStartDate && window.compareEndDate
        ? await this.prisma.adMobDailyMetric.groupBy({
            by: ['gameId', 'currencyCode'],
            where: this.buildMetricWhere(query, window.compareStartDate, window.compareEndDate),
            _sum: { estimatedEarningsMicros: true },
          })
        : [];

    const totalRevenueByCurrency = new Map<string, bigint>();
    for (const row of grouped) {
      const cur = totalRevenueByCurrency.get(row.currencyCode) ?? 0n;
      totalRevenueByCurrency.set(row.currencyCode, cur + (row._sum.estimatedEarningsMicros ?? 0n));
    }

    const compareMap = new Map<string, bigint>();
    for (const c of compareGrouped) {
      if (c.gameId) {
        compareMap.set(`${c.gameId}:${c.currencyCode}`, c._sum.estimatedEarningsMicros ?? 0n);
      }
    }

    const metricsByGame = new Map<string, typeof grouped>();
    for (const g of grouped) {
      if (!g.gameId) continue;
      const list = metricsByGame.get(g.gameId) ?? [];
      list.push(g);
      metricsByGame.set(g.gameId, list);
    }

    const rows = [];
    for (const game of games) {
      const gameCurrencies = metricsByGame.get(game.id) ?? [];
      if (gameCurrencies.length === 0) {
        if (query.currencyCode) continue;
        rows.push({
          gameId: game.id,
          gameKey: game.gameKey,
          displayName: game.displayName,
          platform: game.platform,
          currencyCode: null as string | null,
          estimatedEarningsMicros: '0',
          estimatedEarnings: null as string | null,
          impressions: '0',
          adRequests: '0',
          matchedRequests: '0',
          matchRatePct: null as string | null,
          showRatePct: null as string | null,
          eCpm: null as string | null,
          clicks: '0',
          ctrPct: null as string | null,
          revenueSharePct: null as string | null,
          previousDeltaPct: null as string | null,
          lastSyncedAt: game.publisherProfile?.lastSyncedAt?.toISOString() ?? null,
          hasData: false,
        });
      } else {
        for (const m of gameCurrencies) {
          const earnings = m._sum.estimatedEarningsMicros ?? 0n;
          const imp = m._sum.impressions ?? 0n;
          const req = m._sum.adRequests ?? 0n;
          const matched = m._sum.matchedRequests ?? 0n;
          const clicks = m._sum.clicks ?? 0n;
          const totalInCur = totalRevenueByCurrency.get(m.currencyCode) ?? 0n;
          const prevEarnings = compareMap.get(`${game.id}:${m.currencyCode}`);
          let deltaPct: string | null = null;
          if (prevEarnings !== undefined && prevEarnings > 0n) {
            deltaPct = (((Number(earnings) - Number(prevEarnings)) / Number(prevEarnings)) * 100).toFixed(1);
          }

          rows.push({
            gameId: game.id,
            gameKey: game.gameKey,
            displayName: game.displayName,
            platform: game.platform,
            currencyCode: m.currencyCode,
            estimatedEarningsMicros: earnings.toString(),
            estimatedEarnings: formatMicrosToDecimal(earnings),
            impressions: imp.toString(),
            adRequests: req.toString(),
            matchedRequests: matched.toString(),
            matchRatePct: calcPct(matched, req),
            showRatePct: calcPct(imp, matched),
            eCpm: calcEcpm(earnings, imp),
            clicks: clicks.toString(),
            ctrPct: calcPct(clicks, imp),
            revenueSharePct: totalInCur > 0n ? ((Number(earnings) / Number(totalInCur)) * 100).toFixed(1) : null,
            previousDeltaPct: deltaPct,
            lastSyncedAt: game.publisherProfile?.lastSyncedAt?.toISOString() ?? null,
            hasData: true,
          });
        }
      }
    }

    const dir = query.sortOrder === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      switch (query.sortBy) {
        case 'gameName':
          return a.displayName.localeCompare(b.displayName) * dir;
        case 'impressions':
          return (Number(a.impressions) - Number(b.impressions)) * dir;
        case 'requests':
          return (Number(a.adRequests) - Number(b.adRequests)) * dir;
        case 'matchedRequests':
          return (Number(a.matchedRequests) - Number(b.matchedRequests)) * dir;
        case 'clicks':
          return (Number(a.clicks) - Number(b.clicks)) * dir;
        case 'ecpm':
          return ((Number(a.eCpm ?? -1)) - (Number(b.eCpm ?? -1))) * dir;
        case 'revenue':
        default:
          return (Number(a.estimatedEarningsMicros) - Number(b.estimatedEarningsMicros)) * dir;
      }
    });

    const total = rows.length;
    const startIdx = (query.page - 1) * query.pageSize;
    const paged = rows.slice(startIdx, startIdx + query.pageSize);

    return {
      items: paged,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async getBreakdowns(filter: AnalyticsFilterQuery) {
    const window = resolveAnalyticsDateWindow(filter.datePreset, filter.startDate, filter.endDate);
    const netWhere = this.buildMetricWhere(filter, window.startDate, window.endDate, 'NETWORK');
    const medWhere = this.buildMetricWhere(filter, window.startDate, window.endDate, 'MEDIATION');

    const [byCountry, byFormat, byUnitRaw, bySourceRaw, audienceByCountry] = await Promise.all([
      this.prisma.adMobDailyMetric.groupBy({
        by: ['countryCode', 'currencyCode'],
        where: netWhere,
        _sum: { estimatedEarningsMicros: true, impressions: true, adRequests: true, matchedRequests: true, clicks: true },
        orderBy: { _sum: { estimatedEarningsMicros: 'desc' } },
        take: 25,
      }),
      this.prisma.adMobDailyMetric.groupBy({
        by: ['adFormat', 'currencyCode'],
        where: netWhere,
        _sum: { estimatedEarningsMicros: true, impressions: true, adRequests: true, matchedRequests: true, clicks: true },
        orderBy: { _sum: { estimatedEarningsMicros: 'desc' } },
        take: 20,
      }),
      this.prisma.adMobDailyMetric.groupBy({
        by: ['adMobAdUnitId', 'currencyCode'],
        where: netWhere,
        _sum: { estimatedEarningsMicros: true, impressions: true, adRequests: true, matchedRequests: true, clicks: true },
        orderBy: { _sum: { estimatedEarningsMicros: 'desc' } },
        take: 25,
      }),
      this.prisma.adMobDailyMetric.groupBy({
        by: ['adSourceId', 'adSourceName', 'currencyCode'],
        where: medWhere,
        _sum: { estimatedEarningsMicros: true, impressions: true, clicks: true },
        orderBy: { _sum: { estimatedEarningsMicros: 'desc' } },
        take: 25,
      }),
      this.prisma.audienceDailyMetric.groupBy({
        by: ['countryCode'],
        where: {
          reportDate: { gte: window.startDate, lte: window.endDate },
          ...(filter.gameId ? { gameId: filter.gameId } : {}),
          ...(filter.countryCode ? { countryCode: filter.countryCode } : {}),
        },
        _sum: { activeUsers: true, newUsers: true },
        orderBy: { _sum: { activeUsers: 'desc' } },
        take: 25,
      }),
    ]);

    const unitIds = byUnitRaw
      .map((u) => u.adMobAdUnitId)
      .filter((id): id is string => Boolean(id));
    const units =
      unitIds.length > 0
        ? await this.prisma.adMobAdUnit.findMany({
            where: { id: { in: unitIds } },
            select: { id: true, displayName: true, googleAdUnitId: true, adFormat: true },
          })
        : [];
    const unitMap = new Map(units.map((u) => [u.id, u]));

    return {
      byCountry: byCountry.map((r) => ({
        countryCode: r.countryCode || 'UNKNOWN',
        currencyCode: r.currencyCode,
        estimatedEarnings: formatMicrosToDecimal(r._sum.estimatedEarningsMicros ?? 0n),
        impressions: (r._sum.impressions ?? 0n).toString(),
        adRequests: (r._sum.adRequests ?? 0n).toString(),
        matchRatePct: calcPct(r._sum.matchedRequests ?? 0n, r._sum.adRequests ?? 0n),
        eCpm: calcEcpm(r._sum.estimatedEarningsMicros ?? 0n, r._sum.impressions ?? 0n),
      })),
      byFormat: byFormat.map((r) => ({
        adFormat: r.adFormat || 'UNKNOWN',
        currencyCode: r.currencyCode,
        estimatedEarnings: formatMicrosToDecimal(r._sum.estimatedEarningsMicros ?? 0n),
        impressions: (r._sum.impressions ?? 0n).toString(),
        adRequests: (r._sum.adRequests ?? 0n).toString(),
        eCpm: calcEcpm(r._sum.estimatedEarningsMicros ?? 0n, r._sum.impressions ?? 0n),
      })),
      byAdUnit: byUnitRaw.map((r) => {
        const unit = r.adMobAdUnitId ? unitMap.get(r.adMobAdUnitId) : null;
        return {
          adMobAdUnitId: r.adMobAdUnitId,
          displayName: unit?.displayName ?? 'Unmapped AdMob Unit',
          googleAdUnitId: unit?.googleAdUnitId ?? null,
          adFormat: unit?.adFormat ?? null,
          currencyCode: r.currencyCode,
          estimatedEarnings: formatMicrosToDecimal(r._sum.estimatedEarningsMicros ?? 0n),
          impressions: (r._sum.impressions ?? 0n).toString(),
          eCpm: calcEcpm(r._sum.estimatedEarningsMicros ?? 0n, r._sum.impressions ?? 0n),
        };
      }),
      byAdSource: bySourceRaw.map((r) => ({
        adSourceId: r.adSourceId || 'unknown',
        adSourceName: r.adSourceName || r.adSourceId || 'Ad Source',
        currencyCode: r.currencyCode,
        estimatedEarnings: formatMicrosToDecimal(r._sum.estimatedEarningsMicros ?? 0n),
        impressions: (r._sum.impressions ?? 0n).toString(),
        clicks: (r._sum.clicks ?? 0n).toString(),
        eCpm: calcEcpm(r._sum.estimatedEarningsMicros ?? 0n, r._sum.impressions ?? 0n),
      })),
      audienceByCountry: audienceByCountry.map((r) => ({
        countryCode: r.countryCode || 'UNKNOWN',
        activeUsers: r._sum.activeUsers ?? 0,
        newUsers: r._sum.newUsers ?? 0,
      })),
    };
  }

  async exportReport(query: AnalyticsExportQuery, actor: AnalyticsActor) {
    let payload: unknown;
    let headers: string[] = [];
    let csvRows: Array<Array<string | number | null>> = [];

    if (query.scope === 'games') {
      const data = await this.getAllGamesAnalytics({
        ...query,
        sortBy: 'revenue',
        sortOrder: 'desc',
        page: 1,
        pageSize: 100,
      });
      payload = data.items;
      headers = [
        'Game',
        'Game Key',
        'Currency',
        'Estimated Revenue',
        'Impressions',
        'Requests',
        'Matched Requests',
        'Match Rate (%)',
        'Show Rate (%)',
        'eCPM',
        'Clicks',
      ];
      csvRows = data.items.map((r) => [
        r.displayName,
        r.gameKey,
        r.currencyCode ?? 'N/A',
        r.estimatedEarnings ?? 'Unavailable',
        r.impressions,
        r.adRequests,
        r.matchedRequests,
        r.matchRatePct ?? 'Unavailable',
        r.showRatePct ?? 'Unavailable',
        r.eCpm ?? 'Unavailable',
        r.clicks,
      ]);
    } else if (query.scope === 'daily') {
      const ov = await this.getOverview(query);
      payload = ov.timeSeries;
      headers = ['Date', 'Currency', 'Estimated Revenue', 'Impressions', 'Requests', 'Matched Requests', 'Clicks', 'eCPM'];
      csvRows = ov.timeSeries.map((r) => [
        r.date,
        r.currencyCode,
        r.estimatedEarnings,
        r.impressions,
        r.adRequests,
        r.matchedRequests,
        r.clicks,
        r.eCpm ?? 'Unavailable',
      ]);
    } else {
      const bd = await this.getBreakdowns(query);
      if (query.scope === 'countries') {
        payload = bd.byCountry;
        headers = ['Country', 'Currency', 'Estimated Revenue', 'Impressions', 'Requests', 'Match Rate (%)', 'eCPM'];
        csvRows = bd.byCountry.map((r) => [r.countryCode, r.currencyCode, r.estimatedEarnings, r.impressions, r.adRequests, r.matchRatePct ?? 'Unavailable', r.eCpm ?? 'Unavailable']);
      } else if (query.scope === 'formats') {
        payload = bd.byFormat;
        headers = ['Format', 'Currency', 'Estimated Revenue', 'Impressions', 'Requests', 'eCPM'];
        csvRows = bd.byFormat.map((r) => [r.adFormat, r.currencyCode, r.estimatedEarnings, r.impressions, r.adRequests, r.eCpm ?? 'Unavailable']);
      } else if (query.scope === 'ad_units') {
        payload = bd.byAdUnit;
        headers = ['Unit Name', 'Ad Unit ID', 'Format', 'Currency', 'Estimated Revenue', 'Impressions', 'eCPM'];
        csvRows = bd.byAdUnit.map((r) => [r.displayName, r.googleAdUnitId ?? '', r.adFormat ?? '', r.currencyCode, r.estimatedEarnings, r.impressions, r.eCpm ?? 'Unavailable']);
      } else {
        payload = bd.byAdSource;
        headers = ['Ad Source', 'Currency', 'Estimated Revenue', 'Impressions', 'Clicks', 'eCPM'];
        csvRows = bd.byAdSource.map((r) => [r.adSourceName, r.currencyCode, r.estimatedEarnings, r.impressions, r.clicks, r.eCpm ?? 'Unavailable']);
      }
    }

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'ANALYTICS_REPORT_EXPORTED',
      resourceType: 'AnalyticsReport',
      gameId: query.gameId ?? null,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      metadata: { format: query.format, scope: query.scope, datePreset: query.datePreset },
    });

    if (query.format === 'json') {
      return {
        contentType: 'application/json; charset=utf-8',
        filename: `ess-analytics-${query.scope}-${query.datePreset}.json`,
        body: JSON.stringify({ exportedAt: new Date().toISOString(), items: payload }, null, 2),
      };
    }

    const lines = [
      headers.map(sanitizeCsvCell).join(','),
      ...csvRows.map((row) => row.map(sanitizeCsvCell).join(',')),
    ];

    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `ess-analytics-${query.scope}-${query.datePreset}.csv`,
      body: lines.join('\r\n'),
    };
  }
}
