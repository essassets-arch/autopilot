'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, Download, ExternalLink, RefreshCw, Unlink, X } from 'lucide-react';
import {
  ANALYTICS_COMPARE_MODES,
  ANALYTICS_DATE_PRESETS,
  ANALYTICS_GROUP_BY,
  PERMISSIONS,
  type AnalyticsCompareMode,
  type AnalyticsDatePreset,
  type AnalyticsGroupBy,
} from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { GameTile } from '@/components/shell/GameTile';
import { PortfolioRevenueChart, type CombinedSeriesPoint } from '@/components/analytics/PortfolioRevenueChart';
import {
  NetworkComparisonPanel,
  type NetworkComparisonPayload,
} from '@/components/analytics/NetworkComparisonPanel';
import { CohortIntelligencePanel } from '@/components/analytics/CohortIntelligencePanel';
import { ScheduledReportsPanel } from '@/components/analytics/ScheduledReportsPanel';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto, PaginatedResponse } from '@/lib/publisher-types';

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') ?? 'http://127.0.0.1:4100';

const ANALYTICS_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'games', label: 'All Games' },
  { id: 'networks', label: 'Network Comparison' },
  { id: 'cohorts', label: 'Cohort & ARPDAU' },
  { id: 'scheduled', label: 'Scheduled Reports' },
  { id: 'revenue', label: 'Revenue' },
  { id: 'audience', label: 'Audience & Reach' },
  { id: 'traffic', label: 'Traffic & Downloads' },
  { id: 'mrr', label: 'Recurring MRR & VIP' },
] as const;

interface TrafficSummaryPayload {
  totals: {
    downloads: number;
    matchesPlayed: number;
    adsWatched: number;
    peakActivePlayers: number;
    socialLogins: Record<string, number>;
  };
  byGame: Array<{
    gameId: string;
    gameKey: string;
    displayName: string;
    downloads: number;
    matchesPlayed: number;
    adsWatched: number;
    peakActivePlayers: number;
  }>;
}

interface MrrSummaryPayload {
  totalsByCurrency: Array<{
    currencyCode: string;
    activeSubscribers: number;
    monthlyMrrMinorUnits: string;
    annualizedArrMinorUnits: string;
  }>;
  totalVipSubscribers: number;
  plans: Array<{
    id: string;
    gameId: string;
    gameName: string;
    planKey: string;
    planName: string;
    currencyCode: string;
    activeSubscribers: number;
    mrrMinorUnits: string;
    annualizedArrMinorUnits: string;
    updatedAt: string;
  }>;
}

type AnalyticsTab = (typeof ANALYTICS_TABS)[number]['id'];

interface CurrencyMetricSummary {
  currencyCode: string;
  estimatedEarningsMicros: string;
  estimatedEarnings: string;
  impressions: string;
  adRequests: string;
  matchedRequests: string;
  clicks: string;
  matchRatePct: string | null;
  showRatePct: string | null;
  ctrPct: string | null;
  eCpm: string | null;
}

interface AnalyticsOverviewResponse {
  oauthConfigured: boolean;
  connections: Array<{
    id: string;
    provider: string;
    googleAccountEmail: string;
    status: string;
    lastVerifiedAt: string | null;
  }>;
  period: {
    datePreset: string;
    startDate: string;
    endDate: string;
    compare: string;
    compareStartDate: string | null;
    compareEndDate: string | null;
    groupBy: string;
  };
  status: {
    adMobConnected: boolean;
    unityAdsConnected?: boolean;
    ga4Connected: boolean;
    hasAdMobData: boolean;
    hasUnityAdsData?: boolean;
    hasGa4Data: boolean;
    isEstimated: boolean;
    lastSyncedAt: string | null;
    unityLastSyncedAt?: string | null;
    adMobWriteAccessStatus?: string;
    reportingTimeZone: string;
    partialTodayNote: string;
  };
  summaryWindows: {
    today: CurrencyMetricSummary[];
    yesterday: CurrencyMetricSummary[];
    last7Days: CurrencyMetricSummary[];
    last30Days: CurrencyMetricSummary[];
    thisMonth: CurrencyMetricSummary[];
  };
  filteredTotalsByCurrency: CurrencyMetricSummary[];
  compareTotalsByCurrency: CurrencyMetricSummary[];
  unityAds?: {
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
      today: { revenueUsd: string | null; starts: string; hasData: boolean };
      yesterday: { revenueUsd: string | null; starts: string; hasData: boolean };
      last7Days: { revenueUsd: string | null; starts: string; hasData: boolean };
      last30Days: { revenueUsd: string | null; starts: string; hasData: boolean };
      thisMonth: { revenueUsd: string | null; starts: string; hasData: boolean };
    };
    filteredTotals: {
      revenueMicros: string;
      revenueUsd: string | null;
      adRequests: string;
      availableCount: string;
      starts: string;
      views: string;
      fillRatePct: string | null;
      completionRatePct: string | null;
      eCpmUsd: string | null;
      hasData: boolean;
    };
    compareTotals: {
      revenueUsd: string | null;
      starts: string;
      hasData: boolean;
    } | null;
  };
  telemetry?: {
    hasData: boolean;
    downloads: number | null;
    matchesPlayed: number | null;
    adsWatched: number | null;
  };
  reconciliation?: {
    todayCombinedUsd: {
      hasAnyUsd: boolean;
      combinedEstimatedUsd: string | null;
      adMobUsd: string | null;
      unityAdsUsd: string | null;
    };
    periodCombinedUsd: {
      hasAnyUsd: boolean;
      combinedEstimatedUsd: string | null;
      adMobUsd: string | null;
      unityAdsUsd: string | null;
      hasNonUsdAdMob: boolean;
      nonUsdCurrencies: Array<{ currencyCode: string; estimatedEarnings: string }>;
    };
    mediationOverlap: {
      unityInAdMobMediationDetected: boolean;
      mediationUnityUsd: string | null;
      mediationDedupNote: string;
    };
    coverageStats: {
      totalGames: number;
      unityAdsLinkedGames: number;
      ga4LinkedGames: number;
      adMobWriteAccessStatus: string;
    };
  };
  audience: {
    activeUsers: number | null;
    newUsers: number | null;
    uniqueAdReach: number | null;
    uniqueAdReachNote: string;
  };
  timeSeries: Array<{
    date: string;
    currencyCode: string;
    estimatedEarningsMicros: string;
    estimatedEarnings: string;
    impressions: string;
    adRequests: string;
    matchedRequests: string;
    clicks: string;
    eCpm: string | null;
  }>;
  combinedTimeSeries?: CombinedSeriesPoint[];
}

interface GameAnalyticsRow {
  gameId: string;
  gameKey: string;
  displayName: string;
  iconUrl?: string | null;
  platform: string;
  currencyCode: string | null;
  estimatedEarnings: string | null;
  impressions: string;
  adRequests: string;
  matchedRequests: string;
  matchRatePct: string | null;
  showRatePct: string | null;
  eCpm: string | null;
  clicks: string;
  ctrPct: string | null;
  revenueSharePct: string | null;
  previousDeltaPct: string | null;
  lastSyncedAt: string | null;
  hasData: boolean;
  hasUnityData?: boolean;
  combinedUsd?: string | null;
  unityAds?: {
    linked: boolean;
    hasData: boolean;
    revenueUsd: string | null;
    adRequests: string;
    starts: string;
    views: string;
    fillRatePct: string | null;
    eCpmUsd: string | null;
  };
  audience?: {
    activeUsers: number | null;
    newUsers: number | null;
  };
  downloads?: number | null;
  integrations?: {
    playLinked: boolean;
    adMobLinked: boolean;
    unityAdsLinked: boolean;
    ga4Linked: boolean;
  };
}

interface BreakdownsResponse {
  byCountry: Array<{
    countryCode: string;
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    adRequests: string;
    matchRatePct: string | null;
    eCpm: string | null;
  }>;
  byFormat: Array<{
    adFormat: string;
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    adRequests: string;
    eCpm: string | null;
  }>;
  byAdUnit: Array<{
    adMobAdUnitId: string | null;
    displayName: string;
    googleAdUnitId: string | null;
    adFormat: string | null;
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    eCpm: string | null;
  }>;
  byAdSource: Array<{
    adSourceId: string;
    adSourceName: string;
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    clicks: string;
    eCpm: string | null;
  }>;
  audienceByCountry: Array<{
    countryCode: string;
    activeUsers: number;
    newUsers: number;
  }>;
  unityByCountry?: Array<{
    countryCode: string;
    revenueUsd: string;
    adRequests: string;
    starts: string;
    views: string;
    fillRatePct: string | null;
    eCpmUsd: string | null;
  }>;
  unityByPlacement?: Array<{
    placementKey: string;
    platform: string;
    revenueUsd: string;
    adRequests: string;
    starts: string;
    views: string;
    fillRatePct: string | null;
    eCpmUsd: string | null;
  }>;
}

function formatCurrencyTotals(list: CurrencyMetricSummary[]): string {
  if (!list || list.length === 0) return 'Unavailable';
  return list.map((c) => `${c.currencyCode} ${c.estimatedEarnings}`).join(' + ');
}

function formatPresetLabel(preset: AnalyticsDatePreset): string {
  switch (preset) {
    case 'today':
      return 'Today';
    case 'yesterday':
      return 'Yesterday';
    case 'last_7_days':
      return 'Last 7 Days';
    case 'last_30_days':
      return 'Last 30 Days';
    case 'this_month':
      return 'This Month';
    case 'last_month':
      return 'Last Month';
    case 'this_year':
      return 'This Year';
    case 'custom':
      return 'Custom Range';
  }
}

function AnalyticsContent() {
  const searchParams = useSearchParams();
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ);
  const canExport = hasPermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT);
  const canConnect = hasPermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT);
  const canManageGames = hasPermission(PERMISSIONS.PUBLISHER_GAMES_MANAGE);

  const tabParam = searchParams.get('tab') as AnalyticsTab | null;
  const gameIdParam = searchParams.get('gameId') ?? '';

  const [tab, setTab] = useState<AnalyticsTab>(
    tabParam && ANALYTICS_TABS.some((t) => t.id === tabParam) ? tabParam : 'overview',
  );
  const [games, setGames] = useState<GameSummaryDto[]>([]);

  // Server-side filters
  const [datePreset, setDatePreset] = useState<AnalyticsDatePreset>('last_7_days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [compare, setCompare] = useState<AnalyticsCompareMode>('none');
  const [groupBy, setGroupBy] = useState<AnalyticsGroupBy>('daily');
  const [selectedGame, setSelectedGame] = useState(gameIdParam);
  const [adFormat, setAdFormat] = useState('');
  const [countryCode, setCountryCode] = useState('');

  // Games table sort & search
  const [gameSearch, setGameSearch] = useState('');
  const [sortBy, setSortBy] = useState<'revenue' | 'impressions' | 'ecpm' | 'gameName'>('revenue');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [gamesPage, setGamesPage] = useState(1);

  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [gameRows, setGameRows] = useState<PaginatedResponse<GameAnalyticsRow> | null>(null);
  const [breakdowns, setBreakdowns] = useState<BreakdownsResponse | null>(null);
  const [networkData, setNetworkData] = useState<NetworkComparisonPayload | null>(null);
  const [trafficData, setTrafficData] = useState<TrafficSummaryPayload | null>(null);
  const [mrrData, setMrrData] = useState<MrrSummaryPayload | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // GA4 property link form
  const [ga4TargetGameId, setGa4TargetGameId] = useState(gameIdParam);
  const [ga4PropertyId, setGa4PropertyId] = useState('');
  const [savingGa4, setSavingGa4] = useState(false);

  const oauthParam = searchParams.get('oauth');
  const oauthReason = searchParams.get('reason');
  useEffect(() => {
    if (tabParam && ANALYTICS_TABS.some((t) => t.id === tabParam)) {
      setTab(tabParam);
    }
    if (gameIdParam) {
      setGa4TargetGameId(gameIdParam);
    }
  }, [gameIdParam, tabParam]);
  useEffect(() => {
    if (oauthParam === 'connected') {
      setNotice('Google Analytics 4 account connected successfully.');
    } else if (oauthParam === 'error') {
      setActionError(oauthReason || 'Unable to complete Google OAuth authorization.');
    }
  }, [oauthParam, oauthReason]);

  const buildFilterQuery = useCallback(() => {
    const params = new URLSearchParams({
      datePreset,
      compare,
      groupBy,
    });
    if (datePreset === 'custom' && startDate && endDate) {
      params.set('startDate', startDate);
      params.set('endDate', endDate);
    }
    if (selectedGame) params.set('gameId', selectedGame);
    if (adFormat) params.set('adFormat', adFormat);
    if (countryCode.trim().length === 2) {
      params.set('countryCode', countryCode.trim().toUpperCase());
    }
    return params;
  }, [adFormat, compare, countryCode, datePreset, endDate, groupBy, selectedGame, startDate]);

  const loadAnalytics = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    if (datePreset === 'custom' && (!startDate || !endDate)) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const baseQs = buildFilterQuery();
      const gamesQs = new URLSearchParams(baseQs);
      gamesQs.set('sortBy', sortBy);
      gamesQs.set('sortOrder', sortOrder);
      gamesQs.set('page', String(gamesPage));
      gamesQs.set('pageSize', '20');
      if (gameSearch.trim()) gamesQs.set('search', gameSearch.trim());

      const liveOpsQs = selectedGame ? `?gameId=${selectedGame}` : '';
      const [gmList, ovRes, gmMetricsRes, bdRes, netRes, trRes, mrRes] = await Promise.all([
        apiRequest<PaginatedResponse<GameSummaryDto>>('/api/v1/publisher/games?page=1&pageSize=100'),
        apiRequest<AnalyticsOverviewResponse>(`/api/v1/publisher/analytics/overview?${baseQs.toString()}`),
        apiRequest<PaginatedResponse<GameAnalyticsRow>>(
          `/api/v1/publisher/analytics/games?${gamesQs.toString()}`,
        ),
        apiRequest<BreakdownsResponse>(`/api/v1/publisher/analytics/breakdowns?${baseQs.toString()}`),
        apiRequest<NetworkComparisonPayload>(`/api/v1/publisher/analytics/networks?${baseQs.toString()}`).catch(
          () => null,
        ),
        apiRequest<TrafficSummaryPayload>(`/api/v1/publisher/live-ops/traffic${liveOpsQs}`).catch(
          () => null,
        ),
        apiRequest<MrrSummaryPayload>(`/api/v1/publisher/live-ops/mrr${liveOpsQs}`).catch(() => null),
      ]);

      setGames(gmList.items);
      if (gmList.items.length > 0) {
        setGa4TargetGameId((prev) => prev || gmList.items[0].id);
      }
      setOverview(ovRes);
      setGameRows(gmMetricsRes);
      setBreakdowns(bdRes);
      setNetworkData(netRes);
      setTrafficData(trRes);
      setMrrData(mrRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load analytics data');
    } finally {
      setLoading(false);
    }
  }, [
    buildFilterQuery,
    canRead,
    datePreset,
    endDate,
    gameSearch,
    gamesPage,
    selectedGame,
    sortBy,
    sortOrder,
    startDate,
  ]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_ANALYTICS_READ} />;
  }

  const handleSyncReports = async () => {
    setSyncing(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        totalAdMobRows: number;
        ga4RowsSynced: number;
        unityAppsSynced?: number;
        unityStatsRowsSynced?: number;
        unityWarning?: string | null;
      }>(
        '/api/v1/publisher/analytics/sync',
        {
          method: 'POST',
          body: JSON.stringify({
            datePreset: datePreset === 'custom' ? 'custom' : datePreset,
            ...(datePreset === 'custom' ? { startDate, endDate } : {}),
            ...(selectedGame ? { gameId: selectedGame } : {}),
            includeGa4: true,
            includeUnity: true,
          }),
        },
      );
      await loadAnalytics();
      setNotice(
        `Sync complete: ${res.totalAdMobRows} AdMob row(s), ${res.ga4RowsSynced} GA4 row(s), ${res.unityAppsSynced ?? 0} Unity app(s) / ${res.unityStatsRowsSynced ?? 0} Unity stat row(s).${res.unityWarning ? ` Note: ${res.unityWarning}` : ''}`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Reporting synchronization failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleConnectGa4 = async () => {
    setActionError(null);
    try {
      const res = await apiRequest<{ authorizationUrl: string }>(
        '/api/v1/publisher/ga4/connections/start',
        { method: 'POST', body: JSON.stringify({}) },
      );
      window.location.href = res.authorizationUrl;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start Google Analytics 4 OAuth');
    }
  };

  const handleDisconnect = async (connectionId: string) => {
    setActionError(null);
    try {
      await apiRequest(`/api/v1/publisher/google-auth/connections/${connectionId}`, {
        method: 'DELETE',
      });
      await loadAnalytics();
      setNotice('Disconnected Google account.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to disconnect account');
    }
  };

  const handleSaveGa4Property = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ga4TargetGameId) return;
    setSavingGa4(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/publisher/games/${ga4TargetGameId}/ga4-property`, {
        method: 'PUT',
        body: JSON.stringify({ ga4PropertyId: ga4PropertyId.trim() }),
      });
      await loadAnalytics();
      setNotice(`Saved GA4 property ${ga4PropertyId.trim()} on game profile.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save GA4 Property ID');
    } finally {
      setSavingGa4(false);
    }
  };

  const handleExport = (exportFmt: 'csv' | 'json', scope: 'games' | 'daily' | 'countries' | 'formats') => {
    const qs = buildFilterQuery();
    qs.set('format', exportFmt);
    qs.set('scope', scope);
    window.open(`${API_BASE}/api/v1/publisher/analytics/export?${qs.toString()}`, '_blank', 'noopener,noreferrer');
  };

  const primaryCurrency = overview?.filteredTotalsByCurrency[0] ?? null;
  const maxSeriesImpressions = Math.max(
    1,
    ...(overview?.timeSeries.map((r) => Number(r.impressions)) ?? [1]),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-2 pt-1">
        <div>
          <h1 className="m-0 text-[28px] font-extrabold text-[var(--ink)] sm:text-[34px]">
            Analytics
          </h1>
          <p className="mt-0.5 text-[var(--muted)]">
            AdMob estimated monetization, ad delivery funnel metrics, GA4 audience telemetry, and filtered exports.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncReports()}
            className="ess-btn pri"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing Reports…' : 'Sync Analytics Now'}
          </button>
          {canExport && (
            <>
              <button
                type="button"
                onClick={() => handleExport('csv', tab === 'revenue' ? 'countries' : 'games')}
                className="ess-btn"
              >
                <Download className="h-4 w-4" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => handleExport('json', tab === 'revenue' ? 'countries' : 'games')}
                className="ess-btn"
              >
                <Download className="h-4 w-4" />
                Export JSON
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="ess-card flex items-center gap-2 border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="ess-card flex items-center justify-between gap-3 border border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-3 text-sm font-bold text-[var(--coral)]"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error alert"
            className="rounded-full p-1 hover:bg-black/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && <ErrorBlock message={error} onRetry={() => void loadAnalytics()} />}

      {/* Persistent Server-Side Filter Bar */}
      <div className="ess-card grid grid-cols-1 gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <select
          id="analytics-date-range"
          name="datePreset"
          aria-label="Date range preset"
          value={datePreset}
          onChange={(e) => setDatePreset(e.target.value as AnalyticsDatePreset)}
          className="ess-field-select"
        >
          {ANALYTICS_DATE_PRESETS.map((p) => (
            <option key={p} value={p}>
              {formatPresetLabel(p)}
            </option>
          ))}
        </select>

        {datePreset === 'custom' && (
          <>
            <input
              id="analytics-start-date"
              name="startDate"
              aria-label="Custom start date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="ess-field-input"
            />
            <input
              id="analytics-end-date"
              name="endDate"
              aria-label="Custom end date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="ess-field-input"
            />
          </>
        )}

        <select
          id="analytics-compare-mode"
          name="compare"
          aria-label="Comparison period"
          value={compare}
          onChange={(e) => setCompare(e.target.value as AnalyticsCompareMode)}
          className="ess-field-select"
        >
          {ANALYTICS_COMPARE_MODES.map((m) => (
            <option key={m} value={m}>
              {m === 'none'
                ? 'No comparison'
                : m === 'previous_period'
                  ? 'Vs previous period'
                  : 'Vs last year'}
            </option>
          ))}
        </select>

        <select
          id="analytics-group-by"
          name="groupBy"
          aria-label="Group chart by period"
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value as AnalyticsGroupBy)}
          className="ess-field-select"
        >
          {ANALYTICS_GROUP_BY.map((g) => (
            <option key={g} value={g}>
              {g.charAt(0).toUpperCase() + g.slice(1)}
            </option>
          ))}
        </select>

        <select
          id="analytics-game-filter"
          name="gameId"
          aria-label="Filter by game"
          value={selectedGame}
          onChange={(e) => {
            setGamesPage(1);
            setSelectedGame(e.target.value);
          }}
          className="ess-field-select"
        >
          <option value="">All ESS games ({games.length})</option>
          {games.map((g) => (
            <option key={g.id} value={g.id}>
              {g.displayName}
            </option>
          ))}
        </select>

        <select
          id="analytics-format-filter"
          name="adFormat"
          aria-label="Filter by format"
          value={adFormat}
          onChange={(e) => setAdFormat(e.target.value)}
          className="ess-field-select"
        >
          <option value="">All formats</option>
          <option value="BANNER">Banner</option>
          <option value="INTERSTITIAL">Interstitial</option>
          <option value="REWARDED">Rewarded</option>
          <option value="REWARDED_INTERSTITIAL">Rewarded Interstitial</option>
          <option value="NATIVE">Native</option>
          <option value="APP_OPEN">App Open</option>
        </select>

        <input
          id="analytics-country-filter"
          name="countryCode"
          aria-label="Filter by 2-letter country code"
          type="text"
          maxLength={2}
          placeholder="Country (e.g. IN)"
          value={countryCode}
          onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
          className="ess-field-input mono"
        />
      </div>

      <div className="ess-tabs self-start" role="tablist" aria-label="Analytics sections">
        {ANALYTICS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`ess-tab ${tab === t.id ? 'is-active' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && !overview ? (
        <LoadingCards count={4} />
      ) : overview ? (
        <>
          {/* Freshness & Data Source Status */}
          <div className="ess-card flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs text-[var(--muted)]">
            <span>
              Window: <b>{overview.period.startDate}</b> to <b>{overview.period.endDate}</b> ·
              Timezone: <b>{overview.status.reportingTimeZone}</b> · Last sync:{' '}
              <b>{formatRelativeDate(overview.status.lastSyncedAt)}</b>
            </span>
            <span>{overview.status.partialTodayNote}</span>
          </div>

          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' && (
            <div className="flex flex-col gap-4">
              {/* Time-Window AdMob + Unity Revenue Strip */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {[
                  {
                    label: "Today's Est. Revenue",
                    rows: overview.summaryWindows.today,
                    unity: overview.unityAds?.summaryWindows.today,
                  },
                  {
                    label: 'Yesterday',
                    rows: overview.summaryWindows.yesterday,
                    unity: overview.unityAds?.summaryWindows.yesterday,
                  },
                  {
                    label: 'Last 7 Days',
                    rows: overview.summaryWindows.last7Days,
                    unity: overview.unityAds?.summaryWindows.last7Days,
                  },
                  {
                    label: 'Last 30 Days',
                    rows: overview.summaryWindows.last30Days,
                    unity: overview.unityAds?.summaryWindows.last30Days,
                  },
                  {
                    label: 'Current Month',
                    rows: overview.summaryWindows.thisMonth,
                    unity: overview.unityAds?.summaryWindows.thisMonth,
                  },
                ].map((card) => {
                  const adMobUsd = card.rows.find((r) => r.currencyCode === 'USD');
                  const unityMicros = card.unity?.hasData ? Number(card.unity.revenueUsd ?? '0') : 0;
                  const adMobMicros = adMobUsd ? Number(adMobUsd.estimatedEarnings) : 0;
                  const combinedLabel =
                    adMobUsd || card.unity?.hasData
                      ? `USD ${(adMobMicros + unityMicros).toFixed(2)}`
                      : formatCurrencyTotals(card.rows);

                  return (
                    <div key={card.label} className="ess-card p-5">
                      <span className="text-xs font-medium text-[var(--muted)]">{card.label}</span>
                      <p className="disp mt-2 mb-1 text-xl font-extrabold">{combinedLabel}</p>
                      <span className="block text-[11px] text-[var(--muted)]">
                        AdMob: {formatCurrencyTotals(card.rows)} · Unity:{' '}
                        {card.unity?.hasData && card.unity.revenueUsd
                          ? `USD ${card.unity.revenueUsd}`
                          : overview.unityAds?.connected && overview.unityAds.lastSyncedAt
                            ? 'USD 0.00'
                            : 'Unavailable'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Network-Separated Comparison: AdMob vs Unity Ads vs GA4 & Telemetry */}
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="ess-card p-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="m-0 text-base font-bold">Google AdMob (NETWORK)</h2>
                    <StatusBadge
                      status={overview.status.adMobConnected ? 'CONNECTED' : 'NOT_CONFIGURED'}
                      label={overview.status.adMobWriteAccessStatus ?? 'CONNECTED'}
                    />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Period Revenue</span>
                      <p className="disp mt-1 mb-0 text-lg font-extrabold">
                        {formatCurrencyTotals(overview.filteredTotalsByCurrency)}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">AdMob Impressions</span>
                      <p className="disp mt-1 mb-0 text-lg font-extrabold">
                        {primaryCurrency
                          ? formatInteger(Number(primaryCurrency.impressions))
                          : 'Unavailable'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Match / Show Rate</span>
                      <p className="mt-1 mb-0 font-bold">
                        {primaryCurrency
                          ? `${primaryCurrency.matchRatePct ?? 'N/A'}% / ${primaryCurrency.showRatePct ?? 'N/A'}%`
                          : 'Unavailable'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">eCPM / Clicks</span>
                      <p className="mt-1 mb-0 font-bold">
                        {primaryCurrency
                          ? `${primaryCurrency.currencyCode} ${primaryCurrency.eCpm ?? 'N/A'} · ${formatInteger(Number(primaryCurrency.clicks))}`
                          : 'Unavailable'}
                      </p>
                    </div>
                  </div>
                  <span className="mt-3 block text-[11px] text-[var(--muted)]">
                    Last sync: {formatRelativeDate(overview.status.lastSyncedAt)}
                  </span>
                </div>

                <div className="ess-card p-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="m-0 text-base font-bold">Unity Ads (Monetization v2)</h2>
                    <StatusBadge
                      status={overview.unityAds?.connected ? 'CONNECTED' : 'NOT_CONFIGURED'}
                      label={
                        overview.unityAds?.connected
                          ? `Org ${overview.unityAds.organizationId ?? ''}`
                          : 'Not Connected'
                      }
                    />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Period Revenue (USD)</span>
                      <p className="disp mt-1 mb-0 text-lg font-extrabold">
                        {overview.unityAds?.filteredTotals.hasData &&
                        overview.unityAds.filteredTotals.revenueUsd
                          ? `USD ${overview.unityAds.filteredTotals.revenueUsd}`
                          : overview.unityAds?.connected && overview.unityAds.lastSyncedAt
                            ? 'USD 0.00'
                            : 'Not Connected'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Unity Ad Starts</span>
                      <p className="disp mt-1 mb-0 text-lg font-extrabold">
                        {overview.unityAds?.filteredTotals.hasData
                          ? formatInteger(Number(overview.unityAds.filteredTotals.starts))
                          : overview.unityAds?.connected && overview.unityAds.lastSyncedAt
                            ? '0'
                            : 'Not Connected'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Requests / Fill Rate</span>
                      <p className="mt-1 mb-0 font-bold">
                        {overview.unityAds?.filteredTotals.hasData
                          ? `${formatInteger(Number(overview.unityAds.filteredTotals.adRequests))} req · ${overview.unityAds.filteredTotals.fillRatePct ?? '0.00'}%`
                          : overview.unityAds?.connected && overview.unityAds.lastSyncedAt
                            ? '0 req · No delivery yet'
                            : 'Not Connected'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">eCPM (USD) / Views</span>
                      <p className="mt-1 mb-0 font-bold">
                        {overview.unityAds?.filteredTotals.hasData
                          ? `USD ${overview.unityAds.filteredTotals.eCpmUsd ?? '0.00'} · ${formatInteger(Number(overview.unityAds.filteredTotals.views))}`
                          : overview.unityAds?.connected && overview.unityAds.lastSyncedAt
                            ? 'USD 0.00 · 0 views'
                            : 'Not Connected'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                    <span>
                      Linked apps: {overview.unityAds?.linkedAppsCount ?? 0} · Sync:{' '}
                      {formatRelativeDate(overview.unityAds?.lastSyncedAt)}
                    </span>
                    <Link href="/super-admin/publisher/unity-ads" className="font-bold text-[var(--blue)]">
                      Unity Studio →
                    </Link>
                  </div>
                </div>

                <div className="ess-card p-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="m-0 text-base font-bold">Audience, Downloads &amp; Dedup</h2>
                    <StatusBadge
                      status={overview.status.ga4Connected ? 'CONNECTED' : 'NOT_CONFIGURED'}
                      label={overview.status.ga4Connected ? 'GA4 Connected' : 'GA4 Unlinked'}
                    />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">GA4 Active / New</span>
                      <p className="disp mt-1 mb-0 text-lg font-extrabold">
                        {overview.audience.activeUsers !== null
                          ? `${formatInteger(overview.audience.activeUsers)} / ${formatInteger(overview.audience.newUsers ?? 0)}`
                          : overview.status.ga4Connected
                            ? '0 / 0 (No events)'
                            : 'Not Connected'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Downloads (Telemetry)</span>
                      <p className="disp mt-1 mb-0 text-lg font-extrabold">
                        {overview.telemetry?.downloads !== null &&
                        overview.telemetry?.downloads !== undefined
                          ? formatInteger(overview.telemetry.downloads)
                          : 'Awaiting SDK'}
                      </p>
                    </div>
                    <div className="col-span-2 rounded-2xl bg-[var(--soft)] p-3">
                      <span className="text-[var(--muted)]">Unique Ad Reach &amp; Reconciliation</span>
                      <p className="mt-1 mb-0 font-bold text-[var(--muted)]">
                        Unique Reach: Unavailable ·{' '}
                        {overview.reconciliation?.mediationOverlap.unityInAdMobMediationDetected
                          ? `Unity inside AdMob Mediation: USD ${overview.reconciliation.mediationOverlap.mediationUnityUsd}`
                          : 'Mediation excluded from AdMob Network sum'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                    <span>
                      GA4 Properties: {overview.reconciliation?.coverageStats.ga4LinkedGames ?? 0}/
                      {overview.reconciliation?.coverageStats.totalGames ?? 0} linked · Telemetry:{' '}
                      {overview.telemetry?.hasData ? 'Active' : 'Needs SDK events'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTab('audience')}
                      className="font-bold text-[var(--blue)]"
                    >
                      Manage GA4 Links →
                    </button>
                  </div>
                </div>
              </div>

              {/* Combined Interactive Trend Chart + Daily Currency Breakdown */}
              <div className="ess-card p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="m-0 text-lg font-bold">
                    Consolidated Portfolio Trend ({groupBy}) — AdMob USD &amp; Unity Ads USD
                  </h2>
                  {!overview.status.adMobConnected && (
                    <Link href="/super-admin/publisher/admob" className="text-xs font-bold text-[var(--blue)]">
                      Connect Google AdMob →
                    </Link>
                  )}
                </div>

                <PortfolioRevenueChart
                  series={overview.combinedTimeSeries ?? []}
                  loading={loading}
                  emptyTitle="No synced revenue telemetry for this filter window"
                  emptyDescription="Missing values are never fabricated or substituted as zero. Connect AdMob / Unity Ads and run Sync to populate daily reporting bars."
                />

                {overview.timeSeries.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {overview.timeSeries.map((pt) => {
                      const pct = Math.max(4, Math.round((Number(pt.impressions) / maxSeriesImpressions) * 100));
                      return (
                        <div key={`${pt.date}-${pt.currencyCode}`} className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
                          <div className="flex flex-wrap justify-between gap-2 font-bold">
                            <span className="mono">{pt.date} (AdMob)</span>
                            <span>
                              {pt.currencyCode} {pt.estimatedEarnings} · {formatInteger(Number(pt.impressions))} impr · eCPM {pt.eCpm ?? 'N/A'}
                            </span>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--line)]">
                            <div
                              className="h-full rounded-full bg-[var(--blue)]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: ALL GAMES REVENUE */}
          {tab === 'games' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2.5">
                <input
                  id="analytics-all-games-search"
                  name="analyticsGameSearch"
                  type="search"
                  placeholder="Search games…"
                  aria-label="Search games revenue table"
                  value={gameSearch}
                  onChange={(e) => {
                    setGamesPage(1);
                    setGameSearch(e.target.value);
                  }}
                  className="ess-input min-w-[220px] flex-1"
                />
                <select
                  id="analytics-all-games-sort"
                  name="sortBy"
                  aria-label="Sort games table by metric"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="ess-select"
                >
                  <option value="revenue">Sort by Estimated Revenue</option>
                  <option value="impressions">Sort by Impressions</option>
                  <option value="ecpm">Sort by eCPM</option>
                  <option value="gameName">Sort by Game Name</option>
                </select>
                <select
                  id="analytics-all-games-order"
                  name="sortOrder"
                  aria-label="Sort direction"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
                  className="ess-select"
                >
                  <option value="desc">Descending</option>
                  <option value="asc">Ascending</option>
                </select>
              </div>

              <div className="ess-card overflow-hidden">
                {!gameRows || gameRows.items.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No games matched"
                      description="Register a game in Games or adjust your search filter."
                    />
                  </div>
                ) : (
                  <>
                    <div className="ess-scroll">
                      <table className="ess-table ess-table-compact">
                        <thead>
                          <tr>
                            <th>Game</th>
                            <th>AdMob / Unity Est.</th>
                            <th>Combined USD</th>
                            <th>AdMob Impr / Req</th>
                            <th>Unity Starts / Fill</th>
                            <th>GA4 / DL</th>
                            <th>eCPM / Delta</th>
                            <th className="text-right"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {gameRows.items.map((r, idx) => (
                            <tr key={`${r.gameId}-${r.currencyCode ?? 'none'}-${idx}`}>
                              <td>
                                <div className="flex items-center gap-2.5">
                                  <GameTile
                                    gameKey={r.gameKey}
                                    displayName={r.displayName}
                                    iconUrl={r.iconUrl}
                                  />
                                  <div className="min-w-0">
                                    <b className="block truncate">{r.displayName}</b>
                                    <span className="mono block max-w-[160px] truncate text-[11px] text-[var(--muted)]">
                                      {r.gameKey}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="text-xs">
                                <b className="block text-[var(--ink)]">
                                  AdMob:{' '}
                                  {r.hasData && r.currencyCode
                                    ? `${r.currencyCode} ${r.estimatedEarnings}`
                                    : 'Unavailable'}
                                </b>
                                <span className="block text-[var(--muted)]">
                                  Unity:{' '}
                                  {r.unityAds?.hasData && r.unityAds.revenueUsd
                                    ? `USD ${r.unityAds.revenueUsd}`
                                    : r.unityAds?.linked
                                      ? '0 rows'
                                      : 'Unlinked'}
                                </span>
                              </td>
                              <td className="font-bold text-[var(--blue)]">
                                {r.combinedUsd ? `USD ${r.combinedUsd}` : 'Unavailable'}
                              </td>
                              <td className="text-xs">
                                {r.hasData ? (
                                  <>
                                    <b>{formatInteger(Number(r.impressions))} impr</b>
                                    <span className="block text-[var(--muted)]">
                                      {formatInteger(Number(r.adRequests))} req · {r.matchRatePct ?? 'N/A'}% match
                                    </span>
                                  </>
                                ) : (
                                  'Unavailable'
                                )}
                              </td>
                              <td className="text-xs">
                                {r.unityAds?.hasData ? (
                                  <>
                                    <b>{formatInteger(Number(r.unityAds.starts))} starts</b>
                                    <span className="block text-[var(--muted)]">
                                      {r.unityAds.fillRatePct ?? 'N/A'}% fill · eCPM {r.unityAds.eCpmUsd ?? 'N/A'}
                                    </span>
                                  </>
                                ) : (
                                  'Unavailable'
                                )}
                              </td>
                              <td className="text-xs">
                                <span className="block">
                                  {r.audience?.activeUsers !== null && r.audience?.activeUsers !== undefined
                                    ? `${formatInteger(r.audience.activeUsers)} users`
                                    : 'Users: N/A'}
                                </span>
                                <span className="block text-[var(--muted)]">
                                  {r.downloads !== null && r.downloads !== undefined
                                    ? `${formatInteger(r.downloads)} DL`
                                    : 'DL: N/A'}
                                </span>
                              </td>
                              <td className="text-xs">
                                {r.hasData
                                  ? `${r.currencyCode ?? ''} ${r.eCpm ?? 'N/A'}`
                                  : 'Unavailable'}
                                {r.previousDeltaPct && (
                                  <span className="block text-[var(--muted)]">
                                    {Number(r.previousDeltaPct) >= 0 ? '+' : ''}
                                    {r.previousDeltaPct}%
                                  </span>
                                )}
                              </td>
                              <td className="text-right">
                                <Link
                                  href={`/super-admin/publisher/games/${r.gameId}?tab=analytics`}
                                  className="ess-btn px-3 py-1.5 text-xs"
                                >
                                  Open
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3 text-xs text-[var(--muted)]">
                      <span>
                        Page {gameRows.pagination.page} of {gameRows.pagination.totalPages} (
                        {gameRows.pagination.total} rows)
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={gamesPage <= 1}
                          onClick={() => setGamesPage((p) => p - 1)}
                          className="ess-btn py-1 text-xs"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={gamesPage >= gameRows.pagination.totalPages}
                          onClick={() => setGamesPage((p) => p + 1)}
                          className="ess-btn py-1 text-xs"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 2B: NETWORK COMPARISON & RECONCILIATION */}
          {tab === 'networks' && networkData && (
            <NetworkComparisonPanel
              data={networkData}
              datePreset={datePreset}
              startDate={startDate}
              endDate={endDate}
              selectedGame={selectedGame}
              onReload={loadAnalytics}
              onNotice={(m) => setNotice(m || null)}
              onError={(m) => setActionError(m || null)}
            />
          )}

          {/* TAB 3: REVENUE BREAKDOWNS */}
          {tab === 'revenue' && breakdowns && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">By Country</h2>
                {breakdowns.byCountry.length === 0 ? (
                  <EmptyState
                    title="No country breakdown synced"
                    description="Sync AdMob reporting to inspect country-level earnings and eCPM."
                  />
                ) : (
                  <div className="space-y-2 text-xs">
                    {breakdowns.byCountry.map((r, idx) => (
                      <div key={`${r.countryCode}-${idx}`} className="flex justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                        <b>{r.countryCode}</b>
                        <span>
                          {r.currencyCode} {r.estimatedEarnings} · {formatInteger(Number(r.impressions))} impr · eCPM {r.eCpm ?? 'N/A'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">By Ad Format</h2>
                {breakdowns.byFormat.length === 0 ? (
                  <EmptyState
                    title="No format breakdown synced"
                    description="Sync AdMob reporting to compare Banner, Interstitial, Rewarded, and App Open performance."
                  />
                ) : (
                  <div className="space-y-2 text-xs">
                    {breakdowns.byFormat.map((r, idx) => (
                      <div key={`${r.adFormat}-${idx}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                        <b>{r.adFormat}</b>
                        <span>
                          {r.currencyCode} {r.estimatedEarnings} · {formatInteger(Number(r.impressions))} impr · eCPM {r.eCpm ?? 'N/A'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">By Ad Unit</h2>
                {breakdowns.byAdUnit.length === 0 ? (
                  <EmptyState
                    title="No ad unit breakdown synced"
                    description="Map ad units in AdMob Studio and run Analytics sync to see unit-level earnings."
                  />
                ) : (
                  <div className="space-y-2 text-xs">
                    {breakdowns.byAdUnit.map((r, idx) => (
                      <div key={`${r.adMobAdUnitId ?? 'unit'}-${idx}`} className="flex justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                        <div>
                          <b>{r.displayName}</b>
                          {r.googleAdUnitId && (
                            <span className="mono block text-[11px] text-[var(--muted)]">
                              {r.googleAdUnitId}
                            </span>
                          )}
                        </div>
                        <span className="font-bold">
                          {r.currencyCode} {r.estimatedEarnings}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">By Ad Source (Mediation)</h2>
                {breakdowns.byAdSource.length === 0 ? (
                  <EmptyState
                    title="No mediation source metrics synced"
                    description="Sync mediation reporting when AdMob accounts contain third-party or bidding ad sources."
                  />
                ) : (
                  <div className="space-y-2 text-xs">
                    {breakdowns.byAdSource.map((r, idx) => (
                      <div key={`${r.adSourceId}-${idx}`} className="flex justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                        <b>{r.adSourceName}</b>
                        <span>
                          {r.currencyCode} {r.estimatedEarnings} · {formatInteger(Number(r.impressions))} impr · eCPM {r.eCpm ?? 'N/A'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">Unity Ads by Placement</h2>
                {!breakdowns.unityByPlacement || breakdowns.unityByPlacement.length === 0 ? (
                  <EmptyState
                    title="No Unity Ads placement stats reported"
                    description="Unity Ads placements appear here once live builds generate requests and starts."
                  />
                ) : (
                  <div className="space-y-2 text-xs">
                    {breakdowns.unityByPlacement.map((u, idx) => (
                      <div key={`${u.placementKey}-${idx}`} className="flex justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                        <div>
                          <b className="mono">{u.placementKey}</b>
                          <span className="block text-[11px] text-[var(--muted)]">{u.platform}</span>
                        </div>
                        <span>
                          USD {u.revenueUsd} · {formatInteger(Number(u.starts))} starts · Fill {u.fillRatePct ?? 'N/A'}% · eCPM {u.eCpmUsd ?? 'N/A'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">Unity Ads by Country</h2>
                {!breakdowns.unityByCountry || breakdowns.unityByCountry.length === 0 ? (
                  <EmptyState
                    title="No Unity Ads country breakdown"
                    description="Sync Unity Stats v1 reporting to inspect geographic Unity Ads earnings and starts."
                  />
                ) : (
                  <div className="space-y-2 text-xs">
                    {breakdowns.unityByCountry.map((u, idx) => (
                      <div key={`${u.countryCode}-${idx}`} className="flex justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                        <b>{u.countryCode}</b>
                        <span>
                          USD {u.revenueUsd} · {formatInteger(Number(u.starts))} starts · eCPM {u.eCpmUsd ?? 'N/A'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: AUDIENCE & REACH (GA4) */}
          {tab === 'audience' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ess-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="m-0 text-lg font-bold">Google Analytics 4 (GA4) Connection</h2>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Active Users and New Users are pulled exclusively from connected GA4 properties. Impressions are never represented as unique users.
                    </p>
                  </div>
                  <StatusBadge
                    status={overview.status.ga4Connected ? 'CONNECTED' : 'NOT_CONFIGURED'}
                    label={overview.status.ga4Connected ? 'Connected' : 'Not Connected'}
                  />
                </div>

                <div className="mt-4 space-y-2.5">
                  {overview.connections
                    .filter((c) => c.provider === 'GA4')
                    .map((c) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--soft)] p-3 text-xs">
                        <div>
                          <b>{c.googleAccountEmail}</b>
                          <span className="block text-[var(--muted)]">
                            Status: {c.status} · Verified {formatRelativeDate(c.lastVerifiedAt)}
                          </span>
                        </div>
                        {canConnect && (
                          <button
                            type="button"
                            onClick={() => void handleDisconnect(c.id)}
                            className="ess-btn py-1 text-xs text-[var(--coral)]"
                          >
                            <Unlink className="h-3.5 w-3.5" />
                            Disconnect
                          </button>
                        )}
                      </div>
                    ))}
                </div>

                {canConnect && (
                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={() => void handleConnectGa4()}
                      className="ess-btn pri"
                    >
                      <ExternalLink className="h-4 w-4" />
                      Connect Google Analytics 4
                    </button>
                  </div>
                )}

                {canManageGames && games.length > 0 && (
                  <form onSubmit={(e) => void handleSaveGa4Property(e)} className="mt-5 border-t border-[var(--line)] pt-4">
                    <h3 className="m-0 mb-3 text-sm font-bold">Assign GA4 Property ID to Game</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="ga4-game-select" className="mb-1 block text-xs font-bold">
                          Target Game
                        </label>
                        <select
                          id="ga4-game-select"
                          name="ga4GameId"
                          value={ga4TargetGameId}
                          onChange={(e) => setGa4TargetGameId(e.target.value)}
                          className="ess-field-select"
                        >
                          {games.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.displayName}
                              {g.publisherProfile?.ga4PropertyId
                                ? ` (${g.publisherProfile.ga4PropertyId})`
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="ga4-property-id" className="mb-1 block text-xs font-bold">
                          GA4 Numeric Property ID
                        </label>
                        <input
                          id="ga4-property-id"
                          name="ga4PropertyId"
                          type="text"
                          required
                          placeholder="e.g., 123456789"
                          value={ga4PropertyId}
                          onChange={(e) => setGa4PropertyId(e.target.value)}
                          className="ess-field-input mono"
                        />
                      </div>
                    </div>
                    <div className="mt-3 flex justify-end">
                      <button type="submit" disabled={savingGa4} className="ess-btn pri">
                        {savingGa4 ? 'Saving…' : 'Save GA4 Property'}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 text-lg font-bold">Audience & Unique Reach Honesty</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Active Users (GA4)</span>
                    <p className="disp mt-1.5 text-2xl font-extrabold">
                      {overview.audience.activeUsers !== null
                        ? formatInteger(overview.audience.activeUsers)
                        : 'Unavailable'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">New Users (GA4)</span>
                    <p className="disp mt-1.5 text-2xl font-extrabold">
                      {overview.audience.newUsers !== null
                        ? formatInteger(overview.audience.newUsers)
                        : 'Unavailable'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Unique Ad Reach</span>
                    <p className="disp mt-1.5 text-2xl font-extrabold text-[var(--muted)]">
                      Unavailable
                    </p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-[var(--muted)]">{overview.audience.uniqueAdReachNote}</p>

                <div className="mt-4">
                  <h3 className="m-0 mb-2 text-sm font-bold">Audience by Country</h3>
                  {!breakdowns || breakdowns.audienceByCountry.length === 0 ? (
                    <p className="text-xs text-[var(--muted)]">
                      No GA4 audience rows synced for the current filter window.
                    </p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {breakdowns.audienceByCountry.map((a, idx) => (
                        <div key={`${a.countryCode}-${idx}`} className="flex justify-between rounded-xl bg-[var(--soft)] px-3 py-2">
                          <b>{a.countryCode}</b>
                          <span>
                            {formatInteger(a.activeUsers)} active · {formatInteger(a.newUsers)} new
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: TRAFFIC & DOWNLOADS */}
          {tab === 'traffic' && (
            <div className="flex flex-col gap-4">
              {!trafficData ? (
                <EmptyState
                  title="Traffic telemetry unavailable"
                  description="Verify you have analytics read access or wait for game servers to report daily downloads and match counts."
                />
              ) : (
                <>
                  <div className="ess-card ess-strip">
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Reported Downloads (30d)</div>
                      <div className="disp mt-1.5 text-3xl font-extrabold">
                        {formatInteger(trafficData.totals.downloads)}
                      </div>
                    </div>
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Matches Played (30d)</div>
                      <div className="disp mt-1.5 text-3xl font-extrabold">
                        {formatInteger(trafficData.totals.matchesPlayed)}
                      </div>
                    </div>
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Ads Watched (30d)</div>
                      <div className="disp mt-1.5 text-3xl font-extrabold">
                        {formatInteger(trafficData.totals.adsWatched)}
                      </div>
                    </div>
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Peak Active Players</div>
                      <div className="disp mt-1.5 text-3xl font-extrabold">
                        {formatInteger(trafficData.totals.peakActivePlayers)}
                      </div>
                    </div>
                  </div>

                  <div className="ess-card p-6">
                    <h2 className="m-0 mb-3 text-lg font-bold">Player Sign-In Provider Breakdown</h2>
                    {Object.keys(trafficData.totals.socialLogins).length === 0 ? (
                      <p className="text-xs text-[var(--muted)]">
                        No social login counts reported yet by connected Unity games.
                      </p>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                        {Object.entries(trafficData.totals.socialLogins).map(([prov, count]) => (
                          <div key={prov} className="rounded-2xl bg-[var(--soft)] p-3 text-center">
                            <span className="text-xs font-bold text-[var(--muted)]">{prov}</span>
                            <p className="disp mt-1 mb-0 text-2xl font-extrabold">
                              {formatInteger(count)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="ess-card overflow-hidden">
                    <div className="px-6 pt-5 pb-2">
                      <h2 className="m-0 text-lg font-bold">Traffic &amp; Engagement by Game</h2>
                    </div>
                    {trafficData.byGame.length === 0 ? (
                      <div className="p-5">
                        <EmptyState
                          title="No daily game telemetry recorded yet"
                          description="Connect your Unity game or game server using SendTelemetryAsync() to track downloads, matches played, ads watched, and social login shares."
                        />
                      </div>
                    ) : (
                      <div className="ess-scroll">
                        <table className="ess-table">
                          <thead>
                            <tr>
                              <th>Game</th>
                              <th>Downloads</th>
                              <th>Matches Played</th>
                              <th>Ads Watched</th>
                              <th>Peak Active Players</th>
                            </tr>
                          </thead>
                          <tbody>
                            {trafficData.byGame.map((row) => (
                              <tr key={row.gameId}>
                                <td>
                                  <b className="block">{row.displayName}</b>
                                  <span className="mono text-xs text-[var(--muted)]">{row.gameKey}</span>
                                </td>
                                <td>{formatInteger(row.downloads)}</td>
                                <td>{formatInteger(row.matchesPlayed)}</td>
                                <td>{formatInteger(row.adsWatched)}</td>
                                <td>{formatInteger(row.peakActivePlayers)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 6: RECURRING MRR & VIP */}
          {tab === 'mrr' && (
            <div className="flex flex-col gap-4">
              {!mrrData ? (
                <EmptyState
                  title="Recurring revenue data unavailable"
                  description="No subscription plans have reported recurring revenue yet."
                />
              ) : (
                <>
                  <div className="ess-card ess-strip">
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Active VIP Subscribers</div>
                      <div className="disp mt-1.5 text-3xl font-extrabold">
                        {formatInteger(mrrData.totalVipSubscribers)}
                      </div>
                    </div>
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Monthly Recurring Revenue (MRR)</div>
                      <div className="disp mt-1.5 text-2xl font-extrabold">
                        {mrrData.totalsByCurrency.length === 0
                          ? 'No active plans'
                          : mrrData.totalsByCurrency
                              .map(
                                (c) =>
                                  `${c.currencyCode} ${(Number(c.monthlyMrrMinorUnits) / 100).toFixed(2)}`,
                              )
                              .join(' · ')}
                      </div>
                    </div>
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">Annualized Run Rate (ARR)</div>
                      <div className="disp mt-1.5 text-2xl font-extrabold">
                        {mrrData.totalsByCurrency.length === 0
                          ? 'No active plans'
                          : mrrData.totalsByCurrency
                              .map(
                                (c) =>
                                  `${c.currencyCode} ${(Number(c.annualizedArrMinorUnits) / 100).toFixed(2)}`,
                              )
                              .join(' · ')}
                      </div>
                    </div>
                    <div className="ess-kpi">
                      <div className="text-xs text-[var(--muted)]">AdMob Integration Status</div>
                      <div className="disp mt-2 text-lg font-extrabold">
                        {overview.status.adMobConnected ? 'Connected' : 'Not Connected'}
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        {overview.status.lastSyncedAt
                          ? `Last synced ${formatRelativeDate(overview.status.lastSyncedAt)}`
                          : 'Awaiting first report sync'}
                      </div>
                    </div>
                  </div>

                  <div className="ess-card overflow-hidden">
                    <div className="px-6 pt-5 pb-2">
                      <h2 className="m-0 text-lg font-bold">VIP Subscription Plans</h2>
                    </div>
                    {mrrData.plans.length === 0 ? (
                      <div className="p-5">
                        <EmptyState
                          title="No subscription plans reported yet"
                          description="As games sync VIP passes or Google Play subscriptions, plan subscriber counts and monthly/annualized MRR appear here per currency."
                        />
                      </div>
                    ) : (
                      <div className="ess-scroll">
                        <table className="ess-table">
                          <thead>
                            <tr>
                              <th>Game</th>
                              <th>Plan Name</th>
                              <th>Subscribers</th>
                              <th>Monthly MRR</th>
                              <th>Annualized ARR</th>
                              <th>Updated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {mrrData.plans.map((pl) => (
                              <tr key={pl.id}>
                                <td className="font-bold">{pl.gameName}</td>
                                <td>
                                  <b className="block">{pl.planName}</b>
                                  <span className="mono text-xs text-[var(--muted)]">{pl.planKey}</span>
                                </td>
                                <td>{formatInteger(pl.activeSubscribers)}</td>
                                <td className="font-bold">
                                  {pl.currencyCode} {(Number(pl.mrrMinorUnits) / 100).toFixed(2)}
                                </td>
                                <td>
                                  {pl.currencyCode} {(Number(pl.annualizedArrMinorUnits) / 100).toFixed(2)}
                                </td>
                                <td className="text-xs text-[var(--muted)]">
                                  {formatRelativeDate(pl.updatedAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'cohorts' && (
            <CohortIntelligencePanel
              datePreset={datePreset}
              startDate={startDate}
              endDate={endDate}
              gameId={selectedGame}
            />
          )}

          {tab === 'scheduled' && <ScheduledReportsPanel games={games} />}
        </>
      ) : null}
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<LoadingCards count={4} />}>
      <AnalyticsContent />
    </Suspense>
  );
}
