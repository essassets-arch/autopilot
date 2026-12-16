'use client';

import { useCallback, useEffect, useState } from 'react';
import { Ban, MessageSquareWarning, Plus, RefreshCw, ShieldAlert, X } from 'lucide-react';
import {
  BAN_SCOPES,
  BAN_STATUSES,
  CHAT_REPORT_STATUSES,
  PERMISSIONS,
  type BanScope,
} from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto, PaginatedResponse } from '@/lib/publisher-types';

const SAFETY_TABS = [
  { id: 'bans', label: 'Anti-Cheat & Bans' },
  { id: 'chat', label: 'Chat Moderation' },
] as const;

type SafetyTab = (typeof SAFETY_TABS)[number]['id'];

interface BanRow {
  id: string;
  gameId: string | null;
  gameName: string;
  playerId: string | null;
  playerDisplayName: string | null;
  externalPlayerId: string | null;
  scope: string;
  status: string;
  targetDisplayMasked: string;
  reason: string;
  expiresAt: string | null;
  issuedByEmail: string | null;
  revokedByEmail: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  createdAt: string;
}

interface ChatReportRow {
  id: string;
  gameId: string;
  gameName: string;
  reporterPlayerId: string;
  reportedPlayerId: string;
  reportedPlayerName: string | null;
  tableKey: string | null;
  messageText: string;
  reportReason: string;
  chatContext: Array<{
    senderId: string;
    senderName?: string;
    text: string;
    sentAt?: string;
  }>;
  status: string;
  actionTaken: string;
  resolutionNotes: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export default function SafetyAndModerationPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_SAFETY_READ);
  const canBan = hasPermission(PERMISSIONS.PUBLISHER_SAFETY_BAN);
  const canModerate = hasPermission(PERMISSIONS.PUBLISHER_SAFETY_MODERATE);

  const [tab, setTab] = useState<SafetyTab>('bans');
  const [games, setGames] = useState<GameSummaryDto[]>([]);
  const [gameFilter, setGameFilter] = useState('');

  // Bans filters
  const [scopeFilter, setScopeFilter] = useState('');
  const [banStatusFilter, setBanStatusFilter] = useState('ACTIVE');
  const [banSearch, setBanSearch] = useState('');
  const [bansPage, setBansPage] = useState(1);
  const [bansData, setBansData] = useState<PaginatedResponse<BanRow> | null>(null);

  // Chat filters
  const [chatStatusFilter, setChatStatusFilter] = useState('PENDING');
  const [chatSearch, setChatSearch] = useState('');
  const [chatPage, setChatPage] = useState(1);
  const [chatData, setChatData] = useState<PaginatedResponse<ChatReportRow> | null>(null);

  // Ban drawer
  const [banDrawerOpen, setBanDrawerOpen] = useState(false);
  const [newBanGameId, setNewBanGameId] = useState('');
  const [newBanScope, setNewBanScope] = useState<BanScope>('PLAYER');
  const [newBanTarget, setNewBanTarget] = useState('');
  const [newBanReason, setNewBanReason] = useState('');
  const [creatingBan, setCreatingBan] = useState(false);

  // Revoke modal & Chat moderation modal
  const [revokeTarget, setRevokeTarget] = useState<BanRow | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const [reviewReport, setReviewReport] = useState<ChatReportRow | null>(null);
  const [modNotes, setModNotes] = useState('');
  const [resolving, setResolving] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const gmPromise = apiRequest<PaginatedResponse<GameSummaryDto>>(
        '/api/v1/publisher/games?page=1&pageSize=100',
      );
      if (tab === 'bans') {
        const qs = new URLSearchParams({ page: String(bansPage), pageSize: '20' });
        if (gameFilter) qs.set('gameId', gameFilter);
        if (scopeFilter) qs.set('scope', scopeFilter);
        if (banStatusFilter) qs.set('status', banStatusFilter);
        if (banSearch.trim()) qs.set('search', banSearch.trim());

        const [gmRes, bRes] = await Promise.all([
          gmPromise,
          apiRequest<PaginatedResponse<BanRow>>(`/api/v1/publisher/safety/bans?${qs.toString()}`),
        ]);
        setGames(gmRes.items);
        setBansData(bRes);
      } else {
        const qs = new URLSearchParams({ page: String(chatPage), pageSize: '20' });
        if (gameFilter) qs.set('gameId', gameFilter);
        if (chatStatusFilter) qs.set('status', chatStatusFilter);
        if (chatSearch.trim()) qs.set('search', chatSearch.trim());

        const [gmRes, cRes] = await Promise.all([
          gmPromise,
          apiRequest<PaginatedResponse<ChatReportRow>>(
            `/api/v1/publisher/safety/chat-reports?${qs.toString()}`,
          ),
        ]);
        setGames(gmRes.items);
        setChatData(cRes);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load safety and moderation data');
    } finally {
      setLoading(false);
    }
  }, [
    banSearch,
    banStatusFilter,
    bansPage,
    canRead,
    chatPage,
    chatSearch,
    chatStatusFilter,
    gameFilter,
    scopeFilter,
    tab,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBanDrawerOpen(false);
        setRevokeTarget(null);
        setReviewReport(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_SAFETY_READ} />;
  }

  const handleCreateBan = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingBan(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest('/api/v1/publisher/safety/bans', {
        method: 'POST',
        body: JSON.stringify({
          gameId: newBanGameId || null,
          scope: newBanScope,
          targetValue: newBanTarget.trim(),
          reason: newBanReason.trim(),
        }),
      });
      setBanDrawerOpen(false);
      setNewBanTarget('');
      setNewBanReason('');
      await loadData();
      setNotice(`Issued ${newBanScope.toLowerCase()} enforcement ban.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to create ban');
    } finally {
      setCreatingBan(false);
    }
  };

  const handleRevokeBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeTarget) return;
    setRevoking(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/publisher/safety/bans/${revokeTarget.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: revokeReason.trim() }),
      });
      setRevokeTarget(null);
      setRevokeReason('');
      await loadData();
      setNotice('Ban lifted and audit event recorded.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to lift ban');
    } finally {
      setRevoking(false);
    }
  };

  const handleModerate = async (action: 'MUTE' | 'SHADOW_MUTE' | 'BAN' | 'DISMISS') => {
    if (!reviewReport) return;
    setResolving(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/publisher/safety/chat-reports/${reviewReport.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          ...(action === 'MUTE' ? { muteMinutes: 1440 } : {}),
          ...(modNotes.trim() ? { resolutionNotes: modNotes.trim() } : {}),
        }),
      });
      setReviewReport(null);
      setModNotes('');
      await loadData();
      setNotice(`Moderation decision (${action}) applied cleanly.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to resolve chat report');
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-1 pt-1">
        <div>
          <h1 className="m-0 text-[34px] font-extrabold leading-tight">Safety &amp; Moderation</h1>
          <p className="mt-1 mb-0 text-[var(--muted)]">
            Manage anti-cheat player, device, and network bans alongside reported live table chat moderation.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void loadData()} className="ess-btn">
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
          {canBan && (
            <button type="button" onClick={() => setBanDrawerOpen(true)} className="ess-btn pri">
              <Plus className="h-4 w-4" /> Issue Ban
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="ess-card border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          {notice}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="ess-card border border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-3 text-sm font-bold text-[var(--coral)]"
        >
          {actionError}
        </div>
      )}

      <div className="ess-tabs self-start" role="tablist" aria-label="Safety and moderation sections">
        {SAFETY_TABS.map((t) => (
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

      {/* Filters */}
      <div className="ess-card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[180px]">
          <label htmlFor="safety-game" className="mb-1 block text-xs font-bold text-[var(--muted)]">
            Game Scope
          </label>
          <select
            id="safety-game"
            name="gameId"
            value={gameFilter}
            onChange={(e) => {
              setGameFilter(e.target.value);
              setBansPage(1);
              setChatPage(1);
            }}
            className="ess-field-select"
          >
            <option value="">All Games</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.displayName}
              </option>
            ))}
          </select>
        </div>

        {tab === 'bans' ? (
          <>
            <div className="min-w-[150px]">
              <label htmlFor="ban-scope" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Target Type
              </label>
              <select
                id="ban-scope"
                name="scope"
                value={scopeFilter}
                onChange={(e) => {
                  setScopeFilter(e.target.value);
                  setBansPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Types</option>
                {BAN_SCOPES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[140px]">
              <label htmlFor="ban-status" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Status
              </label>
              <select
                id="ban-status"
                name="status"
                value={banStatusFilter}
                onChange={(e) => {
                  setBanStatusFilter(e.target.value);
                  setBansPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Statuses</option>
                {BAN_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[200px] flex-1">
              <label htmlFor="ban-search" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Search Bans
              </label>
              <input
                id="ban-search"
                name="banSearch"
                type="search"
                placeholder="Player ID, masked target, or reason..."
                value={banSearch}
                onChange={(e) => {
                  setBanSearch(e.target.value);
                  setBansPage(1);
                }}
                className="ess-field-input"
              />
            </div>
          </>
        ) : (
          <>
            <div className="min-w-[160px]">
              <label htmlFor="chat-status" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Report Status
              </label>
              <select
                id="chat-status"
                name="chatStatus"
                value={chatStatusFilter}
                onChange={(e) => {
                  setChatStatusFilter(e.target.value);
                  setChatPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Statuses</option>
                {CHAT_REPORT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[220px] flex-1">
              <label htmlFor="chat-search" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Search Reports
              </label>
              <input
                id="chat-search"
                name="chatSearch"
                type="search"
                placeholder="Reported player, message text, or reason..."
                value={chatSearch}
                onChange={(e) => {
                  setChatSearch(e.target.value);
                  setChatPage(1);
                }}
                className="ess-field-input"
              />
            </div>
          </>
        )}
      </div>

      {loading ? (
        <LoadingCards count={3} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadData()} />
      ) : tab === 'bans' ? (
        <div className="ess-card overflow-hidden">
          {!bansData || bansData.items.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Ban className="h-6 w-6" />}
                title="No enforcement bans match the current filter"
                description="Use Issue Ban above to block a cheating player, device identifier, or protected network address across one or all games."
              />
            </div>
          ) : (
            <>
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Scope / Target</th>
                      <th>Game Scope</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Issued By</th>
                      <th>Created</th>
                      {canBan && (
                        <th className="text-right">
                          <span className="sr-only">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {bansData.items.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <b className="mono block">{b.targetDisplayMasked}</b>
                          <span className="text-xs text-[var(--muted)]">{b.scope}</span>
                        </td>
                        <td className="text-sm">{b.gameName}</td>
                        <td className="max-w-[260px] text-xs">
                          <div>{b.reason}</div>
                          {b.revokeReason && (
                            <div className="mt-0.5 text-[var(--muted)]">
                              Revoked: {b.revokeReason}
                            </div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={b.status} />
                        </td>
                        <td className="text-xs text-[var(--muted)]">{b.issuedByEmail ?? '—'}</td>
                        <td className="text-xs text-[var(--muted)]">
                          {formatRelativeDate(b.createdAt)}
                        </td>
                        {canBan && (
                          <td className="text-right">
                            {b.status === 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={() => setRevokeTarget(b)}
                                className="ess-btn py-1.5 text-xs"
                              >
                                Lift Ban
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {bansData.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3 text-sm text-[var(--muted)]">
                  <span>
                    Page {bansData.pagination.page} of {bansData.pagination.totalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={bansPage <= 1}
                      onClick={() => setBansPage((p) => p - 1)}
                      className="ess-btn py-1.5 text-xs"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={bansPage >= bansData.pagination.totalPages}
                      onClick={() => setBansPage((p) => p + 1)}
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
      ) : (
        <div className="ess-card overflow-hidden">
          {!chatData || chatData.items.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<MessageSquareWarning className="h-6 w-6" />}
                title="No chat moderation reports in this queue"
                description="When players report abusive in-game chat or audio messages, reports and surrounding chat history land here for review."
              />
            </div>
          ) : (
            <div className="ess-scroll">
              <table className="ess-table">
                <thead>
                  <tr>
                    <th>Reported Player / Game</th>
                    <th>Flagged Message</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Reported</th>
                    <th className="text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {chatData.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <b className="block">{r.reportedPlayerName ?? r.reportedPlayerId}</b>
                        <span className="text-xs text-[var(--muted)]">
                          {r.gameName} {r.tableKey ? `· ${r.tableKey}` : ''}
                        </span>
                      </td>
                      <td className="max-w-[280px] text-xs">{r.messageText}</td>
                      <td className="text-xs">{r.reportReason}</td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="text-xs text-[var(--muted)]">
                        {formatRelativeDate(r.createdAt)}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setReviewReport(r);
                            setModNotes(r.resolutionNotes ?? '');
                          }}
                          className="ess-btn py-1.5 text-xs"
                        >
                          Review &amp; Act
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Issue Ban Drawer */}
      {banDrawerOpen && (
        <>
          <div className="ess-scrim is-open" onClick={() => setBanDrawerOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Issue Anti-Cheat Ban" className="ess-drawer is-open">
            <header className="flex items-center justify-between px-6 pt-5 pb-3">
              <h2 className="m-0 text-xl font-extrabold">Issue Anti-Cheat Ban</h2>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setBanDrawerOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <form onSubmit={(e) => void handleCreateBan(e)} className="flex-1 space-y-4 overflow-y-auto px-6 py-3">
              <p className="m-0 text-xs text-[var(--muted)]">
                Device identifiers and network addresses are stored strictly in protected one-way form so no raw network details are retained.
              </p>

              <div>
                <label htmlFor="new-ban-scope" className="mb-1 block text-xs font-bold">
                  Ban Scope *
                </label>
                <select
                  id="new-ban-scope"
                  name="scope"
                  value={newBanScope}
                  onChange={(e) => setNewBanScope(e.target.value as BanScope)}
                  className="ess-field-select"
                >
                  <option value="PLAYER">Player Account ID</option>
                  <option value="DEVICE_HASH">Device Identifier</option>
                  <option value="IP_HASH">Network IP Address</option>
                </select>
              </div>

              <div>
                <label htmlFor="new-ban-game" className="mb-1 block text-xs font-bold">
                  Game Scope
                </label>
                <select
                  id="new-ban-game"
                  name="gameId"
                  value={newBanGameId}
                  onChange={(e) => setNewBanGameId(e.target.value)}
                  className="ess-field-select"
                >
                  <option value="">All Games (Global Portfolio Ban)</option>
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="new-ban-target" className="mb-1 block text-xs font-bold">
                  Target Identifier *
                </label>
                <input
                  id="new-ban-target"
                  name="targetValue"
                  type="text"
                  required
                  minLength={2}
                  placeholder={
                    newBanScope === 'PLAYER'
                      ? 'Player external ID (e.g., player-1049)'
                      : newBanScope === 'DEVICE_HASH'
                        ? 'Device ID or hardware fingerprint'
                        : 'IP address to block'
                  }
                  value={newBanTarget}
                  onChange={(e) => setNewBanTarget(e.target.value)}
                  className="ess-field-input mono"
                />
              </div>

              <div>
                <label htmlFor="new-ban-reason" className="mb-1 block text-xs font-bold">
                  Reason *
                </label>
                <textarea
                  id="new-ban-reason"
                  name="reason"
                  required
                  minLength={3}
                  rows={3}
                  placeholder="Describe the verified exploit, tampering, or abuse."
                  value={newBanReason}
                  onChange={(e) => setNewBanReason(e.target.value)}
                  className="ess-field-input"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setBanDrawerOpen(false)} className="ess-btn">
                  Cancel
                </button>
                <button type="submit" disabled={creatingBan} className="ess-btn pri">
                  {creatingBan ? 'Issuing Ban...' : 'Confirm & Issue Ban'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* Revoke Ban Modal */}
      {revokeTarget && (
        <>
          <div className="ess-scrim is-open" onClick={() => setRevokeTarget(null)} />
          <div role="dialog" aria-modal="true" aria-label="Lift Ban" className="ess-modal is-open">
            <form onSubmit={(e) => void handleRevokeBan(e)}>
              <h3 className="m-0 text-xl font-extrabold">Lift Active Ban</h3>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Restore access for <span className="mono">{revokeTarget.targetDisplayMasked}</span>.
              </p>
              <div className="mt-4">
                <label htmlFor="revoke-reason" className="mb-1 block text-xs font-bold">
                  Reason for Lifting Ban *
                </label>
                <input
                  id="revoke-reason"
                  name="revokeReason"
                  type="text"
                  required
                  minLength={3}
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  placeholder="e.g., Appeal verified"
                  className="ess-field-input"
                />
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={() => setRevokeTarget(null)} className="ess-btn">
                  Cancel
                </button>
                <button type="submit" disabled={revoking} className="ess-btn pri">
                  {revoking ? 'Updating...' : 'Lift Ban'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* Chat Report Moderation Modal */}
      {reviewReport && (
        <>
          <div className="ess-scrim is-open" onClick={() => setReviewReport(null)} />
          <div role="dialog" aria-modal="true" aria-label="Moderate Chat Report" className="ess-modal is-open">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="m-0 text-xl font-extrabold">Chat Moderation Review</h3>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  {reviewReport.gameName} · Reported player:{' '}
                  <b>{reviewReport.reportedPlayerName ?? reviewReport.reportedPlayerId}</b>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setReviewReport(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-2xl border border-[var(--coral-s)] bg-[var(--coral-s)] p-3 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-[var(--coral)]">
                <ShieldAlert className="h-4 w-4" /> Reported Message ({reviewReport.reportReason})
              </div>
              <p className="mt-1 mb-0 text-[var(--ink)]">{reviewReport.messageText}</p>
            </div>

            <div className="mt-3">
              <div className="mb-1 text-xs font-bold text-[var(--muted)]">Surrounding Chat Context</div>
              {reviewReport.chatContext.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">No surrounding messages attached.</p>
              ) : (
                <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-2xl bg-[var(--soft)] p-3 text-xs">
                  {reviewReport.chatContext.map((m, idx) => (
                    <div key={`${m.senderId}-${idx}`}>
                      <b>{m.senderName ?? m.senderId}:</b> <span>{m.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {canModerate && (
              <div className="mt-4 space-y-3">
                <div>
                  <label htmlFor="mod-notes" className="mb-1 block text-xs font-bold">
                    Moderator Notes
                  </label>
                  <input
                    id="mod-notes"
                    name="resolutionNotes"
                    type="text"
                    placeholder="Optional notes recorded in audit log..."
                    value={modNotes}
                    onChange={(e) => setModNotes(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleModerate('DISMISS')}
                    className="ess-btn text-xs"
                  >
                    Dismiss False Report
                  </button>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleModerate('SHADOW_MUTE')}
                    className="ess-btn text-xs"
                  >
                    Shadow-Mute
                  </button>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleModerate('MUTE')}
                    className="ess-btn text-xs"
                  >
                    Mute 24h
                  </button>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleModerate('BAN')}
                    className="ess-btn pri text-xs"
                  >
                    Ban Player
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
