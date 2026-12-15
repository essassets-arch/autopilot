'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ANALYTICS_DATE_PRESETS, PERMISSIONS, type AnalyticsDatePreset } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { EmptyState, ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';

interface CurrencySummary {
  currencyCode: string;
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

interface GameOverviewPayload {
  period: { startDate: string; endDate: string };
  status: { hasAdMobData: boolean; hasGa4Data: boolean; lastSyncedAt: string | null; reportingTimeZone: string };
  filteredTotalsByCurrency: CurrencySummary[];
  audience: { activeUsers: number | null; newUsers: number | null };
}

interface GameBreakdownsPayload {
  byCountry: Array<{
    countryCode: string;
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    eCpm: string | null;
  }>;
  byFormat: Array<{
    adFormat: string;
    currencyCode: string;
    estimatedEarnings: string;
    impressions: string;
    eCpm: string | null;
  }>;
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

export function GameAnalyticsTab({ gameId }: { gameId: string }) {
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_ANALYTICS_READ);

  const [preset, setPreset] = useState<AnalyticsDatePreset>('last_7_days');
  const [overview, setOverview] = useState<GameOverviewPayload | null>(null);
  const [breakdowns, setBreakdowns] = useState<GameBreakdownsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        datePreset: preset,
        gameId,
      }).toString();
      const [ov, bd] = await Promise.all([
        apiRequest<GameOverviewPayload>(`/api/v1/publisher/analytics/overview?${qs}`),
        apiRequest<GameBreakdownsPayload>(`/api/v1/publisher/analytics/breakdowns?${qs}`),
      ]);
      setOverview(ov);
      setBreakdowns(bd);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load game analytics');
    } finally {
      setLoading(false);
    }
  }, [canRead, gameId, preset]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!canRead) {
    return (
      <div className="ess-card p-6 text-sm text-[var(--muted)]">
        Analytics requires permission <span className="mono">{PERMISSIONS.PUBLISHER_ANALYTICS_READ}</span>.
      </div>
    );
  }

  const primary = overview?.filteredTotalsByCurrency[0] ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="ess-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-bold">Game Revenue & Performance</h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              {overview
                ? `Period ${overview.period.startDate} to ${overview.period.endDate} (${overview.status.reportingTimeZone}) · Last sync ${formatRelativeDate(overview.status.lastSyncedAt)}`
                : 'Estimated AdMob performance and GA4 telemetry'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              id="game-detail-analytics-preset"
              name="gameAnalyticsPreset"
              aria-label="Game analytics date range"
              value={preset}
              onChange={(e) => setPreset(e.target.value as AnalyticsDatePreset)}
              className="ess-select py-2 text-xs font-bold"
            >
              {ANALYTICS_DATE_PRESETS.filter((p) => p !== 'custom').map((p) => (
                <option key={p} value={p}>
                  {formatPresetLabel(p)}
                </option>
              ))}
            </select>
            <Link href="/super-admin/publisher/analytics" className="ess-btn text-xs">
              Open full Analytics →
            </Link>
          </div>
        </div>

        {loading ? (
          <div className="mt-4">
            <LoadingCards count={3} />
          </div>
        ) : error ? (
          <div className="mt-4">
            <ErrorBlock message={error} onRetry={() => void loadData()} />
          </div>
        ) : (
          <>
            <div className="mt-5 grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <span className="text-xs text-[var(--muted)]">Estimated Revenue</span>
                <p className="disp mt-1.5 text-lg font-extrabold">
                  {overview && overview.filteredTotalsByCurrency.length > 0
                    ? overview.filteredTotalsByCurrency
                        .map((c) => `${c.currencyCode} ${c.estimatedEarnings}`)
                        .join(' + ')
                    : 'Unavailable'}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <span className="text-xs text-[var(--muted)]">Impressions</span>
                <p className="disp mt-1.5 text-lg font-extrabold">
                  {primary ? formatInteger(Number(primary.impressions)) : 'Unavailable'}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <span className="text-xs text-[var(--muted)]">Ad Requests</span>
                <p className="disp mt-1.5 text-lg font-extrabold">
                  {primary ? formatInteger(Number(primary.adRequests)) : 'Unavailable'}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <span className="text-xs text-[var(--muted)]">Match Rate</span>
                <p className="disp mt-1.5 text-lg font-extrabold">
                  {primary?.matchRatePct ? `${primary.matchRatePct}%` : 'Unavailable'}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <span className="text-xs text-[var(--muted)]">Show Rate</span>
                <p className="disp mt-1.5 text-lg font-extrabold">
                  {primary?.showRatePct ? `${primary.showRatePct}%` : 'Unavailable'}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--soft)] p-4">
                <span className="text-xs text-[var(--muted)]">eCPM</span>
                <p className="disp mt-1.5 text-lg font-extrabold">
                  {primary?.eCpm ? `${primary.currencyCode} ${primary.eCpm}` : 'Unavailable'}
                </p>
              </div>
            </div>

            {!overview?.status.hasAdMobData ? (
              <div className="mt-4">
                <EmptyState
                  title="No synced metrics for this game in the selected period"
                  description="Connect Google AdMob & GA4 and run Analytics Sync to populate historical and current metrics."
                />
              </div>
            ) : (
              <div className="mt-5 grid gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-[var(--line)] p-4">
                  <h3 className="m-0 mb-2 text-sm font-bold">Top Countries</h3>
                  {breakdowns?.byCountry.length ? (
                    <div className="space-y-1.5 text-xs">
                      {breakdowns.byCountry.slice(0, 6).map((c, idx) => (
                        <div key={`${c.countryCode}-${idx}`} className="flex justify-between rounded-xl bg-[var(--soft)] px-3 py-2">
                          <b>{c.countryCode}</b>
                          <span>
                            {c.currencyCode} {c.estimatedEarnings} · {formatInteger(Number(c.impressions))} impr
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--muted)]">No country rows in window.</p>
                  )}
                </div>
                <div className="rounded-2xl border border-[var(--line)] p-4">
                  <h3 className="m-0 mb-2 text-sm font-bold">By Ad Format</h3>
                  {breakdowns?.byFormat.length ? (
                    <div className="space-y-1.5 text-xs">
                      {breakdowns.byFormat.map((f, idx) => (
                        <div key={`${f.adFormat}-${idx}`} className="flex justify-between rounded-xl bg-[var(--soft)] px-3 py-2">
                          <b>{f.adFormat}</b>
                          <span>
                            {f.currencyCode} {f.estimatedEarnings} · eCPM {f.eCpm ?? 'N/A'}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--muted)]">No format rows in window.</p>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
