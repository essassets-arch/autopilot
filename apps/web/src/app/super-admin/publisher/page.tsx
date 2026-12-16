'use client';

import { BusinessDashboardPanels } from '@/components/overview/BusinessDashboardPanels';
import type { ConsolidatedOverviewResponseDto } from '@/lib/publisher-types';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Gamepad2, ShieldAlert } from 'lucide-react';
import { PERMISSIONS } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { GameTile } from '@/components/shell/GameTile';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  LoadingRows,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';
import type { OverviewResponseDto } from '@/lib/publisher-types';

function getGreetingPrefix(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function PublisherDashboardPage() {
  const { session, hasPermission } = useAuth();
  const [data, setData] = useState<OverviewResponseDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canRead = hasPermission(PERMISSIONS.PUBLISHER_READ);

  const loadOverview = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payload = await apiRequest<OverviewResponseDto>('/api/v1/publisher/overview');
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard');
    } finally {
      setLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_READ} />;
  }

  const connectedProvidersCount = data
    ? [
        data.revenueReadiness.adMobConnected,
        Boolean(data.revenueReadiness.unityAdsConnected),
        data.revenueReadiness.playConnected,
        data.revenueReadiness.ga4Connected,
      ].filter(Boolean).length
    : 0;

  const ringCircumference = 214;
  const ringFilled = Math.round((connectedProvidersCount / 4) * ringCircumference);

  return (
    <div className="flex flex-col gap-4">
      {loading ? (
        <div className="space-y-4">
          <div className="ess-card h-44 animate-pulse" />
          <LoadingCards count={4} />
          <LoadingRows rows={5} />
        </div>
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadOverview()} />
      ) : data ? (
        <>
          {data.summary.globalKillSwitchActive && (
            <div
              role="alert"
              className="ess-card flex items-center gap-3 border-2 border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-4 text-sm font-medium text-[var(--coral)]"
            >
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <span>
                <strong>Emergency Global Ad Kill Switch is ACTIVE.</strong> Remote ad delivery is suspended globally.
              </span>
            </div>
          )}

          {/* Cobalt Greeting Hero */}
          <section className="ess-hero">
            <div className="relative z-10">
              <h1 className="m-0 text-[clamp(26px,4vw,38px)] font-extrabold leading-tight">
                {getGreetingPrefix()}, {session?.user.name ?? 'ESS Super Admin'}
              </h1>
              <p className="mt-2 mb-4 max-w-[48ch] text-white/90">
                {data.summary.activeGames} game(s) active in Core registry,{' '}
                {data.summary.pendingApprovals} pending approval(s), and{' '}
                {data.summary.connectedGoogleProviders} Google account(s) connected.
              </p>
              <Link href="/super-admin/publisher/games" className="ess-hero-btn">
                Manage games →
              </Link>
            </div>

            <div className="relative z-10 flex items-center" aria-hidden="true">
              {data.games.length > 0 ? (
                data.games.slice(0, 3).map((game) => (
                  <GameTile
                    key={game.id}
                    gameKey={game.gameKey}
                    displayName={game.displayName}
                    iconUrl={game.iconUrl}
                    size="hero"
                    overlap
                  />
                ))
              ) : (
                <>
                  <div className="ess-tile ess-tile-1 h-16 w-16 rounded-[20px] border-4 border-[var(--blue)] text-[28px] sm:h-[84px] sm:w-[84px] sm:rounded-[26px] sm:text-[36px]">
                    ♠
                  </div>
                  <div className="ess-tile ess-tile-2 -ml-3.5 h-16 w-16 rounded-[20px] border-4 border-[var(--blue)] text-[28px] sm:h-[84px] sm:w-[84px] sm:rounded-[26px] sm:text-[36px]">
                    ●
                  </div>
                  <div className="ess-tile ess-tile-3 -ml-3.5 h-16 w-16 rounded-[20px] border-4 border-[var(--blue)] text-[28px] sm:h-[84px] sm:w-[84px] sm:rounded-[26px] sm:text-[36px]">
                    ▦
                  </div>
                </>
              )}
            </div>
          </section>

          {/* 4-Column KPI Strip */}
          <div className="ess-card ess-strip">
            <Link href="/super-admin/publisher/games" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">
                Registered ESS games
              </div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.totalGames)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                {formatInteger(data.summary.activeGames)} active in Core registry
              </div>
            </Link>

            <Link href="/super-admin/publisher/admob" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">
                Connected Google accounts
              </div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.connectedGoogleProviders)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                {formatInteger(data.summary.totalAdMobApps ?? data.summary.linkedAdMobApps)} AdMob apps ·{' '}
                {formatInteger(data.summary.totalAdUnits)} ad units
              </div>
            </Link>

            <Link href="/super-admin/settings?tab=approvals" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">Pending approvals</div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.pendingApprovals)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                Global ads: {data.summary.adsEnabledGlobally ? 'Enabled' : 'Paused'}
              </div>
            </Link>

            <div className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">
                Today’s estimated revenue
              </div>
              <div className="disp my-2.5 text-[22px] font-extrabold leading-none text-[var(--ink)]">
                {(data as ConsolidatedOverviewResponseDto).businessOverview?.reconciledRevenue
                  .todayCombinedUsd
                  ? `USD ${(data as ConsolidatedOverviewResponseDto).businessOverview?.reconciledRevenue.todayCombinedUsd}`
                  : data.revenueReadiness.todayEstimatedRevenue ?? 'Unavailable'}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                {data.revenueReadiness.adMobConnected || data.revenueReadiness.unityAdsConnected
                  ? `AdMob + Unity · Sync: ${formatRelativeDate(data.summary.lastSyncAt)}`
                  : 'Connect Google AdMob or Unity Ads for live earnings.'}
              </div>
            </div>
          </div>

          <BusinessDashboardPanels overview={data} />

          {/* 4-Column Live Operations, Economy & Safety Strip */}
          <div className="ess-card ess-strip">
            <Link href="/super-admin/publisher/live-ops/tables" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">Online players &amp; pods</div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.onlinePlayersCount ?? 0)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                {formatInteger(data.summary.activeTablesCount ?? 0)} active tables ·{' '}
                {formatInteger(data.summary.healthyPodsCount ?? 0)} healthy pods
              </div>
            </Link>

            <Link href="/super-admin/publisher/players" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">Wallet ledger entries</div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.walletTransactionsCount ?? 0)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                Coins, Gems &amp; Golden Keys audit ledger
              </div>
            </Link>

            <Link href="/super-admin/publisher/safety" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">Moderation &amp; safety alerts</div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.pendingChatReportsCount ?? 0)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                {formatInteger(data.summary.activeBansCount ?? 0)} active player, device &amp; IP bans
              </div>
            </Link>

            <Link href="/super-admin/publisher/google-play?tab=aab-gates" className="ess-kpi">
              <div className="text-[13px] font-medium text-[var(--muted)]">Blocked AAB release gates</div>
              <div className="disp my-1 text-[34px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
                {formatInteger(data.summary.blockedAabGatesCount ?? 0)}
              </div>
              <div className="text-[13px] text-[var(--muted)]">
                Pre-AAB Play Store readiness checks
              </div>
            </Link>
          </div>

          {/* Main Grid: Auto-Discovered Games + Integration Readiness & Timeline */}
          <div className="ess-grid-2">
            <div className="ess-card">
              <div className="flex items-center justify-between px-6 pt-5 pb-2">
                <h2 className="m-0 text-[19px] font-bold text-[var(--ink)]">
                  Auto-discovered games
                </h2>
                <Link
                  href="/super-admin/publisher/games"
                  className="text-sm font-bold text-[var(--blue)] hover:underline"
                >
                  View all →
                </Link>
              </div>

              {data.games.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={<Gamepad2 className="h-6 w-6" />}
                    title="No ESS games registered yet"
                    description="Register your first game in Games to auto-provision its publisher profile, default policy, and draft configuration."
                    action={
                      <Link
                        href="/super-admin/publisher/games"
                        className="ess-btn ess-btn-pri"
                      >
                        Register first game
                      </Link>
                    }
                  />
                </div>
              ) : (
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Game</th>
                        <th>Platform</th>
                        <th>Status</th>
                        <th>Integration</th>
                        <th>Last heartbeat</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.games.map((game) => (
                        <tr key={game.id}>
                          <td>
                            <Link
                              href={`/super-admin/publisher/games/${game.id}`}
                              className="flex items-center gap-3"
                            >
                              <GameTile
                                gameKey={game.gameKey}
                                displayName={game.displayName}
                                iconUrl={game.iconUrl}
                              />
                              <div>
                                <b className="block text-[var(--ink)] hover:text-[var(--blue)]">
                                  {game.displayName}
                                </b>
                                <span className="mono block text-[var(--muted)]">
                                  {game.gameKey}
                                </span>
                              </div>
                            </Link>
                          </td>
                          <td className="text-sm text-[var(--ink)]">{game.platform}</td>
                          <td>
                            <StatusBadge status={game.status} />
                          </td>
                          <td>
                            <StatusBadge
                              status={game.publisherProfile?.integrationHealth ?? 'NOT_CONFIGURED'}
                            />
                          </td>
                          <td className="text-sm text-[var(--muted)]">
                            {formatRelativeDate(game.lastHeartbeatAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              {/* Integration Readiness Ring Card */}
              <div className="ess-card">
                <div className="px-6 pt-5 pb-2">
                  <h2 className="m-0 text-[19px] font-bold text-[var(--ink)]">
                    Integration readiness
                  </h2>
                </div>
                <div className="flex items-center gap-4 px-6 pt-1 pb-4">
                  <svg
                    width="84"
                    height="84"
                    viewBox="0 0 84 84"
                    className="shrink-0"
                    aria-hidden="true"
                  >
                    <circle
                      cx="42"
                      cy="42"
                      r="34"
                      fill="none"
                      stroke="var(--line)"
                      strokeWidth="10"
                    />
                    <circle
                      cx="42"
                      cy="42"
                      r="34"
                      fill="none"
                      stroke="var(--blue)"
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeDasharray={`${ringFilled} ${ringCircumference}`}
                      transform="rotate(-90 42 42)"
                    />
                  </svg>
                  <div>
                    <b className="disp block text-xl font-extrabold text-[var(--ink)]">
                      {connectedProvidersCount} of 4 connected
                    </b>
                    <span className="text-[13px] text-[var(--muted)]">
                      {connectedProvidersCount === 0
                        ? 'Connect AdMob or Unity Ads to unlock revenue.'
                        : 'Live provider sync statuses below.'}
                    </span>
                  </div>
                </div>

                {[
                  { label: 'Google AdMob API', ok: data.revenueReadiness.adMobConnected },
                  { label: 'Unity Ads Monetization v2', ok: Boolean(data.revenueReadiness.unityAdsConnected) },
                  { label: 'Google Play Developer API', ok: data.revenueReadiness.playConnected },
                  { label: 'Google Analytics 4 (GA4)', ok: data.revenueReadiness.ga4Connected },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-2 border-t border-[var(--line)] px-6 py-3 text-sm"
                  >
                    <span className="text-[var(--ink)]">{row.label}</span>
                    <StatusBadge
                      status={row.ok ? 'CONNECTED' : 'NOT_CONFIGURED'}
                      label={row.ok ? 'Connected' : 'Not connected'}
                    />
                  </div>
                ))}
              </div>

              {/* Recent Activity Timeline */}
              <div className="ess-card">
                <div className="flex items-center justify-between px-6 pt-5 pb-2">
                  <h2 className="m-0 text-[19px] font-bold text-[var(--ink)]">Recent activity</h2>
                  {hasPermission(PERMISSIONS.PUBLISHER_AUDIT_READ) && (
                    <Link
                      href="/super-admin/settings?tab=audit"
                      className="text-sm font-bold text-[var(--blue)] hover:underline"
                    >
                      Audit log →
                    </Link>
                  )}
                </div>

                {data.recentActivity.length === 0 ? (
                  <p className="px-6 pb-5 text-sm text-[var(--muted)]">
                    No publisher activity recorded yet.
                  </p>
                ) : (
                  <div className="ess-timeline">
                    {data.recentActivity.slice(0, 5).map((item) => {
                      const isBad = item.status === 'DENIED' || item.status === 'FAILED';
                      return (
                        <div key={item.id} className={`ess-event ${isBad ? 'is-bad' : ''}`}>
                          <div className="min-w-0 flex-1">
                            <b className="mono block break-all text-[11px] tracking-[-0.02em] text-[var(--ink)]">{item.action}</b>
                            <span className="block text-[13px] text-[var(--muted)]">
                              {item.actorEmail ?? 'system'} · {formatRelativeDate(item.createdAt)}
                            </span>
                          </div>
                          <StatusBadge status={item.status} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
