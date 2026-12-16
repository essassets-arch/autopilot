'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, BarChart3, Clock, Layers, ShieldAlert } from 'lucide-react';
import type { AnalyticsDatePreset } from '@ess/shared';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';
import type { ConsolidatedOverviewResponseDto } from '@/lib/publisher-types';
import {
  PortfolioRevenueChart,
  type CombinedSeriesPoint,
} from '@/components/analytics/PortfolioRevenueChart';
import { StatusBadge } from '@/components/shell/StatusBadge';

const DASHBOARD_DATE_PRESETS: Array<{ value: AnalyticsDatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'custom', label: 'Custom range' },
];

interface AnalyticsTrendResponse {
  period: { startDate: string; endDate: string; datePreset: string };
  status: {
    adMobConnected: boolean;
    unityAdsConnected?: boolean;
    ga4Connected: boolean;
    lastSyncedAt: string | null;
    unityLastSyncedAt?: string | null;
    reportingTimeZone: string;
  };
  filteredTotalsByCurrency: Array<{
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    adRequests: string;
    matchedRequests: string;
    matchRatePct: string | null;
    showRatePct: string | null;
    eCpm: string | null;
  }>;
  unityAds?: {
    connected: boolean;
    filteredTotals: {
      revenueUsd: string | null;
      adRequests: string;
      availableCount: string;
      starts: string;
      views: string;
      fillRatePct: string | null;
      eCpmUsd: string | null;
      hasData: boolean;
    };
  };
  audience: {
    activeUsers: number | null;
    newUsers: number | null;
  };
  telemetry?: {
    hasData: boolean;
    downloads: number | null;
  };
  reconciliation?: {
    periodCombinedUsd: {
      hasAnyUsd: boolean;
      combinedEstimatedUsd: string | null;
      adMobUsd: string | null;
      unityAdsUsd: string | null;
      nonUsdCurrencies: Array<{ currencyCode: string; estimatedEarnings: string }>;
    };
  };
  combinedTimeSeries?: CombinedSeriesPoint[];
}

export function BusinessDashboardPanels({
  overview,
}: {
  overview: ConsolidatedOverviewResponseDto;
}) {
  const [datePreset, setDatePreset] = useState<AnalyticsDatePreset>('last_7_days');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [trendData, setTrendData] = useState<AnalyticsTrendResponse | null>(null);
  const [trendLoading, setTrendLoading] = useState(true);
  const [trendError, setTrendError] = useState<string | null>(null);

  const loadTrend = useCallback(async () => {
    if (datePreset === 'custom' && (!customStart || !customEnd)) {
      return;
    }
    setTrendLoading(true);
    setTrendError(null);
    try {
      const qs = new URLSearchParams({ datePreset, groupBy: 'daily', compare: 'none' });
      if (datePreset === 'custom' && customStart && customEnd) {
        qs.set('startDate', customStart);
        qs.set('endDate', customEnd);
      }
      const res = await apiRequest<AnalyticsTrendResponse>(
        `/api/v1/publisher/analytics/overview?${qs.toString()}`,
      );
      setTrendData(res);
    } catch (err) {
      setTrendError(err instanceof Error ? err.message : 'Unable to load revenue trend');
    } finally {
      setTrendLoading(false);
    }
  }, [customEnd, customStart, datePreset]);

  useEffect(() => {
    void loadTrend();
  }, [loadTrend]);

  const bo = overview.businessOverview;
  const cov = overview.integrationCoverage;

  const adMobTodayPrimary = bo?.adMob.todayByCurrency[0] ?? null;
  const adMobPeriodPrimary = trendData?.filteredTotalsByCurrency[0] ?? null;
  const unityPeriod = trendData?.unityAds?.filteredTotals;

  const activeUsersPeriod = trendData?.audience.activeUsers ?? null;
  const newUsersPeriod = trendData?.audience.newUsers ?? null;
  const downloadsPeriod = trendData?.telemetry?.downloads ?? null;

  const periodCombinedUsd = trendData?.reconciliation?.periodCombinedUsd;

  return (
    <div className="flex flex-col gap-4">
      {/* Portfolio Business Overview & Revenue Consolidation */}
      <div className="ess-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 text-[19px] font-bold text-[var(--ink)]">
                Business overview &amp; network consolidation
              </h2>
              <StatusBadge status="ACTIVE" label="Estimated" />
              {bo?.adMob.writeAccessStatus === 'LIMITED_403' && (
                <StatusBadge status="LIMITED_403" label="AdMob writes LIMITED_403" />
              )}
            </div>
            <p className="mt-1 mb-0 text-xs text-[var(--muted)]">
              AdMob Network + Unity Ads reporting kept network-distinct (Unity starts are never merged
              with AdMob impressions; AdMob Mediation rows are excluded from totals to prevent double-counting).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dash-trend-preset" className="text-xs font-bold text-[var(--muted)]">
              Window:
            </label>
            <select
              id="dash-trend-preset"
              name="dashboardDatePreset"
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as AnalyticsDatePreset)}
              className="ess-field-select w-auto py-1.5 text-xs font-bold"
            >
              {DASHBOARD_DATE_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            {datePreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Custom trend start date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="ess-field-input w-auto py-1 text-xs"
                />
                <input
                  type="date"
                  aria-label="Custom trend end date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="ess-field-input w-auto py-1 text-xs"
                />
              </div>
            )}
            <Link href="/super-admin/publisher/analytics" className="ess-btn py-1.5 text-xs">
              Open full analytics →
            </Link>
          </div>
        </div>

        {/* Period Metric Strip: Explicit Provider + Currency + Sync Timestamp per Card */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl bg-[var(--soft)] p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--muted)]">Combined Est. USD (Period)</span>
              <span className="ess-pill ess-pill-blue">AdMob + Unity</span>
            </div>
            <p className="disp mt-2 mb-1 text-2xl font-extrabold text-[var(--ink)]">
              {periodCombinedUsd?.combinedEstimatedUsd
                ? `USD ${periodCombinedUsd.combinedEstimatedUsd}`
                : 'Unavailable'}
            </p>
            <span className="block text-[11px] text-[var(--muted)]">
              Today USD: {bo?.reconciledRevenue.todayCombinedUsd ? `USD ${bo.reconciledRevenue.todayCombinedUsd}` : 'Unavailable'} · Window:{' '}
              {trendData ? `${trendData.period.startDate} to ${trendData.period.endDate}` : (bo?.reportDateUtc ?? 'UTC')}
            </span>
          </div>

          <div className="rounded-2xl bg-[var(--soft)] p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--muted)]">AdMob Est. Revenue</span>
              <span className="ess-pill">NETWORK ONLY</span>
            </div>
            <p className="disp mt-2 mb-1 text-2xl font-extrabold text-[var(--ink)]">
              {adMobPeriodPrimary
                ? `${adMobPeriodPrimary.currencyCode} ${adMobPeriodPrimary.estimatedEarnings}`
                : 'Unavailable'}
            </p>
            <span className="block text-[11px] text-[var(--muted)]">
              eCPM: {adMobPeriodPrimary?.eCpm ?? 'N/A'} · Match: {adMobPeriodPrimary?.matchRatePct ?? 'N/A'}% · Sync:{' '}
              {formatRelativeDate(bo?.adMob.lastSyncedAt ?? overview.summary.lastSyncAt)}
            </span>
          </div>

          <div className="rounded-2xl bg-[var(--soft)] p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--muted)]">Unity Ads Revenue</span>
              <span className="ess-pill">USD · STATS v1</span>
            </div>
            <p className="disp mt-2 mb-1 text-2xl font-extrabold text-[var(--ink)]">
              {unityPeriod?.hasData && unityPeriod.revenueUsd
                ? `USD ${unityPeriod.revenueUsd}`
                : 'Unavailable'}
            </p>
            <span className="block text-[11px] text-[var(--muted)]">
              {unityPeriod?.hasData
                ? `${formatInteger(Number(unityPeriod.starts))} starts · Fill ${unityPeriod.fillRatePct ?? 'N/A'}% · eCPM ${unityPeriod.eCpmUsd ?? 'N/A'}`
                : `0 stat rows · ${cov?.unityAdsLinkedGames ?? 0}/${cov?.totalGames ?? 0} linked · Sync: ${formatRelativeDate(bo?.unityAds.lastSyncedAt)}`}
            </span>
          </div>

          <div className="rounded-2xl bg-[var(--soft)] p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--muted)]">Impressions vs Starts</span>
              <span className="ess-pill">DISTINCT UNITS</span>
            </div>
            <p className="disp mt-2 mb-1 text-xl font-extrabold text-[var(--ink)]">
              {adMobPeriodPrimary
                ? `${formatInteger(Number(adMobPeriodPrimary.impressions))} impr`
                : 'Unavailable'}
            </p>
            <span className="block text-[11px] text-[var(--muted)]">
              AdMob Req: {adMobPeriodPrimary ? formatInteger(Number(adMobPeriodPrimary.adRequests)) : 'N/A'} · Unity Starts:{' '}
              {unityPeriod?.hasData ? formatInteger(Number(unityPeriod.starts)) : 'Unavailable'}
            </span>
          </div>
        </div>

        {/* Audience, Downloads & Today Delivery Sub-strip */}
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[var(--line)] px-4 py-3 text-xs">
            <span className="text-[var(--muted)]">GA4 Active / New Users</span>
            <p className="disp mt-1 mb-0.5 text-lg font-extrabold text-[var(--ink)]">
              {activeUsersPeriod !== null
                ? `${formatInteger(activeUsersPeriod)} / ${formatInteger(newUsersPeriod ?? 0)}`
                : 'Unavailable'}
            </p>
            <span className="text-[11px] text-[var(--muted)]">
              {cov?.ga4LinkedGames ?? 0}/{cov?.totalGames ?? 0} linked · Sync: {formatRelativeDate(bo?.ga4.lastSyncedAt)}
            </span>
          </div>

          <div className="rounded-2xl border border-[var(--line)] px-4 py-3 text-xs">
            <span className="text-[var(--muted)]">Downloads (Game Telemetry)</span>
            <p className="disp mt-1 mb-0.5 text-lg font-extrabold text-[var(--ink)]">
              {downloadsPeriod !== null ? formatInteger(downloadsPeriod) : 'Unavailable'}
            </p>
            <span className="text-[11px] text-[var(--muted)]">
              {cov?.playLinkedGames ?? 0}/{cov?.totalGames ?? 0} Play packages linked
            </span>
          </div>

          <div className="rounded-2xl border border-[var(--line)] px-4 py-3 text-xs">
            <span className="text-[var(--muted)]">AdMob Today Show &amp; Fill</span>
            <p className="disp mt-1 mb-0.5 text-lg font-extrabold text-[var(--ink)]">
              {adMobTodayPrimary
                ? `${adMobTodayPrimary.showRatePct ?? 'N/A'}% show · ${adMobTodayPrimary.matchRatePct ?? 'N/A'}% match`
                : 'No rows today'}
            </p>
            <span className="text-[11px] text-[var(--muted)]">
              UTC date: {bo?.reportDateUtc ?? 'Today'}
            </span>
          </div>

          <div className="rounded-2xl border border-[var(--line)] px-4 py-3 text-xs">
            <span className="text-[var(--muted)]">Mediation Deduplication Guard</span>
            <p className="mt-1 mb-0.5 font-bold text-[var(--ink)]">
              {bo?.reconciledRevenue.unityInAdMobMediationDetected
                ? `Unity inside Mediation: USD ${bo.reconciledRevenue.mediationUnityUsd}`
                : 'AdMob NETWORK total isolated'}
            </p>
            <span className="text-[11px] text-[var(--muted)]">
              Zero double-counting with MEDIATION rows
            </span>
          </div>
        </div>

        {/* Interactive Portfolio Revenue Trend Chart */}
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5 font-bold text-[var(--ink)]">
              <BarChart3 className="h-4 w-4 text-[var(--blue)]" />
              Portfolio Revenue Trend ({trendData?.period.startDate ?? '...'} to{' '}
              {trendData?.period.endDate ?? '...'})
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              TZ: {trendData?.status.reportingTimeZone ?? 'UTC'}
            </span>
          </div>

          {trendError ? (
            <div className="rounded-2xl bg-[var(--coral-s)] px-4 py-3 text-xs font-bold text-[var(--coral)]">
              {trendError}
            </div>
          ) : (
            <PortfolioRevenueChart
              series={trendData?.combinedTimeSeries ?? []}
              loading={trendLoading}
            />
          )}
        </div>
      </div>

      {/* Portfolio Integration Coverage & Freshness Transparency */}
      {cov && (
        <div className="ess-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[var(--blue)]" />
              <h3 className="m-0 text-sm font-bold text-[var(--ink)]">
                Portfolio Integration Coverage &amp; API Capabilities ({cov.totalGames} Active Games)
              </h3>
            </div>
            <Link
              href="/super-admin/publisher/games"
              className="text-xs font-bold text-[var(--blue)] hover:underline"
            >
              Fix missing game integrations →
            </Link>
          </div>

          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
              <span className="text-[var(--muted)]">Google Play Links</span>
              <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--ink)]">
                {cov.playLinkedGames} / {cov.totalGames}
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
              <span className="text-[var(--muted)]">AdMob Mapped (With Metrics)</span>
              <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--ink)]">
                {cov.adMobMappedGames} / {cov.totalGames}{' '}
                <span className="text-xs font-normal text-[var(--muted)]">
                  ({cov.adMobGamesWithMetrics} w/ rows)
                </span>
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
              <span className="text-[var(--muted)]">Unity Ads Linked (Stats Rows)</span>
              <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--ink)]">
                {cov.unityAdsLinkedGames} / {cov.totalGames}{' '}
                <span className="text-xs font-normal text-[var(--muted)]">
                  ({cov.unityAdsGamesWithMetrics} w/ rows)
                </span>
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
              <span className="text-[var(--muted)]">GA4 Linked (With Audience)</span>
              <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--ink)]">
                {cov.ga4LinkedGames} / {cov.totalGames}{' '}
                <span className="text-xs font-normal text-[var(--muted)]">
                  ({cov.ga4GamesWithMetrics} w/ rows)
                </span>
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--soft)] p-3 text-xs">
              <span className="text-[var(--muted)]">Published Configs &amp; Heartbeats</span>
              <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--ink)]">
                {cov.publishedConfigsCount} / {cov.totalGames}{' '}
                <span className="text-xs font-normal text-[var(--muted)]">
                  ({cov.heartbeatsCount} HB)
                </span>
              </p>
            </div>
          </div>

          {cov.coverageWarnings.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {cov.coverageWarnings.map((w, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-2 rounded-xl bg-[var(--sun-s)] px-3.5 py-2 text-xs font-medium text-[#7b4900] dark:text-[var(--sun)]"
                >
                  {w.includes('LIMITED_403') ? (
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
