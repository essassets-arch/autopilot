'use client';

import Link from 'next/link';
import { Award, Download, TrendingDown, TrendingUp, Unplug } from 'lucide-react';
import { formatInteger } from '@/lib/formatters';
import type { PortfolioComparisonSummaryDto } from '@/lib/publisher-types';

export type PortfolioQuickFilter =
  | 'ALL'
  | 'HIGH_IMP_LOW_REV'
  | 'DECLINING'
  | 'DISCONNECTED'
  | 'UNPUBLISHED_CONFIG';

interface PortfolioComparisonBarProps {
  comparison: PortfolioComparisonSummaryDto;
  activeQuickFilter: PortfolioQuickFilter;
  onSelectQuickFilter: (filter: PortfolioQuickFilter) => void;
}

export function PortfolioComparisonBar({
  comparison,
  activeQuickFilter,
  onSelectQuickFilter,
}: PortfolioComparisonBarProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* Portfolio Leader Highlights */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ess-card p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--muted)]">
            <span>Highest earning game</span>
            <Award className="h-4 w-4 text-[var(--blue)]" />
          </div>
          {comparison.highestEarning ? (
            <>
              <Link
                href={`/super-admin/publisher/games/${comparison.highestEarning.gameId}`}
                className="disp mt-1.5 block truncate text-lg font-extrabold text-[var(--ink)] hover:text-[var(--blue)]"
              >
                {comparison.highestEarning.displayName}
              </Link>
              <span className="text-xs text-[var(--mint)] font-bold">
                {comparison.highestEarning.valueLabel}
              </span>
            </>
          ) : (
            <p className="mt-1.5 mb-0 text-sm font-bold text-[var(--muted)]">
              No USD revenue reported yet
            </p>
          )}
        </div>

        <div className="ess-card p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--muted)]">
            <span>Highest eCPM game</span>
            <TrendingUp className="h-4 w-4 text-[var(--mint)]" />
          </div>
          {comparison.highestEcpm ? (
            <>
              <Link
                href={`/super-admin/publisher/games/${comparison.highestEcpm.gameId}`}
                className="disp mt-1.5 block truncate text-lg font-extrabold text-[var(--ink)] hover:text-[var(--blue)]"
              >
                {comparison.highestEcpm.displayName}
              </Link>
              <span className="text-xs font-bold text-[var(--blue)]">
                {comparison.highestEcpm.valueLabel} eCPM (30d)
              </span>
            </>
          ) : (
            <p className="mt-1.5 mb-0 text-sm font-bold text-[var(--muted)]">Unavailable</p>
          )}
        </div>

        <div className="ess-card p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--muted)]">
            <span>Most downloaded</span>
            <Download className="h-4 w-4 text-[var(--violet)]" />
          </div>
          {comparison.mostDownloaded ? (
            <>
              <Link
                href={`/super-admin/publisher/games/${comparison.mostDownloaded.gameId}`}
                className="disp mt-1.5 block truncate text-lg font-extrabold text-[var(--ink)] hover:text-[var(--blue)]"
              >
                {comparison.mostDownloaded.displayName}
              </Link>
              <span className="text-xs font-bold text-[var(--muted)]">
                {formatInteger(comparison.mostDownloaded.downloads)} downloads (30d)
              </span>
            </>
          ) : (
            <p className="mt-1.5 mb-0 text-xs font-medium text-[var(--muted)]">
              Unavailable (awaiting SDK/Play telemetry)
            </p>
          )}
        </div>

        <div className="ess-card p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--muted)]">
            <span>Portfolio attention items</span>
            <Unplug className="h-4 w-4 text-[var(--coral)]" />
          </div>
          <p className="disp mt-1.5 mb-0.5 text-lg font-extrabold text-[var(--ink)]">
            {comparison.disconnectedAnalytics.length} missing links · {comparison.unpublishedConfigs.length} draft
          </p>
          <span className="text-[11px] text-[var(--muted)]">
            AdMob writes: {comparison.adMobWriteAccessStatus}
          </span>
        </div>
      </div>

      {/* Diagnostic Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-[var(--muted)]">Portfolio Diagnostics:</span>
        {[
          { id: 'ALL' as const, label: `All (${comparison.totalEvaluatedGames})` },
          {
            id: 'DISCONNECTED' as const,
            label: `Missing Unity/GA4 (${comparison.disconnectedAnalytics.length})`,
          },
          {
            id: 'UNPUBLISHED_CONFIG' as const,
            label: `Config Still Draft (${comparison.unpublishedConfigs.length})`,
          },
          {
            id: 'HIGH_IMP_LOW_REV' as const,
            label: `High Impr / Low eCPM (${comparison.highImpressionsLowRevenue.length})`,
          },
          {
            id: 'DECLINING' as const,
            label: `Declining Revenue (${comparison.decliningRevenue.length})`,
          },
        ].map((chip) => {
          const active = activeQuickFilter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => onSelectQuickFilter(chip.id)}
              className={`ess-btn py-1.5 text-xs ${active ? 'pri' : ''}`}
            >
              {chip.id === 'DECLINING' && <TrendingDown className="h-3.5 w-3.5" />}
              {chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
