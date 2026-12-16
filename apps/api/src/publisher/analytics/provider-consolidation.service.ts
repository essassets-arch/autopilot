import type { AnalyticsFilterQuery, AnalyticsGroupBy } from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import {
  addUtcDays,
  calcEcpm,
  calcPct,
  formatMicrosToDecimal,
  parseUtcIsoDate,
  serializeUnityWindow,
  toIsoDateString,
  utcTodayBounds,
  type SerializedUnityWindow,
} from './reporting-math.js';

function bucketIsoDate(isoDate: string, groupBy: AnalyticsGroupBy): string {
  if (groupBy === 'daily') return isoDate;
  if (groupBy === 'monthly') return `${isoDate.slice(0, 7)}-01`;
  const d = parseUtcIsoDate(isoDate);
  const day = d.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return toIsoDateString(addUtcDays(d, diffToMonday));
}

function buildUnityWhere(
  filter: Pick<AnalyticsFilterQuery, 'gameId' | 'countryCode' | 'platform' | 'adUnitId' | 'adSourceId' | 'adMobAppId'>,
  startDate: Date,
  endDate: Date,
): Prisma.UnityAdsDailyMetricWhereInput | null {
  // AdMob-specific sub-resource filters do not apply to Unity Ads reporting rows.
  if (filter.adUnitId || filter.adSourceId || filter.adMobAppId) {
    return null;
  }
  return {
    reportDate: { gte: startDate, lte: endDate },
    ...(filter.gameId ? { gameId: filter.gameId } : {}),
    ...(filter.countryCode ? { countryCode: filter.countryCode } : {}),
    ...(filter.platform ? { platform: { equals: filter.platform, mode: 'insensitive' } } : {}),
  };
}

async function aggregateUnityWindow(
  prisma: PrismaClient,
  where: Prisma.UnityAdsDailyMetricWhereInput | null,
): Promise<SerializedUnityWindow> {
  if (!where) {
    return serializeUnityWindow({
      revenueMicros: 0n,
      adRequests: 0n,
      availableCount: 0n,
      starts: 0n,
      views: 0n,
      rowCount: 0,
    });
  }

  const agg = await prisma.unityAdsDailyMetric.aggregate({
    where,
    _count: { _all: true },
    _sum: {
      estimatedRevenueMicros: true,
      adRequests: true,
      availableCount: true,
      starts: true,
      views: true,
    },
  });

  return serializeUnityWindow({
    revenueMicros: agg._sum.estimatedRevenueMicros ?? 0n,
    adRequests: agg._sum.adRequests ?? 0n,
    availableCount: agg._sum.availableCount ?? 0n,
    starts: agg._sum.starts ?? 0n,
    views: agg._sum.views ?? 0n,
    rowCount: agg._count._all,
  });
}

export interface ConsolidatedUnityPayload {
  connected: boolean;
  organizationId: string | null;
  organizationName: string | null;
  hasData: boolean;
  filteredOutByAdMobDimension: boolean;
  linkedAppsCount: number;
  linkedGamesCount: number;
  placementsCount: number;
  lastSyncedAt: string | null;
  summaryWindows: {
    today: SerializedUnityWindow;
    yesterday: SerializedUnityWindow;
    last7Days: SerializedUnityWindow;
    last30Days: SerializedUnityWindow;
    thisMonth: SerializedUnityWindow;
  };
  filteredTotals: SerializedUnityWindow;
  compareTotals: SerializedUnityWindow | null;
  timeSeries: Array<{
    date: string;
    revenueMicros: string;
    revenueUsd: string;
    adRequests: string;
    availableCount: string;
    starts: string;
    views: string;
    fillRatePct: string | null;
    eCpmUsd: string | null;
  }>;
}

export async function queryConsolidatedUnityOverview(
  prisma: PrismaClient,
  filter: Pick<AnalyticsFilterQuery, 'gameId' | 'countryCode' | 'platform' | 'adUnitId' | 'adSourceId' | 'adMobAppId' | 'groupBy'>,
  window: {
    startDate: Date;
    endDate: Date;
    compareStartDate: Date | null;
    compareEndDate: Date | null;
  },
): Promise<ConsolidatedUnityPayload> {
  const { start: todayDate } = utcTodayBounds();
  const yesterdayDate = addUtcDays(todayDate, -1);
  const last7Start = addUtcDays(todayDate, -6);
  const last30Start = addUtcDays(todayDate, -29);
  const monthStart = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth(), 1));

  const activeWhere = buildUnityWhere(filter, window.startDate, window.endDate);
  const compareWhere =
    window.compareStartDate && window.compareEndDate
      ? buildUnityWhere(filter, window.compareStartDate, window.compareEndDate)
      : null;

  const [
    connections,
    linkedAppsCount,
    linkedGamesDistinct,
    placementsCount,
    latestSyncRun,
    todayWin,
    yesterdayWin,
    last7Win,
    last30Win,
    thisMonthWin,
    filteredWin,
    compareWin,
    rawSeries,
  ] = await Promise.all([
    prisma.unityAdsConnection.findMany({
      where: { status: 'CONNECTED' },
      orderBy: { updatedAt: 'desc' },
      select: {
        organizationId: true,
        organizationName: true,
        lastSyncedAt: true,
      },
    }),
    prisma.unityAdsApp.count(),
    prisma.unityAdsApp.findMany({
      where: { gameId: { not: null } },
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.unityAdsPlacement.count({ where: { status: 'ACTIVE' } }),
    prisma.unityAdsSyncRun.findFirst({
      where: { status: 'SUCCEEDED' },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    }),
    aggregateUnityWindow(prisma, buildUnityWhere(filter, todayDate, todayDate)),
    aggregateUnityWindow(prisma, buildUnityWhere(filter, yesterdayDate, yesterdayDate)),
    aggregateUnityWindow(prisma, buildUnityWhere(filter, last7Start, todayDate)),
    aggregateUnityWindow(prisma, buildUnityWhere(filter, last30Start, todayDate)),
    aggregateUnityWindow(prisma, buildUnityWhere(filter, monthStart, todayDate)),
    aggregateUnityWindow(prisma, activeWhere),
    window.compareStartDate && window.compareEndDate
      ? aggregateUnityWindow(prisma, compareWhere)
      : Promise.resolve(null),
    activeWhere
      ? prisma.unityAdsDailyMetric.findMany({
          where: activeWhere,
          orderBy: { reportDate: 'asc' },
          select: {
            reportDate: true,
            estimatedRevenueMicros: true,
            adRequests: true,
            availableCount: true,
            starts: true,
            views: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const seriesMap = new Map<
    string,
    {
      date: string;
      revenueMicros: bigint;
      requests: bigint;
      available: bigint;
      starts: bigint;
      views: bigint;
    }
  >();

  for (const row of rawSeries) {
    const bucket = bucketIsoDate(toIsoDateString(row.reportDate), filter.groupBy);
    const entry = seriesMap.get(bucket) ?? {
      date: bucket,
      revenueMicros: 0n,
      requests: 0n,
      available: 0n,
      starts: 0n,
      views: 0n,
    };
    entry.revenueMicros += row.estimatedRevenueMicros;
    entry.requests += row.adRequests;
    entry.available += row.availableCount;
    entry.starts += row.starts;
    entry.views += row.views;
    seriesMap.set(bucket, entry);
  }

  const primaryConn = connections[0] ?? null;

  return {
    connected: connections.length > 0,
    organizationId: primaryConn?.organizationId ?? null,
    organizationName: primaryConn?.organizationName ?? null,
    hasData: filteredWin.hasData || last30Win.hasData || todayWin.hasData,
    filteredOutByAdMobDimension: activeWhere === null,
    linkedAppsCount,
    linkedGamesCount: linkedGamesDistinct.length,
    placementsCount,
    lastSyncedAt:
      latestSyncRun?.finishedAt?.toISOString() ?? primaryConn?.lastSyncedAt?.toISOString() ?? null,
    summaryWindows: {
      today: todayWin,
      yesterday: yesterdayWin,
      last7Days: last7Win,
      last30Days: last30Win,
      thisMonth: thisMonthWin,
    },
    filteredTotals: filteredWin,
    compareTotals: compareWin,
    timeSeries: Array.from(seriesMap.values()).map((pt) => ({
      date: pt.date,
      revenueMicros: pt.revenueMicros.toString(),
      revenueUsd: formatMicrosToDecimal(pt.revenueMicros),
      adRequests: pt.requests.toString(),
      availableCount: pt.available.toString(),
      starts: pt.starts.toString(),
      views: pt.views.toString(),
      fillRatePct: calcPct(pt.available, pt.requests),
      eCpmUsd: calcEcpm(pt.revenueMicros, pt.starts),
    })),
  };
}

export async function queryTelemetryWindow(
  prisma: PrismaClient,
  startDate: Date,
  endDate: Date,
  gameId?: string,
) {
  const agg = await prisma.gameMatchStatDaily.aggregate({
    where: {
      date: { gte: startDate, lte: endDate },
      ...(gameId ? { gameId } : {}),
    },
    _count: { _all: true },
    _sum: {
      downloads: true,
      matchesPlayed: true,
      adsWatched: true,
      activePlayers: true,
    },
  });

  const hasData = agg._count._all > 0;
  return {
    hasData,
    downloads: hasData ? (agg._sum.downloads ?? 0) : null,
    matchesPlayed: hasData ? (agg._sum.matchesPlayed ?? 0) : null,
    adsWatched: hasData ? (agg._sum.adsWatched ?? 0) : null,
    peakReportedPlayers: hasData ? (agg._sum.activePlayers ?? 0) : null,
    source: 'GameMatchStatDaily',
  };
}

export async function queryPortfolioCoverageStats(prisma: PrismaClient) {
  const [
    totalGames,
    playLinkedGames,
    adMobMappedGamesRaw,
    adMobGamesWithMetricsRaw,
    adMobAccounts,
    unityLinkedGamesRaw,
    unityGamesWithMetricsRaw,
    ga4LinkedGames,
    ga4GamesWithMetricsRaw,
    publishedConfigsRaw,
    heartbeatsCount,
  ] = await Promise.all([
    prisma.game.count({ where: { status: { in: ['ACTIVE', 'PAUSED'] } } }),
    prisma.playAppLink.count(),
    prisma.adMobApp.findMany({
      where: { gameId: { not: null } },
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.adMobDailyMetric.findMany({
      where: { gameId: { not: null }, reportType: 'NETWORK' },
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.adMobAccount.findMany({
      select: { writeAccessStatus: true, currencyCode: true, lastSyncedAt: true },
    }),
    prisma.unityAdsApp.findMany({
      where: { gameId: { not: null } },
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.unityAdsDailyMetric.findMany({
      where: { gameId: { not: null } },
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.publisherGameProfile.count({ where: { ga4PropertyId: { not: null } } }),
    prisma.audienceDailyMetric.findMany({
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.remoteConfigVersion.findMany({
      where: { status: 'PUBLISHED' },
      distinct: ['gameId'],
      select: { gameId: true },
    }),
    prisma.game.count({ where: { lastHeartbeatAt: { not: null } } }),
  ]);

  const primaryAdMob = adMobAccounts[0] ?? null;

  const coverageWarnings: string[] = [];
  if (primaryAdMob?.writeAccessStatus === 'LIMITED_403') {
    coverageWarnings.push(
      'Google AdMob OAuth is connected for reporting, but write operations (accounts.adUnits.create) currently return LIMITED_403 pending Google allowlist approval.',
    );
  }
  if (totalGames > 0 && unityLinkedGamesRaw.length < totalGames) {
    coverageWarnings.push(
      `${unityLinkedGamesRaw.length}/${totalGames} active games are linked to Unity Ads (${unityGamesWithMetricsRaw.length}/${totalGames} have reported stats rows).`,
    );
  } else if (totalGames > 0 && unityGamesWithMetricsRaw.length === 0) {
    coverageWarnings.push(
      `Unity Ads is connected (${unityLinkedGamesRaw.length}/${totalGames} games linked), with 0 daily stat rows reported yet.`,
    );
  }
  if (totalGames > 0 && ga4LinkedGames < totalGames) {
    coverageWarnings.push(
      `${ga4LinkedGames}/${totalGames} games have a GA4 Property ID linked (${ga4GamesWithMetricsRaw.length}/${totalGames} reporting active users).`,
    );
  }
  if (totalGames > 0 && publishedConfigsRaw.length < totalGames) {
    coverageWarnings.push(
      `${publishedConfigsRaw.length}/${totalGames} games have a PUBLISHED Remote Config (${totalGames - publishedConfigsRaw.length} still on DRAFT).`,
    );
  }

  return {
    totalGames,
    playLinkedGames,
    adMobMappedGames: adMobMappedGamesRaw.length,
    adMobGamesWithMetrics: adMobGamesWithMetricsRaw.length,
    adMobWriteAccessStatus: primaryAdMob?.writeAccessStatus ?? 'UNKNOWN',
    unityAdsLinkedGames: unityLinkedGamesRaw.length,
    unityAdsGamesWithMetrics: unityGamesWithMetricsRaw.length,
    ga4LinkedGames,
    ga4GamesWithMetrics: ga4GamesWithMetricsRaw.length,
    publishedConfigsCount: publishedConfigsRaw.length,
    heartbeatsCount,
    coverageWarnings,
  };
}

export async function queryMediationUnityOverlap(
  prisma: PrismaClient,
  startDate: Date,
  endDate: Date,
  gameId?: string,
) {
  const medUnityRows = await prisma.adMobDailyMetric.aggregate({
    where: {
      reportType: 'MEDIATION',
      reportDate: { gte: startDate, lte: endDate },
      ...(gameId ? { gameId } : {}),
      adSourceName: { contains: 'unity', mode: 'insensitive' },
    },
    _count: { _all: true },
    _sum: { estimatedEarningsMicros: true, impressions: true },
  });

  const hasOverlap = medUnityRows._count._all > 0;
  return {
    unityInAdMobMediationDetected: hasOverlap,
    mediationUnityUsd: hasOverlap
      ? formatMicrosToDecimal(medUnityRows._sum.estimatedEarningsMicros ?? 0n)
      : null,
    mediationUnityImpressions: hasOverlap
      ? (medUnityRows._sum.impressions ?? 0n).toString()
      : null,
    mediationDedupNote:
      'AdMob totals aggregate NETWORK rows only and never double-add MEDIATION rows. If Unity Ads inventory is mediated via AdMob bidding/waterfall, cross-check AdMob Mediation vs direct Unity Reporting before summing.',
  };
}

export function buildCombinedUsdSummary(params: {
  adMobByCurrency: Array<{ currencyCode: string; estimatedEarningsMicros: string }>;
  unityRevenueMicros: string;
  unityHasData: boolean;
}) {
  const adMobUsdRow = params.adMobByCurrency.find((r) => r.currencyCode === 'USD') ?? null;
  const nonUsdCurrencies = params.adMobByCurrency
    .filter((r) => r.currencyCode !== 'USD')
    .map((r) => ({
      currencyCode: r.currencyCode,
      estimatedEarnings: formatMicrosToDecimal(BigInt(r.estimatedEarningsMicros)),
    }));

  const adMobUsdMicros = adMobUsdRow ? BigInt(adMobUsdRow.estimatedEarningsMicros) : 0n;
  const unityUsdMicros = params.unityHasData ? BigInt(params.unityRevenueMicros) : 0n;
  const hasAnyUsd = adMobUsdRow !== null || params.unityHasData;

  return {
    hasAnyUsd,
    combinedEstimatedUsd: hasAnyUsd ? formatMicrosToDecimal(adMobUsdMicros + unityUsdMicros) : null,
    combinedEstimatedUsdMicros: hasAnyUsd ? (adMobUsdMicros + unityUsdMicros).toString() : '0',
    adMobUsd: adMobUsdRow ? formatMicrosToDecimal(adMobUsdMicros) : null,
    unityAdsUsd: params.unityHasData ? formatMicrosToDecimal(unityUsdMicros) : null,
    hasNonUsdAdMob: nonUsdCurrencies.length > 0,
    nonUsdCurrencies,
  };
}
