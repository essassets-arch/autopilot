'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Check, Copy, Gamepad2, Plus, X } from 'lucide-react';
import {
  GAME_ENVIRONMENTS,
  GAME_PLATFORMS,
  GAME_STATUSES,
  PERMISSIONS,
} from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { GameTile } from '@/components/shell/GameTile';
import {
  EmptyState,
  ErrorBlock,
  LoadingRows,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { ApiError, apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto, PaginatedResponse } from '@/lib/publisher-types';

export default function AllGamesPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_GAMES_READ);
  const canCreate = hasPermission(PERMISSIONS.CORE_GAMES_MANAGE);

  const [data, setData] = useState<PaginatedResponse<GameSummaryDto> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [platform, setPlatform] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [issuedSdkModal, setIssuedSdkModal] = useState<{
    gameName: string;
    gameKey: string;
    sdkKey: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [newGameKey, setNewGameKey] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPackageName, setNewPackageName] = useState('');
  const [newBundleId, setNewBundleId] = useState('');
  const [newPlatform, setNewPlatform] = useState<(typeof GAME_PLATFORMS)[number]>('ANDROID');
  const [newEnvironment, setNewEnvironment] =
    useState<(typeof GAME_ENVIRONMENTS)[number]>('PRODUCTION');
  const [newUnityVersion, setNewUnityVersion] = useState('6000.3.29f1');

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setIssuedSdkModal(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const loadGames = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        sortBy: 'createdAt',
        sortOrder: 'desc',
      });
      if (search.trim()) params.set('search', search.trim());
      if (platform) params.set('platform', platform);
      if (status) params.set('status', status);

      const res = await apiRequest<PaginatedResponse<GameSummaryDto>>(
        `/api/v1/publisher/games?${params.toString()}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch games');
    } finally {
      setLoading(false);
    }
  }, [canRead, page, search, platform, status]);

  useEffect(() => {
    void loadGames();
  }, [loadGames]);

  async function handleRegisterGame(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await apiRequest<{
        game: GameSummaryDto;
        issuedSdkClientKey: string;
      }>('/api/v1/games', {
        method: 'POST',
        body: JSON.stringify({
          gameKey: newGameKey.trim(),
          displayName: newDisplayName.trim(),
          packageName: newPackageName.trim(),
          bundleId: newBundleId.trim(),
          platform: newPlatform,
          environment: newEnvironment,
          unityVersion: newUnityVersion.trim(),
        }),
      });
      setDrawerOpen(false);
      setNewGameKey('');
      setNewDisplayName('');
      setNewPackageName('');
      setNewBundleId('');
      setIssuedSdkModal({
        gameName: result.game.displayName,
        gameKey: result.game.gameKey,
        sdkKey: result.issuedSdkClientKey,
      });
      setCopiedKey(false);
      await loadGames();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError('Failed to register game.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopySdkKey() {
    if (!issuedSdkModal) return;
    await navigator.clipboard.writeText(issuedSdkModal.sdkKey);
    setCopiedKey(true);
  }

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_GAMES_READ} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-2 pt-1">
        <div>
          <h1 className="m-0 text-[28px] font-extrabold text-[var(--ink)] sm:text-[34px]">
            All Games
          </h1>
          <p className="mt-0.5 text-[var(--muted)]">
            Every game registered in Platform Core and mirrored into Publisher Hub.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setDrawerOpen(true);
            }}
            className="ess-btn ess-btn-pri"
          >
            <Plus className="h-4 w-4" />
            Register ESS game
          </button>
        )}
      </div>

      {/* Pill Filter Toolbar */}
      <div className="flex flex-wrap gap-2.5">
        <input
          id="games-search"
          name="search"
          type="search"
          value={search}
          onChange={(e) => {
            setPage(1);
            setSearch(e.target.value);
          }}
          placeholder="Search by display name, game key, or package…"
          aria-label="Search games"
          className="ess-input min-w-[240px] flex-1"
        />

        <select
          id="games-platform-filter"
          name="platform"
          aria-label="Filter by platform"
          value={platform}
          onChange={(e) => {
            setPage(1);
            setPlatform(e.target.value);
          }}
          className="ess-select"
        >
          <option value="">All platforms</option>
          {GAME_PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          id="games-status-filter"
          name="status"
          aria-label="Filter by status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
          className="ess-select"
        >
          <option value="">All statuses</option>
          {GAME_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingRows rows={6} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadGames()} />
      ) : !data || data.items.length === 0 ? (
        <div className="ess-card p-6">
          <EmptyState
            icon={<Gamepad2 className="h-6 w-6" />}
            title="No games found"
            description="No games match your current filters, or none have been registered yet."
            action={
              canCreate ? (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="ess-btn ess-btn-pri"
                >
                  <Plus className="h-4 w-4" />
                  Register ESS game
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="ess-card overflow-hidden">
          <div className="ess-scroll">
            <table className="ess-table">
              <thead>
                <tr>
                  <th>Game / package</th>
                  <th>Platform / env</th>
                  <th>Core status</th>
                  <th>Integration health</th>
                  <th>Config ack</th>
                  <th>Last heartbeat</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((game) => (
                  <tr key={game.id}>
                    <td>
                      <Link
                        href={`/super-admin/publisher/games/${game.id}`}
                        className="flex items-center gap-3"
                      >
                        <GameTile gameKey={game.gameKey} displayName={game.displayName} />
                        <div>
                          <b className="block text-[var(--ink)] hover:text-[var(--blue)]">
                            {game.displayName}
                          </b>
                          <span className="mono block text-[var(--muted)]">
                            {game.packageName ?? game.bundleId ?? game.gameKey}
                          </span>
                        </div>
                      </Link>
                    </td>
                    <td className="text-sm">
                      <span className="block text-[var(--ink)]">{game.platform}</span>
                      <span className="block text-xs text-[var(--muted)]">{game.environment}</span>
                    </td>
                    <td>
                      <StatusBadge status={game.status} />
                    </td>
                    <td>
                      <StatusBadge
                        status={game.publisherProfile?.integrationHealth ?? 'NOT_CONFIGURED'}
                      />
                    </td>
                    <td>
                      <StatusBadge
                        status={game.lastConfigAckVersion ? 'APPLIED' : 'DRAFT'}
                        label={
                          game.lastConfigAckVersion
                            ? `v${game.lastConfigAckVersion} acked`
                            : 'No ack'
                        }
                      />
                    </td>
                    <td className="text-sm text-[var(--muted)]">
                      {formatRelativeDate(game.lastHeartbeatAt)}
                    </td>
                    <td className="text-right">
                      <Link
                        href={`/super-admin/publisher/games/${game.id}`}
                        className="ess-btn"
                      >
                        Open details
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-6 py-3.5 text-sm text-[var(--muted)]">
            <span>
              Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total}{' '}
              total)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="ess-btn"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= data.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="ess-btn"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register ESS Game Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#0e1730]/50"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Register ESS Game"
            className="relative z-10 m-3 flex w-[min(440px,calc(100%-24px))] flex-col rounded-[26px] bg-[var(--surface)] shadow-2xl"
          >
            <header className="flex items-center justify-between px-6 pt-5 pb-2">
              <h3 className="m-0 text-[22px] font-bold text-[var(--ink)]">Register ESS Game</h3>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close drawer"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--soft)] text-[var(--ink)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <form
              onSubmit={handleRegisterGame}
              className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-6 py-3"
            >
              {formError && (
                <div className="rounded-2xl bg-[var(--coral-s)] px-4 py-3 text-xs font-semibold text-[var(--coral)]">
                  {formError}
                </div>
              )}

              <div>
                <label htmlFor="new-game-key" className="mb-1.5 block text-sm font-bold">
                  Game key *
                </label>
                <input
                  id="new-game-key"
                  name="gameKey"
                  required
                  value={newGameKey}
                  onChange={(e) => setNewGameKey(e.target.value)}
                  placeholder="ludo-vibe"
                  className="ess-field-input mono"
                />
              </div>

              <div>
                <label htmlFor="new-display-name" className="mb-1.5 block text-sm font-bold">
                  Display name *
                </label>
                <input
                  id="new-display-name"
                  name="displayName"
                  required
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="Ludo Vibe"
                  className="ess-field-input"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-platform" className="mb-1.5 block text-sm font-bold">
                    Platform
                  </label>
                  <select
                    id="new-platform"
                    name="platform"
                    value={newPlatform}
                    onChange={(e) =>
                      setNewPlatform(e.target.value as (typeof GAME_PLATFORMS)[number])
                    }
                    className="ess-field-select"
                  >
                    {GAME_PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="new-environment" className="mb-1.5 block text-sm font-bold">
                    Environment
                  </label>
                  <select
                    id="new-environment"
                    name="environment"
                    value={newEnvironment}
                    onChange={(e) =>
                      setNewEnvironment(e.target.value as (typeof GAME_ENVIRONMENTS)[number])
                    }
                    className="ess-field-select"
                  >
                    {GAME_ENVIRONMENTS.map((env) => (
                      <option key={env} value={env}>
                        {env}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="new-package-name" className="mb-1.5 block text-sm font-bold">
                  Android package name <span className="font-normal text-[var(--muted)]">(optional)</span>
                </label>
                <input
                  id="new-package-name"
                  name="packageName"
                  value={newPackageName}
                  onChange={(e) => setNewPackageName(e.target.value)}
                  placeholder="com.ess.ludovibe"
                  className="ess-field-input mono"
                />
              </div>

              <div>
                <label htmlFor="new-bundle-id" className="mb-1.5 block text-sm font-bold">
                  iOS bundle ID <span className="font-normal text-[var(--muted)]">(optional)</span>
                </label>
                <input
                  id="new-bundle-id"
                  name="bundleId"
                  value={newBundleId}
                  onChange={(e) => setNewBundleId(e.target.value)}
                  placeholder="com.ess.ludovibe.ios"
                  className="ess-field-input mono"
                />
              </div>

              <div>
                <label htmlFor="new-unity-version" className="mb-1.5 block text-sm font-bold">
                  Unity version
                </label>
                <input
                  id="new-unity-version"
                  name="unityVersion"
                  value={newUnityVersion}
                  onChange={(e) => setNewUnityVersion(e.target.value)}
                  placeholder="6000.3.29f1"
                  className="ess-field-input mono"
                />
              </div>

              <div className="mt-auto flex justify-end gap-2.5 pt-3 pb-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="ess-btn"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="ess-btn ess-btn-pri"
                >
                  {submitting ? 'Registering...' : 'Register game'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-time SDK Client Key Modal */}
      {issuedSdkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0e1730]/50 p-4">
          <div
            role="dialog"
            aria-label="SDK key"
            className="w-[min(480px,100%)] rounded-[28px] bg-[var(--surface)] p-7 shadow-2xl"
          >
            <h3 className="m-0 mb-1.5 text-2xl font-extrabold text-[var(--ink)]">
              Game registered: {issuedSdkModal.gameName}
            </h3>
            <p className="m-0 mb-4 text-sm text-[var(--muted)]">
              Copy the SDK key now. Only its cryptographic hash is stored, so it cannot be shown again.
            </p>

            <div className="mb-3.5 rounded-[14px] bg-[var(--sun-s)] px-3.5 py-2.5 text-sm font-bold text-[#8a5200]">
              Save this key somewhere safe before closing this window.
            </div>

            <div className="mono mb-4 break-all rounded-[14px] border-2 border-dashed border-[var(--line)] bg-[var(--soft)] p-3.5 text-[var(--ink)]">
              {issuedSdkModal.sdkKey}
            </div>

            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => void handleCopySdkKey()}
                className="ess-btn"
              >
                {copiedKey ? <Check className="h-4 w-4 text-[var(--mint)]" /> : <Copy className="h-4 w-4" />}
                {copiedKey ? 'Copied' : 'Copy SDK key'}
              </button>
              <button
                type="button"
                onClick={() => setIssuedSdkModal(null)}
                className="ess-btn ess-btn-pri"
              >
                I have saved the key
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
