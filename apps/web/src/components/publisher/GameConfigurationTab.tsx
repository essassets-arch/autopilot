'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Eye, KeyRound, Plus, RotateCcw, Send, ShieldCheck, Sliders } from 'lucide-react';
import { PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { EmptyState, ErrorBlock, LoadingCards } from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { JsonDiffViewer } from '@/components/publisher/JsonDiffViewer';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type {
  GameAdControlDto,
  GameConfigsResponseDto,
  RemoteConfigVersionDto,
} from '@/lib/publisher-types';

type ActiveModal =
  | { type: 'inspect'; version: RemoteConfigVersionDto }
  | { type: 'submit'; version: RemoteConfigVersionDto }
  | { type: 'review'; version: RemoteConfigVersionDto; decision: 'APPROVED' | 'REJECTED' }
  | { type: 'publish'; version: RemoteConfigVersionDto }
  | { type: 'rollback'; version: RemoteConfigVersionDto }
  | null;

export function GameConfigurationTab({
  gameId,
  onConfigChanged,
}: {
  gameId: string;
  onConfigChanged?: () => Promise<void> | void;
}) {
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ);
  const canCreateOrSubmit =
    hasPermission(PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE) ||
    hasPermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH);
  const canApprove = hasPermission(PERMISSIONS.PUBLISHER_APPROVALS_MANAGE);
  const canPublish = hasPermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH);
  const canManageLiveOps = hasPermission(PERMISSIONS.PUBLISHER_LIVEOPS_MANAGE);

  const [data, setData] = useState<GameConfigsResponseDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  // Zero-Upload Remote Live-Ops state
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [coinMultiplier, setCoinMultiplier] = useState('1');
  const [botWaitSeconds, setBotWaitSeconds] = useState('15');
  const [minSupportedVersion, setMinSupportedVersion] = useState('');
  const [forceUpdateUrl, setForceUpdateUrl] = useState('');
  const [inGameAnnouncement, setInGameAnnouncement] = useState('');
  const [savingLiveOps, setSavingLiveOps] = useState(false);

  const [copiedKey, setCopiedKey] = useState(false);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [modal, setModal] = useState<ActiveModal>(null);
  const [modalInput, setModalInput] = useState('');
  const [modalTtlHours, setModalTtlHours] = useState('720');
  const [submittingModal, setSubmittingModal] = useState(false);

  const loadConfigs = useCallback(
    async (pageNum = page) => {
      if (!canRead) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const [res, controlRes] = await Promise.all([
          apiRequest<GameConfigsResponseDto>(
            `/api/v1/publisher/remote-config/games/${gameId}/versions?page=${pageNum}&pageSize=10`,
          ),
          apiRequest<{ game: GameAdControlDto }>(
            `/api/v1/publisher/ad-controls/games/${gameId}`,
          ).catch(() => null),
        ]);
        setData(res);
        if (controlRes?.game.adPolicy.liveOpsConfig) {
          const lo = controlRes.game.adPolicy.liveOpsConfig;
          setMaintenanceMode(lo.maintenanceMode);
          setMaintenanceMessage(lo.maintenanceMessage ?? '');
          setCoinMultiplier(String(lo.coinMultiplier ?? 1));
          setBotWaitSeconds(String(lo.botWaitSeconds ?? 15));
          setMinSupportedVersion(lo.minSupportedVersion ?? '');
          setForceUpdateUrl(lo.forceUpdateUrl ?? '');
          setInGameAnnouncement(lo.inGameAnnouncement ?? '');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load remote configuration history');
      } finally {
        setLoading(false);
      }
    },
    [canRead, gameId, page],
  );

  useEffect(() => {
    void loadConfigs(page);
  }, [loadConfigs, page]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModal(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  if (!canRead) {
    return (
      <div className="ess-card p-6 text-sm text-[var(--muted)]">
        Remote configuration inspection requires permission{' '}
        <span className="mono">{PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ}</span>.
      </div>
    );
  }

  const handleCopyPublicKey = () => {
    if (!data?.signingKey.publicKeyRawBase64) return;
    navigator.clipboard?.writeText(data.signingKey.publicKeyRawBase64).catch(() => undefined);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const handleCreateSnapshot = async () => {
    setNotice(null);
    setError(null);
    setCreatingSnapshot(true);
    try {
      const created = await apiRequest<{ versionNumber: string }>(
        `/api/v1/publisher/remote-config/games/${gameId}/draft`,
        {
          method: 'POST',
          body: JSON.stringify({ notes: 'Manual configuration snapshot from Game Details.' }),
        },
      );
      await loadConfigs(1);
      setPage(1);
      await onConfigChanged?.();
      setNotice(`Created configuration draft v${created.versionNumber}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create configuration snapshot');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleSaveLiveOps = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    setSavingLiveOps(true);
    try {
      const res = await apiRequest<{ stagedConfigVersion: string | null }>(
        `/api/v1/publisher/ad-controls/games/${gameId}/live-ops`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            liveOpsConfig: {
              maintenanceMode,
              maintenanceMessage: maintenanceMessage.trim() || null,
              coinMultiplier: Number(coinMultiplier) || 1,
              botWaitSeconds: Number(botWaitSeconds) || 0,
              minSupportedVersion: minSupportedVersion.trim() || null,
              forceUpdateUrl: forceUpdateUrl.trim() || null,
              inGameAnnouncement: inGameAnnouncement.trim() || null,
            },
          }),
        },
      );
      await loadConfigs(1);
      setPage(1);
      await onConfigChanged?.();
      setNotice(
        `Saved Zero-Upload Live-Ops settings and staged draft v${res.stagedConfigVersion ?? 'new'}. Publish the draft below to push live to Unity builds.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save Live-Ops settings');
    } finally {
      setSavingLiveOps(false);
    }
  };

  const handleConfirmModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal || modal.type === 'inspect') return;

    setSubmittingModal(true);
    setError(null);
    setNotice(null);
    try {
      if (modal.type === 'submit') {
        await apiRequest(`/api/v1/publisher/remote-config/versions/${modal.version.id}/submit-approval`, {
          method: 'POST',
          body: JSON.stringify({ reason: modalInput.trim() }),
        });
        setNotice(`Submitted v${modal.version.versionNumber} for administrator approval.`);
      } else if (modal.type === 'review' && modal.version.latestApproval) {
        await apiRequest(
          `/api/v1/publisher/approvals/${modal.version.latestApproval.id}/review`,
          {
            method: 'POST',
            body: JSON.stringify({
              decision: modal.decision,
              reviewNotes: modalInput.trim(),
            }),
          },
        );
        setNotice(
          `Version v${modal.version.versionNumber} marked ${modal.decision === 'APPROVED' ? 'Approved' : 'Rejected'}.`,
        );
      } else if (modal.type === 'publish') {
        await apiRequest(`/api/v1/publisher/remote-config/versions/${modal.version.id}/publish`, {
          method: 'POST',
          body: JSON.stringify({
            ttlHours: Number(modalTtlHours) || 720,
            emergencyBypassApproval: modal.version.status !== 'APPROVED',
            ...(modalInput.trim() ? { notes: modalInput.trim() } : {}),
          }),
        });
        setNotice(`Signed and published configuration v${modal.version.versionNumber} to Unity devices.`);
      } else if (modal.type === 'rollback') {
        const res = await apiRequest<{ versionNumber: string; rolledBackFromVersionNumber: string }>(
          `/api/v1/publisher/remote-config/versions/${modal.version.id}/rollback`,
          {
            method: 'POST',
            body: JSON.stringify({
              reason: modalInput.trim(),
              ttlHours: Number(modalTtlHours) || 720,
            }),
          },
        );
        setNotice(
          `Rolled back to v${res.rolledBackFromVersionNumber} settings cleanly as signed v${res.versionNumber}.`,
        );
      }

      setModal(null);
      setModalInput('');
      await loadConfigs(page);
      await onConfigChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Configuration action failed');
      setModal(null);
    } finally {
      setSubmittingModal(false);
    }
  };

  if (loading && !data) {
    return <LoadingCards count={3} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <div
          role="status"
          className="ess-card flex items-center gap-2 border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && <ErrorBlock message={error} onRetry={() => void loadConfigs(page)} />}

      {data && (
        <>
          {/* Zero-Upload Remote Live-Ops Controls */}
          <form onSubmit={(e) => void handleSaveLiveOps(e)} className="ess-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="rounded-xl bg-[var(--blue-s)] p-2 text-[var(--blue)]">
                  <Sliders className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="m-0 text-lg font-bold">Zero-Upload Live-Ops Config</h2>
                  <p className="m-0 text-xs text-[var(--muted)]">
                    Change maintenance status, event coin multipliers, bot wait timing, and announcements without releasing a new store build.
                  </p>
                </div>
              </div>
              <StatusBadge
                status={maintenanceMode ? 'FAILED' : 'HEALTHY'}
                label={maintenanceMode ? 'Maintenance ON' : 'Live Gameplay'}
              />
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex items-center justify-between rounded-2xl bg-[var(--soft)] p-3.5 sm:col-span-2 lg:col-span-3">
                <div>
                  <label htmlFor="lo-maint" className="block text-sm font-bold text-[var(--ink)]">
                    Maintenance Mode
                  </label>
                  <span className="text-xs text-[var(--muted)]">
                    Locks new matchmaking rounds and shows the maintenance message to connected builds.
                  </span>
                </div>
                <input
                  id="lo-maint"
                  name="maintenanceMode"
                  type="checkbox"
                  checked={maintenanceMode}
                  onChange={(e) => setMaintenanceMode(e.target.checked)}
                  className="h-5 w-5 accent-[var(--blue)]"
                />
              </div>

              <div>
                <label htmlFor="lo-mult" className="mb-1 block text-xs font-bold">
                  Event Coin Multiplier (0.1x–10x)
                </label>
                <input
                  id="lo-mult"
                  name="coinMultiplier"
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={10}
                  value={coinMultiplier}
                  onChange={(e) => setCoinMultiplier(e.target.value)}
                  className="ess-field-input"
                />
              </div>

              <div>
                <label htmlFor="lo-bot" className="mb-1 block text-xs font-bold">
                  Bot Waiting Time (seconds)
                </label>
                <input
                  id="lo-bot"
                  name="botWaitSeconds"
                  type="number"
                  min={0}
                  max={300}
                  value={botWaitSeconds}
                  onChange={(e) => setBotWaitSeconds(e.target.value)}
                  className="ess-field-input"
                />
              </div>

              <div>
                <label htmlFor="lo-minver" className="mb-1 block text-xs font-bold">
                  Minimum Supported App Version
                </label>
                <input
                  id="lo-minver"
                  name="minSupportedVersion"
                  type="text"
                  placeholder="e.g., 1.2.0"
                  value={minSupportedVersion}
                  onChange={(e) => setMinSupportedVersion(e.target.value)}
                  className="ess-field-input mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="lo-announce" className="mb-1 block text-xs font-bold">
                  In-Game Announcement Banner
                </label>
                <input
                  id="lo-announce"
                  name="inGameAnnouncement"
                  type="text"
                  placeholder="Optional ticker message shown inside game lobby"
                  value={inGameAnnouncement}
                  onChange={(e) => setInGameAnnouncement(e.target.value)}
                  className="ess-field-input"
                />
              </div>

              <div>
                <label htmlFor="lo-updateurl" className="mb-1 block text-xs font-bold">
                  Force Update Store URL
                </label>
                <input
                  id="lo-updateurl"
                  name="forceUpdateUrl"
                  type="url"
                  placeholder="https://play.google.com/..."
                  value={forceUpdateUrl}
                  onChange={(e) => setForceUpdateUrl(e.target.value)}
                  className="ess-field-input"
                />
              </div>

              {maintenanceMode && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <label htmlFor="lo-maintmsg" className="mb-1 block text-xs font-bold">
                    Maintenance Message Shown to Players
                  </label>
                  <input
                    id="lo-maintmsg"
                    name="maintenanceMessage"
                    type="text"
                    placeholder="Scheduled maintenance in progress — back shortly."
                    value={maintenanceMessage}
                    onChange={(e) => setMaintenanceMessage(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
              )}
            </div>

            {canManageLiveOps && (
              <div className="mt-4 flex justify-end">
                <button type="submit" disabled={savingLiveOps} className="ess-btn pri">
                  {savingLiveOps ? 'Saving & Staging Draft…' : 'Save Live-Ops & Stage Draft'}
                </button>
              </div>
            )}
          </form>

          {/* Signing Key & Latest Live Release Overview */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="ess-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="rounded-xl bg-[var(--blue-s)] p-2 text-[var(--blue)]">
                    <KeyRound className="h-4 w-4" />
                  </div>
                  <h2 className="m-0 text-lg font-bold">Unity Verification Key</h2>
                </div>
                <StatusBadge
                  status={data.signingKey.configured ? 'HEALTHY' : 'LIMITED_ACCESS'}
                  label={data.signingKey.configured ? 'Ready to Sign' : 'Key Missing'}
                />
              </div>

              <p className="mt-2 text-xs text-[var(--muted)]">
                Embed only the public verification key inside the Unity 6 package settings. Private signing credentials remain server-side only.
              </p>

              <dl className="mt-4 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--muted)]">Key Identifier</dt>
                  <dd className="mono font-bold text-[var(--ink)]">{data.signingKey.keyId}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--muted)]">Game Key</dt>
                  <dd className="mono font-bold text-[var(--ink)]">{data.game.gameKey}</dd>
                </div>
              </dl>

              {data.signingKey.publicKeyRawBase64 ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--soft)] p-3">
                  <span className="mono flex-1 truncate text-xs text-[var(--ink)]">
                    {data.signingKey.publicKeyRawBase64}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPublicKey}
                    className="ess-btn py-1 text-xs"
                  >
                    {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKey ? 'Copied' : 'Copy Public Key'}
                  </button>
                </div>
              ) : (
                <p className="mt-3 rounded-2xl bg-[var(--sun-s)] p-3 text-xs font-bold text-[#8a5200]">
                  Configure server signing keys before publishing configurations.
                </p>
              )}
            </div>

            <div className="ess-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="rounded-xl bg-[var(--mint-s)] p-2 text-[var(--mint)]">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <h2 className="m-0 text-lg font-bold">Live Published Status</h2>
                </div>
                {data.latestPublished ? (
                  <span className="ess-pill ess-pill-ok">
                    Live v{data.latestPublished.versionNumber}
                  </span>
                ) : (
                  <span className="ess-pill">Not Published Yet</span>
                )}
              </div>

              {data.latestPublished ? (
                <dl className="mt-4 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Published Version</dt>
                    <dd className="mono font-bold">v{data.latestPublished.versionNumber}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Published</dt>
                    <dd>{formatRelativeDate(data.latestPublished.publishedAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Expires</dt>
                    <dd>{formatRelativeDate(data.latestPublished.expiresAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Latest Device Ack</dt>
                    <dd className="mono font-bold">
                      {data.game.lastConfigAckVersion
                        ? `v${data.game.lastConfigAckVersion} (${formatRelativeDate(data.game.lastConfigAckAt)})`
                        : 'No device acks yet'}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-3 text-sm text-[var(--muted)]">
                  Approve a configuration draft and sign it to deliver active ad rules and placement IDs to connected Unity builds.
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
                <Link href="/super-admin/settings?tab=approvals" className="text-xs font-bold text-[var(--blue)]">
                  Open Portfolio Approval Queue →
                </Link>
                {canCreateOrSubmit && (
                  <button
                    type="button"
                    disabled={creatingSnapshot}
                    onClick={() => void handleCreateSnapshot()}
                    className="ess-btn pri py-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {creatingSnapshot ? 'Creating…' : 'Create Snapshot Draft'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Remote Configuration Versions Table */}
          <div className="ess-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-6 pt-5 pb-2">
              <div>
                <h2 className="m-0 text-lg font-bold">
                  Configuration Versions ({data.pagination.total})
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Draft → Approval Request → Signed Publish → Monotonic Rollback.
                </p>
              </div>
            </div>

            {data.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No configuration versions yet"
                  description="Create a configuration snapshot draft to begin the approval and signing workflow."
                />
              </div>
            ) : (
              <>
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Version</th>
                        <th>Status</th>
                        <th>Checksum / Signing</th>
                        <th>Notes & Reviewer</th>
                        <th>Created</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((cfg) => (
                        <tr key={cfg.id}>
                          <td>
                            <b className="mono text-sm">v{cfg.versionNumber}</b>
                            {cfg.rollbackFromVersionId && (
                              <span className="block text-[11px] text-[var(--muted)]">
                                Rollback target release
                              </span>
                            )}
                          </td>
                          <td>
                            <StatusBadge status={cfg.status} />
                          </td>
                          <td className="mono text-xs text-[var(--muted)]">
                            {cfg.payloadSha256.slice(0, 12)}…
                            {cfg.signingKeyId && (
                              <span className="block text-[11px] text-[var(--mint)]">
                                Signed ({cfg.signingKeyId})
                              </span>
                            )}
                          </td>
                          <td className="max-w-[260px] text-xs">
                            <span className="block">{cfg.notes ?? '—'}</span>
                            {cfg.latestApproval && (
                              <span className="mt-1 block text-[var(--muted)]">
                                Approval: {cfg.latestApproval.status}
                                {cfg.latestApproval.reviewedByEmail
                                  ? ` by ${cfg.latestApproval.reviewedByEmail}`
                                  : ''}
                              </span>
                            )}
                          </td>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(cfg.createdAt)}
                          </td>
                          <td>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => setModal({ type: 'inspect', version: cfg })}
                                className="ess-btn py-1 text-xs"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Inspect &amp; Diff
                              </button>

                              {canCreateOrSubmit &&
                                (cfg.status === 'DRAFT' || cfg.status === 'REJECTED') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setModalInput('');
                                      setModal({ type: 'submit', version: cfg });
                                    }}
                                    className="ess-btn py-1 text-xs"
                                  >
                                    <Send className="h-3.5 w-3.5" />
                                    Submit
                                  </button>
                                )}

                              {canApprove && cfg.status === 'PENDING_APPROVAL' && cfg.latestApproval && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setModalInput('');
                                      setModal({
                                        type: 'review',
                                        version: cfg,
                                        decision: 'APPROVED',
                                      });
                                    }}
                                    className="ess-btn pri py-1 text-xs"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setModalInput('');
                                      setModal({
                                        type: 'review',
                                        version: cfg,
                                        decision: 'REJECTED',
                                      });
                                    }}
                                    className="ess-btn py-1 text-xs text-[var(--coral)]"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}

                              {canPublish && cfg.status === 'APPROVED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModalInput('');
                                    setModalTtlHours('720');
                                    setModal({ type: 'publish', version: cfg });
                                  }}
                                  className="ess-btn pri py-1 text-xs"
                                >
                                  Sign & Publish
                                </button>
                              )}

                              {canPublish &&
                                (cfg.status === 'PUBLISHED' || cfg.status === 'ROLLED_BACK') &&
                                data.latestPublished?.id !== cfg.id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setModalInput('');
                                      setModalTtlHours('720');
                                      setModal({ type: 'rollback', version: cfg });
                                    }}
                                    className="ess-btn py-1 text-xs"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Rollback
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-6 py-3 text-xs text-[var(--muted)]">
                  <span>
                    Page {data.pagination.page} of {data.pagination.totalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                      className="ess-btn py-1 text-xs"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= data.pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="ess-btn py-1 text-xs"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Device Diagnostics & Acknowledgements */}
          <div className="ess-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
              <div>
                <h2 className="m-0 text-lg font-bold">Device Diagnostics &amp; Rollout Adoption</h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Rollout pipeline state and version adoption across running Unity 6 devices.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {data.rolloutSummary && (
                  <span className="ess-pill ess-pill-blue">
                    Stage: {data.rolloutSummary.rolloutStage}
                  </span>
                )}
                <span className="ess-pill ess-pill-ok">
                  Applied: {data.ackSummary.APPLIED ?? 0}
                </span>
                <span className="ess-pill ess-pill-bad">
                  Rejected Sig: {data.ackSummary.REJECTED_SIGNATURE ?? 0}
                </span>
                <span className="ess-pill ess-pill-bad">
                  Rejected Schema: {data.ackSummary.REJECTED_SCHEMA ?? 0}
                </span>
                <span className="ess-pill ess-pill-warn">
                  Offline Cache: {data.ackSummary.OFFLINE_CACHE ?? 0}
                </span>
              </div>
            </div>

            {data.rolloutSummary && (
              <div className="mx-6 mb-4 grid gap-3 sm:grid-cols-4">
                <div className="rounded-2xl bg-[var(--soft)] p-3.5 text-xs">
                  <span className="text-[var(--muted)]">Live Published Version</span>
                  <p className="disp mt-1 mb-0 text-lg font-extrabold">
                    {data.rolloutSummary.latestPublishedVersion
                      ? `v${data.rolloutSummary.latestPublishedVersion}`
                      : 'Not Published'}
                  </p>
                </div>
                <div className="rounded-2xl bg-[var(--soft)] p-3.5 text-xs">
                  <span className="text-[var(--muted)]">Distinct Reporting Devices</span>
                  <p className="disp mt-1 mb-0 text-lg font-extrabold">
                    {data.rolloutSummary.distinctDevicesAcked}
                  </p>
                </div>
                <div className="rounded-2xl bg-[var(--soft)] p-3.5 text-xs">
                  <span className="text-[var(--muted)]">Adopted on Latest</span>
                  <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--mint)]">
                    {data.rolloutSummary.latestPublishedAdoptedDevices}
                  </p>
                </div>
                <div className="rounded-2xl bg-[var(--soft)] p-3.5 text-xs">
                  <span className="text-[var(--muted)]">Adoption Rate</span>
                  <p className="disp mt-1 mb-0 text-lg font-extrabold text-[var(--blue)]">
                    {data.rolloutSummary.adoptionRatePct !== null
                      ? `${data.rolloutSummary.adoptionRatePct}%`
                      : 'Awaiting device ACKs'}
                  </p>
                </div>
              </div>
            )}

            {data.rolloutSummary && data.rolloutSummary.byVersion.length > 0 && (
              <div className="mx-6 mb-4 overflow-hidden rounded-2xl border border-[var(--line)]">
                <div className="ess-scroll">
                  <table className="ess-table ess-table-compact">
                    <thead>
                      <tr>
                        <th>Version</th>
                        <th>Platforms</th>
                        <th>Applied</th>
                        <th>Offline Cache</th>
                        <th>Rejected</th>
                        <th>Total Reports</th>
                        <th>Last Ack</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rolloutSummary.byVersion.map((vRow) => (
                        <tr key={vRow.configVersion}>
                          <td className="mono font-bold">v{vRow.configVersion}</td>
                          <td className="text-xs">{vRow.platforms.join(', ')}</td>
                          <td className="font-bold text-[var(--mint)]">{vRow.applied}</td>
                          <td className="text-xs text-[var(--muted)]">{vRow.offlineCache}</td>
                          <td className="text-xs text-[var(--coral)]">
                            {vRow.rejectedSignature + vRow.rejectedSchema}
                          </td>
                          <td className="mono text-xs">{vRow.totalAcks}</td>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(vRow.lastAckAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {data.deviceAcks.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No device acknowledgements yet"
                  description="Unity 6 devices report verification results here once they connect and fetch a published configuration."
                />
              </div>
            ) : (
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>App Version</th>
                      <th>Platform</th>
                      <th>Config Version</th>
                      <th>Status</th>
                      <th>Acknowledged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.deviceAcks.map((ack) => (
                      <tr key={ack.id}>
                        <td className="mono text-xs">{ack.deviceIdHash.slice(0, 12)}…</td>
                        <td className="mono text-xs">{ack.appVersion}</td>
                        <td className="text-xs">{ack.platform}</td>
                        <td className="mono text-xs font-bold">v{ack.configVersion}</td>
                        <td>
                          <StatusBadge
                            status={ack.status === 'REJECTED_SIGNATURE' || ack.status === 'REJECTED_SCHEMA' ? 'ERROR' : ack.status}
                          />
                        </td>
                        <td className="text-xs text-[var(--muted)]">
                          {formatRelativeDate(ack.acknowledgedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Action / Inspection Modals */}
      {modal && (
        <>
          <div className="ess-scrim is-open" onClick={() => setModal(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="rc-modal-title"
            className="ess-modal is-open max-h-[88vh] overflow-y-auto"
          >
            {modal.type === 'inspect' ? (
              <>
                <h3 id="rc-modal-title" className="m-0 text-xl font-extrabold">
                  Configuration Payload &amp; JSON Diff — v{modal.version.versionNumber}
                </h3>
                <p className="mt-1 break-all text-xs text-[var(--muted)]">
                  Status: <b>{modal.version.status}</b> · SHA-256:{' '}
                  <span className="mono break-all">{modal.version.payloadSha256}</span>
                </p>
                {(() => {
                  const idx = data?.items.findIndex((c) => c.id === modal.version.id) ?? -1;
                  const prevCfg = idx >= 0 && data?.items[idx + 1] ? data.items[idx + 1] : null;
                  const pubPayload =
                    data?.latestPublished?.id !== modal.version.id &&
                    data?.latestPublished?.payloadJson
                      ? {
                          label: `Published v${data.latestPublished.versionNumber}`,
                          payload: data.latestPublished.payloadJson,
                        }
                      : null;
                  const prevPayload = prevCfg
                    ? {
                        label: `Previous v${prevCfg.versionNumber}`,
                        payload: prevCfg.payloadJson,
                      }
                    : null;

                  return (
                    <JsonDiffViewer
                      targetLabel={`v${modal.version.versionNumber}`}
                      targetPayload={modal.version.payloadJson}
                      publishedBaseline={pubPayload}
                      previousBaseline={prevPayload}
                    />
                  );
                })()}
                <div className="mt-4 flex justify-end">
                  <button type="button" onClick={() => setModal(null)} className="ess-btn pri">
                    Close
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={(e) => void handleConfirmModal(e)}>
                <h3 id="rc-modal-title" className="m-0 text-xl font-extrabold">
                  {modal.type === 'submit'
                    ? `Submit v${modal.version.versionNumber} for Approval`
                    : modal.type === 'review'
                      ? `${modal.decision === 'APPROVED' ? 'Approve' : 'Reject'} v${modal.version.versionNumber}`
                      : modal.type === 'publish'
                        ? `Sign & Publish v${modal.version.versionNumber}`
                        : `Rollback to v${modal.version.versionNumber}`}
                </h3>

                <p className="mt-1 text-xs text-[var(--muted)]">
                  {modal.type === 'submit'
                    ? 'Moves this draft into PENDING_APPROVAL and creates an auditable review request.'
                    : modal.type === 'review'
                      ? 'Approving unlocks cryptographic signing & publishing; rejecting returns the draft with feedback.'
                      : modal.type === 'publish'
                        ? 'Signs the canonical configuration with the server Ed25519 key and serves it to live Unity 6 clients.'
                        : 'Creates and publishes a strictly higher version number carrying this snapshot so downgrade protection stays intact.'}
                </p>

                {(modal.type === 'publish' || modal.type === 'rollback') && (
                  <div className="mt-4">
                    <label htmlFor="rc-ttl-hours" className="mb-1 block text-xs font-bold">
                      Configuration Expiration Window (hours)
                    </label>
                    <input
                      id="rc-ttl-hours"
                      name="ttlHours"
                      type="number"
                      min={1}
                      max={8760}
                      value={modalTtlHours}
                      onChange={(e) => setModalTtlHours(e.target.value)}
                      className="ess-field-input"
                    />
                  </div>
                )}

                <div className="mt-4">
                  <label htmlFor="rc-modal-reason" className="mb-1 block text-xs font-bold">
                    {modal.type === 'review'
                      ? 'Review Notes *'
                      : modal.type === 'publish'
                        ? 'Publication Notes (optional)'
                        : 'Reason *'}
                  </label>
                  <textarea
                    id="rc-modal-reason"
                    name="reasonOrNotes"
                    rows={3}
                    required={modal.type !== 'publish'}
                    minLength={modal.type === 'publish' ? 0 : modal.type === 'review' ? 3 : 5}
                    placeholder={
                      modal.type === 'rollback'
                        ? 'Explain why restoring this earlier configuration is needed'
                        : 'Provide summary notes for the audit log'
                    }
                    value={modalInput}
                    onChange={(e) => setModalInput(e.target.value)}
                    className="ess-field-input"
                  />
                </div>

                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={submittingModal}
                    onClick={() => setModal(null)}
                    className="ess-btn"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={submittingModal} className="ess-btn pri">
                    {submittingModal ? 'Processing…' : 'Confirm'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  );
}
