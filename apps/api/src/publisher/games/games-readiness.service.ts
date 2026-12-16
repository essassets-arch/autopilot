import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  addUtcDays,
  calcEcpm,
  formatMicrosToDecimal,
  utcTodayBounds,
} from '../analytics/reporting-math.js';

export interface GameFixAction {
  key: 'admob' | 'unity' | 'ga4' | 'play' | 'config' | 'sdk';
  label: string;
  description: string;
  href: string;
  priority: 'action_required' | 'recommended';
}

export interface GameReadinessChecklist {
  gameRegistered: boolean;
  playLinked: boolean;
  adMobMapped: boolean;
  adMobWriteStatus: string;
  unityAdsLinked: boolean;
  ga4Linked: boolean;
  sdkKeyProvisioned: boolean;
  remoteConfigPublished: boolean;
  completedCount: number;
  totalCount: number;
  scorePct: number;
}

export interface GameMonetizationSnapshot {
  links: {
    playLinked: boolean;
    playPackageName: string | null;
    adMobAppsCount: number;
    adMobUnitsCount: number;
    unityAdsLinked: boolean;
    unityAppsCount: number;
    unityGameIds: string[];
    ga4PropertyId: string | null;
    publishedConfigCount: number;
    draftConfigCount: number;
  };
  performance: {
    todayAdMobRevenueLabel: string | null;
    period30dAdMobRevenueLabel: string | null;
    period30dAdMobUsdMicros: string;
    period30dAdMobImpressions: string;
    period30dAdMobEcpm: string | null;
    todayUnityRevenueUsd: string | null;
    period30dUnityRevenueUsd: string | null;
    period30dUnityRevenueMicros: string;
    period30dUnityStarts: string;
    period30dUnityEcpmUsd: string | null;
    combined30dUsd: string | null;
    previous30dUsdDeltaPct: string | null;
    ga4ActiveUsers30d: number | null;
    ga4NewUsers30d: number | null;
    downloads30d: number | null;
    lastAdMobSyncAt: string | null;
    lastUnitySyncAt: string | null;
  };
  readinessChecklist: GameReadinessChecklist;
  fixActions: GameFixAction[];
  primaryFixAction: GameFixAction | null;
  comparisonTags: string[];
}

export interface PortfolioComparisonSummary {
  totalEvaluatedGames: number;
  adMobWriteAccessStatus: string;
  highestEarning: { gameId: string; displayName: string; valueLabel: string } | null;
  highestEcpm: { gameId: string; displayName: string; valueLabel: string } | null;
  mostDownloaded: { gameId: string; displayName: string; downloads: number } | null;
  highImpressionsLowRevenue: Array<{ gameId: string; displayName: string; impressions: string; eCpm: string }>;
  decliningRevenue: Array<{ gameId: string; displayName: string; deltaPct: string }>;
  disconnectedAnalytics: Array<{ gameId: string; displayName: string; missingProviders: string[] }>;
  unpublishedConfigs: Array<{ gameId: string; displayName: string }>;
}

export async function enrichGamesWithPortfolioMetrics(
  prisma: PrismaClient,
  requestedGameIds?: string[],
): Promise<{
  byGameId: Map<string, GameMonetizationSnapshot>;
  portfolioComparison: PortfolioComparisonSummary;
}> {
  const { start: todayDate } = utcTodayBounds();
  const start30Date = addUtcDays(todayDate, -29);
  const priorStartDate = addUtcDays(todayDate, -59);
  const priorEndDate = addUtcDays(todayDate, -30);

  const [
    allGames,
    adMobAccounts,
    adMobTodayGrouped,
    adMob30Grouped,
    adMobPrior30Grouped,
    unityTodayGrouped,
    unity30Grouped,
    unityPrior30Grouped,
    audience30Grouped,
    telemetry30Grouped,
  ] = await Promise.all([
    prisma.game.findMany({
      where: {
        ...(requestedGameIds && requestedGameIds.length > 0 ? { id: { in: requestedGameIds } } : {}),
        ...(requestedGameIds ? {} : { status: { in: ['ACTIVE', 'PAUSED'] } }),
      },
      select: {
        id: true,
        gameKey: true,
        displayName: true,
        sdkClientKeyHash: true,
        lastHeartbeatAt: true,
        publisherProfile: {
          select: {
            ga4PropertyId: true,
            lastSyncedAt: true,
          },
        },
        playAppLink: {
          select: {
            packageName: true,
            lastSyncedAt: true,
          },
        },
        adMobApps: {
          select: {
            id: true,
            lastSyncedAt: true,
            _count: { select: { adUnits: true } },
          },
        },
        unityAdsApps: {
          select: {
            id: true,
            unityGameId: true,
            lastSyncedAt: true,
          },
        },
        remoteConfigVersions: {
          select: { status: true },
        },
      },
    }),
    prisma.adMobAccount.findMany({
      select: { writeAccessStatus: true },
      take: 1,
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['gameId', 'currencyCode'],
      where: {
        reportType: 'NETWORK',
        reportDate: { gte: todayDate, lte: todayDate },
        gameId: { not: null },
      },
      _sum: { estimatedEarningsMicros: true, impressions: true },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['gameId', 'currencyCode'],
      where: {
        reportType: 'NETWORK',
        reportDate: { gte: start30Date, lte: todayDate },
        gameId: { not: null },
      },
      _sum: { estimatedEarningsMicros: true, impressions: true },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['gameId', 'currencyCode'],
      where: {
        reportType: 'NETWORK',
        reportDate: { gte: priorStartDate, lte: priorEndDate },
        gameId: { not: null },
        currencyCode: 'USD',
      },
      _sum: { estimatedEarningsMicros: true },
    }),
    prisma.unityAdsDailyMetric.groupBy({
      by: ['gameId'],
      where: {
        reportDate: { gte: todayDate, lte: todayDate },
        gameId: { not: null },
      },
      _count: { _all: true },
      _sum: { estimatedRevenueMicros: true, starts: true },
    }),
    prisma.unityAdsDailyMetric.groupBy({
      by: ['gameId'],
      where: {
        reportDate: { gte: start30Date, lte: todayDate },
        gameId: { not: null },
      },
      _count: { _all: true },
      _sum: { estimatedRevenueMicros: true, starts: true },
    }),
    prisma.unityAdsDailyMetric.groupBy({
      by: ['gameId'],
      where: {
        reportDate: { gte: priorStartDate, lte: priorEndDate },
        gameId: { not: null },
      },
      _sum: { estimatedRevenueMicros: true },
    }),
    prisma.audienceDailyMetric.groupBy({
      by: ['gameId'],
      where: {
        reportDate: { gte: start30Date, lte: todayDate },
      },
      _count: { _all: true },
      _sum: { activeUsers: true, newUsers: true },
    }),
    prisma.gameMatchStatDaily.groupBy({
      by: ['gameId'],
      where: {
        date: { gte: start30Date, lte: todayDate },
      },
      _count: { _all: true },
      _sum: { downloads: true },
    }),
  ]);

  const adMobWriteStatus = adMobAccounts[0]?.writeAccessStatus ?? 'UNKNOWN';

  // Index batched results by gameId
  const adMobTodayMap = new Map<string, typeof adMobTodayGrouped>();
  for (const r of adMobTodayGrouped) {
    if (!r.gameId) continue;
    const arr = adMobTodayMap.get(r.gameId) ?? [];
    arr.push(r);
    adMobTodayMap.set(r.gameId, arr);
  }

  const adMob30Map = new Map<string, typeof adMob30Grouped>();
  for (const r of adMob30Grouped) {
    if (!r.gameId) continue;
    const arr = adMob30Map.get(r.gameId) ?? [];
    arr.push(r);
    adMob30Map.set(r.gameId, arr);
  }

  const adMobPriorUsdMap = new Map<string, bigint>();
  for (const r of adMobPrior30Grouped) {
    if (r.gameId) {
      adMobPriorUsdMap.set(r.gameId, r._sum.estimatedEarningsMicros ?? 0n);
    }
  }

  const unityTodayMap = new Map(
    unityTodayGrouped.filter((r) => Boolean(r.gameId)).map((r) => [r.gameId!, r]),
  );
  const unity30Map = new Map(
    unity30Grouped.filter((r) => Boolean(r.gameId)).map((r) => [r.gameId!, r]),
  );
  const unityPriorMap = new Map(
    unityPrior30Grouped.filter((r) => Boolean(r.gameId)).map((r) => [r.gameId!, r._sum.estimatedRevenueMicros ?? 0n]),
  );
  const audienceMap = new Map(audience30Grouped.map((r) => [r.gameId, r]));
  const telemetryMap = new Map(telemetry30Grouped.map((r) => [r.gameId, r]));

  const byGameId = new Map<string, GameMonetizationSnapshot>();

  // Portfolio tracking for comparison highlights
  let topEarn: { gameId: string; displayName: string; micros: bigint; label: string } | null = null;
  let topEcpm: { gameId: string; displayName: string; value: number; label: string } | null = null;
  let topDownloads: { gameId: string; displayName: string; downloads: number } | null = null;
  const highImpLowRev: PortfolioComparisonSummary['highImpressionsLowRevenue'] = [];
  const decliningList: PortfolioComparisonSummary['decliningRevenue'] = [];
  const disconnectedList: PortfolioComparisonSummary['disconnectedAnalytics'] = [];
  const unpublishedList: PortfolioComparisonSummary['unpublishedConfigs'] = [];

  for (const g of allGames) {
    const playLinked = Boolean(g.playAppLink);
    const adMobAppsCount = g.adMobApps.length;
    const adMobUnitsCount = g.adMobApps.reduce((acc, a) => acc + a._count.adUnits, 0);
    const adMobMapped = adMobAppsCount > 0;
    const unityAppsCount = g.unityAdsApps.length;
    const unityAdsLinked = unityAppsCount > 0;
    const ga4PropertyId = g.publisherProfile?.ga4PropertyId ?? null;
    const ga4Linked = Boolean(ga4PropertyId);
    const sdkKeyProvisioned = Boolean(g.sdkClientKeyHash);
    const publishedConfigCount = g.remoteConfigVersions.filter((c) => c.status === 'PUBLISHED').length;
    const draftConfigCount = g.remoteConfigVersions.filter((c) => c.status === 'DRAFT').length;
    const remoteConfigPublished = publishedConfigCount > 0;

    const checklistBools = [
      true,
      playLinked,
      adMobMapped,
      unityAdsLinked,
      ga4Linked,
      sdkKeyProvisioned,
      remoteConfigPublished,
    ];
    const completedCount = checklistBools.filter(Boolean).length;
    const readinessChecklist: GameReadinessChecklist = {
      gameRegistered: true,
      playLinked,
      adMobMapped,
      adMobWriteStatus,
      unityAdsLinked,
      ga4Linked,
      sdkKeyProvisioned,
      remoteConfigPublished,
      completedCount,
      totalCount: 7,
      scorePct: Math.round((completedCount / 7) * 100),
    };

    const fixActions: GameFixAction[] = [];
    if (!playLinked) {
      fixActions.push({
        key: 'play',
        label: 'Link Play Package',
        description: 'Connect the Google Play package to unlock releases, reviews, and Android Vitals.',
        href: `/super-admin/publisher/google-play?gameId=${g.id}`,
        priority: 'action_required',
      });
    }
    if (!adMobMapped) {
      fixActions.push({
        key: 'admob',
        label: 'Map AdMob App',
        description: 'Link this game to a Google AdMob app and sync ad unit revenue.',
        href: `/super-admin/publisher/admob?gameId=${g.id}`,
        priority: 'action_required',
      });
    }
    if (!remoteConfigPublished) {
      fixActions.push({
        key: 'config',
        label: 'Publish Remote Config',
        description: 'Approve & Ed25519-sign the game configuration so Unity builds pull policy updates.',
        href: `/super-admin/publisher/games/${g.id}`,
        priority: 'action_required',
      });
    }
    if (!unityAdsLinked) {
      fixActions.push({
        key: 'unity',
        label: 'Link Unity Ads App',
        description: 'Map a Unity Cloud project/game ID to track Unity Ads placements and eCPM.',
        href: `/super-admin/publisher/unity-ads?tab=apps`,
        priority: 'recommended',
      });
    }
    if (!ga4Linked) {
      fixActions.push({
        key: 'ga4',
        label: 'Connect GA4 Property',
        description: 'Assign the Firebase / GA4 numeric Property ID to ingest active & new user metrics.',
        href: `/super-admin/publisher/analytics?tab=audience&gameId=${g.id}`,
        priority: 'recommended',
      });
    }

    const todayAdMobRows = adMobTodayMap.get(g.id) ?? [];
    const adMob30Rows = adMob30Map.get(g.id) ?? [];
    const todayAdMobRevenueLabel =
      todayAdMobRows.length > 0
        ? todayAdMobRows
            .map((r) => `${r.currencyCode} ${formatMicrosToDecimal(r._sum.estimatedEarningsMicros ?? 0n)}`)
            .join(' + ')
        : null;
    const period30dAdMobRevenueLabel =
      adMob30Rows.length > 0
        ? adMob30Rows
            .map((r) => `${r.currencyCode} ${formatMicrosToDecimal(r._sum.estimatedEarningsMicros ?? 0n)}`)
            .join(' + ')
        : null;

    const adMob30UsdRow = adMob30Rows.find((r) => r.currencyCode === 'USD') ?? null;
    const period30dAdMobUsdMicros = adMob30UsdRow?._sum.estimatedEarningsMicros ?? 0n;
    const period30dAdMobImpressions = adMob30Rows.reduce(
      (acc, r) => acc + (r._sum.impressions ?? 0n),
      0n,
    );
    const firstAdMob30 = adMob30Rows[0];
    const period30dAdMobEcpm = adMob30UsdRow
      ? calcEcpm(adMob30UsdRow._sum.estimatedEarningsMicros ?? 0n, adMob30UsdRow._sum.impressions ?? 0n)
      : firstAdMob30
        ? calcEcpm(firstAdMob30._sum.estimatedEarningsMicros ?? 0n, firstAdMob30._sum.impressions ?? 0n)
        : null;

    const unityTodayRow = unityTodayMap.get(g.id);
    const unity30Row = unity30Map.get(g.id);
    const unity30Micros = unity30Row?._sum.estimatedRevenueMicros ?? 0n;
    const unity30Starts = unity30Row?._sum.starts ?? 0n;
    const hasUnityToday = Boolean(unityTodayRow && unityTodayRow._count._all > 0);
    const hasUnity30 = Boolean(unity30Row && unity30Row._count._all > 0);
    const period30dUnityEcpmUsd = hasUnity30 ? calcEcpm(unity30Micros, unity30Starts) : null;

    const combined30dUsdMicros = period30dAdMobUsdMicros + unity30Micros;
    const hasUsdAny = Boolean(adMob30UsdRow) || hasUnity30;
    const combined30dUsd = hasUsdAny ? formatMicrosToDecimal(combined30dUsdMicros) : null;

    const priorTotalUsdMicros = (adMobPriorUsdMap.get(g.id) ?? 0n) + (unityPriorMap.get(g.id) ?? 0n);
    let previous30dUsdDeltaPct: string | null = null;
    if (priorTotalUsdMicros > 0n && hasUsdAny) {
      previous30dUsdDeltaPct = (
        ((Number(combined30dUsdMicros) - Number(priorTotalUsdMicros)) / Number(priorTotalUsdMicros)) *
        100
      ).toFixed(1);
    }

    const audRow = audienceMap.get(g.id);
    const hasAud = Boolean(audRow && audRow._count._all > 0);
    const telRow = telemetryMap.get(g.id);
    const hasTel = Boolean(telRow && telRow._count._all > 0);
    const downloads30d = hasTel ? (telRow?._sum.downloads ?? 0) : null;

    const lastAdMobSyncAt =
      g.adMobApps
        .map((a) => a.lastSyncedAt)
        .filter((d): d is Date => Boolean(d))
        .sort((a, b) => b.getTime() - a.getTime())[0]
        ?.toISOString() ??
      g.publisherProfile?.lastSyncedAt?.toISOString() ??
      null;
    const lastUnitySyncAt =
      g.unityAdsApps
        .map((a) => a.lastSyncedAt)
        .filter((d): d is Date => Boolean(d))
        .sort((a, b) => b.getTime() - a.getTime())[0]
        ?.toISOString() ?? null;

    const comparisonTags: string[] = [];
    if (!ga4Linked || !unityAdsLinked) {
      comparisonTags.push('DISCONNECTED_ANALYTICS');
      const missing: string[] = [];
      if (!unityAdsLinked) missing.push('Unity Ads');
      if (!ga4Linked) missing.push('GA4');
      disconnectedList.push({ gameId: g.id, displayName: g.displayName, missingProviders: missing });
    }
    if (!remoteConfigPublished) {
      comparisonTags.push('UNPUBLISHED_CONFIG');
      unpublishedList.push({ gameId: g.id, displayName: g.displayName });
    }
    if (
      previous30dUsdDeltaPct !== null &&
      Number(previous30dUsdDeltaPct) <= -15 &&
      priorTotalUsdMicros >= 500_000n
    ) {
      comparisonTags.push('DECLINING_REVENUE');
      decliningList.push({
        gameId: g.id,
        displayName: g.displayName,
        deltaPct: previous30dUsdDeltaPct,
      });
    }
    if (
      period30dAdMobImpressions >= 1000n &&
      period30dAdMobEcpm !== null &&
      Number(period30dAdMobEcpm) < 0.25
    ) {
      comparisonTags.push('HIGH_IMPRESSIONS_LOW_REVENUE');
      highImpLowRev.push({
        gameId: g.id,
        displayName: g.displayName,
        impressions: period30dAdMobImpressions.toString(),
        eCpm: period30dAdMobEcpm,
      });
    }

    if (hasUsdAny && combined30dUsdMicros > 0n) {
      if (!topEarn || combined30dUsdMicros > topEarn.micros) {
        topEarn = {
          gameId: g.id,
          displayName: g.displayName,
          micros: combined30dUsdMicros,
          label: `USD ${formatMicrosToDecimal(combined30dUsdMicros)} (30d)`,
        };
      }
    }
    const numericEcpm = period30dAdMobEcpm ? Number(period30dAdMobEcpm) : 0;
    if (numericEcpm > 0 && (!topEcpm || numericEcpm > topEcpm.value)) {
      topEcpm = {
        gameId: g.id,
        displayName: g.displayName,
        value: numericEcpm,
        label: `${adMob30UsdRow ? 'USD' : adMob30Rows[0]?.currencyCode ?? 'USD'} ${period30dAdMobEcpm}`,
      };
    }
    if (downloads30d !== null && downloads30d > 0) {
      if (!topDownloads || downloads30d > topDownloads.downloads) {
        topDownloads = {
          gameId: g.id,
          displayName: g.displayName,
          downloads: downloads30d,
        };
      }
    }

    byGameId.set(g.id, {
      links: {
        playLinked,
        playPackageName: g.playAppLink?.packageName ?? null,
        adMobAppsCount,
        adMobUnitsCount,
        unityAdsLinked,
        unityAppsCount,
        unityGameIds: g.unityAdsApps
          .map((u) => u.unityGameId)
          .filter((id): id is string => Boolean(id)),
        ga4PropertyId,
        publishedConfigCount,
        draftConfigCount,
      },
      performance: {
        todayAdMobRevenueLabel,
        period30dAdMobRevenueLabel,
        period30dAdMobUsdMicros: period30dAdMobUsdMicros.toString(),
        period30dAdMobImpressions: period30dAdMobImpressions.toString(),
        period30dAdMobEcpm,
        todayUnityRevenueUsd: hasUnityToday
          ? formatMicrosToDecimal(unityTodayRow!._sum.estimatedRevenueMicros ?? 0n)
          : null,
        period30dUnityRevenueUsd: hasUnity30 ? formatMicrosToDecimal(unity30Micros) : null,
        period30dUnityRevenueMicros: unity30Micros.toString(),
        period30dUnityStarts: unity30Starts.toString(),
        period30dUnityEcpmUsd,
        combined30dUsd,
        previous30dUsdDeltaPct,
        ga4ActiveUsers30d: hasAud ? (audRow?._sum.activeUsers ?? 0) : null,
        ga4NewUsers30d: hasAud ? (audRow?._sum.newUsers ?? 0) : null,
        downloads30d,
        lastAdMobSyncAt,
        lastUnitySyncAt,
      },
      readinessChecklist,
      fixActions,
      primaryFixAction: fixActions[0] ?? null,
      comparisonTags,
    });
  }

  if (topEarn) {
    byGameId.get(topEarn.gameId)?.comparisonTags.push('HIGHEST_EARNING');
  }
  if (topEcpm) {
    byGameId.get(topEcpm.gameId)?.comparisonTags.push('HIGHEST_ECPM');
  }
  if (topDownloads) {
    byGameId.get(topDownloads.gameId)?.comparisonTags.push('MOST_DOWNLOADED');
  }

  return {
    byGameId,
    portfolioComparison: {
      totalEvaluatedGames: allGames.length,
      adMobWriteAccessStatus: adMobWriteStatus,
      highestEarning: topEarn
        ? { gameId: topEarn.gameId, displayName: topEarn.displayName, valueLabel: topEarn.label }
        : null,
      highestEcpm: topEcpm
        ? { gameId: topEcpm.gameId, displayName: topEcpm.displayName, valueLabel: topEcpm.label }
        : null,
      mostDownloaded: topDownloads,
      highImpressionsLowRevenue: highImpLowRev,
      decliningRevenue: decliningList,
      disconnectedAnalytics: disconnectedList,
      unpublishedConfigs: unpublishedList,
    },
  };
}
