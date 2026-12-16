'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, ShieldAlert, TrendingUp, Users } from 'lucide-react';
import type { AnalyticsDatePreset } from '@ess/shared';
import { apiRequest } from '@/lib/api-client';
import { formatInteger } from '@/lib/formatters';
import { EmptyState, ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { GameTile } from '@/components/shell/GameTile';
import { StatusBadge } from '@/components/shell/StatusBadge';

export interface CohortAnalyticsPayload {
  window: {
    datePreset: string;
    startDate: string;
    endDate: string;
  };
  coverage: {
    totalGames: number;
    ga4ConnectedGames: number;
    gamesWithAudienceData: number;
    daysWithAudienceData: number;
  };
  summary: {
    latestDau: number | null;
    latestDauDate: string | null;
    avgDau: number | null;
    activeUserDays: number;
    newUsersTotal: number | null;
    newUserSharePct: string | null;
    windowRevenueUsd: string;
    matchedDaysRevenueUsd: string | null;
    arpdauUsd: string | null;
    adEngagementsPerDau: string | null;
    totalDownloads: number | null;
  };
  wauMau: {
    available: boolean;
    wau: number | null;
    mau: number | null;
    stickinessPct: string | null;
    reason: string;
  };
  retention: {
    available: boolean;
    d1Pct: string | null;
    d7Pct: string | null;
    d30Pct: string | null;
    reason: string;
  };
  perGame: Array<{
    gameId: string;
    gameKey: string;
    displayName: string;
    iconUrl?: string | null;
    platform: string;
    ga4Connected: boolean;
    ga4PropertyId: string | null;
    audienceSource: 'GA4' | 'SDK_TELEMETRY' | 'UNAVAILABLE';
    activeDaysCount: number;
    activeUserDays: number;
    avgDau: number | null;
    latestDau: number | null;
    latestDauDate: string | null;
    peakDau: number | null;
    newUsersTotal: number | null;
    newUserSharePct: string | null;
    windowRevenueUsd: string;
    matchedDaysRevenueUsd: string | null;
    arpdauUsd: string | null;
    adEngagementsPerDau: string | null;
    totalImpressionsAndStarts: string;
    downloads: number | null;
    matchesPlayed: number | null;
  }>;
  dailyTrend: Array<{
    date: string;
    dau: number | null;
    newUsers: number | null;
    adMobUsd: string;
    unityUsd: string;
    reconciledUsd: string;
    arpdauUsd: string | null;
    impressionsPerDau: string | null;
  }>;
  byCountry: Array<{
    countryCode: string;
    activeUserDays: number | null;
    newUsers: number | null;
    reconciledUsd: string;
    arpdauUsd: string | null;
    impressionsAndStarts: string;
  }>;
}

export function CohortIntelligencePanel({
  datePreset,
  startDate,
  endDate,
  gameId,
}: {
  datePreset: AnalyticsDatePreset;
  startDate: string;
  endDate: string;
  gameId: string;
}) {
  const [data, setData] = useState<CohortAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCohorts = useCallback(async () => {
    if (datePreset === 'custom' && (!startDate || !endDate)) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ datePreset });
      if (datePreset === 'custom' && startDate && endDate) {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      if (gameId) qs.set('gameId', gameId);
      const res = await apiRequest<CohortAnalyticsPayload>(
        `/api/v1/publisher/analytics/cohorts?${qs.toString()}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cohort intelligence');
    } finally {
      setLoading(false);
    }
  }, [datePreset, endDate, gameId, startDate]);

  useEffect(() => {
    void loadCohorts();
  }, [loadCohorts]);

  if (loading && !data) {
    return <LoadingCards count={4} />;
  }

  if (error) {
    return <ErrorBlock message={error} onRetry={() => void loadCohorts()} />;
  }

  if (!data) {
    return (
      <div className="ess-card p-6">
        <EmptyState title="Cohort intelligence unavailable" description="Run analytics sync first." />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="m-0 text-xs text-[var(--muted)]">
          Window <b>{data.window.startDate}</b> to <b>{data.window.endDate}</b> · GA4 linked on{' '}
          <b>
            {data.coverage.ga4ConnectedGames} / {data.coverage.totalGames}
          </b>{' '}
          games · Active audience days observed: <b>{data.coverage.daysWithAudienceData}</b>
        </p>
        <button type="button" onClick={() => void loadCohorts()} className="ess-btn text-xs">
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Cohorts
        </button>
      </div>

      {/* Primary Cohort & ARPDAU Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ess-card p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Latest / Avg DAU</span>
            <Users className="h-4 w-4 text-[var(--blue)]" />
          </div>
          <div className="disp mt-2 text-2xl font-extrabold text-[var(--ink)]">
            {data.summary.latestDau !== null ? formatInteger(data.summary.latestDau) : 'Unavailable'}
          </div>
          <div className="mt-1 text-xs text-[var(--muted)]">
            {data.summary.avgDau !== null
              ? `Avg ${formatInteger(data.summary.avgDau)}/day · Latest: ${data.summary.latestDauDate}`
              : 'Link & sync Google Analytics to measure DAU.'}
          </div>
        </div>

        <div className="ess-card p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>Matched-Day ARPDAU</span>
            <TrendingUp className="h-4 w-4 text-[var(--mint)]" />
          </div>
          <div className="disp mt-2 text-2xl font-extrabold text-[var(--mint)]">
            {data.summary.arpdauUsd !== null ? `$${data.summary.arpdauUsd}` : 'Unavailable'}
          </div>
          <div className="mt-1 text-xs text-[var(--muted)]">
            {data.summary.arpdauUsd !== null
              ? `USD ${data.summary.matchedDaysRevenueUsd} across ${formatInteger(data.summary.activeUserDays)} user-days`
              : 'Requires at least 1 synced DAU day in window.'}
          </div>
        </div>

        <div className="ess-card p-5">
          <div className="text-xs font-medium text-[var(--muted)]">Ad Engagements / DAU</div>
          <div className="disp mt-2 text-2xl font-extrabold text-[var(--ink)]">
            {data.summary.adEngagementsPerDau ?? 'Unavailable'}
          </div>
          <div className="mt-1 text-xs text-[var(--muted)]">
            AdMob impressions + Unity starts per active daily user
          </div>
        </div>

        <div className="ess-card p-5">
          <div className="text-xs font-medium text-[var(--muted)]">New Users (Window)</div>
          <div className="disp mt-2 text-2xl font-extrabold text-[var(--ink)]">
            {data.summary.newUsersTotal !== null
              ? formatInteger(data.summary.newUsersTotal)
              : 'Unavailable'}
          </div>
          <div className="mt-1 text-xs text-[var(--muted)]">
            {data.summary.newUserSharePct !== null
              ? `${data.summary.newUserSharePct}% of active user-days`
              : `Window Total USD ${data.summary.windowRevenueUsd}`}
          </div>
        </div>
      </div>

      {/* Honest Data Completeness Cards: Retention & Deduplicated WAU/MAU */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="ess-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-base font-bold">WAU / MAU & Stickiness</h3>
            <span className="ess-pill">Unavailable</span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[var(--soft)] p-3">
              <div className="text-[11px] text-[var(--muted)]">WAU (7d unique)</div>
              <div className="disp mt-1 font-bold text-[var(--muted)]">Unavailable</div>
            </div>
            <div className="rounded-xl bg-[var(--soft)] p-3">
              <div className="text-[11px] text-[var(--muted)]">MAU (28d unique)</div>
              <div className="disp mt-1 font-bold text-[var(--muted)]">Unavailable</div>
            </div>
            <div className="rounded-xl bg-[var(--soft)] p-3">
              <div className="text-[11px] text-[var(--muted)]">DAU / MAU Ratio</div>
              <div className="disp mt-1 font-bold text-[var(--muted)]">Unavailable</div>
            </div>
          </div>
          <p className="mb-0 mt-3 flex items-start gap-1.5 text-xs text-[var(--muted)]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--sun)]" />
            <span>{data.wauMau.reason}</span>
          </p>
        </div>

        <div className="ess-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-base font-bold">Cohort Retention (D1 / D7 / D30)</h3>
            <span className="ess-pill">Unavailable</span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[var(--soft)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Day 1 Retention</div>
              <div className="disp mt-1 font-bold text-[var(--muted)]">Unavailable</div>
            </div>
            <div className="rounded-xl bg-[var(--soft)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Day 7 Retention</div>
              <div className="disp mt-1 font-bold text-[var(--muted)]">Unavailable</div>
            </div>
            <div className="rounded-xl bg-[var(--soft)] p-3">
              <div className="text-[11px] text-[var(--muted)]">Day 30 Retention</div>
              <div className="disp mt-1 font-bold text-[var(--muted)]">Unavailable</div>
            </div>
          </div>
          <p className="mb-0 mt-3 flex items-start gap-1.5 text-xs text-[var(--muted)]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--sun)]" />
            <span>{data.retention.reason}</span>
          </p>
        </div>
      </div>

      {/* Per-Game Cohort & ARPDAU Matrix */}
      <div className="ess-card overflow-hidden">
        <div className="px-6 pb-2 pt-5">
          <h3 className="m-0 text-lg font-bold">Per-Game Audience & ARPDAU Breakdown</h3>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            ARPDAU computes revenue earned on days with active audience telemetry divided by synced daily active users. Games without linked analytics report Unavailable cleanly.
          </p>
        </div>
        <div className="ess-scroll">
          <table className="ess-table">
            <thead>
              <tr>
                <th>Game</th>
                <th>Audience Feed</th>
                <th>Latest DAU</th>
                <th>Avg DAU</th>
                <th>New Users</th>
                <th>Matched-Day ARPDAU</th>
                <th>Ads / DAU</th>
                <th>Window Revenue</th>
              </tr>
            </thead>
            <tbody>
              {data.perGame.map((g) => (
                <tr key={g.gameId}>
                  <td>
                    <Link
                      href={`/super-admin/publisher/games/${g.gameId}?tab=analytics`}
                      className="flex items-center gap-2.5"
                    >
                      <GameTile
                        gameKey={g.gameKey}
                        displayName={g.displayName}
                        iconUrl={g.iconUrl}
                      />
                      <div>
                        <span className="block font-bold text-[var(--blue)] hover:underline">
                          {g.displayName}
                        </span>
                        <span className="mono block text-xs text-[var(--muted)]">{g.gameKey}</span>
                      </div>
                    </Link>
                  </td>
                  <td>
                    {g.audienceSource === 'UNAVAILABLE' ? (
                      <StatusBadge status={g.ga4Connected ? 'NOT_SYNCED' : 'NOT_CONFIGURED'} />
                    ) : (
                      <StatusBadge status={g.audienceSource} />
                    )}
                    {g.ga4PropertyId && (
                      <span className="mono mt-0.5 block text-[11px] text-[var(--muted)]">
                        Prop {g.ga4PropertyId}
                      </span>
                    )}
                  </td>
                  <td>
                    {g.latestDau !== null ? (
                      <>
                        <b>{formatInteger(g.latestDau)}</b>
                        <span className="block text-[11px] text-[var(--muted)]">{g.latestDauDate}</span>
                      </>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">Unavailable</span>
                    )}
                  </td>
                  <td>
                    {g.avgDau !== null ? (
                      <b>{formatInteger(g.avgDau)}</b>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">Unavailable</span>
                    )}
                  </td>
                  <td>
                    {g.newUsersTotal !== null ? (
                      <>
                        <b>{formatInteger(g.newUsersTotal)}</b>
                        {g.newUserSharePct && (
                          <span className="block text-[11px] text-[var(--muted)]">
                            {g.newUserSharePct}%
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">Unavailable</span>
                    )}
                  </td>
                  <td>
                    {g.arpdauUsd !== null ? (
                      <span className="font-bold text-[var(--mint)]">${g.arpdauUsd}</span>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">Unavailable</span>
                    )}
                  </td>
                  <td>
                    {g.adEngagementsPerDau ?? (
                      <span className="text-xs text-[var(--muted)]">Unavailable</span>
                    )}
                  </td>
                  <td className="font-semibold">USD {g.windowRevenueUsd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Country Cohort Performance */}
      {data.byCountry.length > 0 && (
        <div className="ess-card overflow-hidden">
          <div className="px-6 pb-2 pt-5">
            <h3 className="m-0 text-lg font-bold">Country Cohort Performance</h3>
          </div>
          <div className="ess-scroll">
            <table className="ess-table">
              <thead>
                <tr>
                  <th>Country</th>
                  <th>Active User-Days</th>
                  <th>New Users</th>
                  <th>Reconciled USD</th>
                  <th>ARPDAU (USD)</th>
                  <th>Impressions + Unity Starts</th>
                </tr>
              </thead>
              <tbody>
                {data.byCountry.map((c) => (
                  <tr key={c.countryCode}>
                    <td className="mono font-bold">{c.countryCode}</td>
                    <td>
                      {c.activeUserDays !== null ? formatInteger(c.activeUserDays) : 'Unavailable'}
                    </td>
                    <td>{c.newUsers !== null ? formatInteger(c.newUsers) : 'Unavailable'}</td>
                    <td className="font-semibold">USD {c.reconciledUsd}</td>
                    <td>
                      {c.arpdauUsd !== null ? (
                        <span className="font-bold text-[var(--mint)]">${c.arpdauUsd}</span>
                      ) : (
                        <span className="text-xs text-[var(--muted)]">Unavailable</span>
                      )}
                    </td>
                    <td>{formatInteger(c.impressionsAndStarts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
