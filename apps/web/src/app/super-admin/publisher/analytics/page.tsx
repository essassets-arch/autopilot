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
  { id: 'revenue', label: 'Revenue' },
  { id: 'audience', label: 'Audience & Reach' },
] as const;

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
    ga4Connected: boolean;
    hasAdMobData: boolean;
    hasGa4Data: boolean;
    isEstimated: boolean;
    lastSyncedAt: string | null;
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
}

interface GameAnalyticsRow {
  gameId: string;
  gameKey: string;
  displayName: string;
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

  const [tab, setTab] = useState<AnalyticsTab>('overview');
  const [games, setGames] = useState<GameSummaryDto[]>([]);

  // Server-side filters
  const [datePreset, setDatePreset] = useState<AnalyticsDatePreset>('last_7_days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [compare, setCompare] = useState<AnalyticsCompareMode>('none');
  const [groupBy, setGroupBy] = useState<AnalyticsGroupBy>('daily');
  const [selectedGame, setSelectedGame] = useState('');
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

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // GA4 property link form
  const [ga4TargetGameId, setGa4TargetGameId] = useState('');
  const [ga4PropertyId, setGa4PropertyId] = useState('');
  const [savingGa4, setSavingGa4] = useState(false);

  const oauthParam = searchParams.get('oauth');
  const oauthReason = searchParams.get('reason');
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

      const [gmList, ovRes, gmMetricsRes, bdRes] = await Promise.all([
        apiRequest<PaginatedResponse<GameSummaryDto>>('/api/v1/publisher/games?page=1&pageSize=100'),
        apiRequest<AnalyticsOverviewResponse>(`/api/v1/publisher/analytics/overview?${baseQs.toString()}`),
        apiRequest<PaginatedResponse<GameAnalyticsRow>>(
          `/api/v1/publisher/analytics/games?${gamesQs.toString()}`,
        ),
        apiRequest<BreakdownsResponse>(`/api/v1/publisher/analytics/breakdowns?${baseQs.toString()}`),
      ]);

      setGames(gmList.items);
      if (gmList.items.length > 0) {
        setGa4TargetGameId((prev) => prev || gmList.items[0].id);
      }
      setOverview(ovRes);
      setGameRows(gmMetricsRes);
      setBreakdowns(bdRes);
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
      const res = await apiRequest<{ totalAdMobRows: number; ga4RowsSynced: number }>(
        '/api/v1/publisher/analytics/sync',
        {
          method: 'POST',
          body: JSON.stringify({
            datePreset: datePreset === 'custom' ? 'custom' : datePreset,
            ...(datePreset === 'custom' ? { startDate, endDate } : {}),
            ...(selectedGame ? { gameId: selectedGame } : {}),
            includeGa4: true,
          }),
        },
      );
      await loadAnalytics();
      setNotice(
        `Synchronization complete: ${res.totalAdMobRows} AdMob metric rows and ${res.ga4RowsSynced} GA4 audience rows synced.`,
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
              {/* Time-Window AdMob Revenue Strip */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {[
                  { label: "Today's Est. Revenue", rows: overview.summaryWindows.today },
                  { label: 'Yesterday', rows: overview.summaryWindows.yesterday },
                  { label: 'Last 7 Days', rows: overview.summaryWindows.last7Days },
                  { label: 'Last 30 Days', rows: overview.summaryWindows.last30Days },
                  { label: 'Current Month', rows: overview.summaryWindows.thisMonth },
                ].map((card) => (
                  <div key={card.label} className="ess-card p-5">
                    <span className="text-xs font-medium text-[var(--muted)]">{card.label}</span>
                    <p className="disp mt-2 mb-0 text-xl font-extrabold">
                      {formatCurrencyTotals(card.rows)}
                    </p>
                  </div>
                ))}
              </div>

              {/* Filtered Performance KPI Grid */}
              <div className="ess-card p-6">
                <h2 className="m-0 mb-4 text-lg font-bold">Filtered Monetization & Audience KPIs</h2>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Impressions</span>
                    <p className="disp mt-1.5 text-2xl font-extrabold">
                      {primaryCurrency ? formatInteger(Number(primaryCurrency.impressions)) : 'Unavailable'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Requests / Matched</span>
                    <p className="disp mt-1.5 text-xl font-extrabold">
                      {primaryCurrency
                        ? `${formatInteger(Number(primaryCurrency.adRequests))} / ${formatInteger(Number(primaryCurrency.matchedRequests))}`
                        : 'Unavailable'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Match Rate / Show Rate</span>
                    <p className="disp mt-1.5 text-xl font-extrabold">
                      {primaryCurrency
                        ? `${primaryCurrency.matchRatePct ?? 'N/A'}% / ${primaryCurrency.showRatePct ?? 'N/A'}%`
                        : 'Unavailable'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">eCPM & Clicks</span>
                    <p className="disp mt-1.5 text-xl font-extrabold">
                      {primaryCurrency
                        ? `${primaryCurrency.currencyCode} ${primaryCurrency.eCpm ?? 'N/A'} · ${formatInteger(Number(primaryCurrency.clicks))} clicks`
                        : 'Unavailable'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Active Users (GA4) / Reach</span>
                    <p className="disp mt-1.5 text-lg font-extrabold">
                      {overview.audience.activeUsers !== null
                        ? `${formatInteger(overview.audience.activeUsers)} active`
                        : 'Unavailable'}
                    </p>
                    <span className="block text-[11px] text-[var(--muted)]">
                      Unique reach: Not available
                    </span>
                  </div>
                </div>
              </div>

              {/* Trend Bar Series */}
              <div className="ess-card p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="m-0 text-lg font-bold">Revenue & Impressions Trend ({groupBy})</h2>
                  {!overview.status.adMobConnected && (
                    <Link href="/super-admin/publisher/admob" className="text-xs font-bold text-[var(--blue)]">
                      Connect Google AdMob →
                    </Link>
                  )}
                </div>

                {overview.timeSeries.length === 0 ? (
                  <EmptyState
                    title="No synced revenue telemetry for this filter window"
                    description="Missing values are never fabricated or substituted as zero. Connect AdMob and click Sync Analytics Now to ingest real Network and Mediation metrics."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {overview.timeSeries.map((pt) => {
                      const pct = Math.max(4, Math.round((Number(pt.impressions) / maxSeriesImpressions) * 100));
                      return (
                        <div key={`${pt.date}-${pt.currencyCode}`} className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
                          <div className="flex flex-wrap justify-between gap-2 font-bold">
                            <span className="mono">{pt.date}</span>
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
                      <table className="ess-table">
                        <thead>
                          <tr>
                            <th>Game</th>
                            <th>Est. Revenue</th>
                            <th>Impressions</th>
                            <th>Requests / Match</th>
                            <th>eCPM / CTR</th>
                            <th>Share / Delta</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {gameRows.items.map((r, idx) => (
                            <tr key={`${r.gameId}-${r.currencyCode ?? 'none'}-${idx}`}>
                              <td>
                                <div className="flex items-center gap-3">
                                  <GameTile gameKey={r.gameKey} displayName={r.displayName} />
                                  <div>
                                    <b>{r.displayName}</b>
                                    <span className="mono block text-xs text-[var(--muted)]">
                                      {r.gameKey}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="font-bold">
                                {r.hasData && r.currencyCode
                                  ? `${r.currencyCode} ${r.estimatedEarnings}`
                                  : 'Unavailable'}
                              </td>
                              <td>{r.hasData ? formatInteger(Number(r.impressions)) : 'Unavailable'}</td>
                              <td className="text-xs">
                                {r.hasData
                                  ? `${formatInteger(Number(r.adRequests))} req · ${r.matchRatePct ?? 'N/A'}% match`
                                  : 'Unavailable'}
                              </td>
                              <td className="text-xs">
                                {r.hasData
                                  ? `${r.currencyCode ?? ''} ${r.eCpm ?? 'N/A'} · ${r.ctrPct ?? 'N/A'}% CTR`
                                  : 'Unavailable'}
                              </td>
                              <td className="text-xs">
                                {r.revenueSharePct ? `${r.revenueSharePct}% share` : '—'}
                                {r.previousDeltaPct && (
                                  <span className="block text-[var(--muted)]">
                                    Delta: {Number(r.previousDeltaPct) >= 0 ? '+' : ''}
                                    {r.previousDeltaPct}%
                                  </span>
                                )}
                              </td>
                              <td className="text-right">
                                <Link
                                  href={`/super-admin/publisher/games/${r.gameId}?tab=analytics`}
                                  className="ess-btn py-1.5 text-xs"
                                >
                                  Open game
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
                      <div key={`${r.adFormat}-${idx}`} className="flex justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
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
                    <p className="disp mt-1.5 text-lg font-extrabold text-[var(--muted)]">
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
