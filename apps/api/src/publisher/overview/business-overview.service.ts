import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  addUtcDays,
  calcEcpm,
  calcPct,
  formatMicrosToDecimal,
  utcTodayBounds,
} from '../analytics/reporting-math.js';
import {
  buildCombinedUsdSummary,
  queryConsolidatedUnityOverview,
  queryMediationUnityOverlap,
  queryPortfolioCoverageStats,
  queryTelemetryWindow,
} from '../analytics/provider-consolidation.service.js';

export async function buildOverviewBusinessSnapshot(prisma: PrismaClient) {
  const { start: todayDate, iso: reportDateUtc } = utcTodayBounds();
  const start30Date = addUtcDays(todayDate, -29);

  const [
    adMobTodayByCurrency,
    adMobLast7UsdAgg,
    adMobLastSync,
    ga4TodayAgg,
    ga4Last30Agg,
    ga4LastSync,
    ga4ConnectionsCount,
    unityOverview,
    todayTelemetry,
    last30Telemetry,
    mediationOverlap,
    integrationCoverage,
  ] = await Promise.all([
    prisma.adMobDailyMetric.groupBy({
      by: ['currencyCode'],
      where: {
        reportType: 'NETWORK',
        reportDate: { gte: todayDate, lte: todayDate },
      },
      _sum: {
        estimatedEarningsMicros: true,
        impressions: true,
        adRequests: true,
        matchedRequests: true,
        clicks: true,
      },
    }),
    prisma.adMobDailyMetric.aggregate({
      where: {
        reportType: 'NETWORK',
        currencyCode: 'USD',
        reportDate: { gte: addUtcDays(todayDate, -6), lte: todayDate },
      },
      _count: { _all: true },
      _sum: { estimatedEarningsMicros: true },
    }),
    prisma.syncJobRun.findFirst({
      where: { provider: 'ADMOB', status: 'SUCCEEDED' },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    }),
    prisma.audienceDailyMetric.aggregate({
      where: { reportDate: { gte: todayDate, lte: todayDate } },
      _count: { _all: true },
      _sum: { activeUsers: true, newUsers: true },
    }),
    prisma.audienceDailyMetric.aggregate({
      where: { reportDate: { gte: start30Date, lte: todayDate } },
      _count: { _all: true },
      _sum: { activeUsers: true, newUsers: true },
    }),
    prisma.syncJobRun.findFirst({
      where: { provider: 'GA4', status: 'SUCCEEDED' },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    }),
    prisma.googleConnection.count({
      where: { provider: 'GA4', status: 'CONNECTED' },
    }),
    queryConsolidatedUnityOverview(
      prisma,
      { groupBy: 'daily' },
      {
        startDate: todayDate,
        endDate: todayDate,
        compareStartDate: null,
        compareEndDate: null,
      },
    ),
    queryTelemetryWindow(prisma, todayDate, todayDate),
    queryTelemetryWindow(prisma, start30Date, todayDate),
    queryMediationUnityOverlap(prisma, todayDate, todayDate),
    queryPortfolioCoverageStats(prisma),
  ]);

  const serializedAdMobToday = adMobTodayByCurrency.map((r) => {
    const earnings = r._sum.estimatedEarningsMicros ?? 0n;
    const impressions = r._sum.impressions ?? 0n;
    const requests = r._sum.adRequests ?? 0n;
    const matched = r._sum.matchedRequests ?? 0n;
    const clicks = r._sum.clicks ?? 0n;
    return {
      currencyCode: r.currencyCode,
      estimatedEarningsMicros: earnings.toString(),
      estimatedEarnings: formatMicrosToDecimal(earnings),
      impressions: impressions.toString(),
      adRequests: requests.toString(),
      matchedRequests: matched.toString(),
      matchRatePct: calcPct(matched, requests),
      showRatePct: calcPct(impressions, matched),
      eCpm: calcEcpm(earnings, impressions),
      clicks: clicks.toString(),
    };
  });

  const combinedToday = buildCombinedUsdSummary({
    adMobByCurrency: serializedAdMobToday.map((r) => ({
      currencyCode: r.currencyCode,
      estimatedEarningsMicros: r.estimatedEarningsMicros,
    })),
    unityRevenueMicros: unityOverview.summaryWindows.today.revenueMicros,
    unityHasData: unityOverview.summaryWindows.today.hasData,
  });

  return {
    businessOverview: {
      reportDateUtc,
      adMob: {
        todayByCurrency: serializedAdMobToday,
        last7DaysUsd:
          adMobLast7UsdAgg._count._all > 0
            ? formatMicrosToDecimal(adMobLast7UsdAgg._sum.estimatedEarningsMicros ?? 0n)
            : null,
        lastSyncedAt: adMobLastSync?.finishedAt?.toISOString() ?? null,
        writeAccessStatus: integrationCoverage.adMobWriteAccessStatus,
      },
      unityAds: {
        connected: unityOverview.connected,
        organizationId: unityOverview.organizationId,
        today: unityOverview.summaryWindows.today,
        last7Days: unityOverview.summaryWindows.last7Days,
        lastSyncedAt: unityOverview.lastSyncedAt,
      },
      ga4: {
        connected: ga4ConnectionsCount > 0,
        todayActiveUsers: ga4TodayAgg._count._all > 0 ? (ga4TodayAgg._sum.activeUsers ?? 0) : null,
        todayNewUsers: ga4TodayAgg._count._all > 0 ? (ga4TodayAgg._sum.newUsers ?? 0) : null,
        last30dActiveUsers:
          ga4Last30Agg._count._all > 0 ? (ga4Last30Agg._sum.activeUsers ?? 0) : null,
        last30dNewUsers: ga4Last30Agg._count._all > 0 ? (ga4Last30Agg._sum.newUsers ?? 0) : null,
        uniqueAdReach: null,
        lastSyncedAt: ga4LastSync?.finishedAt?.toISOString() ?? null,
      },
      playAndTelemetry: {
        linkedPlayGamesCount: integrationCoverage.playLinkedGames,
        todayDownloads: todayTelemetry.downloads,
        last30dDownloads: last30Telemetry.downloads,
        source: todayTelemetry.source,
      },
      reconciledRevenue: {
        todayCombinedUsd: combinedToday.combinedEstimatedUsd,
        todayAdMobUsd: combinedToday.adMobUsd,
        todayUnityAdsUsd: combinedToday.unityAdsUsd,
        nonUsdTodayCurrencies: combinedToday.nonUsdCurrencies,
        isEstimated: true,
        unityInAdMobMediationDetected: mediationOverlap.unityInAdMobMediationDetected,
        mediationUnityUsd: mediationOverlap.mediationUnityUsd,
        mediationDedupNote: mediationOverlap.mediationDedupNote,
      },
    },
    integrationCoverage,
  };
}
