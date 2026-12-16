'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ExternalLink, Layers, RefreshCw, Rocket, ShieldCheck } from 'lucide-react';
import { PLAY_RELEASE_TRACKS, type PlayReleaseTrack } from '@ess/shared';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { EmptyState } from '@/components/shell/StateBlocks';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';

export interface PlayTrackBadge {
  track: string;
  releaseName: string | null;
  status: string | null;
  latestVersionCode: string | null;
  userFraction: number | null;
  syncedAt: string;
}

export interface PlayPortfolioMatrixRow {
  gameId: string;
  gameKey: string;
  displayName: string;
  gameStatus: string;
  playAppLinkId: string | null;
  packageName: string | null;
  appTitle: string | null;
  defaultLanguage: string | null;
  listingComplete: boolean;
  connectionEmail: string | null;
  connectionStatus: string | null;
  lastSyncedAt: string | null;
  tracksSyncedCount: number;
  tracks: {
    internal: PlayTrackBadge | null;
    alpha: PlayTrackBadge | null;
    beta: PlayTrackBadge | null;
    production: PlayTrackBadge | null;
  };
  latestAabGate: {
    id: string;
    track: string;
    versionCode: number;
    versionName: string;
    status: string;
    releaseBlocked: boolean;
    createdAt: string;
  } | null;
  latestReleaseEdit: {
    id: string;
    track: string;
    versionCode: string | null;
    versionName: string | null;
    status: string;
    createdAt: string;
  } | null;
  reviews: {
    total: number;
    unanswered: number;
    avgRating: string | null;
  };
  vitals: {
    latestDate: string;
    crashRatePct: string | null;
    anrRatePct: string | null;
  } | null;
}

interface PlayPortfolioPipelineProps {
  portfolioMatrix: PlayPortfolioMatrixRow[];
  syncingId: string | null;
  canDraftRelease: boolean;
  canPublishRelease: boolean;
  canRunAabGate: boolean;
  onSyncSingle: (playAppLinkId: string) => Promise<void>;
  onSelectAppTab: (playAppLinkId: string, targetTab: 'reviews' | 'vitals' | 'releases') => void;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

function renderTrackChip(shortLabel: string, trk: PlayTrackBadge | null) {
  if (!trk || !trk.latestVersionCode) {
    return (
      <span className="rounded-full bg-[var(--soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted)]">
        {shortLabel}: —
      </span>
    );
  }
  const pct =
    trk.userFraction !== null && trk.userFraction < 1
      ? ` (${Math.round(trk.userFraction * 100)}%)`
      : '';
  return (
    <span className="rounded-full bg-[var(--blue-s)] px-2 py-0.5 text-[10px] font-bold text-[var(--blue)]">
      {shortLabel}: v{trk.latestVersionCode}
      {pct}
    </span>
  );
}

export function PlayPortfolioPipeline({
  portfolioMatrix,
  syncingId,
  canDraftRelease,
  canPublishRelease,
  canRunAabGate,
  onSyncSingle,
  onSelectAppTab,
  onReload,
  onNotice,
  onError,
}: PlayPortfolioPipelineProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'UNSYNCED_TRACKS' | 'UNANSWERED_REVIEWS' | 'GATE_BLOCKED'>('ALL');
  const [syncingAll, setSyncingAll] = useState(false);

  // Release Pipeline State
  const [pipelineGameId, setPipelineGameId] = useState<string>(portfolioMatrix[0]?.gameId ?? '');
  const [pipelineTrack, setPipelineTrack] = useState<PlayReleaseTrack>('internal');
  const [versionCode, setVersionCode] = useState('12');
  const [versionName, setVersionName] = useState('1.0.12');
  const [aabSizeMb, setAabSizeMb] = useState('68');
  const [releaseNotesText, setReleaseNotesText] = useState('Bug fixes and performance optimizations.');
  const [pipelineBusy, setPipelineBusy] = useState<'gate' | 'draft' | 'commit' | null>(null);
  const pipelineSectionRef = useRef<HTMLDivElement | null>(null);

  const selectedGame = useMemo(
    () => portfolioMatrix.find((g) => g.gameId === pipelineGameId) ?? portfolioMatrix[0] ?? null,
    [portfolioMatrix, pipelineGameId],
  );

  const filteredGames = useMemo(() => {
    const q = search.trim().toLowerCase();
    return portfolioMatrix.filter((g) => {
      if (
        q &&
        !g.displayName.toLowerCase().includes(q) &&
        !g.gameKey.toLowerCase().includes(q) &&
        !(g.packageName ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (filterMode === 'UNSYNCED_TRACKS') return g.tracksSyncedCount === 0;
      if (filterMode === 'UNANSWERED_REVIEWS') return g.reviews.unanswered > 0;
      if (filterMode === 'GATE_BLOCKED') return Boolean(g.latestAabGate?.releaseBlocked);
      return true;
    });
  }, [portfolioMatrix, search, filterMode]);

  const linkedCount = portfolioMatrix.filter((g) => Boolean(g.playAppLinkId)).length;
  const tracksSyncedGames = portfolioMatrix.filter((g) => g.tracksSyncedCount > 0).length;
  const totalUnanswered = portfolioMatrix.reduce((acc, g) => acc + g.reviews.unanswered, 0);
  const blockedCount = portfolioMatrix.filter((g) => g.latestAabGate?.releaseBlocked).length;

  async function handleSyncPortfolio() {
    setSyncingAll(true);
    onError('');
    try {
      const res = await apiRequest<{
        totalAttempted: number;
        succeededCount: number;
        partialCount: number;
        failedCount: number;
      }>('/api/v1/publisher/play/portfolio/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await onReload();
      onNotice(
        `Portfolio Play sync finished (${res.totalAttempted} app(s)): ${res.succeededCount} clean, ${res.partialCount} partial vitals, ${res.failedCount} failed.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to sync Google Play portfolio.');
    } finally {
      setSyncingAll(false);
    }
  }

  async function handleRunPipelineGate() {
    if (!selectedGame) return;
    setPipelineBusy('gate');
    onError('');
    try {
      const bytes = Math.max(1, Math.round(Number(aabSizeMb) * 1024 * 1024));
      const res = await apiRequest<{ status: string; releaseBlocked: boolean }>(
        '/api/v1/publisher/play/aab-gates/evaluate',
        {
          method: 'POST',
          body: JSON.stringify({
            gameId: selectedGame.gameId,
            track: pipelineTrack,
            versionCode: Number(versionCode),
            versionName: versionName.trim(),
            aabSizeBytes: bytes,
            notes: 'Evaluated from Play Release Pipeline',
          }),
        },
      );
      await onReload();
      onNotice(
        `Step 3 Pre-AAB Gate completed for ${selectedGame.displayName}: ${res.status}${res.releaseBlocked ? ' (Release Blocked)' : ''}.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to run Pre-AAB Release Gate.');
    } finally {
      setPipelineBusy(null);
    }
  }

  async function handleCreatePipelineDraft() {
    if (!selectedGame?.playAppLinkId) return;
    setPipelineBusy('draft');
    onError('');
    try {
      const isProd = pipelineTrack === 'production';
      const res = await apiRequest<{ status: string; approvalId: string | null }>(
        `/api/v1/publisher/play/apps/${selectedGame.playAppLinkId}/releases/draft`,
        {
          method: 'POST',
          body: JSON.stringify({
            track: pipelineTrack,
            versionCode: Number(versionCode),
            versionName: versionName.trim(),
            releaseNotesLanguage: 'en-US',
            releaseNotesText: releaseNotesText.trim() || undefined,
            submitForApproval: isProd,
          }),
        },
      );
      await onReload();
      onNotice(
        `Step 4 Play draft created for ${selectedGame.displayName} (${pipelineTrack}): status ${res.status}${res.approvalId ? ' · queued in Approvals' : ''}.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create Play release draft.');
    } finally {
      setPipelineBusy(null);
    }
  }

  async function handleCommitPipelineRelease() {
    if (!selectedGame?.latestReleaseEdit) return;
    setPipelineBusy('commit');
    onError('');
    try {
      await apiRequest(`/api/v1/publisher/play/releases/${selectedGame.latestReleaseEdit.id}/commit`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await onReload();
      onNotice(
        `Committed release ${selectedGame.latestReleaseEdit.track} v${selectedGame.latestReleaseEdit.versionName} for ${selectedGame.displayName}!`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to commit Play release.');
    } finally {
      setPipelineBusy(null);
    }
  }

  const gateStepDone = Boolean(
    selectedGame?.latestAabGate && !selectedGame.latestAabGate.releaseBlocked,
  );
  const draftStepDone = Boolean(
    selectedGame?.latestReleaseEdit &&
      ['VALIDATED', 'PENDING_APPROVAL', 'COMMITTED'].includes(selectedGame.latestReleaseEdit.status),
  );
  const approvalStepDone = Boolean(
    selectedGame?.latestReleaseEdit &&
      (selectedGame.latestReleaseEdit.track !== 'production' ||
        selectedGame.latestReleaseEdit.status === 'VALIDATED' ||
        selectedGame.latestReleaseEdit.status === 'COMMITTED'),
  );
  const commitStepDone = selectedGame?.latestReleaseEdit?.status === 'COMMITTED';

  return (
    <div className="flex flex-col gap-4">
      {/* Portfolio Metrics Strip */}
      <div className="ess-card grid divide-y divide-[var(--line)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <span className="text-xs font-medium text-[var(--muted)]">Linked Android Packages</span>
          <p className="disp mt-1 mb-0 text-2xl font-extrabold">
            {linkedCount} / {portfolioMatrix.length}
          </p>
        </div>
        <div className="p-4">
          <span className="text-xs font-medium text-[var(--muted)]">Play Tracks Synced</span>
          <p className="disp mt-1 mb-0 text-2xl font-extrabold">
            {tracksSyncedGames} / {portfolioMatrix.length}
          </p>
        </div>
        <div className="p-4">
          <span className="text-xs font-medium text-[var(--muted)]">Unanswered Play Reviews</span>
          <p className="disp mt-1 mb-0 text-2xl font-extrabold">{totalUnanswered}</p>
        </div>
        <div className="p-4">
          <span className="text-xs font-medium text-[var(--muted)]">Blocked Pre-AAB Gates</span>
          <p className={`disp mt-1 mb-0 text-2xl font-extrabold ${blockedCount > 0 ? 'text-[var(--coral)]' : ''}`}>
            {blockedCount}
          </p>
        </div>
      </div>

      {/* All 11 Games Track & Store Portfolio Matrix */}
      <div className="ess-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-6 py-4">
          <div>
            <h2 className="m-0 text-lg font-bold">
              Google Play Portfolio &amp; Track Matrix ({filteredGames.length} / {portfolioMatrix.length})
            </h2>
            <p className="mt-0.5 mb-0 text-xs text-[var(--muted)]">
              Synced Internal, Alpha, Beta, and Production version codes alongside listing metadata, reviews, and Android Vitals.
            </p>
          </div>
          <button
            type="button"
            disabled={syncingAll || linkedCount === 0}
            onClick={() => void handleSyncPortfolio()}
            className="ess-btn ess-btn-pri"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
            {syncingAll ? 'Syncing All Linked Apps…' : 'Sync All Play Apps'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] bg-[var(--soft)] px-6 py-3">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by game name or package…"
            aria-label="Filter Play portfolio games"
            className="ess-input min-w-[210px] flex-1 bg-[var(--surface)]"
          />
          {[
            { id: 'ALL' as const, label: `All (${portfolioMatrix.length})` },
            {
              id: 'UNSYNCED_TRACKS' as const,
              label: `Tracks Unsynced (${portfolioMatrix.filter((g) => g.tracksSyncedCount === 0).length})`,
            },
            {
              id: 'UNANSWERED_REVIEWS' as const,
              label: `Unanswered Reviews (${portfolioMatrix.filter((g) => g.reviews.unanswered > 0).length})`,
            },
            {
              id: 'GATE_BLOCKED' as const,
              label: `Gate Blocked (${blockedCount})`,
            },
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterMode(chip.id)}
              className={`ess-tab text-xs ${filterMode === chip.id ? 'is-active' : ''}`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {filteredGames.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Layers className="h-6 w-6" />}
              title="No Play portfolio apps match filter"
              description="Adjust your search query or filter chip to view registered games."
            />
          </div>
        ) : (
          <div className="ess-table-wrap">
            <table className="ess-table ess-table-compact">
              <thead>
                <tr>
                  <th>Game &amp; Listing</th>
                  <th>Testing Tracks (I / A / B)</th>
                  <th>Production Track</th>
                  <th>Quality, Reviews &amp; Gate</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredGames.map((row) => (
                  <tr key={row.gameId}>
                    <td>
                      <b className="block text-sm">{row.displayName}</b>
                      <span className="mono block text-[11px] text-[var(--muted)]">
                        {row.packageName ?? 'No packageName'}
                      </span>
                      <span className="mt-1 inline-block text-[10px] text-[var(--muted)]">
                        {row.listingComplete
                          ? `Listing OK (${row.defaultLanguage ?? 'en'})`
                          : 'Listing metadata unsynced'}
                        {' · '}Sync: {formatRelativeDate(row.lastSyncedAt)}
                      </span>
                    </td>
                    <td>
                      {row.tracksSyncedCount === 0 ? (
                        <span className="text-xs text-[var(--muted)]">Not synced yet</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {renderTrackChip('I', row.tracks.internal)}
                          {renderTrackChip('A', row.tracks.alpha)}
                          {renderTrackChip('B', row.tracks.beta)}
                        </div>
                      )}
                    </td>
                    <td className="text-xs">
                      {row.tracks.production?.latestVersionCode ? (
                        <div>
                          <b className="block">
                            v{row.tracks.production.latestVersionCode}
                            {row.tracks.production.releaseName
                              ? ` (${row.tracks.production.releaseName})`
                              : ''}
                          </b>
                          <span className="text-[11px] text-[var(--muted)]">
                            {row.tracks.production.status ?? 'synced'}
                            {row.tracks.production.userFraction !== null
                              ? ` · ${Math.round(row.tracks.production.userFraction * 100)}% rollout`
                              : ''}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[var(--muted)]">Not synced / No prod release</span>
                      )}
                    </td>
                    <td className="text-xs">
                      <div className="space-y-1">
                        <div>
                          {row.vitals ? (
                            <span className="font-semibold">
                              Crash {row.vitals.crashRatePct ?? 'N/A'}% · ANR {row.vitals.anrRatePct ?? 'N/A'}%
                            </span>
                          ) : (
                            <span className="text-[var(--muted)]">Vitals: Unavailable</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.playAppLinkId && (
                            <button
                              type="button"
                              onClick={() => onSelectAppTab(row.playAppLinkId!, 'reviews')}
                              className="rounded-full bg-[var(--soft)] px-2 py-0.5 text-[10px] font-bold hover:bg-[var(--blue-s)]"
                            >
                              {row.reviews.unanswered} unanswered / {row.reviews.total} rev
                            </button>
                          )}
                          {row.latestAabGate && (
                            <StatusBadge
                              status={row.latestAabGate.status}
                              label={`Gate: ${row.latestAabGate.status}`}
                            />
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {row.playAppLinkId && (
                          <button
                            type="button"
                            disabled={syncingId === row.playAppLinkId}
                            onClick={() => void onSyncSingle(row.playAppLinkId!)}
                            className="ess-btn py-1 px-2.5 text-xs"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${syncingId === row.playAppLinkId ? 'animate-spin' : ''}`}
                            />
                            Sync
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setPipelineGameId(row.gameId);
                            pipelineSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                          }}
                          className="ess-btn ess-btn-pri py-1 px-2.5 text-xs"
                        >
                          Pipeline
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Interactive 6-Step Sequential Release Pipeline */}
      <div ref={pipelineSectionRef} className="ess-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--line)]">
          <div>
            <h3 className="m-0 flex items-center gap-2 text-lg font-bold">
              <Rocket className="h-4 w-4 text-[var(--blue)]" />
              Sequential Play Release Pipeline
            </h3>
            <p className="mt-0.5 mb-0 text-xs text-[var(--muted)]">
              Enforces Pre-AAB Gate validation, Google Play Edit creation, and Administrator Approval before Production commit.
            </p>
          </div>
          {selectedGame?.latestReleaseEdit && (
            <StatusBadge
              status={selectedGame.latestReleaseEdit.status}
              label={`Latest Edit: ${selectedGame.latestReleaseEdit.track} · ${selectedGame.latestReleaseEdit.status}`}
            />
          )}
        </div>

        {/* 6 Visual Stepper Pills */}
        <div className="mt-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { num: '1', title: 'Select Game', done: Boolean(selectedGame?.playAppLinkId) },
            { num: '2', title: 'Track & AAB', done: Number(versionCode) > 0 && Boolean(versionName.trim()) },
            { num: '3', title: 'Pre-AAB Gate', done: gateStepDone },
            { num: '4', title: 'Play Draft', done: draftStepDone },
            { num: '5', title: 'Approval Gate', done: approvalStepDone },
            { num: '6', title: 'Commit & Monitor', done: commitStepDone },
          ].map((step) => (
            <div
              key={step.num}
              className={`rounded-2xl border p-3 text-xs ${
                step.done
                  ? 'border-[var(--mint-s)] bg-[var(--mint-s)] text-[var(--mint)]'
                  : 'border-[var(--line)] bg-[var(--soft)] text-[var(--muted)]'
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span>Step {step.num}</span>
                {step.done && <Check className="h-3.5 w-3.5" />}
              </div>
              <b className="mt-1 block text-[var(--ink)]">{step.title}</b>
            </div>
          ))}
        </div>

        {/* Pipeline Controls */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <div className="lg:col-span-2">
            <label htmlFor="pipeline-game" className="mb-1 block font-bold">
              1. Game &amp; Play Package
            </label>
            <select
              id="pipeline-game"
              value={pipelineGameId}
              onChange={(e) => setPipelineGameId(e.target.value)}
              className="ess-field-select"
            >
              {portfolioMatrix.map((g) => (
                <option key={g.gameId} value={g.gameId}>
                  {g.displayName} ({g.packageName ?? 'Unlinked'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pipeline-track" className="mb-1 block font-bold">
              2. Target Track
            </label>
            <select
              id="pipeline-track"
              value={pipelineTrack}
              onChange={(e) => setPipelineTrack(e.target.value as PlayReleaseTrack)}
              className="ess-field-select"
            >
              {PLAY_RELEASE_TRACKS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pipeline-vcode" className="mb-1 block font-bold">
              Version Code / Name
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                id="pipeline-vcode"
                type="number"
                min={1}
                value={versionCode}
                onChange={(e) => setVersionCode(e.target.value)}
                className="ess-field-input"
              />
              <input
                aria-label="Version Name"
                type="text"
                value={versionName}
                onChange={(e) => setVersionName(e.target.value)}
                className="ess-field-input"
              />
            </div>
          </div>
          <div>
            <label htmlFor="pipeline-aab-mb" className="mb-1 block font-bold">
              AAB Size (MB)
            </label>
            <input
              id="pipeline-aab-mb"
              type="number"
              min={1}
              max={2000}
              value={aabSizeMb}
              onChange={(e) => setAabSizeMb(e.target.value)}
              className="ess-field-input"
            />
          </div>
        </div>

        <div className="mt-3">
          <label htmlFor="pipeline-notes" className="mb-1 block text-xs font-bold">
            Release Notes (en-US)
          </label>
          <input
            id="pipeline-notes"
            type="text"
            value={releaseNotesText}
            onChange={(e) => setReleaseNotesText(e.target.value)}
            className="ess-field-input text-xs"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--line)]">
          <div className="flex flex-wrap gap-2">
            {canRunAabGate && selectedGame && (
              <button
                type="button"
                disabled={pipelineBusy !== null}
                onClick={() => void handleRunPipelineGate()}
                className="ess-btn"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {pipelineBusy === 'gate' ? 'Evaluating…' : '3. Run Pre-AAB Gate'}
              </button>
            )}
            {canDraftRelease && selectedGame?.playAppLinkId && (
              <button
                type="button"
                disabled={pipelineBusy !== null}
                onClick={() => void handleCreatePipelineDraft()}
                className="ess-btn"
              >
                {pipelineBusy === 'draft' ? 'Validating Draft…' : '4. Create Play Draft'}
              </button>
            )}
            <Link href="/super-admin/settings?tab=approvals" className="ess-btn">
              5. Approvals Queue <ExternalLink className="h-3 w-3" />
            </Link>
            {canPublishRelease && selectedGame?.latestReleaseEdit?.status === 'VALIDATED' && (
              <button
                type="button"
                disabled={pipelineBusy !== null}
                onClick={() => void handleCommitPipelineRelease()}
                className="ess-btn ess-btn-pri"
              >
                {pipelineBusy === 'commit' ? 'Committing…' : '6. Commit Validated Release'}
              </button>
            )}
          </div>
          {selectedGame?.playAppLinkId && (
            <button
              type="button"
              onClick={() => onSelectAppTab(selectedGame.playAppLinkId!, 'vitals')}
              className="text-xs font-bold text-[var(--blue)]"
            >
              Monitor Vitals →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
