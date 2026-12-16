'use client';

import { useState } from 'react';
import { formatInteger } from '@/lib/formatters';

export interface CombinedSeriesPoint {
  date: string;
  adMobUsdMicros: string;
  adMobEstimatedEarningsUsd: string;
  adMobImpressions: string;
  adMobRequests: string;
  adMobCurrencies: Array<{ currencyCode: string; estimatedEarnings: string }>;
  unityAdsRevenueMicros: string;
  unityAdsRevenueUsd: string;
  unityAdsStarts: string;
  unityAdsRequests: string;
  combinedUsdMicros: string;
  combinedUsd: string;
  hasAdMobData: boolean;
  hasUnityData: boolean;
  hasAnyData: boolean;
}

interface PortfolioRevenueChartProps {
  series: CombinedSeriesPoint[];
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}

export function PortfolioRevenueChart({
  series,
  loading = false,
  emptyTitle = 'No synced revenue points in this date window',
  emptyDescription = 'AdMob (USD) and Unity Ads (USD) bars populate only when real provider reporting rows exist.',
}: PortfolioRevenueChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (loading && series.length === 0) {
    return (
      <div className="rounded-2xl bg-[var(--soft)] p-6 text-center text-sm text-[var(--muted)]">
        Loading portfolio trend series…
      </div>
    );
  }

  const hasAnyPointWithData = series.some((pt) => pt.hasAnyData);
  if (series.length === 0 || !hasAnyPointWithData) {
    return (
      <div className="rounded-2xl bg-[var(--soft)] p-6 text-center">
        <b className="block text-sm text-[var(--ink)]">{emptyTitle}</b>
        <p className="mt-1 mb-0 text-xs text-[var(--muted)]">{emptyDescription}</p>
      </div>
    );
  }

  const maxMicros = series.reduce((max, pt) => {
    const adMobVal = Number(pt.adMobUsdMicros);
    const unityVal = Number(pt.unityAdsRevenueMicros);
    const combinedVal = Number(pt.combinedUsdMicros);
    return Math.max(max, adMobVal, unityVal, combinedVal);
  }, 1);

  const visibleSeries = series.length > 31 ? series.slice(series.length - 31) : series;
  const activePoint =
    hoveredIdx !== null && visibleSeries[hoveredIdx]
      ? visibleSeries[hoveredIdx]
      : visibleSeries[visibleSeries.length - 1];

  return (
    <div className="flex flex-col gap-3">
      {/* Legend + Active Bucket Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--soft)] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-bold text-[var(--ink)]">
            <span className="h-2.5 w-2.5 rounded-sm bg-[var(--blue)]" />
            AdMob Network (USD Est.)
          </span>
          <span className="inline-flex items-center gap-1.5 font-bold text-[var(--ink)]">
            <span className="h-2.5 w-2.5 rounded-sm bg-[var(--mint)]" />
            Unity Ads (USD Est.)
          </span>
        </div>

        {activePoint && (
          <div className="flex flex-wrap items-center gap-3 text-[var(--muted)]">
            <span className="mono font-bold text-[var(--ink)]">{activePoint.date}</span>
            <span>
              AdMob:{' '}
              <b className="text-[var(--blue)]">
                {activePoint.adMobCurrencies.length > 0
                  ? activePoint.adMobCurrencies
                      .map((c) => `${c.currencyCode} ${c.estimatedEarnings}`)
                      .join(' + ')
                  : activePoint.hasAdMobData
                    ? `USD ${activePoint.adMobEstimatedEarningsUsd}`
                    : 'No data'}
              </b>{' '}
              ({formatInteger(Number(activePoint.adMobImpressions))} impr)
            </span>
            <span>
              Unity:{' '}
              <b className="text-[var(--mint)]">
                {activePoint.hasUnityData ? `USD ${activePoint.unityAdsRevenueUsd}` : 'No data'}
              </b>{' '}
              ({formatInteger(Number(activePoint.unityAdsStarts))} starts)
            </span>
          </div>
        )}
      </div>

      {/* Responsive Bar Chart */}
      <div className="ess-scroll rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-3 pt-4 pb-3 sm:px-4">
        <div
          className="flex h-44 w-full items-end gap-1 sm:gap-1.5"
          style={{
            minWidth: visibleSeries.length <= 10 ? undefined : Math.max(300, visibleSeries.length * 22),
          }}
          role="img"
          aria-label="Daily AdMob and Unity Ads estimated USD revenue comparison chart"
        >
          {visibleSeries.map((pt, idx) => {
            const adMobPct =
              Number(pt.adMobUsdMicros) > 0
                ? Math.max(4, Math.round((Number(pt.adMobUsdMicros) / maxMicros) * 100))
                : pt.hasAdMobData
                  ? 3
                  : 0;
            const unityPct =
              Number(pt.unityAdsRevenueMicros) > 0
                ? Math.max(4, Math.round((Number(pt.unityAdsRevenueMicros) / maxMicros) * 100))
                : pt.hasUnityData
                  ? 3
                  : 0;
            const isActive = hoveredIdx === idx;

            return (
              <button
                key={pt.date}
                type="button"
                onMouseEnter={() => setHoveredIdx(idx)}
                onFocus={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
                className={`group flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-lg px-0.5 py-1 text-center transition-colors ${
                  isActive ? 'bg-[var(--soft)]' : 'hover:bg-[var(--soft)]'
                }`}
                aria-label={`${pt.date}: AdMob USD ${pt.adMobEstimatedEarningsUsd}, Unity USD ${pt.unityAdsRevenueUsd}`}
              >
                <div className="flex h-32 w-full items-end justify-center gap-0.5">
                  <div
                    className="w-2.5 rounded-t bg-[var(--blue)] transition-all"
                    style={{ height: `${adMobPct}%`, opacity: adMobPct > 0 ? 1 : 0.15 }}
                    title={`AdMob: USD ${pt.adMobEstimatedEarningsUsd} (${pt.adMobImpressions} impr)`}
                  />
                  <div
                    className="w-2.5 rounded-t bg-[var(--mint)] transition-all"
                    style={{ height: `${unityPct}%`, opacity: unityPct > 0 ? 1 : 0.15 }}
                    title={`Unity Ads: USD ${pt.unityAdsRevenueUsd} (${pt.unityAdsStarts} starts)`}
                  />
                </div>
                <span className="mono text-[10px] text-[var(--muted)]">
                  {pt.date.slice(5)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
