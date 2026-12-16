'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Download, Play, Plus, Trash2 } from 'lucide-react';
import {
  ANALYTICS_DATE_PRESETS,
  PERMISSIONS,
  REPORT_SCHEDULE_CADENCES,
  SCHEDULED_REPORT_FORMATS,
  SCHEDULED_REPORT_SCOPES,
  type AnalyticsDatePreset,
  type ReportScheduleCadence,
  type ScheduledReportFormat,
  type ScheduledReportScope,
} from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { EmptyState, ErrorBlock, LoadingRows } from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto } from '@/lib/publisher-types';

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') ?? 'http://127.0.0.1:4100';

export interface ScheduledReportRunDto {
  id: string;
  status: 'SUCCEEDED' | 'FAILED';
  rowCount: number;
  fileName: string | null;
  contentType: string | null;
  errorMessage: string | null;
  triggeredByEmail: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ScheduledReportDto {
  id: string;
  name: string;
  scope: ScheduledReportScope;
  format: ScheduledReportFormat;
  cadence: ReportScheduleCadence;
  datePreset: AnalyticsDatePreset;
  gameId: string | null;
  game: { id: string; gameKey: string; displayName: string } | null;
  isEnabled: boolean;
  recipientNote: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdByEmail: string | null;
  createdAt: string;
  updatedAt: string;
  recentRuns: ScheduledReportRunDto[];
}

export function ScheduledReportsPanel({ games }: { games: GameSummaryDto[] }) {
  const { hasPermission } = useAuth();
  const canExport = hasPermission(PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT);

  const [schedules, setSchedules] = useState<ScheduledReportDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [scope, setScope] = useState<ScheduledReportScope>('games');
  const [format, setFormat] = useState<ScheduledReportFormat>('csv');
  const [cadence, setCadence] = useState<ReportScheduleCadence>('WEEKLY');
  const [datePreset, setDatePreset] = useState<AnalyticsDatePreset>('last_7_days');
  const [gameId, setGameId] = useState('');
  const [recipientNote, setRecipientNote] = useState('');
  const [creating, setCreating] = useState(false);

  const loadSchedules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ items: ScheduledReportDto[] }>(
        '/api/v1/publisher/analytics/scheduled-reports',
      );
      setSchedules(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load scheduled reports');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExport || creating) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/v1/publisher/analytics/scheduled-reports', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          scope,
          format,
          cadence,
          datePreset,
          gameId: gameId || null,
          isEnabled: true,
          recipientNote: recipientNote.trim() || undefined,
        }),
      });
      setName('');
      setRecipientNote('');
      setNotice('Scheduled report created cleanly.');
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create scheduled report');
    } finally {
      setCreating(false);
    }
  };

  const handleRunNow = async (item: ScheduledReportDto) => {
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ run: ScheduledReportRunDto }>(
        `/api/v1/publisher/analytics/scheduled-reports/${item.id}/run`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setNotice(
        `Generated ${res.run.fileName ?? 'snapshot'} with ${formatInteger(res.run.rowCount)} row(s).`,
      );
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report generation failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (item: ScheduledReportDto) => {
    setBusyId(item.id);
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/analytics/scheduled-reports/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled: !item.isEnabled }),
      });
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update schedule');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: ScheduledReportDto) => {
    if (!window.confirm(`Delete scheduled report "${item.name}" and its saved run history?`)) {
      return;
    }
    setBusyId(item.id);
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/analytics/scheduled-reports/${item.id}`, {
        method: 'DELETE',
      });
      setNotice(`Deleted schedule "${item.name}".`);
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete schedule');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <div className="rounded-2xl bg-[var(--mint-s)] px-4 py-3 text-sm font-medium text-[var(--mint)]">
          {notice}
        </div>
      )}
      {error && <ErrorBlock message={error} onRetry={() => void loadSchedules()} />}

      {canExport && (
        <form onSubmit={(e) => void handleCreate(e)} className="ess-card p-6">
          <div className="mb-4 flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-[var(--blue)]" />
            <div>
              <h3 className="m-0 text-lg font-bold">Create Scheduled Analytics Snapshot</h3>
              <p className="m-0 text-xs text-[var(--muted)]">
                Configure recurring portfolio or per-game exports that store downloadable snapshots on demand or on schedule.
              </p>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label htmlFor="sched-name" className="mb-1 block text-xs font-bold">
                Schedule Name *
              </label>
              <input
                id="sched-name"
                type="text"
                required
                minLength={3}
                maxLength={160}
                placeholder="e.g. Weekly Revenue Executive Brief"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="ess-field-input"
              />
            </div>

            <div>
              <label htmlFor="sched-scope" className="mb-1 block text-xs font-bold">
                Dataset Scope
              </label>
              <select
                id="sched-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value as ScheduledReportScope)}
                className="ess-field-input"
              >
                {SCHEDULED_REPORT_SCOPES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace('_', ' ').toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sched-format" className="mb-1 block text-xs font-bold">
                File Format
              </label>
              <select
                id="sched-format"
                value={format}
                onChange={(e) => setFormat(e.target.value as ScheduledReportFormat)}
                className="ess-field-input"
              >
                {SCHEDULED_REPORT_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sched-cadence" className="mb-1 block text-xs font-bold">
                Cadence
              </label>
              <select
                id="sched-cadence"
                value={cadence}
                onChange={(e) => setCadence(e.target.value as ReportScheduleCadence)}
                className="ess-field-input"
              >
                {REPORT_SCHEDULE_CADENCES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sched-window" className="mb-1 block text-xs font-bold">
                Reporting Window
              </label>
              <select
                id="sched-window"
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as AnalyticsDatePreset)}
                className="ess-field-input"
              >
                {ANALYTICS_DATE_PRESETS.filter((p) => p !== 'custom').map((p) => (
                  <option key={p} value={p}>
                    {p.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sched-game" className="mb-1 block text-xs font-bold">
                Target Game (optional)
              </label>
              <select
                id="sched-game"
                value={gameId}
                onChange={(e) => setGameId(e.target.value)}
                className="ess-field-input"
              >
                <option value="">All Registered Games</option>
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.displayName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1">
              <label htmlFor="sched-note" className="mb-1 block text-xs font-bold">
                Distribution Note (optional)
              </label>
              <input
                id="sched-note"
                type="text"
                maxLength={255}
                placeholder="e.g. Finance weekly reconciliation archive"
                value={recipientNote}
                onChange={(e) => setRecipientNote(e.target.value)}
                className="ess-field-input"
              />
            </div>

            <button type="submit" disabled={creating} className="ess-btn ess-btn-pri">
              <Plus className="h-4 w-4" />
              {creating ? 'Creating...' : 'Create Schedule'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <LoadingRows rows={4} />
      ) : schedules.length === 0 ? (
        <div className="ess-card p-6">
          <EmptyState
            title="No scheduled reports configured"
            description="Create a recurring schedule above to archive CSV or JSON analytics snapshots on demand."
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {schedules.map((s) => (
            <div key={s.id} className="ess-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="m-0 text-base font-bold">{s.name}</h4>
                    <span className="ess-pill ess-pill-blue">
                      {s.scope.toUpperCase()} · {s.format.toUpperCase()}
                    </span>
                    <StatusBadge status={s.isEnabled ? 'ACTIVE' : 'PAUSED'} />
                  </div>
                  <p className="mb-0 mt-1 text-xs text-[var(--muted)]">
                    Cadence: <b>{s.cadence}</b> · Window: <b>{s.datePreset.replace(/_/g, ' ')}</b> ·
                    Scope: <b>{s.game ? s.game.displayName : 'All Games'}</b>
                    {s.recipientNote ? ` · ${s.recipientNote}` : ''}
                  </p>
                  <p className="mb-0 mt-0.5 text-xs text-[var(--muted)]">
                    Last run: <b>{s.lastRunAt ? formatRelativeDate(s.lastRunAt) : 'Never'}</b> ·
                    Next run: <b>{s.nextRunAt ? formatRelativeDate(s.nextRunAt) : 'Paused'}</b>
                  </p>
                </div>

                {canExport && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => void handleRunNow(s)}
                      className="ess-btn ess-btn-pri py-1.5 text-xs"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {busyId === s.id ? 'Generating...' : 'Run Now'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => void handleToggleEnabled(s)}
                      className="ess-btn py-1.5 text-xs"
                    >
                      {s.isEnabled ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => void handleDelete(s)}
                      aria-label={`Delete ${s.name}`}
                      className="ess-btn py-1.5 text-xs text-[var(--coral)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {s.recentRuns.length > 0 && (
                <div className="mt-4 border-t border-[var(--line)] pt-3">
                  <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                    Recent Generated Snapshots
                  </div>
                  <div className="space-y-1.5">
                    {s.recentRuns.map((r) => (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--soft)] px-3 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={r.status} />
                          <span className="mono font-semibold">{r.fileName ?? r.id.slice(0, 8)}</span>
                          <span className="text-[var(--muted)]">
                            {formatInteger(r.rowCount)} row(s) · {formatRelativeDate(r.startedAt)}
                          </span>
                          {r.errorMessage && (
                            <span className="text-[var(--coral)]">{r.errorMessage}</span>
                          )}
                        </div>
                        {canExport && r.status === 'SUCCEEDED' && (
                          <a
                            href={`${API_BASE}/api/v1/publisher/analytics/scheduled-reports/runs/${r.id}/download`}
                            className="ess-btn py-1 text-xs"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
