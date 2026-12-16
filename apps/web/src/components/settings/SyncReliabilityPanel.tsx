'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Clock, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import { EmptyState, ErrorBlock } from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';

interface ProviderSyncSummary {
  provider: 'ADMOB' | 'UNITY_ADS' | 'PLAY' | 'GA4';
  connected: boolean;
  accountLabel: string | null;
  capabilityNote: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: string | null;
  lastDurationMs: number | null;
  lastRowsProcessed: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  consecutiveFailures: number;
  failedLast24h: number;
  totalRuns: number;
  retryEndpoint: {
    method: 'POST';
    path: string;
    body: Record<string, unknown>;
  } | null;
}

interface SyncHistoryRow {
  id: string;
  jobType: string;
  provider: string;
  status: string;
  rowsProcessed: number;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
  game: { id: string; gameKey: string; displayName: string } | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  ADMOB: 'Google AdMob',
  UNITY_ADS: 'Unity Ads (v2)',
  PLAY: 'Google Play Console',
  GA4: 'Google Analytics 4',
};

export function SyncReliabilityPanel() {
  const [runs, setRuns] = useState<SyncHistoryRow[]>([]);
  const [summaries, setSummaries] = useState<ProviderSyncSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [providerFilter, setProviderFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [retryingProvider, setRetryingProvider] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        items: SyncHistoryRow[];
        providerSummaries?: ProviderSyncSummary[];
      }>('/api/v1/publisher/sync/history');
      setRuns(res.items);
      setSummaries(res.providerSummaries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sync history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function handleRetryProvider(summary: ProviderSyncSummary) {
    if (!summary.retryEndpoint || retryingProvider) return;
    setRetryingProvider(summary.provider);
    setNotice(null);
    setActionError(null);
    try {
      await apiRequest(summary.retryEndpoint.path, {
        method: summary.retryEndpoint.method,
        body: JSON.stringify(summary.retryEndpoint.body),
      });
      setNotice(`${PROVIDER_LABELS[summary.provider] ?? summary.provider} synchronization triggered successfully.`);
      await loadHistory();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `${PROVIDER_LABELS[summary.provider] ?? summary.provider} sync failed: ${err.message}`
          : 'Provider synchronization failed',
      );
      await loadHistory();
    } finally {
      setRetryingProvider(null);
    }
  }

  const filteredRuns = runs.filter((r) => {
    const matchProvider = providerFilter === 'ALL' || r.provider === providerFilter;
    const matchStatus = statusFilter === 'ALL' || r.status === statusFilter;
    return matchProvider && matchStatus;
  });

  if (error) {
    return <ErrorBlock message={error} onRetry={() => void loadHistory()} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <div
          role="status"
          className="ess-card flex items-center gap-2 bg-[var(--mint-s)] px-5 py-3 text-xs font-bold text-[var(--mint)]"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="ess-card flex items-center gap-2 bg-[var(--coral-s)] px-5 py-3 text-xs font-bold text-[var(--coral)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Provider Reliability & Retry Cards */}
      <div className="ess-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="m-0 text-lg font-bold text-[var(--ink)]">
              Cloud Integration Sync Reliability &amp; Retry Center
            </h2>
            <p className="mt-0.5 mb-0 text-xs text-[var(--muted)]">
              Tracks last attempt vs last success, execution latency, consecutive failures, and manual retry triggers across all cloud providers.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadHistory()}
            className="ess-btn py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh status
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {summaries.map((s) => (
            <div
              key={s.provider}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--soft)] p-4 text-xs"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <b className="text-sm text-[var(--ink)]">
                      {PROVIDER_LABELS[s.provider] ?? s.provider}
                    </b>
                    <span className="block text-[11px] text-[var(--muted)]">
                      {s.accountLabel ?? 'Not connected'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {s.lastStatus && <StatusBadge status={s.lastStatus} />}
                    {s.consecutiveFailures > 0 && (
                      <span className="rounded-full bg-[var(--coral-s)] px-2 py-0.5 text-[11px] font-bold text-[var(--coral)]">
                        {s.consecutiveFailures} consecutive fail
                      </span>
                    )}
                  </div>
                </div>

                {s.capabilityNote && (
                  <p className="mt-2 mb-0 text-[11px] text-[var(--muted)]">{s.capabilityNote}</p>
                )}

                <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[var(--surface)] p-2.5">
                  <div>
                    <span className="block text-[10px] text-[var(--muted)]">Last Success</span>
                    <b className="text-[11px]">{formatRelativeDate(s.lastSuccessAt)}</b>
                  </div>
                  <div>
                    <span className="block text-[10px] text-[var(--muted)]">Duration / Rows</span>
                    <b className="mono text-[11px]">
                      {s.lastDurationMs !== null ? `${s.lastDurationMs} ms` : '—'} · {s.lastRowsProcessed}
                    </b>
                  </div>
                  <div>
                    <span className="block text-[10px] text-[var(--muted)]">24h Failures</span>
                    <b className={`text-[11px] ${s.failedLast24h > 0 ? 'text-[var(--coral)]' : 'text-[var(--ink)]'}`}>
                      {s.failedLast24h} / {s.totalRuns} runs
                    </b>
                  </div>
                </div>

                {s.lastErrorMessage && (
                  <div className="mt-2 rounded-xl bg-[var(--coral-s)] px-3 py-2 text-[11px] text-[var(--coral)]">
                    <b>{s.lastErrorCode ?? 'SYNC_ERROR'}:</b> {s.lastErrorMessage}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
                  <Clock className="h-3 w-3" />
                  Last attempt: {formatRelativeDate(s.lastAttemptAt)}
                </span>
                {s.retryEndpoint ? (
                  <button
                    type="button"
                    disabled={retryingProvider === s.provider}
                    onClick={() => void handleRetryProvider(s)}
                    className="ess-btn pri py-1 px-3 text-xs"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${retryingProvider === s.provider ? 'animate-spin' : ''}`}
                    />
                    {retryingProvider === s.provider ? 'Syncing…' : 'Retry Sync'}
                  </button>
                ) : s.provider === 'PLAY' && s.connected ? (
                  <Link href="/super-admin/publisher/google-play" className="ess-btn py-1 px-3 text-xs">
                    Sync per app →
                  </Link>
                ) : (
                  <StatusBadge status="NOT_CONFIGURED" label="Connect first" />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Unified Execution Timeline Table */}
      <div className="ess-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 pt-5 pb-3">
          <h3 className="m-0 text-base font-bold">
            Recent Sync Runs ({filteredRuns.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter sync runs by provider"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              className="ess-select py-1.5 text-xs"
            >
              <option value="ALL">All providers</option>
              <option value="ADMOB">AdMob</option>
              <option value="UNITY_ADS">Unity Ads</option>
              <option value="GA4">GA4</option>
              <option value="PLAY">Google Play</option>
            </select>
            <select
              aria-label="Filter sync runs by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="ess-select py-1.5 text-xs"
            >
              <option value="ALL">All statuses</option>
              <option value="SUCCEEDED">Succeeded</option>
              <option value="FAILED">Failed</option>
              <option value="RUNNING">Running</option>
            </select>
          </div>
        </div>

        {filteredRuns.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No sync executions recorded"
              description="Synchronize AdMob, Unity Ads, GA4, or Google Play apps to view job execution reliability."
            />
          </div>
        ) : (
          <div className="ess-scroll">
            <table className="ess-table ess-table-compact">
              <thead>
                <tr>
                  <th>Provider / Job</th>
                  <th>Scope / Target</th>
                  <th>Status</th>
                  <th>Rows</th>
                  <th>Duration</th>
                  <th>Error / Retry Detail</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {filteredRuns.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <b className="block text-xs">{PROVIDER_LABELS[run.provider] ?? run.provider}</b>
                      <span className="mono text-[11px] text-[var(--muted)]">{run.jobType}</span>
                    </td>
                    <td className="text-xs">
                      {run.game?.displayName ?? 'Portfolio / Account'}
                    </td>
                    <td>
                      <StatusBadge status={run.status} />
                    </td>
                    <td className="mono text-xs">{run.rowsProcessed}</td>
                    <td className="mono text-xs text-[var(--muted)]">
                      {run.durationMs !== null ? `${run.durationMs} ms` : '—'}
                    </td>
                    <td className="max-w-[260px] text-xs">
                      {run.errorMessage ? (
                        <span className="text-[var(--coral)]">
                          {run.errorCode ? `${run.errorCode}: ` : ''}{run.errorMessage}
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]">—</span>
                      )}
                    </td>
                    <td className="text-xs text-[var(--muted)]">
                      {formatRelativeDate(run.startedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
