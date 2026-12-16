'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { GAME_STATUSES, PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { GameTile } from '@/components/shell/GameTile';
import { GameAnalyticsTab } from '@/components/publisher/GameAnalyticsTab';
import { GameConfigurationTab } from '@/components/publisher/GameConfigurationTab';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto } from '@/lib/publisher-types';

interface GameDetailDto extends GameSummaryDto {
  adPolicyDetail: {
    adsEnabled: boolean;
    killSwitchActive: boolean;
    intensityPreset: string;
    enabledFormats: string[];
    interstitialIntervalRounds: number;
    cooldownSeconds: number;
    sessionCap: number;
    excludePremiumUsers: boolean;
    requireConsent: boolean;
  } | null;
  adMobApps: Array<{
    id: string;
    googleAppId: string;
    displayName: string;
    platform: string;
    lastSyncedAt: string | null;
  }>;
  adPlacements: Array<{
    id: string;
    placementKey: string;
    displayName: string;
    adFormat: string;
    enabled: boolean;
    mappings: Array<{
      id: string;
      isPrimary: boolean;
      adMobAdUnit: {
        id: string;
        googleAdUnitId: string;
        displayName: string;
      };
    }>;
  }>;
  playAppLink: {
    packageName: string;
    appTitle: string | null;
    lastSyncedAt: string | null;
  } | null;
  recentConfigs: Array<{
    id: string;
    versionNumber: string;
    status: string;
    signingKeyId: string | null;
    publishedAt: string | null;
    createdAt: string;
    notes: string | null;
  }>;
  recentActivity: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    status: string;
    createdAt: string;
  }>;
}

const FIVE_GAME_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'monetization', label: 'Monetization' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'configuration', label: 'Configuration' },
  { id: 'activity-health', label: 'Activity & Health' },
] as const;

type GameTabId = (typeof FIVE_GAME_TABS)[number]['id'];

function GameDetailsContent() {
  const params = useParams<{ gameId: string }>();
  const searchParams = useSearchParams();
  const gameId = params.gameId;
  const { hasPermission } = useAuth();

  const canRead = hasPermission(PERMISSIONS.PUBLISHER_GAMES_READ);
  const canManage = hasPermission(PERMISSIONS.CORE_GAMES_MANAGE);

  const requestedTab = searchParams.get('tab') as GameTabId | null;
  const initialGameTab: GameTabId =
    requestedTab && FIVE_GAME_TABS.some((t) => t.id === requestedTab) ? requestedTab : 'overview';

  const [detail, setDetail] = useState<GameDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<GameTabId>(initialGameTab);

  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!canRead || !gameId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<GameDetailDto>(`/api/v1/publisher/games/${gameId}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load game details');
    } finally {
      setLoading(false);
    }
  }, [canRead, gameId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function confirmStatusChange() {
    if (!pendingStatus || !detail) return;
    setUpdatingStatus(true);
    try {
      await apiRequest(`/api/v1/games/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: pendingStatus }),
      });
      setPendingStatus(null);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update game status');
    } finally {
      setUpdatingStatus(false);
    }
  }

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_GAMES_READ} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center">
        <Link href="/super-admin/publisher/games" className="ess-btn">
          <ArrowLeft className="h-4 w-4" />
          Back to Games
        </Link>
      </div>

      {loading ? (
        <LoadingCards count={3} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadDetail()} />
      ) : detail ? (
        <>
          {/* Header Card */}
          <div className="ess-card flex flex-wrap items-center justify-between gap-4 p-6">
            <div className="flex items-center gap-4">
              <GameTile
                gameKey={detail.gameKey}
                displayName={detail.displayName}
                iconUrl={detail.iconUrl}
                size="hero"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="m-0 text-2xl font-extrabold text-[var(--ink)]">
                    {detail.displayName}
                  </h1>
                  <StatusBadge status={detail.status} />
                  <StatusBadge
                    status={detail.publisherProfile?.integrationHealth ?? 'NOT_CONFIGURED'}
                  />
                </div>
                <p className="mono mt-1 break-all text-[var(--muted)]">
                  {detail.gameKey}
                  {detail.packageName ? ` · ${detail.packageName}` : ''}
                  {detail.bundleId ? ` · ${detail.bundleId}` : ''}
                </p>
              </div>
            </div>

            {canManage && (
              <div className="flex items-center gap-2">
                <label htmlFor="game-status-select" className="text-xs font-bold text-[var(--muted)]">
                  Core status:
                </label>
                <select
                  id="game-status-select"
                  name="gameStatus"
                  value={detail.status}
                  onChange={(e) => {
                    if (e.target.value !== detail.status) {
                      setPendingStatus(e.target.value);
                    }
                  }}
                  className="ess-field-select w-auto py-2 text-xs font-bold"
                >
                  {GAME_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* 5 Consolidated Game Tabs */}
          <div className="ess-tabs self-start" role="tablist" aria-label="Game details sections">
            {FIVE_GAME_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`ess-tab ${activeTab === tab.id ? 'is-active' : ''}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* 1. Overview */}
          {activeTab === 'overview' && (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="ess-card p-6">
                <h2 className="m-0 text-sm font-bold uppercase tracking-wider text-[var(--muted)]">
                  Game Information
                </h2>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Game ID</dt>
                    <dd className="mono truncate text-[var(--ink)]">{detail.id.slice(0, 12)}…</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Platform</dt>
                    <dd className="font-bold">{detail.platform}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Environment</dt>
                    <dd className="font-bold">{detail.environment}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Unity Version</dt>
                    <dd className="mono">{detail.unityVersion ?? 'Not specified'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Registered</dt>
                    <dd className="text-xs">{formatRelativeDate(detail.createdAt)}</dd>
                  </div>
                </dl>
              </div>

              <div className="ess-card p-6">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="m-0 text-sm font-bold uppercase tracking-wider text-[var(--muted)]">
                    Integration Status &amp; Readiness
                  </h2>
                  {(detail as { monetizationSnapshot?: { readinessChecklist?: { completedCount: number; totalCount: number } } }).monetizationSnapshot?.readinessChecklist && (
                    <span className="mono text-xs font-bold text-[var(--blue)]">
                      {(detail as { monetizationSnapshot?: { readinessChecklist?: { completedCount: number; totalCount: number } } }).monetizationSnapshot?.readinessChecklist?.completedCount}/
                      {(detail as { monetizationSnapshot?: { readinessChecklist?: { completedCount: number; totalCount: number } } }).monetizationSnapshot?.readinessChecklist?.totalCount} ready
                    </span>
                  )}
                </div>
                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="flex items-center justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                    <span>Google AdMob</span>
                    <StatusBadge
                      status={detail.publisherProfile?.adMobReady ? 'CONNECTED' : 'NOT_CONFIGURED'}
                    />
                  </div>
                  <div className="flex items-center justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                    <span>Unity Ads</span>
                    {((detail as { unityAdsApps?: Array<unknown> }).unityAdsApps?.length ?? 0) > 0 ? (
                      <StatusBadge status="CONNECTED" label="Linked" />
                    ) : (
                      <Link
                        href="/super-admin/publisher/unity-ads?tab=apps"
                        className="text-xs font-bold text-[var(--blue)] hover:underline"
                      >
                        Fix Integration →
                      </Link>
                    )}
                  </div>
                  <div className="flex items-center justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                    <span>Google Play</span>
                    <StatusBadge
                      status={detail.publisherProfile?.playReady ? 'CONNECTED' : 'NOT_CONFIGURED'}
                    />
                  </div>
                  <div className="flex items-center justify-between rounded-2xl bg-[var(--soft)] px-4 py-2.5">
                    <span>GA4 Audience</span>
                    {detail.publisherProfile?.analyticsReady ? (
                      <StatusBadge status="CONNECTED" />
                    ) : (
                      <Link
                        href={`/super-admin/publisher/analytics?tab=audience&gameId=${detail.id}`}
                        className="text-xs font-bold text-[var(--blue)] hover:underline"
                      >
                        Link GA4 →
                      </Link>
                    )}
                  </div>
                </div>
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 text-sm font-bold uppercase tracking-wider text-[var(--muted)]">
                  Unity SDK Status
                </h2>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Last Heartbeat</dt>
                    <dd className="font-medium">{formatRelativeDate(detail.lastHeartbeatAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Config Ack</dt>
                    <dd className="mono">
                      {detail.lastConfigAckVersion ? `v${detail.lastConfigAckVersion}` : 'None'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted)]">Config Versions</dt>
                    <dd className="font-bold">{detail.recentConfigs.length}</dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          {/* 2. Monetization */}
          {activeTab === 'monetization' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ess-card p-6">
                <div className="flex items-center justify-between">
                  <h2 className="m-0 text-lg font-bold">Linked AdMob Apps & Placements</h2>
                  <Link href="/super-admin/publisher/admob" className="text-sm font-bold text-[var(--blue)]">
                    Open AdMob Studio →
                  </Link>
                </div>
                {detail.adMobApps.length === 0 && detail.adPlacements.length === 0 ? (
                  <div className="mt-4">
                    <EmptyState
                      title="No AdMob apps or units mapped yet"
                      description="Connect Google AdMob in AdMob Studio to link apps, create real ad units, and map Unity placements."
                    />
                  </div>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {detail.adMobApps.map((app) => (
                      <div
                        key={app.id}
                        className="flex items-center justify-between rounded-2xl bg-[var(--soft)] px-4 py-3 text-sm"
                      >
                        <div>
                          <b>{app.displayName}</b>
                          <span className="mono block text-[var(--muted)]">{app.googleAppId}</span>
                        </div>
                        <span className="ess-pill">{app.platform}</span>
                      </div>
                    ))}
                    {detail.adPlacements.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-2xl border border-[var(--line)] px-4 py-3 text-sm"
                      >
                        <div>
                          <b className="mono">{p.placementKey}</b>
                          <span className="mono block text-xs text-[var(--muted)]">
                            {p.mappings[0]?.adMobAdUnit.googleAdUnitId ?? 'No unit linked'}
                          </span>
                        </div>
                        <span className="ess-pill ess-pill-blue">{p.adFormat}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <div className="flex items-center justify-between">
                  <h2 className="m-0 text-lg font-bold">Formats & Frequency Controls</h2>
                  <Link
                    href={`/super-admin/publisher/ad-controls?tab=games&gameId=${detail.id}`}
                    className="text-sm font-bold text-[var(--blue)]"
                  >
                    Edit in Ad Controls →
                  </Link>
                </div>
                {detail.adPolicyDetail ? (
                  <div className="mt-4 space-y-3 text-sm">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-2xl bg-[var(--soft)] p-3.5">
                        <span className="text-xs text-[var(--muted)]">Monetization</span>
                        <p className="mt-1 font-bold">
                          {detail.adPolicyDetail.adsEnabled ? 'Enabled' : 'Disabled'}
                        </p>
                      </div>
                      <div className="rounded-2xl bg-[var(--soft)] p-3.5">
                        <span className="text-xs text-[var(--muted)]">Intensity Preset</span>
                        <p className="mt-1 font-bold">{detail.adPolicyDetail.intensityPreset}</p>
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3.5">
                      <span className="text-xs text-[var(--muted)]">Delivery Rules</span>
                      <p className="mt-1 font-medium">
                        Every {detail.adPolicyDetail.interstitialIntervalRounds} completed rounds ·{' '}
                        {detail.adPolicyDetail.cooldownSeconds}s cooldown ·{' '}
                        {detail.adPolicyDetail.sessionCap} max/session
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.adPolicyDetail.enabledFormats.map((fmt) => (
                        <span key={fmt} className="ess-pill ess-pill-blue">
                          {fmt}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* 3. Analytics */}
          {activeTab === 'analytics' && <GameAnalyticsTab gameId={detail.id} />}

          {/* 4. Configuration */}
          {activeTab === 'configuration' && (
            <GameConfigurationTab
              gameId={detail.id}
              onConfigChanged={loadDetail}
            />
          )}

          {/* 5. Activity & Health */}
          {activeTab === 'activity-health' && (
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="ess-card p-6">
                <h2 className="m-0 text-lg font-bold">SDK Diagnostics & Sync</h2>
                <div className="mt-4 space-y-3 text-sm">
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Last Unity Heartbeat</span>
                    <p className="mt-1 font-bold">{formatRelativeDate(detail.lastHeartbeatAt)}</p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Last Config Acknowledgement</span>
                    <p className="mt-1 font-bold">
                      {detail.lastConfigAckVersion
                        ? `v${detail.lastConfigAckVersion} (${formatRelativeDate(detail.lastConfigAckAt)})`
                        : 'No device acknowledgements yet'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[var(--soft)] p-4">
                    <span className="text-xs text-[var(--muted)]">Last Provider Sync</span>
                    <p className="mt-1 font-bold">
                      {formatRelativeDate(detail.publisherProfile?.lastSyncedAt)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="ess-card lg:col-span-2">
                <div className="px-6 pt-5 pb-2">
                  <h2 className="m-0 text-lg font-bold">Game Activity Timeline</h2>
                </div>
                {detail.recentActivity.length === 0 ? (
                  <p className="px-6 pb-5 text-sm text-[var(--muted)]">
                    No activity recorded for this game yet.
                  </p>
                ) : (
                  <div className="ess-timeline">
                    {detail.recentActivity.map((row) => {
                      const isBad = row.status === 'DENIED' || row.status === 'FAILED';
                      return (
                        <div key={row.id} className={`ess-event ${isBad ? 'is-bad' : ''}`}>
                          <div className="min-w-0">
                            <b className="mono block break-words">{row.action}</b>
                            <span className="block text-[13px] text-[var(--muted)]">
                              {row.actorEmail ?? 'system'} · {formatRelativeDate(row.createdAt)}
                            </span>
                          </div>
                          <StatusBadge status={row.status} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Status Change Confirmation Modal */}
          {pendingStatus && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0e1730]/50 p-4">
              <div
                role="dialog"
                aria-label="Confirm game status change"
                className="w-[min(460px,100%)] rounded-[28px] bg-[var(--surface)] p-7 shadow-2xl"
              >
                <h3 className="m-0 text-xl font-extrabold text-[var(--ink)]">
                  Confirm game status change
                </h3>
                <p className="mt-2 text-sm text-[var(--muted)]">
                  Change <strong>{detail.displayName}</strong> from{' '}
                  <code className="mono">{detail.status}</code> to{' '}
                  <code className="mono">{pendingStatus}</code>? Historical analytics and audit records remain preserved.
                </p>
                <div className="mt-5 flex justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => setPendingStatus(null)}
                    className="ess-btn"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void confirmStatusChange()}
                    className="ess-btn ess-btn-pri"
                  >
                    {updatingStatus ? 'Updating...' : 'Confirm status change'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

export default function GameDetailsPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <GameDetailsContent />
    </Suspense>
  );
}
