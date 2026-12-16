'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, RefreshCw, Server, Users } from 'lucide-react';
import { PERMISSIONS, SERVER_POD_STATUSES, type ServerPodStatus } from '@ess/shared';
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

interface ServerPodRow {
  id: string;
  gameId: string;
  gameKey: string;
  gameName: string;
  gameIconUrl?: string | null;
  podKey: string;
  region: string;
  status: string;
  reportedStatus: string;
  staleHeartbeat: boolean;
  activePlayers: number;
  activeTables: number;
  cpuPercent: number | null;
  memoryPercent: number | null;
  latencyMs: number | null;
  appVersion: string | null;
  lastHeartbeatAt: string;
}

interface LiveTableRow {
  id: string;
  gameId: string;
  gameKey: string;
  gameName: string;
  podKey: string | null;
  region: string | null;
  tableKey: string;
  modeKey: string;
  status: string;
  playerCount: number;
  maxPlayers: number;
  startedAt: string;
  updatedAt: string;
}

interface LiveOpsOverviewPayload {
  summary: {
    onlinePlayersTotal: number;
    activeTablesCount: number;
    waitingTablesCount: number;
    totalPodsCount: number;
    healthyPodsCount: number;
    unresponsivePodsCount: number;
  };
  pods: ServerPodRow[];
  activeTables: LiveTableRow[];
}

export default function LiveTablesAndPodsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_LIVEOPS_READ);
  const canManage = hasPermission(PERMISSIONS.PUBLISHER_LIVEOPS_MANAGE);

  const [games, setGames] = useState<GameSummaryDto[]>([]);
  const [selectedGameId, setSelectedGameId] = useState('');
  const [podStatusFilter, setPodStatusFilter] = useState('');
  const [tableSearch, setTableSearch] = useState('');

  const [overview, setOverview] = useState<LiveOpsOverviewPayload | null>(null);
  const [tablesPageData, setTablesPageData] = useState<PaginatedResponse<LiveTableRow> | null>(null);
  const [tablesPage, setTablesPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [updatingPodId, setUpdatingPodId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const ovQs = new URLSearchParams();
      if (selectedGameId) ovQs.set('gameId', selectedGameId);

      const tblQs = new URLSearchParams({ page: String(tablesPage), pageSize: '20' });
      if (selectedGameId) tblQs.set('gameId', selectedGameId);
      if (tableSearch.trim()) tblQs.set('search', tableSearch.trim());

      const [gmRes, ovRes, tblRes] = await Promise.all([
        apiRequest<PaginatedResponse<GameSummaryDto>>('/api/v1/publisher/games?page=1&pageSize=100'),
        apiRequest<LiveOpsOverviewPayload>(`/api/v1/publisher/live-ops/overview?${ovQs.toString()}`),
        apiRequest<PaginatedResponse<LiveTableRow>>(`/api/v1/publisher/live-ops/tables?${tblQs.toString()}`),
      ]);

      setGames(gmRes.items);
      setOverview(ovRes);
      setTablesPageData(tblRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load live tables and pods');
    } finally {
      setLoading(false);
    }
  }, [canRead, selectedGameId, tableSearch, tablesPage]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_LIVEOPS_READ} />;
  }

  const handlePodStatusChange = async (podId: string, status: ServerPodStatus) => {
    setUpdatingPodId(podId);
    setNotice(null);
    setError(null);
    try {
      await apiRequest(`/api/v1/publisher/live-ops/pods/${podId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadData();
      setNotice(`Updated server pod status to ${status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update pod status');
    } finally {
      setUpdatingPodId(null);
    }
  };

  const filteredPods = (overview?.pods ?? []).filter(
    (p) => !podStatusFilter || p.status === podStatusFilter,
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-1 pt-1">
        <div>
          <h1 className="m-0 text-[34px] font-extrabold leading-tight">Live Tables &amp; Pods</h1>
          <p className="mt-1 mb-0 text-[var(--muted)]">
            Real-time multiplayer matches, active player counts, and game server node health across connected titles.
          </p>
        </div>
        <button type="button" onClick={() => void loadData()} className="ess-btn">
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className="ess-card border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          {notice}
        </div>
      )}

      {/* Filter Bar */}
      <div className="ess-card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[200px] flex-1">
          <label htmlFor="live-game-filter" className="mb-1 block text-xs font-bold text-[var(--muted)]">
            Game Filter
          </label>
          <select
            id="live-game-filter"
            name="gameId"
            value={selectedGameId}
            onChange={(e) => {
              setSelectedGameId(e.target.value);
              setTablesPage(1);
            }}
            className="ess-field-select"
          >
            <option value="">All Registered Games</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[170px]">
          <label htmlFor="live-pod-status" className="mb-1 block text-xs font-bold text-[var(--muted)]">
            Pod Health Filter
          </label>
          <select
            id="live-pod-status"
            name="podStatus"
            value={podStatusFilter}
            onChange={(e) => setPodStatusFilter(e.target.value)}
            className="ess-field-select"
          >
            <option value="">All Pod States</option>
            {SERVER_POD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[220px] flex-1">
          <label htmlFor="live-table-search" className="mb-1 block text-xs font-bold text-[var(--muted)]">
            Search Table or Mode
          </label>
          <input
            id="live-table-search"
            name="tableSearch"
            type="search"
            placeholder="Table ID or game mode..."
            value={tableSearch}
            onChange={(e) => {
              setTableSearch(e.target.value);
              setTablesPage(1);
            }}
            className="ess-field-input"
          />
        </div>
      </div>

      {loading ? (
        <LoadingCards count={4} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadData()} />
      ) : overview ? (
        <>
          <div className="ess-card ess-strip">
            <div className="ess-kpi">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
                <Users className="h-3.5 w-3.5" /> Players Online Now
              </div>
              <div className="disp mt-1.5 text-3xl font-extrabold">
                {formatInteger(overview.summary.onlinePlayersTotal)}
              </div>
              <div className="text-xs text-[var(--muted)]">Reported by live game servers</div>
            </div>

            <div className="ess-kpi">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
                <Activity className="h-3.5 w-3.5" /> Active Tables
              </div>
              <div className="disp mt-1.5 text-3xl font-extrabold">
                {formatInteger(overview.summary.activeTablesCount)}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {formatInteger(overview.summary.waitingTablesCount)} waiting in lobby
              </div>
            </div>

            <div className="ess-kpi">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
                <Server className="h-3.5 w-3.5" /> Healthy Server Pods
              </div>
              <div className="disp mt-1.5 text-3xl font-extrabold text-[var(--mint)]">
                {formatInteger(overview.summary.healthyPodsCount)}
              </div>
              <div className="text-xs text-[var(--muted)]">
                Out of {formatInteger(overview.summary.totalPodsCount)} registered pods
              </div>
            </div>

            <div className="ess-kpi">
              <div className="text-xs font-medium text-[var(--muted)]">Unresponsive / Degraded</div>
              <div
                className={`disp mt-1.5 text-3xl font-extrabold ${
                  overview.summary.unresponsivePodsCount > 0 ? 'text-[var(--coral)]' : 'text-[var(--ink)]'
                }`}
              >
                {formatInteger(overview.summary.unresponsivePodsCount)}
              </div>
              <div className="text-xs text-[var(--muted)]">Missed heartbeat (&gt; 2 min) or degraded</div>
            </div>
          </div>

          {/* Server Pods Card */}
          <div className="ess-card overflow-hidden">
            <div className="px-6 pt-5 pb-2">
              <h2 className="m-0 text-lg font-bold">Multiplayer Server Pods</h2>
            </div>
            {filteredPods.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<Server className="h-6 w-6" />}
                  title="No game server pods reporting yet"
                  description="Once your Unity multiplayer servers invoke SendServerPodHeartbeatAsync(), active pod load, latency, and region health appear automatically here."
                  action={
                    <Link href="/super-admin/publisher/games" className="ess-btn">
                      View Game SDK Setup →
                    </Link>
                  }
                />
              </div>
            ) : (
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Game / Pod</th>
                      <th>Region</th>
                      <th>Health</th>
                      <th>Players / Tables</th>
                      <th>CPU / Memory / Latency</th>
                      <th>Last Heartbeat</th>
                      {canManage && (
                        <th className="text-right">
                          <span className="sr-only">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPods.map((pod) => (
                      <tr key={pod.id}>
                        <td>
                          <div className="flex items-center gap-2.5">
                            <GameTile
                              gameKey={pod.gameKey}
                              displayName={pod.gameName}
                              iconUrl={pod.gameIconUrl}
                            />
                            <div>
                              <b className="block">{pod.gameName}</b>
                              <span className="mono text-xs text-[var(--muted)]">{pod.podKey}</span>
                            </div>
                          </div>
                        </td>
                        <td className="mono text-xs">{pod.region}</td>
                        <td>
                          <StatusBadge status={pod.status} />
                        </td>
                        <td className="text-xs">
                          <b>{formatInteger(pod.activePlayers)}</b> players ·{' '}
                          {formatInteger(pod.activeTables)} tables
                        </td>
                        <td className="mono text-xs text-[var(--muted)]">
                          {pod.cpuPercent !== null ? `${pod.cpuPercent}% CPU` : '—'} ·{' '}
                          {pod.memoryPercent !== null ? `${pod.memoryPercent}% RAM` : '—'} ·{' '}
                          {pod.latencyMs !== null ? `${pod.latencyMs} ms` : '—'}
                        </td>
                        <td className="text-xs text-[var(--muted)]">
                          {formatRelativeDate(pod.lastHeartbeatAt)}
                        </td>
                        {canManage && (
                          <td className="text-right">
                            <div className="flex justify-end gap-1.5">
                              {pod.status !== 'DRAINING' && (
                                <button
                                  type="button"
                                  disabled={updatingPodId === pod.id}
                                  onClick={() => void handlePodStatusChange(pod.id, 'DRAINING')}
                                  className="ess-btn py-1 text-xs"
                                >
                                  Drain
                                </button>
                              )}
                              {pod.status !== 'HEALTHY' && (
                                <button
                                  type="button"
                                  disabled={updatingPodId === pod.id}
                                  onClick={() => void handlePodStatusChange(pod.id, 'HEALTHY')}
                                  className="ess-btn py-1 text-xs"
                                >
                                  Mark Healthy
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Live Tables Card */}
          <div className="ess-card overflow-hidden">
            <div className="px-6 pt-5 pb-2">
              <h2 className="m-0 text-lg font-bold">Live Multiplayer Tables</h2>
            </div>
            {!tablesPageData || tablesPageData.items.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No active match tables recorded"
                  description="Connected game servers stream live match rooms as players start and finish rounds."
                />
              </div>
            ) : (
              <>
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Table</th>
                        <th>Game</th>
                        <th>Mode</th>
                        <th>Status</th>
                        <th>Occupancy</th>
                        <th>Pod / Region</th>
                        <th>Updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tablesPageData.items.map((t) => (
                        <tr key={t.id}>
                          <td className="mono font-bold">{t.tableKey}</td>
                          <td>{t.gameName}</td>
                          <td className="mono text-xs">{t.modeKey}</td>
                          <td>
                            <StatusBadge status={t.status} />
                          </td>
                          <td>
                            <b>{t.playerCount}</b> / {t.maxPlayers} players
                          </td>
                          <td className="mono text-xs text-[var(--muted)]">
                            {t.podKey ?? '—'} {t.region ? `(${t.region})` : ''}
                          </td>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(t.updatedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {tablesPageData.pagination.totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3 text-sm text-[var(--muted)]">
                    <span>
                      Page {tablesPageData.pagination.page} of {tablesPageData.pagination.totalPages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={tablesPage <= 1}
                        onClick={() => setTablesPage((p) => p - 1)}
                        className="ess-btn py-1.5 text-xs"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={tablesPage >= tablesPageData.pagination.totalPages}
                        onClick={() => setTablesPage((p) => p + 1)}
                        className="ess-btn py-1.5 text-xs"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
