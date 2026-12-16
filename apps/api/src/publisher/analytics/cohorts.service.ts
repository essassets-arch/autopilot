import type { CohortAnalyticsQuery } from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { resolveAnalyticsDateWindow } from './analytics.service.js';
import { calcPct, formatMicrosToDecimal, toIsoDateString } from './reporting-math.js';

function formatArpdau(usdMicros: bigint, activeUserDays: number): string | null {
  if (activeUserDays <= 0) return null;
  const usd = Number(usdMicros) / 1_000_000;
  return (usd / activeUserDays).toFixed(4);
}

function formatRatio(numerator: bigint | number, denominator: number, decimals = 2): string | null {
  if (denominator <= 0) return null;
  const num = typeof numerator === 'bigint' ? Number(numerator) : numerator;
  return (num / denominator).toFixed(decimals);
}

export async function queryCohortAndArpdauIntelligence(
  prisma: PrismaClient,
  query: CohortAnalyticsQuery,
) {
  const window = resolveAnalyticsDateWindow(
    query.datePreset,
    query.startDate,
    query.endDate,
    'none',
  );

  const gameWhere: Prisma.GameWhereInput = query.gameId
    ? { id: query.gameId }
    : { status: { in: ['ACTIVE', 'PAUSED'] } };

  const audienceWhere: Prisma.AudienceDailyMetricWhereInput = {
    reportDate: { gte: window.startDate, lte: window.endDate },
    ...(query.gameId ? { gameId: query.gameId } : {}),
  };

  const telemetryWhere: Prisma.GameMatchStatDailyWhereInput = {
    date: { gte: window.startDate, lte: window.endDate },
    ...(query.gameId ? { gameId: query.gameId } : {}),
  };

  const adMobWhere: Prisma.AdMobDailyMetricWhereInput = {
    reportDate: { gte: window.startDate, lte: window.endDate },
    reportType: 'NETWORK',
    currencyCode: 'USD',
    ...(query.gameId ? { gameId: query.gameId } : {}),
  };

  const unityWhere: Prisma.UnityAdsDailyMetricWhereInput = {
    reportDate: { gte: window.startDate, lte: window.endDate },
    ...(query.gameId ? { gameId: query.gameId } : {}),
  };

  const [games, audienceRows, telemetryRows, adMobDailyRows, unityDailyRows, adMobCountryRows, audienceCountryRows, unityCountryRows] =
    await Promise.all([
      prisma.game.findMany({
        where: gameWhere,
        orderBy: { displayName: 'asc' },
        select: {
          id: true,
          gameKey: true,
          displayName: true,
          iconUrl: true,
          platform: true,
          publisherProfile: {
            select: {
              ga4PropertyId: true,
              analyticsReady: true,
              lastSyncedAt: true,
            },
          },
          adMobApps: { select: { id: true } },
          unityAdsApps: { select: { id: true } },
        },
      }),
      prisma.audienceDailyMetric.groupBy({
        by: ['gameId', 'reportDate'],
        where: audienceWhere,
        _sum: {
          activeUsers: true,
          newUsers: true,
        },
      }),
      prisma.gameMatchStatDaily.findMany({
        where: telemetryWhere,
        select: {
          gameId: true,
          date: true,
          downloads: true,
          matchesPlayed: true,
          adsWatched: true,
          activePlayers: true,
        },
      }),
      prisma.adMobDailyMetric.groupBy({
        by: ['gameId', 'reportDate'],
        where: adMobWhere,
        _sum: {
          estimatedEarningsMicros: true,
          impressions: true,
        },
      }),
      prisma.unityAdsDailyMetric.groupBy({
        by: ['gameId', 'reportDate'],
        where: unityWhere,
        _sum: {
          estimatedRevenueMicros: true,
          starts: true,
        },
      }),
      prisma.adMobDailyMetric.groupBy({
        by: ['countryCode'],
        where: adMobWhere,
        _sum: {
          estimatedEarningsMicros: true,
          impressions: true,
        },
      }),
      prisma.audienceDailyMetric.groupBy({
        by: ['countryCode'],
        where: audienceWhere,
        _sum: {
          activeUsers: true,
          newUsers: true,
        },
      }),
      prisma.unityAdsDailyMetric.groupBy({
        by: ['countryCode'],
        where: unityWhere,
        _sum: {
          estimatedRevenueMicros: true,
          starts: true,
        },
      }),
    ]);

  const gameDayAudience = new Map<
    string,
    { activeUsers: number; newUsers: number; source: 'GA4' | 'SDK_TELEMETRY' }
  >();
  for (const row of audienceRows) {
    const iso = toIsoDateString(row.reportDate);
    const key = `${row.gameId}:${iso}`;
    gameDayAudience.set(key, {
      activeUsers: row._sum.activeUsers ?? 0,
      newUsers: row._sum.newUsers ?? 0,
      source: 'GA4',
    });
  }

  const downloadsByGame = new Map<string, number>();
  const matchesByGame = new Map<string, number>();
  for (const row of telemetryRows) {
    downloadsByGame.set(row.gameId, (downloadsByGame.get(row.gameId) ?? 0) + row.downloads);
    matchesByGame.set(row.gameId, (matchesByGame.get(row.gameId) ?? 0) + row.matchesPlayed);
    const iso = toIsoDateString(row.date);
    const key = `${row.gameId}:${iso}`;
    if (!gameDayAudience.has(key) && row.activePlayers > 0) {
      gameDayAudience.set(key, {
        activeUsers: row.activePlayers,
        newUsers: 0,
        source: 'SDK_TELEMETRY',
      });
    }
  }

  const adMobByGameDay = new Map<string, { usdMicros: bigint; impressions: bigint }>();
  for (const row of adMobDailyRows) {
    if (!row.gameId) continue;
    const key = `${row.gameId}:${toIsoDateString(row.reportDate)}`;
    adMobByGameDay.set(key, {
      usdMicros: row._sum.estimatedEarningsMicros ?? 0n,
      impressions: row._sum.impressions ?? 0n,
    });
  }

  const unityByGameDay = new Map<string, { usdMicros: bigint; starts: bigint }>();
  for (const row of unityDailyRows) {
    if (!row.gameId) continue;
    const key = `${row.gameId}:${toIsoDateString(row.reportDate)}`;
    unityByGameDay.set(key, {
      usdMicros: row._sum.estimatedRevenueMicros ?? 0n,
      starts: row._sum.starts ?? 0n,
    });
  }

  let portfolioActiveUserDays = 0;
  let portfolioNewUsers = 0;
  let portfolioMatchedRevenueMicros = 0n;
  let portfolioMatchedEngagements = 0n;
  let portfolioWindowRevenueMicros = 0n;
  let portfolioWindowEngagements = 0n;
  let portfolioTotalDownloads = 0;
  let hasAnyDownloads = telemetryRows.length > 0;
  let ga4ConnectedGames = 0;

  const dayMap = new Map<
    string,
    {
      dau: number;
      newUsers: number;
      adMobUsdMicros: bigint;
      unityUsdMicros: bigint;
      adMobImpressions: bigint;
      unityStarts: bigint;
    }
  >();

  const perGame = games.map((game) => {
    const ga4PropertyId = game.publisherProfile?.ga4PropertyId ?? null;
    if (ga4PropertyId) ga4ConnectedGames++;

    let activeUserDays = 0;
    let newUsers = 0;
    let activeDaysCount = 0;
    let peakDau = 0;
    let latestDau: number | null = null;
    let latestDauDate: string | null = null;
    let audienceSource: 'GA4' | 'SDK_TELEMETRY' | 'UNAVAILABLE' = 'UNAVAILABLE';

    let windowAdMobMicros = 0n;
    let windowUnityMicros = 0n;
    let windowAdMobImpr = 0n;
    let windowUnityStarts = 0n;

    let matchedRevenueMicros = 0n;
    let matchedEngagements = 0n;

    const allDates = new Set<string>();
    for (const [k] of gameDayAudience) {
      if (k.startsWith(`${game.id}:`)) allDates.add(k.slice(game.id.length + 1));
    }
    for (const [k] of adMobByGameDay) {
      if (k.startsWith(`${game.id}:`)) allDates.add(k.slice(game.id.length + 1));
    }
    for (const [k] of unityByGameDay) {
      if (k.startsWith(`${game.id}:`)) allDates.add(k.slice(game.id.length + 1));
    }

    const sortedDates = Array.from(allDates).sort();
    for (const iso of sortedDates) {
      const k = `${game.id}:${iso}`;
      const aud = gameDayAudience.get(k);
      const am = adMobByGameDay.get(k);
      const un = unityByGameDay.get(k);

      const dayAdMobMicros = am?.usdMicros ?? 0n;
      const dayUnityMicros = un?.usdMicros ?? 0n;
      const dayAdMobImpr = am?.impressions ?? 0n;
      const dayUnityStarts = un?.starts ?? 0n;

      windowAdMobMicros += dayAdMobMicros;
      windowUnityMicros += dayUnityMicros;
      windowAdMobImpr += dayAdMobImpr;
      windowUnityStarts += dayUnityStarts;

      const dayBucket = dayMap.get(iso) ?? {
        dau: 0,
        newUsers: 0,
        adMobUsdMicros: 0n,
        unityUsdMicros: 0n,
        adMobImpressions: 0n,
        unityStarts: 0n,
      };
      dayBucket.adMobUsdMicros += dayAdMobMicros;
      dayBucket.unityUsdMicros += dayUnityMicros;
      dayBucket.adMobImpressions += dayAdMobImpr;
      dayBucket.unityStarts += dayUnityStarts;

      if (aud && aud.activeUsers > 0) {
        activeDaysCount++;
        activeUserDays += aud.activeUsers;
        newUsers += aud.newUsers;
        if (aud.activeUsers > peakDau) peakDau = aud.activeUsers;
        latestDau = aud.activeUsers;
        latestDauDate = iso;
        if (audienceSource === 'UNAVAILABLE') audienceSource = aud.source;
        matchedRevenueMicros += dayAdMobMicros + dayUnityMicros;
        matchedEngagements += dayAdMobImpr + dayUnityStarts;

        dayBucket.dau += aud.activeUsers;
        dayBucket.newUsers += aud.newUsers;
      }

      dayMap.set(iso, dayBucket);
    }

    const windowRevenueMicros = windowAdMobMicros + windowUnityMicros;
    const windowEngagements = windowAdMobImpr + windowUnityStarts;
    const downloads = downloadsByGame.has(game.id) ? downloadsByGame.get(game.id)! : null;
    if (downloads !== null) portfolioTotalDownloads += downloads;

    portfolioActiveUserDays += activeUserDays;
    portfolioNewUsers += newUsers;
    portfolioMatchedRevenueMicros += matchedRevenueMicros;
    portfolioMatchedEngagements += matchedEngagements;
    portfolioWindowRevenueMicros += windowRevenueMicros;
    portfolioWindowEngagements += windowEngagements;

    return {
      gameId: game.id,
      gameKey: game.gameKey,
      displayName: game.displayName,
      iconUrl: game.iconUrl,
      platform: game.platform,
      ga4Connected: Boolean(ga4PropertyId),
      ga4PropertyId,
      audienceSource,
      activeDaysCount,
      activeUserDays,
      avgDau: activeDaysCount > 0 ? Math.round(activeUserDays / activeDaysCount) : null,
      latestDau,
      latestDauDate,
      peakDau: activeDaysCount > 0 ? peakDau : null,
      newUsersTotal: activeDaysCount > 0 ? newUsers : null,
      newUserSharePct: calcPct(newUsers, activeUserDays, 1),
      windowRevenueUsd: formatMicrosToDecimal(windowRevenueMicros),
      matchedDaysRevenueUsd: activeDaysCount > 0 ? formatMicrosToDecimal(matchedRevenueMicros) : null,
      arpdauUsd: formatArpdau(matchedRevenueMicros, activeUserDays),
      adEngagementsPerDau: formatRatio(matchedEngagements, activeUserDays, 2),
      totalImpressionsAndStarts: windowEngagements.toString(),
      downloads,
      matchesPlayed: matchesByGame.has(game.id) ? matchesByGame.get(game.id)! : null,
    };
  });

  const activePortfolioDays = Array.from(dayMap.values()).filter((d) => d.dau > 0);
  const dailyTrend = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => {
      const revMicros = d.adMobUsdMicros + d.unityUsdMicros;
      const eng = d.adMobImpressions + d.unityStarts;
      return {
        date,
        dau: d.dau > 0 ? d.dau : null,
        newUsers: d.dau > 0 ? d.newUsers : null,
        adMobUsd: formatMicrosToDecimal(d.adMobUsdMicros),
        unityUsd: formatMicrosToDecimal(d.unityUsdMicros),
        reconciledUsd: formatMicrosToDecimal(revMicros),
        arpdauUsd: d.dau > 0 ? formatArpdau(revMicros, d.dau) : null,
        impressionsPerDau: d.dau > 0 ? formatRatio(eng, d.dau, 2) : null,
      };
    });

  const countryMap = new Map<
    string,
    { activeUserDays: number; newUsers: number; usdMicros: bigint; engagements: bigint }
  >();
  for (const r of audienceCountryRows) {
    const code = (r.countryCode || 'UNKNOWN').toUpperCase();
    const entry = countryMap.get(code) ?? { activeUserDays: 0, newUsers: 0, usdMicros: 0n, engagements: 0n };
    entry.activeUserDays += r._sum.activeUsers ?? 0;
    entry.newUsers += r._sum.newUsers ?? 0;
    countryMap.set(code, entry);
  }
  for (const r of adMobCountryRows) {
    const code = (r.countryCode || 'UNKNOWN').toUpperCase();
    const entry = countryMap.get(code) ?? { activeUserDays: 0, newUsers: 0, usdMicros: 0n, engagements: 0n };
    entry.usdMicros += r._sum.estimatedEarningsMicros ?? 0n;
    entry.engagements += r._sum.impressions ?? 0n;
    countryMap.set(code, entry);
  }
  for (const r of unityCountryRows) {
    const code = (r.countryCode || 'UNKNOWN').toUpperCase();
    const entry = countryMap.get(code) ?? { activeUserDays: 0, newUsers: 0, usdMicros: 0n, engagements: 0n };
    entry.usdMicros += r._sum.estimatedRevenueMicros ?? 0n;
    entry.engagements += r._sum.starts ?? 0n;
    countryMap.set(code, entry);
  }

  const byCountry = Array.from(countryMap.entries())
    .map(([countryCode, c]) => ({
      countryCode,
      activeUserDays: c.activeUserDays > 0 ? c.activeUserDays : null,
      newUsers: c.activeUserDays > 0 ? c.newUsers : null,
      reconciledUsd: formatMicrosToDecimal(c.usdMicros),
      arpdauUsd: formatArpdau(c.usdMicros, c.activeUserDays),
      impressionsAndStarts: c.engagements.toString(),
    }))
    .sort((a, b) => {
      const audDiff = (b.activeUserDays ?? 0) - (a.activeUserDays ?? 0);
      if (audDiff !== 0) return audDiff;
      return Number(b.reconciledUsd) - Number(a.reconciledUsd);
    })
    .slice(0, 30);

  const avgPortfolioDau =
    activePortfolioDays.length > 0
      ? Math.round(
          activePortfolioDays.reduce((acc, d) => acc + d.dau, 0) / activePortfolioDays.length,
        )
      : null;

  const latestActiveDay = [...dailyTrend].reverse().find((d) => d.dau !== null) ?? null;

  return {
    window: {
      datePreset: query.datePreset,
      startDate: window.startIso,
      endDate: window.endIso,
    },
    coverage: {
      totalGames: games.length,
      ga4ConnectedGames,
      gamesWithAudienceData: perGame.filter((g) => g.activeDaysCount > 0).length,
      daysWithAudienceData: activePortfolioDays.length,
    },
    summary: {
      latestDau: latestActiveDay?.dau ?? null,
      latestDauDate: latestActiveDay?.date ?? null,
      avgDau: avgPortfolioDau,
      activeUserDays: portfolioActiveUserDays,
      newUsersTotal: portfolioActiveUserDays > 0 ? portfolioNewUsers : null,
      newUserSharePct: calcPct(portfolioNewUsers, portfolioActiveUserDays, 1),
      windowRevenueUsd: formatMicrosToDecimal(portfolioWindowRevenueMicros),
      matchedDaysRevenueUsd:
        portfolioActiveUserDays > 0 ? formatMicrosToDecimal(portfolioMatchedRevenueMicros) : null,
      arpdauUsd: formatArpdau(portfolioMatchedRevenueMicros, portfolioActiveUserDays),
      adEngagementsPerDau: formatRatio(portfolioMatchedEngagements, portfolioActiveUserDays, 2),
      totalDownloads: hasAnyDownloads ? portfolioTotalDownloads : null,
    },
    wauMau: {
      available: false,
      wau: null,
      mau: null,
      stickinessPct: null,
      reason:
        'Distinct deduplicated WAU / MAU / DAU-to-MAU stickiness requires per-player identity telemetry or GA4 7d/28d distinct-user streams; daily GA4 counts are never mislabeled as unique WAU/MAU.',
    },
    retention: {
      available: false,
      d1Pct: null,
      d7Pct: null,
      d30Pct: null,
      reason:
        'Per-cohort D1 / D7 / D30 retention requires cohort install-date vs return-day event streams (GA4 Cohort Exploration or Unity SDK retention heartbeats). Unavailable until cohort telemetry arrives.',
    },
    perGame,
    dailyTrend,
    byCountry,
  };
}
