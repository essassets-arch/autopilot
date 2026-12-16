'use client';

import { useState } from 'react';
import { RefreshCw, Scale } from 'lucide-react';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { EmptyState } from '@/components/shell/StateBlocks';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';

export interface NetworkComparisonPayload {
  period: { startDate: string; endDate: string };
  providers: {
    adMob: {
      connected: boolean;
      hasData: boolean;
      revenueUsd: string | null;
      nonUsdCurrencies: Array<{ currencyCode: string; estimatedEarnings: string }>;
      impressions: string;
      requests: string;
      matchedRequests: string;
      matchRatePct: string | null;
      showRatePct: string | null;
      eCpmUsd: string | null;
      clicks: string;
    };
    unityAds: {
      connected: boolean;
      hasData: boolean;
      revenueUsd: string | null;
      requests: string;
      availableCount: string;
      fillRatePct: string | null;
      starts: string;
      views: string;
      completionRatePct: string | null;
      eCpmUsd: string | null;
    };
    reconciledTotalUsd: string | null;
    mediationOverlap: {
      unityInAdMobMediationDetected: boolean;
      mediationUnityUsd: string | null;
      note: string;
    };
  };
  byGame: Array<{
    gameId: string;
    gameKey: string;
    displayName: string;
    platform: string;
    adMobLinked: boolean;
    unityLinked: boolean;
    adMob: {
      hasData: boolean;
      revenueUsd: string | null;
      nonUsdCurrencies: Array<{ currencyCode: string; estimatedEarnings: string }>;
      impressions: string;
      eCpmUsd: string | null;
    };
    unityAds: {
      hasData: boolean;
      revenueUsd: string | null;
      starts: string;
      eCpmUsd: string | null;
    };
    mediationUnityOverlapUsd: string | null;
    reconciledUsd: string | null;
    status: 'CLEAN' | 'MEDIATION_OVERLAP_RISK' | 'SINGLE_NETWORK_ONLY' | 'MISSING_DATA';
  }>;
  byFormat: Array<{
    adFormat: string;
    adMobRevenueUsd: string | null;
    adMobImpressions: string;
    adMobEcpmUsd: string | null;
    unityRevenueUsd: string | null;
    unityStarts: string;
    unityEcpmUsd: string | null;
    combinedUsd: string;
  }>;
  byCountry: Array<{
    countryCode: string;
    adMobRevenueUsd: string | null;
    adMobImpressions: string;
    unityRevenueUsd: string | null;
    unityStarts: string;
    combinedUsd: string;
  }>;
  savedSnapshots: Array<{
    id: string;
    reportDate: string;
    scopeKey: string;
    game: { id: string; displayName: string; gameKey: string } | null;
    adMobNetworkUsd: string;
    unityDirectUsd: string;
    adMobMediationUnityUsd: string;
    reconciledUsd: string;
    status: string;
    notes: string | null;
    computedAt: string;
  }>;
}

interface NetworkComparisonPanelProps {
  data: NetworkComparisonPayload;
  datePreset: string;
  startDate: string;
  endDate: string;
  selectedGame: string;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

export function NetworkComparisonPanel({
  data,
  datePreset,
  startDate,
  endDate,
  selectedGame,
  onReload,
  onNotice,
  onError,
}: NetworkComparisonPanelProps) {
  const [reconciling, setReconciling] = useState(false);

  async function handleRunReconciliation() {
    setReconciling(true);
    onError('');
    try {
      const res = await apiRequest<{
        snapshotsUpserted: number;
        overlapDaysDetected: number;
      }>('/api/v1/publisher/analytics/reconcile', {
        method: 'POST',
        body: JSON.stringify({
          datePreset,
          ...(datePreset === 'custom' ? { startDate, endDate } : {}),
          ...(selectedGame ? { gameId: selectedGame } : {}),
        }),
      });
      await onReload();
      onNotice(
        `Saved ${res.snapshotsUpserted} reconciliation snapshot row(s) (${res.overlapDaysDetected} overlap warning row(s)).`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to compute revenue reconciliation.');
    } finally {
      setReconciling(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Metric Guard Banner & Reconcile Action */}
      <div className="ess-card flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="min-w-0 sm:flex-1">
          <h2 className="m-0 flex items-center gap-2 text-lg font-bold">
            <Scale className="h-4 w-4 shrink-0 text-[var(--blue)]" />
            AdMob vs Unity Ads Network Comparison &amp; Reconciliation
          </h2>
          <p className="mt-1 mb-0 text-xs text-[var(--muted)]">
            {data.providers.mediationOverlap.note}
          </p>
        </div>
        <button
          type="button"
          disabled={reconciling}
          onClick={() => void handleRunReconciliation()}
          className="ess-btn ess-btn-pri"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${reconciling ? 'animate-spin' : ''}`} />
          {reconciling ? 'Reconciling…' : 'Save Reconciliation Snapshot'}
        </button>
      </div>

      {/* Side-by-side Network Scorecards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="ess-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-base font-bold">Google AdMob (NETWORK)</h3>
            <StatusBadge
              status={data.providers.adMob.connected ? 'CONNECTED' : 'NOT_CONFIGURED'}
              label={data.providers.adMob.connected ? 'Connected' : 'Not Connected'}
            />
          </div>
          <p className="disp mt-3 mb-1 text-2xl font-extrabold">
            {data.providers.adMob.revenueUsd ? `USD ${data.providers.adMob.revenueUsd}` : 'Unavailable'}
          </p>
          {data.providers.adMob.nonUsdCurrencies.length > 0 && (
            <span className="block text-[11px] font-bold text-[var(--muted)]">
              Non-USD:{' '}
              {data.providers.adMob.nonUsdCurrencies
                .map((c) => `${c.currencyCode} ${c.estimatedEarnings}`)
                .join(' · ')}
            </span>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-[var(--soft)] p-2.5">
              <span className="text-[var(--muted)]">Impressions</span>
              <b className="mt-0.5 block">
                {data.providers.adMob.hasData
                  ? formatInteger(Number(data.providers.adMob.impressions))
                  : 'Unavailable'}
              </b>
            </div>
            <div className="rounded-xl bg-[var(--soft)] p-2.5">
              <span className="text-[var(--muted)]">Match / eCPM</span>
              <b className="mt-0.5 block">
                {data.providers.adMob.matchRatePct ?? 'N/A'}% · ${data.providers.adMob.eCpmUsd ?? 'N/A'}
              </b>
            </div>
          </div>
        </div>

        <div className="ess-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-base font-bold">Unity Ads (Direct v2)</h3>
            <StatusBadge
              status={data.providers.unityAds.connected ? 'CONNECTED' : 'NOT_CONFIGURED'}
              label={data.providers.unityAds.connected ? 'Connected' : 'Not Connected'}
            />
          </div>
          <p className="disp mt-3 mb-1 text-2xl font-extrabold">
            {data.providers.unityAds.revenueUsd
              ? `USD ${data.providers.unityAds.revenueUsd}`
              : 'Unavailable'}
          </p>
          <span className="block text-[11px] text-[var(--muted)]">
            {data.providers.unityAds.hasData
              ? `${formatInteger(Number(data.providers.unityAds.views))} completed views`
              : 'No Unity Ads stat rows synced for this window'}
          </span>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-[var(--soft)] p-2.5">
              <span className="text-[var(--muted)]">Unity Starts</span>
              <b className="mt-0.5 block">
                {data.providers.unityAds.hasData
                  ? formatInteger(Number(data.providers.unityAds.starts))
                  : 'Unavailable'}
              </b>
            </div>
            <div className="rounded-xl bg-[var(--soft)] p-2.5">
              <span className="text-[var(--muted)]">Fill / eCPM</span>
              <b className="mt-0.5 block">
                {data.providers.unityAds.hasData
                  ? `${data.providers.unityAds.fillRatePct ?? '0.00'}% · ${
                      data.providers.unityAds.eCpmUsd ? `$${data.providers.unityAds.eCpmUsd}` : 'No starts'
                    }`
                  : 'Unavailable'}
              </b>
            </div>
          </div>
        </div>

        <div className="ess-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-base font-bold">Reconciled Portfolio USD</h3>
            <StatusBadge
              status={
                data.providers.mediationOverlap.unityInAdMobMediationDetected
                  ? 'LIMITED_ACCESS'
                  : 'HEALTHY'
              }
              label={
                data.providers.mediationOverlap.unityInAdMobMediationDetected
                  ? 'Mediation Overlap'
                  : 'Deduplicated'
              }
            />
          </div>
          <p className="disp mt-3 mb-1 text-2xl font-extrabold text-[var(--blue)]">
            {data.providers.reconciledTotalUsd
              ? `USD ${data.providers.reconciledTotalUsd}`
              : 'Unavailable'}
          </p>
          <span className="block text-[11px] text-[var(--muted)]">
            Window: {data.period.startDate} to {data.period.endDate}
          </span>
          <div className="mt-3 rounded-xl bg-[var(--soft)] p-2.5 text-xs">
            <span className="text-[var(--muted)]">AdMob Mediation (Unity Source)</span>
            <b className="mt-0.5 block">
              {data.providers.mediationOverlap.mediationUnityUsd
                ? `USD ${data.providers.mediationOverlap.mediationUnityUsd} (Not added twice)`
                : 'USD 0.00 / No mediation overlap'}
            </b>
          </div>
        </div>
      </div>

      {/* Per-Game Comparison Matrix (5 compact columns) */}
      <div className="ess-card overflow-hidden">
        <div className="px-6 pt-5 pb-3">
          <h3 className="m-0 text-base font-bold">
            Game-by-Game Network Split &amp; Reconciliation Status ({data.byGame.length})
          </h3>
        </div>
        <div className="ess-table-wrap">
          <table className="ess-table ess-table-compact">
            <thead>
              <tr>
                <th>Game &amp; Network Links</th>
                <th>AdMob (Impr / eCPM)</th>
                <th>Unity Ads (Starts / eCPM)</th>
                <th>Reconciled USD</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.byGame.map((g) => (
                <tr key={g.gameId}>
                  <td>
                    <b className="block text-sm">{g.displayName}</b>
                    <span className="text-[11px] text-[var(--muted)]">
                      {g.adMobLinked ? 'AdMob Linked' : 'AdMob Missing'} ·{' '}
                      {g.unityLinked ? 'Unity Linked' : 'Unity Unlinked'}
                    </span>
                  </td>
                  <td className="text-xs">
                    {g.adMob.hasData ? (
                      <>
                        <b>{g.adMob.revenueUsd ? `USD ${g.adMob.revenueUsd}` : 'Non-USD'}</b>
                        <span className="block text-[var(--muted)]">
                          {formatInteger(Number(g.adMob.impressions))} impr · ${g.adMob.eCpmUsd ?? 'N/A'}
                        </span>
                      </>
                    ) : (
                      <span className="text-[var(--muted)]">Unavailable</span>
                    )}
                  </td>
                  <td className="text-xs">
                    {g.unityAds.hasData ? (
                      <>
                        <b>USD {g.unityAds.revenueUsd}</b>
                        <span className="block text-[var(--muted)]">
                          {formatInteger(Number(g.unityAds.starts))} starts · ${g.unityAds.eCpmUsd ?? 'N/A'}
                        </span>
                      </>
                    ) : (
                      <span className="text-[var(--muted)]">
                        {g.unityLinked ? '0 rows synced' : 'Unlinked'}
                      </span>
                    )}
                  </td>
                  <td className="text-xs font-bold text-[var(--blue)]">
                    {g.reconciledUsd ? `USD ${g.reconciledUsd}` : 'Unavailable'}
                    {g.mediationUnityOverlapUsd && (
                      <span className="block font-normal text-[#a76500]">
                        Mediation Unity: ${g.mediationUnityOverlapUsd}
                      </span>
                    )}
                  </td>
                  <td>
                    <StatusBadge
                      status={
                        g.status === 'MEDIATION_OVERLAP_RISK'
                          ? 'LIMITED_ACCESS'
                          : g.status === 'CLEAN'
                            ? 'HEALTHY'
                            : g.status === 'SINGLE_NETWORK_ONLY'
                              ? 'PENDING'
                              : 'NOT_CONFIGURED'
                      }
                      label={g.status}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Format & Country Comparison */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="ess-card overflow-hidden">
          <div className="px-6 pt-5 pb-3">
            <h3 className="m-0 text-base font-bold">Format Comparison (AdMob vs Unity)</h3>
          </div>
          {data.byFormat.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No format metrics" description="Sync AdMob or Unity Ads for this period." />
            </div>
          ) : (
            <div className="ess-table-wrap">
              <table className="ess-table ess-table-compact">
                <thead>
                  <tr>
                    <th>Format</th>
                    <th>AdMob USD / Impr</th>
                    <th>Unity USD / Starts</th>
                    <th>Combined</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byFormat.map((f) => (
                    <tr key={f.adFormat}>
                      <td className="font-bold text-xs">{f.adFormat}</td>
                      <td className="text-xs">
                        {f.adMobRevenueUsd ? `USD ${f.adMobRevenueUsd}` : 'Unavailable'} ·{' '}
                        {formatInteger(Number(f.adMobImpressions))}
                      </td>
                      <td className="text-xs">
                        {f.unityRevenueUsd ? `USD ${f.unityRevenueUsd}` : 'Unavailable'} ·{' '}
                        {formatInteger(Number(f.unityStarts))}
                      </td>
                      <td className="text-xs font-bold">USD {f.combinedUsd}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="ess-card overflow-hidden">
          <div className="px-6 pt-5 pb-3">
            <h3 className="m-0 text-base font-bold">Saved Reconciliation Ledger ({data.savedSnapshots.length})</h3>
          </div>
          {data.savedSnapshots.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No saved reconciliation snapshots yet"
                description="Click Save Reconciliation Snapshot above to persist verified daily AdMob vs Unity ledger rows."
              />
            </div>
          ) : (
            <div className="ess-table-wrap">
              <table className="ess-table ess-table-compact">
                <thead>
                  <tr>
                    <th>Date / Scope</th>
                    <th>AdMob vs Unity</th>
                    <th>Reconciled</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.savedSnapshots.slice(0, 12).map((s) => (
                    <tr key={s.id}>
                      <td className="text-xs">
                        <b className="mono block">{s.reportDate}</b>
                        <span className="text-[var(--muted)]">
                          {s.game ? s.game.displayName : 'PORTFOLIO'} · {formatRelativeDate(s.computedAt)}
                        </span>
                      </td>
                      <td className="text-xs">
                        A: ${s.adMobNetworkUsd} · U: ${s.unityDirectUsd}
                      </td>
                      <td className="text-xs font-bold text-[var(--blue)]">
                        USD {s.reconciledUsd}
                      </td>
                      <td>
                        <StatusBadge
                          status={s.status === 'MEDIATION_OVERLAP_RISK' ? 'LIMITED_ACCESS' : 'HEALTHY'}
                          label={s.status}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
