import type { AnalyticsFilterQuery, ComputeReconciliationInput } from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { calcEcpm, calcPct, formatMicrosToDecimal } from './reporting-math.js';

export interface ReconciliationActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

function resolveReconciliationStatus(params: {
  adMobHasData: boolean;
  unityHasData: boolean;
  mediationOverlapMicros: bigint;
  adMobConnected: boolean;
  unityConnected: boolean;
}): 'CLEAN' | 'MEDIATION_OVERLAP_RISK' | 'SINGLE_NETWORK_ONLY' | 'MISSING_DATA' {
  if (!params.adMobHasData && !params.unityHasData) return 'MISSING_DATA';
  if (params.mediationOverlapMicros > 0n && params.unityHasData) return 'MEDIATION_OVERLAP_RISK';
  if (params.adMobHasData && params.unityHasData) return 'CLEAN';
  if (params.adMobConnected && params.unityConnected) return 'SINGLE_NETWORK_ONLY';
  return 'CLEAN';
}

export async function queryNetworkComparison(
  prisma: PrismaClient,
  filter: AnalyticsFilterQuery,
  window: { startDate: Date; endDate: Date; startIso: string; endIso: string },
) {
  const adMobBaseWhere: Prisma.AdMobDailyMetricWhereInput = {
    reportDate: { gte: window.startDate, lte: window.endDate },
    reportType: 'NETWORK',
    ...(filter.gameId ? { gameId: filter.gameId } : {}),
    ...(filter.countryCode ? { countryCode: filter.countryCode } : {}),
    ...(filter.adFormat ? { adFormat: filter.adFormat } : {}),
    ...(filter.adMobAppId ? { adMobAppId: filter.adMobAppId } : {}),
    ...(filter.adUnitId ? { adMobAdUnitId: filter.adUnitId } : {}),
    ...(filter.currencyCode ? { currencyCode: filter.currencyCode } : {}),
    ...(filter.platform
      ? {
          OR: [
            { platform: { equals: filter.platform, mode: 'insensitive' } },
            { game: { platform: filter.platform as never } },
          ],
        }
      : {}),
  };

  const unityDisabled = Boolean(filter.adUnitId || filter.adSourceId || filter.adMobAppId);
  const unityBaseWhere: Prisma.UnityAdsDailyMetricWhereInput | null = unityDisabled
    ? null
    : {
        reportDate: { gte: window.startDate, lte: window.endDate },
        ...(filter.gameId ? { gameId: filter.gameId } : {}),
        ...(filter.countryCode ? { countryCode: filter.countryCode } : {}),
        ...(filter.platform ? { platform: { equals: filter.platform, mode: 'insensitive' } } : {}),
      };

  const [
    googleConns,
    unityConns,
    games,
    adMobByGame,
    mediationOverlapByGame,
    adMobByFormat,
    adMobByCountry,
    unityByGame,
    unityByPlacement,
    unityByCountry,
    unityPlacements,
    savedReconciliations,
  ] = await Promise.all([
    prisma.googleConnection.findMany({
      where: { provider: 'ADMOB' },
      select: { id: true, googleAccountEmail: true, status: true, lastVerifiedAt: true },
    }),
    prisma.unityAdsConnection.findMany({
      select: { id: true, organizationId: true, organizationName: true, status: true, lastSyncedAt: true, lastStatsSyncedAt: true },
    }),
    prisma.game.findMany({
      where: filter.gameId ? { id: filter.gameId } : { status: { in: ['ACTIVE', 'PAUSED'] } },
      orderBy: { displayName: 'asc' },
      select: {
        id: true,
        gameKey: true,
        displayName: true,
        platform: true,
        adMobApps: { select: { id: true } },
        unityAdsApps: { select: { id: true } },
      },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['gameId', 'currencyCode'],
      where: adMobBaseWhere,
      _count: { _all: true },
      _sum: {
        estimatedEarningsMicros: true,
        impressions: true,
        adRequests: true,
        matchedRequests: true,
        clicks: true,
      },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['gameId'],
      where: {
        reportDate: { gte: window.startDate, lte: window.endDate },
        reportType: 'MEDIATION',
        adSourceName: { contains: 'unity', mode: 'insensitive' },
        ...(filter.gameId ? { gameId: filter.gameId } : {}),
      },
      _count: { _all: true },
      _sum: { estimatedEarningsMicros: true, impressions: true },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['adFormat', 'currencyCode'],
      where: adMobBaseWhere,
      _count: { _all: true },
      _sum: { estimatedEarningsMicros: true, impressions: true, adRequests: true },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['countryCode', 'currencyCode'],
      where: adMobBaseWhere,
      _sum: { estimatedEarningsMicros: true, impressions: true },
    }),
    unityBaseWhere
      ? prisma.unityAdsDailyMetric.groupBy({
          by: ['gameId'],
          where: unityBaseWhere,
          _count: { _all: true },
          _sum: {
            estimatedRevenueMicros: true,
            adRequests: true,
            availableCount: true,
            starts: true,
            views: true,
          },
        })
      : Promise.resolve([]),
    unityBaseWhere
      ? prisma.unityAdsDailyMetric.groupBy({
          by: ['unityAdsAppId', 'placementKey'],
          where: unityBaseWhere,
          _count: { _all: true },
          _sum: { estimatedRevenueMicros: true, starts: true, adRequests: true, views: true },
        })
      : Promise.resolve([]),
    unityBaseWhere
      ? prisma.unityAdsDailyMetric.groupBy({
          by: ['countryCode'],
          where: unityBaseWhere,
          _count: { _all: true },
          _sum: { estimatedRevenueMicros: true, starts: true },
        })
      : Promise.resolve([]),
    prisma.unityAdsPlacement.findMany({
      select: { unityAdsAppId: true, placementKey: true, adFormat: true },
    }),
    prisma.revenueReconciliation.findMany({
      where: filter.gameId ? { gameId: filter.gameId } : undefined,
      orderBy: [{ reportDate: 'desc' }, { computedAt: 'desc' }],
      take: 30,
      include: { game: { select: { id: true, displayName: true, gameKey: true } } },
    }),
  ]);

  const adMobConnected = googleConns.some((c) => c.status === 'CONNECTED');
  const unityConnected = unityConns.some((c) => c.status === 'CONNECTED');

  const adMobGameMap = new Map<string, typeof adMobByGame>();
  for (const row of adMobByGame) {
    if (!row.gameId) continue;
    const arr = adMobGameMap.get(row.gameId) ?? [];
    arr.push(row);
    adMobGameMap.set(row.gameId, arr);
  }
  const unityGameMap = new Map(unityByGame.filter((u) => Boolean(u.gameId)).map((u) => [u.gameId!, u]));
  const mediationGameMap = new Map(
    mediationOverlapByGame.filter((m) => Boolean(m.gameId)).map((m) => [m.gameId!, m]),
  );

  // Portfolio totals
  let portfolioAdMobUsdMicros = 0n;
  let portfolioAdMobImpressions = 0n;
  let portfolioAdMobRequests = 0n;
  let portfolioAdMobMatched = 0n;
  let portfolioAdMobClicks = 0n;
  const portfolioAdMobOtherCurrencies = new Map<string, bigint>();
  let portfolioUnityUsdMicros = 0n;
  let portfolioUnityRequests = 0n;
  let portfolioUnityAvailable = 0n;
  let portfolioUnityStarts = 0n;
  let portfolioUnityViews = 0n;
  let portfolioMediationOverlapMicros = 0n;

  for (const r of adMobByGame) {
    portfolioAdMobImpressions += r._sum.impressions ?? 0n;
    portfolioAdMobRequests += r._sum.adRequests ?? 0n;
    portfolioAdMobMatched += r._sum.matchedRequests ?? 0n;
    portfolioAdMobClicks += r._sum.clicks ?? 0n;
    const earn = r._sum.estimatedEarningsMicros ?? 0n;
    if (r.currencyCode === 'USD') portfolioAdMobUsdMicros += earn;
    else portfolioAdMobOtherCurrencies.set(r.currencyCode, (portfolioAdMobOtherCurrencies.get(r.currencyCode) ?? 0n) + earn);
  }

  for (const u of unityByGame) {
    portfolioUnityUsdMicros += u._sum.estimatedRevenueMicros ?? 0n;
    portfolioUnityRequests += u._sum.adRequests ?? 0n;
    portfolioUnityAvailable += u._sum.availableCount ?? 0n;
    portfolioUnityStarts += u._sum.starts ?? 0n;
    portfolioUnityViews += u._sum.views ?? 0n;
  }

  for (const m of mediationOverlapByGame) {
    portfolioMediationOverlapMicros += m._sum.estimatedEarningsMicros ?? 0n;
  }

  const byGame = games.map((g) => {
    const aRows = adMobGameMap.get(g.id) ?? [];
    const uRow = unityGameMap.get(g.id);
    const mRow = mediationGameMap.get(g.id);

    let aUsdMicros = 0n;
    let aImpr = 0n;
    let aReq = 0n;
    const nonUsd: Array<{ currencyCode: string; estimatedEarnings: string }> = [];
    for (const r of aRows) {
      aImpr += r._sum.impressions ?? 0n;
      aReq += r._sum.adRequests ?? 0n;
      const e = r._sum.estimatedEarningsMicros ?? 0n;
      if (r.currencyCode === 'USD') aUsdMicros += e;
      else nonUsd.push({ currencyCode: r.currencyCode, estimatedEarnings: formatMicrosToDecimal(e) });
    }
    const aHasData = aRows.length > 0;

    const uHasData = Boolean(uRow && uRow._count._all > 0);
    const uUsdMicros = uRow?._sum.estimatedRevenueMicros ?? 0n;
    const uStarts = uRow?._sum.starts ?? 0n;
    const uReq = uRow?._sum.adRequests ?? 0n;
    const mUsdMicros = mRow?._sum.estimatedEarningsMicros ?? 0n;

    const reconciledUsdMicros = aUsdMicros + uUsdMicros;
    const status = resolveReconciliationStatus({
      adMobHasData: aHasData,
      unityHasData: uHasData,
      mediationOverlapMicros: mUsdMicros,
      adMobConnected: g.adMobApps.length > 0,
      unityConnected: g.unityAdsApps.length > 0,
    });

    return {
      gameId: g.id,
      gameKey: g.gameKey,
      displayName: g.displayName,
      platform: g.platform,
      adMobLinked: g.adMobApps.length > 0,
      unityLinked: g.unityAdsApps.length > 0,
      adMob: {
        hasData: aHasData,
        revenueUsd: aHasData ? formatMicrosToDecimal(aUsdMicros) : null,
        revenueUsdMicros: aUsdMicros.toString(),
        nonUsdCurrencies: nonUsd,
        impressions: aImpr.toString(),
        requests: aReq.toString(),
        eCpmUsd: aHasData ? calcEcpm(aUsdMicros, aImpr) : null,
      },
      unityAds: {
        hasData: uHasData,
        revenueUsd: uHasData ? formatMicrosToDecimal(uUsdMicros) : null,
        revenueUsdMicros: uUsdMicros.toString(),
        starts: uStarts.toString(),
        requests: uReq.toString(),
        eCpmUsd: uHasData ? calcEcpm(uUsdMicros, uStarts) : null,
      },
      mediationUnityOverlapUsd: mUsdMicros > 0n ? formatMicrosToDecimal(mUsdMicros) : null,
      reconciledUsd: aHasData || uHasData ? formatMicrosToDecimal(reconciledUsdMicros) : null,
      reconciledUsdMicros: reconciledUsdMicros.toString(),
      status,
    };
  });

  byGame.sort((a, b) => {
    const diff = BigInt(b.reconciledUsdMicros) - BigInt(a.reconciledUsdMicros);
    if (diff !== 0n) return diff > 0n ? 1 : -1;
    return a.displayName.localeCompare(b.displayName);
  });

  // Format comparison matrix
  const unityPlacementFormatMap = new Map(
    unityPlacements.map((p) => [`${p.unityAdsAppId}:${p.placementKey}`, String(p.adFormat)]),
  );
  const formatBuckets = new Map<
    string,
    {
      adFormat: string;
      adMobUsdMicros: bigint;
      adMobImpressions: bigint;
      unityUsdMicros: bigint;
      unityStarts: bigint;
      adMobHasData: boolean;
      unityHasData: boolean;
    }
  >();
  const ensureFmt = (fmt: string) => {
    const cur = formatBuckets.get(fmt) ?? {
      adFormat: fmt,
      adMobUsdMicros: 0n,
      adMobImpressions: 0n,
      unityUsdMicros: 0n,
      unityStarts: 0n,
      adMobHasData: false,
      unityHasData: false,
    };
    formatBuckets.set(fmt, cur);
    return cur;
  };
  for (const r of adMobByFormat) {
    const b = ensureFmt(r.adFormat ?? 'UNSPECIFIED');
    b.adMobHasData = true;
    b.adMobImpressions += r._sum.impressions ?? 0n;
    if (r.currencyCode === 'USD') b.adMobUsdMicros += r._sum.estimatedEarningsMicros ?? 0n;
  }
  for (const u of unityByPlacement) {
    if (u._count._all === 0) continue;
    const fmt =
      (u.unityAdsAppId ? unityPlacementFormatMap.get(`${u.unityAdsAppId}:${u.placementKey}`) : null) ??
      'UNSPECIFIED';
    if (filter.adFormat && fmt !== filter.adFormat) continue;
    const b = ensureFmt(fmt);
    b.unityHasData = true;
    b.unityUsdMicros += u._sum.estimatedRevenueMicros ?? 0n;
    b.unityStarts += u._sum.starts ?? 0n;
  }

  const byFormat = Array.from(formatBuckets.values()).map((b) => ({
    adFormat: b.adFormat,
    adMobRevenueUsd: b.adMobHasData ? formatMicrosToDecimal(b.adMobUsdMicros) : null,
    adMobImpressions: b.adMobImpressions.toString(),
    adMobEcpmUsd: b.adMobHasData ? calcEcpm(b.adMobUsdMicros, b.adMobImpressions) : null,
    unityRevenueUsd: b.unityHasData ? formatMicrosToDecimal(b.unityUsdMicros) : null,
    unityStarts: b.unityStarts.toString(),
    unityEcpmUsd: b.unityHasData ? calcEcpm(b.unityUsdMicros, b.unityStarts) : null,
    combinedUsd: formatMicrosToDecimal(b.adMobUsdMicros + b.unityUsdMicros),
  }));

  // Country comparison matrix
  const countryBuckets = new Map<
    string,
    {
      countryCode: string;
      adMobUsdMicros: bigint;
      adMobImpressions: bigint;
      unityUsdMicros: bigint;
      unityStarts: bigint;
      adMobHasData: boolean;
      unityHasData: boolean;
    }
  >();
  const ensureCountry = (cc: string) => {
    const code = cc || 'UNKNOWN';
    const cur = countryBuckets.get(code) ?? {
      countryCode: code,
      adMobUsdMicros: 0n,
      adMobImpressions: 0n,
      unityUsdMicros: 0n,
      unityStarts: 0n,
      adMobHasData: false,
      unityHasData: false,
    };
    countryBuckets.set(code, cur);
    return cur;
  };
  for (const r of adMobByCountry) {
    const b = ensureCountry(r.countryCode);
    b.adMobHasData = true;
    b.adMobImpressions += r._sum.impressions ?? 0n;
    if (r.currencyCode === 'USD') b.adMobUsdMicros += r._sum.estimatedEarningsMicros ?? 0n;
  }
  for (const u of unityByCountry) {
    if (u._count._all === 0) continue;
    const b = ensureCountry(u.countryCode);
    b.unityHasData = true;
    b.unityUsdMicros += u._sum.estimatedRevenueMicros ?? 0n;
    b.unityStarts += u._sum.starts ?? 0n;
  }
  const byCountry = Array.from(countryBuckets.values())
    .sort((a, b) => {
      const diff =
        b.adMobUsdMicros + b.unityUsdMicros - (a.adMobUsdMicros + a.unityUsdMicros);
      return diff > 0n ? 1 : diff < 0n ? -1 : a.countryCode.localeCompare(b.countryCode);
    })
    .slice(0, 25)
    .map((b) => ({
      countryCode: b.countryCode,
      adMobRevenueUsd: b.adMobHasData ? formatMicrosToDecimal(b.adMobUsdMicros) : null,
      adMobImpressions: b.adMobImpressions.toString(),
      unityRevenueUsd: b.unityHasData ? formatMicrosToDecimal(b.unityUsdMicros) : null,
      unityStarts: b.unityStarts.toString(),
      combinedUsd: formatMicrosToDecimal(b.adMobUsdMicros + b.unityUsdMicros),
    }));

  const adMobHasData = adMobByGame.length > 0;
  const unityHasData = unityByGame.some((u) => u._count._all > 0);
  const reconciledTotalMicros = portfolioAdMobUsdMicros + portfolioUnityUsdMicros;

  return {
    period: { startDate: window.startIso, endDate: window.endIso },
    providers: {
      adMob: {
        connected: adMobConnected,
        hasData: adMobHasData,
        revenueUsd: adMobHasData ? formatMicrosToDecimal(portfolioAdMobUsdMicros) : null,
        nonUsdCurrencies: Array.from(portfolioAdMobOtherCurrencies.entries()).map(
          ([currencyCode, micros]) => ({
            currencyCode,
            estimatedEarnings: formatMicrosToDecimal(micros),
          }),
        ),
        impressions: portfolioAdMobImpressions.toString(),
        requests: portfolioAdMobRequests.toString(),
        matchedRequests: portfolioAdMobMatched.toString(),
        matchRatePct: calcPct(portfolioAdMobMatched, portfolioAdMobRequests),
        showRatePct: calcPct(portfolioAdMobImpressions, portfolioAdMobMatched),
        eCpmUsd: adMobHasData ? calcEcpm(portfolioAdMobUsdMicros, portfolioAdMobImpressions) : null,
        clicks: portfolioAdMobClicks.toString(),
      },
      unityAds: {
        connected: unityConnected,
        hasData: unityHasData,
        revenueUsd: unityHasData ? formatMicrosToDecimal(portfolioUnityUsdMicros) : null,
        requests: portfolioUnityRequests.toString(),
        availableCount: portfolioUnityAvailable.toString(),
        fillRatePct: calcPct(portfolioUnityAvailable, portfolioUnityRequests),
        starts: portfolioUnityStarts.toString(),
        views: portfolioUnityViews.toString(),
        completionRatePct: calcPct(portfolioUnityViews, portfolioUnityStarts),
        eCpmUsd: unityHasData ? calcEcpm(portfolioUnityUsdMicros, portfolioUnityStarts) : null,
      },
      reconciledTotalUsd:
        adMobHasData || unityHasData ? formatMicrosToDecimal(reconciledTotalMicros) : null,
      mediationOverlap: {
        unityInAdMobMediationDetected: portfolioMediationOverlapMicros > 0n,
        mediationUnityUsd:
          portfolioMediationOverlapMicros > 0n
            ? formatMicrosToDecimal(portfolioMediationOverlapMicros)
            : null,
        note: 'AdMob Impressions (view metric) and Unity Starts (playback metric) are always displayed in separate columns. Reconciled USD sums AdMob NETWORK USD + Unity Direct USD while explicitly flagging any AdMob MEDIATION Unity overlap.',
      },
    },
    byGame,
    byFormat,
    byCountry,
    savedSnapshots: savedReconciliations.map((s) => ({
      id: s.id,
      reportDate: s.reportDate.toISOString().slice(0, 10),
      scopeKey: s.scopeKey,
      game: s.game,
      adMobNetworkUsd: formatMicrosToDecimal(s.adMobNetworkUsdMicros),
      unityDirectUsd: formatMicrosToDecimal(s.unityDirectUsdMicros),
      adMobMediationUnityUsd: formatMicrosToDecimal(s.adMobMediationUnityUsdMicros),
      reconciledUsd: formatMicrosToDecimal(s.reconciledUsdMicros),
      nonUsdTotals: s.nonUsdTotalsJson,
      status: s.status,
      notes: s.notes,
      computedAt: s.computedAt.toISOString(),
    })),
  };
}

export async function computeAndPersistReconciliation(
  prisma: PrismaClient,
  input: ComputeReconciliationInput,
  actor: ReconciliationActor,
  window: { startDate: Date; endDate: Date; startIso: string; endIso: string },
) {
  const [adMobRows, mediationRows, unityRows, googleConns, unityConns] = await Promise.all([
    prisma.adMobDailyMetric.groupBy({
      by: ['reportDate', 'gameId', 'currencyCode'],
      where: {
        reportDate: { gte: window.startDate, lte: window.endDate },
        reportType: 'NETWORK',
        ...(input.gameId ? { gameId: input.gameId } : {}),
      },
      _sum: { estimatedEarningsMicros: true },
    }),
    prisma.adMobDailyMetric.groupBy({
      by: ['reportDate', 'gameId'],
      where: {
        reportDate: { gte: window.startDate, lte: window.endDate },
        reportType: 'MEDIATION',
        adSourceName: { contains: 'unity', mode: 'insensitive' },
        ...(input.gameId ? { gameId: input.gameId } : {}),
      },
      _sum: { estimatedEarningsMicros: true },
    }),
    prisma.unityAdsDailyMetric.groupBy({
      by: ['reportDate', 'gameId'],
      where: {
        reportDate: { gte: window.startDate, lte: window.endDate },
        ...(input.gameId ? { gameId: input.gameId } : {}),
      },
      _sum: { estimatedRevenueMicros: true },
    }),
    prisma.googleConnection.count({ where: { provider: 'ADMOB', status: 'CONNECTED' } }),
    prisma.unityAdsConnection.count({ where: { status: 'CONNECTED' } }),
  ]);

  const bucketMap = new Map<
    string,
    {
      scopeKey: string;
      gameId: string | null;
      reportDate: Date;
      adMobNetworkUsdMicros: bigint;
      unityDirectUsdMicros: bigint;
      adMobMediationUnityUsdMicros: bigint;
      nonUsd: Record<string, bigint>;
      hasAdMob: boolean;
      hasUnity: boolean;
    }
  >();

  const ensureBucket = (scopeKey: string, gameId: string | null, reportDate: Date) => {
    const key = `${scopeKey}::${reportDate.toISOString().slice(0, 10)}`;
    const cur = bucketMap.get(key) ?? {
      scopeKey,
      gameId,
      reportDate,
      adMobNetworkUsdMicros: 0n,
      unityDirectUsdMicros: 0n,
      adMobMediationUnityUsdMicros: 0n,
      nonUsd: {},
      hasAdMob: false,
      hasUnity: false,
    };
    bucketMap.set(key, cur);
    return cur;
  };

  for (const r of adMobRows) {
    const earn = r._sum.estimatedEarningsMicros ?? 0n;
    const targets = [
      ...(!input.gameId ? [ensureBucket('PORTFOLIO', null, r.reportDate)] : []),
      ...(r.gameId ? [ensureBucket(r.gameId, r.gameId, r.reportDate)] : []),
    ];
    for (const b of targets) {
      b.hasAdMob = true;
      if (r.currencyCode === 'USD') b.adMobNetworkUsdMicros += earn;
      else b.nonUsd[r.currencyCode] = (b.nonUsd[r.currencyCode] ?? 0n) + earn;
    }
  }

  for (const m of mediationRows) {
    const earn = m._sum.estimatedEarningsMicros ?? 0n;
    const targets = [
      ...(!input.gameId ? [ensureBucket('PORTFOLIO', null, m.reportDate)] : []),
      ...(m.gameId ? [ensureBucket(m.gameId, m.gameId, m.reportDate)] : []),
    ];
    for (const b of targets) {
      b.adMobMediationUnityUsdMicros += earn;
    }
  }

  for (const u of unityRows) {
    const earn = u._sum.estimatedRevenueMicros ?? 0n;
    const targets = [
      ...(!input.gameId ? [ensureBucket('PORTFOLIO', null, u.reportDate)] : []),
      ...(u.gameId ? [ensureBucket(u.gameId, u.gameId, u.reportDate)] : []),
    ];
    for (const b of targets) {
      b.hasUnity = true;
      b.unityDirectUsdMicros += earn;
    }
  }

  let snapshotsUpserted = 0;
  let overlapDaysDetected = 0;
  const now = new Date();

  for (const b of bucketMap.values()) {
    const status = resolveReconciliationStatus({
      adMobHasData: b.hasAdMob,
      unityHasData: b.hasUnity,
      mediationOverlapMicros: b.adMobMediationUnityUsdMicros,
      adMobConnected: googleConns > 0,
      unityConnected: unityConns > 0,
    });
    if (status === 'MEDIATION_OVERLAP_RISK') overlapDaysDetected++;
    const reconciledUsdMicros = b.adMobNetworkUsdMicros + b.unityDirectUsdMicros;
    const nonUsdSerialized: Record<string, string> = {};
    for (const [cur, val] of Object.entries(b.nonUsd)) {
      nonUsdSerialized[cur] = formatMicrosToDecimal(val);
    }

    await prisma.revenueReconciliation.upsert({
      where: {
        scopeKey_reportDate: { scopeKey: b.scopeKey, reportDate: b.reportDate },
      },
      create: {
        gameId: b.gameId,
        reportDate: b.reportDate,
        scopeKey: b.scopeKey,
        adMobNetworkUsdMicros: b.adMobNetworkUsdMicros,
        unityDirectUsdMicros: b.unityDirectUsdMicros,
        adMobMediationUnityUsdMicros: b.adMobMediationUnityUsdMicros,
        reconciledUsdMicros,
        nonUsdTotalsJson: Object.keys(nonUsdSerialized).length > 0 ? nonUsdSerialized : undefined,
        status,
        notes:
          status === 'MEDIATION_OVERLAP_RISK'
            ? 'AdMob Mediation rows referencing Unity Ads co-exist with direct Unity stats; check before summing.'
            : 'Derived strictly from persisted NETWORK AdMob and direct Unity Ads daily metrics.',
        computedAt: now,
      },
      update: {
        adMobNetworkUsdMicros: b.adMobNetworkUsdMicros,
        unityDirectUsdMicros: b.unityDirectUsdMicros,
        adMobMediationUnityUsdMicros: b.adMobMediationUnityUsdMicros,
        reconciledUsdMicros,
        nonUsdTotalsJson: Object.keys(nonUsdSerialized).length > 0 ? nonUsdSerialized : undefined,
        status,
        notes:
          status === 'MEDIATION_OVERLAP_RISK'
            ? 'AdMob Mediation rows referencing Unity Ads co-exist with direct Unity stats; check before summing.'
            : 'Derived strictly from persisted NETWORK AdMob and direct Unity Ads daily metrics.',
        computedAt: now,
      },
    });
    snapshotsUpserted++;
  }

  await recordAuditEvent(prisma, {
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: 'REVENUE_RECONCILIATION_RUN',
    resourceType: 'RevenueReconciliation',
    gameId: input.gameId ?? null,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
    metadata: {
      startDate: window.startIso,
      endDate: window.endIso,
      snapshotsUpserted,
      overlapDaysDetected,
    },
  });

  return {
    period: { startDate: window.startIso, endDate: window.endIso },
    snapshotsUpserted,
    overlapDaysDetected,
    computedAt: now.toISOString(),
  };
}
