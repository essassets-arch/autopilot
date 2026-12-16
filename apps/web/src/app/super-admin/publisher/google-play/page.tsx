'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Check, ExternalLink, Link2, RefreshCw, Send, ShieldCheck, Unlink, X } from 'lucide-react';
import { PERMISSIONS, PLAY_RELEASE_TRACKS, type PlayReleaseTrack } from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import {
  PlayPortfolioPipeline,
  type PlayPortfolioMatrixRow,
} from '@/components/play/PlayPortfolioPipeline';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';

const PLAY_TABS = [
  { id: 'portfolio', label: 'Portfolio & Pipeline' },
  { id: 'apps', label: 'Applications' },
  { id: 'releases', label: 'Releases' },
  { id: 'aab-gates', label: 'Pre-AAB Release Gates' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'purchases', label: 'Purchases & Subscriptions' },
  { id: 'vitals', label: 'Android Vitals' },
] as const;

interface AabGateRow {
  id: string;
  gameId: string;
  gameKey: string;
  gameName: string;
  packageName: string | null;
  track: string;
  versionCode: number;
  versionName: string;
  aabSizeMb: number;
  status: string;
  checks: Array<{
    key: string;
    label: string;
    passed: boolean;
    blocking: boolean;
    detail: string;
  }>;
  blockingReasons: string[];
  releaseBlocked: boolean;
  checkedByEmail: string | null;
  notes: string | null;
  createdAt: string;
}

type PlayTab = (typeof PLAY_TABS)[number]['id'];

interface PlayOverviewPayload {
  oauthConfigured: boolean;
  connections: Array<{
    id: string;
    googleAccountEmail: string;
    status: string;
    lastVerifiedAt: string | null;
  }>;
  linkedApps: Array<{
    id: string;
    gameId: string;
    packageName: string;
    appTitle: string | null;
    defaultLanguage: string | null;
    lastSyncedAt: string | null;
    game: { id: string; displayName: string; gameKey: string; status: string };
    connection: { id: string; googleAccountEmail: string; status: string };
    _count: { releases: number; reviews: number; vitalsDaily: number };
  }>;
  portfolioMatrix?: PlayPortfolioMatrixRow[];
  eligibleAndroidGames: Array<{
    id: string;
    displayName: string;
    packageName: string;
    playAppLink: { id: string; lastSyncedAt: string | null } | null;
  }>;
  releases: Array<{
    id: string;
    playAppLinkId: string;
    packageName: string;
    game: { id: string; displayName: string; gameKey: string };
    googleEditId: string | null;
    track: string;
    versionCode: string | null;
    versionName: string | null;
    status: string;
    createdByEmail: string;
    approvedByEmail: string | null;
    committedAt: string | null;
    createdAt: string;
  }>;
}

interface PlayReviewRow {
  id: string;
  googleReviewId: string;
  authorName: string | null;
  starRating: number;
  commentText: string;
  appVersionName: string | null;
  device: string | null;
  reviewUpdatedAt: string;
  developerReplyText: string | null;
  repliedByEmail: string | null;
  repliedAt: string | null;
}

interface PlayVitalsRow {
  id: string;
  metricDate: string;
  countryCode: string;
  crashRatePct: string | null;
  userPerceivedCrashRatePct: string | null;
  anrRatePct: string | null;
  userPerceivedAnrRatePct: string | null;
}

interface MonetizationCatalog {
  packageName: string;
  inAppProducts: Array<{
    sku?: string;
    status?: string;
    purchaseType?: string;
    defaultPrice?: { currency?: string; priceMicros?: string };
  }>;
  subscriptions: Array<{
    productId?: string;
    basePlans?: Array<{ basePlanId?: string; state?: string }>;
  }>;
  voidedPurchases: Array<{
    orderId?: string;
    purchaseToken?: string;
    voidedTimeMillis?: string;
  }>;
}

function GooglePlayContent() {
  const searchParams = useSearchParams();
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_PLAY_READ);
  const canConnect = hasPermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT);
  const canReply = hasPermission(PERMISSIONS.PUBLISHER_PLAY_REVIEW_REPLY);
  const canDraftRelease = hasPermission(PERMISSIONS.PUBLISHER_PLAY_RELEASE_MANAGE);
  const canPublishRelease = hasPermission(PERMISSIONS.PUBLISHER_PLAY_RELEASE_PUBLISH);
  const canRunAabGate = hasPermission(PERMISSIONS.PUBLISHER_RELEASES_GATES);

  const initialTabParam = searchParams.get('tab') as PlayTab | null;
  const validInitialTab: PlayTab =
    initialTabParam && PLAY_TABS.some((t) => t.id === initialTabParam) ? initialTabParam : 'portfolio';

  const [tab, setTab] = useState<PlayTab>(validInitialTab);
  const [data, setData] = useState<PlayOverviewPayload | null>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // App Link form
  const [linkGameId, setLinkGameId] = useState('');
  const [linkConnectionId, setLinkConnectionId] = useState('');
  const [linkPackageName, setLinkPackageName] = useState('');
  const [linkingApp, setLinkingApp] = useState(false);

  // Release draft form
  const [relTrack, setRelTrack] = useState<PlayReleaseTrack>('internal');
  const [relVersionCode, setRelVersionCode] = useState('');
  const [relVersionName, setRelVersionName] = useState('');
  const [relNotes, setRelNotes] = useState('');
  const [creatingDraft, setCreatingDraft] = useState(false);

  // Reviews tab
  const [reviews, setReviews] = useState<PlayReviewRow[]>([]);
  const [starFilter, setStarFilter] = useState('');
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const [replyTarget, setReplyTarget] = useState<PlayReviewRow | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replying, setReplying] = useState(false);

  // Vitals + Monetization tabs
  const [vitals, setVitals] = useState<PlayVitalsRow[]>([]);
  const [catalog, setCatalog] = useState<MonetizationCatalog | null>(null);
  const [verifyProductId, setVerifyProductId] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [verifyAck, setVerifyAck] = useState(false);
  const [verifyingPurchase, setVerifyingPurchase] = useState(false);

  // Pre-AAB Release Gates tab
  const [aabGates, setAabGates] = useState<AabGateRow[]>([]);
  const [gateGameId, setGateGameId] = useState('');
  const [gateTrack, setGateTrack] = useState<PlayReleaseTrack>('production');
  const [gateVersionCode, setGateVersionCode] = useState('10');
  const [gateVersionName, setGateVersionName] = useState('1.0.10');
  const [gateAabMb, setGateAabMb] = useState('64');
  const [gateNotes, setGateNotes] = useState('');
  const [evaluatingGate, setEvaluatingGate] = useState(false);

  const oauthParam = searchParams.get('oauth');
  const oauthReason = searchParams.get('reason');
  useEffect(() => {
    if (oauthParam === 'connected') {
      setNotice('Google Play Console account connected successfully.');
    } else if (oauthParam === 'error') {
      setActionError(oauthReason || 'Unable to complete Google Play authorization.');
    }
  }, [oauthParam, oauthReason]);

  const loadSelectedDetails = useCallback(
    async (linkId: string, activeTab: PlayTab) => {
      if (!linkId) return;
      try {
        if (activeTab === 'reviews') {
          const qs = new URLSearchParams({ page: '1', pageSize: '25' });
          if (starFilter) qs.set('starRating', starFilter);
          if (unansweredOnly) qs.set('unansweredOnly', 'true');
          const res = await apiRequest<{ items: PlayReviewRow[] }>(
            `/api/v1/publisher/play/apps/${linkId}/reviews?${qs.toString()}`,
          );
          setReviews(res.items);
        } else if (activeTab === 'vitals') {
          const res = await apiRequest<{ items: PlayVitalsRow[] }>(
            `/api/v1/publisher/play/apps/${linkId}/vitals`,
          );
          setVitals(res.items);
        } else if (activeTab === 'purchases') {
          const res = await apiRequest<MonetizationCatalog>(
            `/api/v1/publisher/play/apps/${linkId}/monetization`,
          );
          setCatalog(res);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Play app details');
      }
    },
    [starFilter, unansweredOnly],
  );

  const loadOverview = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [res, gatesRes] = await Promise.all([
        apiRequest<PlayOverviewPayload>('/api/v1/publisher/play/overview'),
        apiRequest<{ items: AabGateRow[] }>('/api/v1/publisher/play/aab-gates?page=1&pageSize=25').catch(
          () => ({ items: [] }),
        ),
      ]);
      setData(res);
      setAabGates(gatesRes.items);
      const firstConn = res.connections.find((c) => c.status === 'CONNECTED');
      if (firstConn) {
        setLinkConnectionId((prev) => prev || firstConn.id);
      }
      if (res.eligibleAndroidGames.length > 0) {
        setLinkGameId((prev) => prev || res.eligibleAndroidGames[0].id);
        setLinkPackageName((prev) => prev || res.eligibleAndroidGames[0].packageName);
      }
      if (res.linkedApps.length > 0) {
        setGateGameId((prev) => prev || res.linkedApps[0].gameId);
      }
      const nextLinkId = selectedLinkId || res.linkedApps[0]?.id || '';
      if (nextLinkId) {
        setSelectedLinkId(nextLinkId);
        await loadSelectedDetails(nextLinkId, tab);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Google Play overview');
    } finally {
      setLoading(false);
    }
  }, [canRead, loadSelectedDetails, selectedLinkId, tab]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReplyTarget(null);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_PLAY_READ} />;
  }

  const handleConnectPlay = async () => {
    setActionError(null);
    try {
      const res = await apiRequest<{ authorizationUrl: string }>(
        '/api/v1/publisher/play/connections/start',
        { method: 'POST', body: JSON.stringify({}) },
      );
      window.location.href = res.authorizationUrl;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start Google Play OAuth');
    }
  };

  const handleDisconnect = async (connId: string) => {
    setActionError(null);
    try {
      await apiRequest(`/api/v1/publisher/google-auth/connections/${connId}`, {
        method: 'DELETE',
      });
      await loadOverview();
      setNotice('Disconnected Google Play account.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to disconnect Play account');
    }
  };

  const handleLinkApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkingApp(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest('/api/v1/publisher/play/apps/link', {
        method: 'POST',
        body: JSON.stringify({
          gameId: linkGameId,
          connectionId: linkConnectionId,
          packageName: linkPackageName.trim(),
        }),
      });
      await loadOverview();
      setNotice(`Linked ${linkPackageName.trim()} to Google Play account.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to link Android package');
    } finally {
      setLinkingApp(false);
    }
  };

  const handleSyncApp = async (playAppLinkId: string) => {
    setSyncingId(playAppLinkId);
    setActionError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        reviewsSynced: number;
        vitalsSynced: number;
        vitalsWarning: string | null;
      }>(`/api/v1/publisher/play/apps/${playAppLinkId}/sync`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadOverview();
      setNotice(
        `Synced ${res.reviewsSynced} review(s) and ${res.vitalsSynced} vitals row(s)${res.vitalsWarning ? ` (${res.vitalsWarning})` : ''}.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Google Play synchronization failed');
    } finally {
      setSyncingId(null);
    }
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLinkId) return;
    setCreatingDraft(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/publisher/play/apps/${selectedLinkId}/releases/draft`, {
        method: 'POST',
        body: JSON.stringify({
          track: relTrack,
          versionCode: Number(relVersionCode),
          versionName: relVersionName.trim(),
          releaseNotesText: relNotes.trim() || undefined,
          submitForApproval: relTrack === 'production',
        }),
      });
      setRelNotes('');
      await loadOverview();
      setNotice(
        `Validated Play ${relTrack} draft (${relVersionName.trim()})${relTrack === 'production' ? ' and queued for approval.' : '.'}`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to prepare Play release edit');
    } finally {
      setCreatingDraft(false);
    }
  };

  const handleEvaluateAabGate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gateGameId) return;
    setEvaluatingGate(true);
    setActionError(null);
    setNotice(null);
    try {
      const bytes = Math.max(1, Math.round((Number(gateAabMb) || 1) * 1024 * 1024));
      const res = await apiRequest<AabGateRow>('/api/v1/publisher/play/aab-gates/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          gameId: gateGameId,
          track: gateTrack,
          versionCode: Number(gateVersionCode),
          versionName: gateVersionName.trim(),
          aabSizeBytes: bytes,
          ...(gateNotes.trim() ? { notes: gateNotes.trim() } : {}),
        }),
      });
      setGateNotes('');
      await loadOverview();
      setNotice(
        `Pre-AAB gate evaluated for ${res.gameName} v${res.versionName} (${res.versionCode}): ${res.status}`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to run Pre-AAB gate evaluation');
    } finally {
      setEvaluatingGate(false);
    }
  };

  const handleCommitRelease = async (releaseId: string) => {
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/publisher/play/releases/${releaseId}/commit`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadOverview();
      setNotice('Google Play release committed cleanly.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to commit Play release');
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget) return;
    setReplying(true);
    setActionError(null);
    try {
      await apiRequest(`/api/v1/publisher/play/reviews/${replyTarget.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ replyText: replyText.trim() }),
      });
      setReplyTarget(null);
      setReplyText('');
      if (selectedLinkId) await loadSelectedDetails(selectedLinkId, 'reviews');
      setNotice('Developer review reply submitted to Google Play.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reply to review');
      setReplyTarget(null);
    } finally {
      setReplying(false);
    }
  };

  const handleVerifyPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLinkId) return;
    setVerifyingPurchase(true);
    setActionError(null);
    try {
      const res = await apiRequest<{ orderId: string; acknowledged: boolean }>(
        `/api/v1/publisher/play/apps/${selectedLinkId}/purchases/verify`,
        {
          method: 'POST',
          body: JSON.stringify({
            productId: verifyProductId.trim(),
            purchaseToken: verifyToken.trim(),
            acknowledge: verifyAck,
          }),
        },
      );
      setNotice(`Verified Play order ${res.orderId}${res.acknowledged ? ' and acknowledged.' : '.'}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Purchase verification failed');
    } finally {
      setVerifyingPurchase(false);
    }
  };

  const connectedPlayAccounts = data?.connections.filter((c) => c.status === 'CONNECTED') ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-2 pt-1">
        <div>
          <h1 className="m-0 text-[28px] font-extrabold text-[var(--ink)] sm:text-[34px]">
            Google Play
          </h1>
          <p className="mt-0.5 text-[var(--muted)]">
            Play Console account connections, approval-gated release edits, reviews & replies, IAP/subscriptions, and Android Vitals.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <StatusBadge
            status={connectedPlayAccounts.length > 0 ? 'CONNECTED' : 'NOT_CONFIGURED'}
            label={
              connectedPlayAccounts.length > 0
                ? `${connectedPlayAccounts.length} Play Account Connected`
                : 'Not Connected'
            }
          />
          {canConnect && (
            <button type="button" onClick={() => void handleConnectPlay()} className="ess-btn pri">
              <ExternalLink className="h-4 w-4" />
              Connect Google Play
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="ess-card flex items-center gap-2 border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="ess-card flex items-center justify-between gap-3 border border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-3 text-sm font-bold text-[var(--coral)]"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error alert"
            className="rounded-full p-1 hover:bg-black/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && <ErrorBlock message={error} onRetry={() => void loadOverview()} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="ess-tabs self-start" role="tablist" aria-label="Google Play sections">
          {PLAY_TABS.map((t) => (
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

        {data && data.linkedApps.length > 0 && tab !== 'apps' && tab !== 'portfolio' && (
          <select
            id="play-active-app"
            name="activePlayApp"
            aria-label="Select linked Google Play app"
            value={selectedLinkId}
            onChange={(e) => setSelectedLinkId(e.target.value)}
            className="ess-select"
          >
            {data.linkedApps.map((app) => (
              <option key={app.id} value={app.id}>
                {app.game.displayName} ({app.packageName})
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <LoadingCards count={3} />
      ) : data ? (
        <>
          {/* TAB 0: PORTFOLIO & SEQUENTIAL PIPELINE */}
          {tab === 'portfolio' && (
            <PlayPortfolioPipeline
              portfolioMatrix={data.portfolioMatrix ?? []}
              syncingId={syncingId}
              canDraftRelease={canDraftRelease}
              canPublishRelease={canPublishRelease}
              canRunAabGate={canRunAabGate}
              onSyncSingle={handleSyncApp}
              onSelectAppTab={(linkId, nextTab) => {
                setSelectedLinkId(linkId);
                setTab(nextTab);
              }}
              onReload={loadOverview}
              onNotice={(m) => setNotice(m || null)}
              onError={(m) => setActionError(m || null)}
            />
          )}

          {/* TAB 1: APPLICATIONS & OAUTH LINKING */}
          {tab === 'apps' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">Connected Google Play Accounts</h2>
                {data.connections.length === 0 ? (
                  <EmptyState
                    title="No Google Play accounts connected"
                    description="Click Connect Google Play above to authorize Store releases, reviews, purchases, and Android Vitals access."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {data.connections.map((c) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--soft)] p-3 text-xs">
                        <div>
                          <b>{c.googleAccountEmail}</b>
                          <span className="block text-[var(--muted)]">
                            {c.status} · Verified {formatRelativeDate(c.lastVerifiedAt)}
                          </span>
                        </div>
                        {canConnect && (
                          <button
                            type="button"
                            onClick={() => void handleDisconnect(c.id)}
                            className="ess-btn py-1 text-xs text-[var(--coral)]"
                          >
                            <Unlink className="h-3.5 w-3.5" />
                            Disconnect
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {canDraftRelease && connectedPlayAccounts.length > 0 && data.eligibleAndroidGames.length > 0 && (
                  <form onSubmit={(e) => void handleLinkApp(e)} className="mt-5 border-t border-[var(--line)] pt-4 space-y-3">
                    <h3 className="m-0 text-sm font-bold">Link ESS Game to Play Package</h3>
                    <div>
                      <label htmlFor="play-link-conn" className="mb-1 block text-xs font-bold">
                        Play Connection
                      </label>
                      <select
                        id="play-link-conn"
                        name="connectionId"
                        value={linkConnectionId}
                        onChange={(e) => setLinkConnectionId(e.target.value)}
                        className="ess-field-select"
                      >
                        {connectedPlayAccounts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.googleAccountEmail}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="play-link-game" className="mb-1 block text-xs font-bold">
                        Registered Game
                      </label>
                      <select
                        id="play-link-game"
                        name="gameId"
                        value={linkGameId}
                        onChange={(e) => {
                          setLinkGameId(e.target.value);
                          const g = data.eligibleAndroidGames.find((x) => x.id === e.target.value);
                          if (g) setLinkPackageName(g.packageName);
                        }}
                        className="ess-field-select"
                      >
                        {data.eligibleAndroidGames.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.displayName} ({g.packageName})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="play-link-package" className="mb-1 block text-xs font-bold">
                        Android Package Name
                      </label>
                      <input
                        id="play-link-package"
                        name="packageName"
                        type="text"
                        required
                        value={linkPackageName}
                        onChange={(e) => setLinkPackageName(e.target.value)}
                        className="ess-field-input mono"
                      />
                    </div>
                    <button type="submit" disabled={linkingApp} className="ess-btn pri">
                      <Link2 className="h-4 w-4" />
                      {linkingApp ? 'Linking…' : 'Link Package'}
                    </button>
                  </form>
                )}
              </div>

              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">Linked Applications ({data.linkedApps.length})</h2>
                {data.linkedApps.length === 0 ? (
                  <EmptyState
                    title="No Play packages linked yet"
                    description="Register Android games with package names in Games, connect Google Play, and link each package."
                  />
                ) : (
                  <div className="space-y-3">
                    {data.linkedApps.map((app) => (
                      <div key={app.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--soft)] p-4 text-sm">
                        <div>
                          <b>{app.game.displayName}</b>
                          <span className="mono block text-xs text-[var(--muted)]">{app.packageName}</span>
                          <span className="block text-xs text-[var(--muted)]">
                            {app._count.reviews} reviews · {app._count.vitalsDaily} vitals rows · Synced {formatRelativeDate(app.lastSyncedAt)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={syncingId === app.id}
                          onClick={() => void handleSyncApp(app.id)}
                          className="ess-btn py-1.5 text-xs"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${syncingId === app.id ? 'animate-spin' : ''}`} />
                          {syncingId === app.id ? 'Syncing…' : 'Sync'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: RELEASES */}
          {tab === 'releases' && (
            <div className="flex flex-col gap-4">
              {canDraftRelease && selectedLinkId ? (
                <form onSubmit={(e) => void handleCreateDraft(e)} className="ess-card p-6">
                  <h2 className="m-0 mb-2 text-lg font-bold">Prepare Release Track Edit</h2>
                  <p className="mt-0 mb-4 text-xs text-[var(--muted)]">
                    Creates and validates a Google Play Edit draft. Production track commits require explicit approval inside Settings → Approvals.
                  </p>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="play-rel-track" className="mb-1 block text-xs font-bold">
                        Release Track
                      </label>
                      <select
                        id="play-rel-track"
                        name="track"
                        value={relTrack}
                        onChange={(e) => setRelTrack(e.target.value as PlayReleaseTrack)}
                        className="ess-field-select"
                      >
                        {PLAY_RELEASE_TRACKS.map((tr) => (
                          <option key={tr} value={tr}>
                            {tr}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="play-rel-vcode" className="mb-1 block text-xs font-bold">
                        Version Code *
                      </label>
                      <input
                        id="play-rel-vcode"
                        name="versionCode"
                        type="number"
                        required
                        min={1}
                        value={relVersionCode}
                        onChange={(e) => setRelVersionCode(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>
                    <div>
                      <label htmlFor="play-rel-vname" className="mb-1 block text-xs font-bold">
                        Release Name *
                      </label>
                      <input
                        id="play-rel-vname"
                        name="versionName"
                        type="text"
                        required
                        placeholder="e.g. 1.4.2"
                        value={relVersionName}
                        onChange={(e) => setRelVersionName(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>
                  </div>
                  <div className="mt-3">
                    <label htmlFor="play-rel-notes" className="mb-1 block text-xs font-bold">
                      Release Notes (en-US, optional)
                    </label>
                    <textarea
                      id="play-rel-notes"
                      name="releaseNotesText"
                      rows={2}
                      value={relNotes}
                      onChange={(e) => setRelNotes(e.target.value)}
                      className="ess-field-input"
                    />
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button type="submit" disabled={creatingDraft} className="ess-btn pri">
                      <Send className="h-4 w-4" />
                      {creatingDraft ? 'Validating…' : 'Insert & Validate Draft'}
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="ess-card overflow-hidden">
                <div className="flex items-center justify-between px-6 pt-5 pb-2">
                  <h2 className="m-0 text-lg font-bold">Release Edits ({data.releases.length})</h2>
                  <Link href="/super-admin/settings?tab=approvals" className="text-xs font-bold text-[var(--blue)]">
                    Open Approval Queue →
                  </Link>
                </div>
                {data.releases.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No Play release edits created"
                      description="Link an application and validate a draft release track to begin."
                    />
                  </div>
                ) : (
                  <div className="ess-scroll">
                    <table className="ess-table">
                      <thead>
                        <tr>
                          <th>Game / Package</th>
                          <th>Track / Version</th>
                          <th>Status</th>
                          <th>Requester</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.releases.map((rel) => (
                          <tr key={rel.id}>
                            <td>
                              <b>{rel.game.displayName}</b>
                              <span className="mono block text-xs text-[var(--muted)]">{rel.packageName}</span>
                            </td>
                            <td className="text-xs">
                              <b className="uppercase">{rel.track}</b> · v{rel.versionName} ({rel.versionCode})
                            </td>
                            <td>
                              <StatusBadge status={rel.status} />
                            </td>
                            <td className="text-xs">{rel.createdByEmail}</td>
                            <td>
                              {canPublishRelease && rel.status === 'VALIDATED' && (
                                <button
                                  type="button"
                                  onClick={() => void handleCommitRelease(rel.id)}
                                  className="ess-btn pri py-1 text-xs"
                                >
                                  Commit Release
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: REVIEWS */}
          {tab === 'reviews' && (
            <div className="ess-card p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
                <h2 className="m-0 text-lg font-bold">Play Store Reviews & Replies</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="play-review-stars"
                    name="starRating"
                    aria-label="Filter reviews by rating"
                    value={starFilter}
                    onChange={(e) => setStarFilter(e.target.value)}
                    className="ess-field-select w-auto"
                  >
                    <option value="">All ratings</option>
                    {[5, 4, 3, 2, 1].map((s) => (
                      <option key={s} value={String(s)}>
                        {s} Stars
                      </option>
                    ))}
                  </select>
                  <label htmlFor="play-review-unanswered" className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                    <input
                      id="play-review-unanswered"
                      name="unansweredOnly"
                      type="checkbox"
                      checked={unansweredOnly}
                      onChange={(e) => setUnansweredOnly(e.target.checked)}
                      className="h-4 w-4 accent-[var(--blue)]"
                    />
                    Unanswered only
                  </label>
                </div>
              </div>

              {reviews.length === 0 ? (
                <EmptyState
                  title="No synced reviews"
                  description="Link a Google Play app and click Sync to load user ratings and reply through the official API."
                />
              ) : (
                <div className="space-y-3">
                  {reviews.map((rev) => (
                    <div key={rev.id} className="rounded-2xl bg-[var(--soft)] p-4 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <b>{rev.authorName ?? 'Play User'}</b> ·{' '}
                          <span className="font-bold text-[var(--sun)]">{'★'.repeat(rev.starRating)}</span>
                          <span className="ml-2 text-xs text-[var(--muted)]">
                            {rev.appVersionName ?? ''} {rev.device ?? ''} · {formatRelativeDate(rev.reviewUpdatedAt)}
                          </span>
                        </div>
                        {canReply && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyText(rev.developerReplyText ?? '');
                              setReplyTarget(rev);
                            }}
                            className="ess-btn py-1 text-xs"
                          >
                            {rev.developerReplyText ? 'Update Reply' : 'Reply'}
                          </button>
                        )}
                      </div>
                      <p className="mt-2 mb-0">{rev.commentText}</p>
                      {rev.developerReplyText && (
                        <div className="mt-2.5 rounded-xl bg-[var(--surface)] p-3 text-xs">
                          <b>Developer Reply</b> ({rev.repliedByEmail ?? 'Developer'}): {rev.developerReplyText}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: PURCHASES & SUBSCRIPTIONS */}
          {tab === 'purchases' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ess-card p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">In-App Products, Subscriptions & Voided Orders</h2>
                {!catalog ||
                (catalog.inAppProducts.length === 0 &&
                  catalog.subscriptions.length === 0 &&
                  catalog.voidedPurchases.length === 0) ? (
                  <EmptyState
                    title="No Play catalog items loaded"
                    description="Connect a Google Play account and link an Android package to inspect products, subscriptions, and voided purchases."
                  />
                ) : (
                  <div className="space-y-4 text-xs">
                    <div>
                      <b>In-App Products ({catalog.inAppProducts.length})</b>
                      {catalog.inAppProducts.map((p, idx) => (
                        <div key={`${p.sku}-${idx}`} className="mt-1.5 flex justify-between rounded-xl bg-[var(--soft)] px-3 py-2">
                          <span className="mono font-bold">{p.sku}</span>
                          <span>{p.status} · {p.defaultPrice?.currency ?? ''}</span>
                        </div>
                      ))}
                    </div>
                    <div>
                      <b>Subscriptions ({catalog.subscriptions.length})</b>
                      {catalog.subscriptions.map((s, idx) => (
                        <div key={`${s.productId}-${idx}`} className="mt-1.5 flex justify-between rounded-xl bg-[var(--soft)] px-3 py-2">
                          <span className="mono font-bold">{s.productId}</span>
                          <span>{s.basePlans?.length ?? 0} base plan(s)</span>
                        </div>
                      ))}
                    </div>
                    <div>
                      <b>Voided Purchases ({catalog.voidedPurchases.length})</b>
                      {catalog.voidedPurchases.map((v, idx) => (
                        <div key={`${v.orderId}-${idx}`} className="mt-1.5 flex justify-between rounded-xl bg-[var(--coral-s)] px-3 py-2 text-[var(--coral)]">
                          <span className="mono font-bold">{v.orderId ?? 'Voided order'}</span>
                          <span>Chargeback / Refund</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {selectedLinkId && (
                <form onSubmit={(e) => void handleVerifyPurchase(e)} className="ess-card p-6 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-[var(--blue)]" />
                    <h2 className="m-0 text-lg font-bold">Verify & Acknowledge Purchase Token</h2>
                  </div>
                  <div>
                    <label htmlFor="play-verify-sku" className="mb-1 block text-xs font-bold">
                      Product ID (SKU) *
                    </label>
                    <input
                      id="play-verify-sku"
                      name="productId"
                      type="text"
                      required
                      placeholder="e.g. gems_pack_100"
                      value={verifyProductId}
                      onChange={(e) => setVerifyProductId(e.target.value)}
                      className="ess-field-input mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="play-verify-token" className="mb-1 block text-xs font-bold">
                      Google Play Purchase Token *
                    </label>
                    <input
                      id="play-verify-token"
                      name="purchaseToken"
                      type="text"
                      required
                      value={verifyToken}
                      onChange={(e) => setVerifyToken(e.target.value)}
                      className="ess-field-input mono"
                    />
                  </div>
                  <label htmlFor="play-verify-ack" className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                    <input
                      id="play-verify-ack"
                      name="acknowledge"
                      type="checkbox"
                      checked={verifyAck}
                      onChange={(e) => setVerifyAck(e.target.checked)}
                      className="h-4 w-4 accent-[var(--blue)]"
                    />
                    Acknowledge purchase after verification
                  </label>
                  <button type="submit" disabled={verifyingPurchase} className="ess-btn pri">
                    {verifyingPurchase ? 'Verifying…' : 'Verify Purchase'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* TAB 5: ANDROID VITALS */}
          {tab === 'vitals' && (
            <div className="ess-card overflow-hidden p-6">
              <h2 className="m-0 mb-3 text-lg font-bold">Android Vitals (Crash & ANR Rates)</h2>
              {vitals.length === 0 ? (
                <EmptyState
                  title="No Android Vitals metrics synced"
                  description="Sync a Play-linked app connected to the Google Play Developer Reporting API to inspect crash and ANR rates."
                />
              ) : (
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Country</th>
                        <th>Crash Rate</th>
                        <th>User-Perceived Crash</th>
                        <th>ANR Rate</th>
                        <th>User-Perceived ANR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {vitals.map((v) => (
                        <tr key={v.id}>
                          <td className="mono text-xs">{v.metricDate}</td>
                          <td className="font-bold">{v.countryCode}</td>
                          <td>{v.crashRatePct !== null ? `${v.crashRatePct}%` : 'Unavailable'}</td>
                          <td>
                            {v.userPerceivedCrashRatePct !== null
                              ? `${v.userPerceivedCrashRatePct}%`
                              : 'Unavailable'}
                          </td>
                          <td>{v.anrRatePct !== null ? `${v.anrRatePct}%` : 'Unavailable'}</td>
                          <td>
                            {v.userPerceivedAnrRatePct !== null
                              ? `${v.userPerceivedAnrRatePct}%`
                              : 'Unavailable'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB: PRE-AAB RELEASE GATES */}
          {tab === 'aab-gates' && (
            <div className="flex flex-col gap-4">
              {canRunAabGate && data.linkedApps.length > 0 && (
                <form onSubmit={(e) => void handleEvaluateAabGate(e)} className="ess-card p-6">
                  <h2 className="m-0 text-lg font-bold">Evaluate Pre-AAB Release Readiness</h2>
                  <p className="mt-1 mb-4 text-xs text-[var(--muted)]">
                    Verify package identity, monotonic version progression, AAB bundle size budget, signed remote configuration, and kill-switch safety before committing production Play Store builds.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <label htmlFor="aab-game" className="mb-1 block text-xs font-bold">
                        Game *
                      </label>
                      <select
                        id="aab-game"
                        name="gameId"
                        required
                        value={gateGameId}
                        onChange={(e) => setGateGameId(e.target.value)}
                        className="ess-field-select"
                      >
                        {data.linkedApps.map((app) => (
                          <option key={app.gameId} value={app.gameId}>
                            {app.game.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="aab-track" className="mb-1 block text-xs font-bold">
                        Track
                      </label>
                      <select
                        id="aab-track"
                        name="track"
                        value={gateTrack}
                        onChange={(e) => setGateTrack(e.target.value as PlayReleaseTrack)}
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
                      <label htmlFor="aab-vercode" className="mb-1 block text-xs font-bold">
                        Version Code *
                      </label>
                      <input
                        id="aab-vercode"
                        name="versionCode"
                        type="number"
                        min={1}
                        required
                        value={gateVersionCode}
                        onChange={(e) => setGateVersionCode(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>
                    <div>
                      <label htmlFor="aab-vername" className="mb-1 block text-xs font-bold">
                        Version Name *
                      </label>
                      <input
                        id="aab-vername"
                        name="versionName"
                        type="text"
                        required
                        value={gateVersionName}
                        onChange={(e) => setGateVersionName(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>
                    <div>
                      <label htmlFor="aab-size-mb" className="mb-1 block text-xs font-bold">
                        AAB Size (MB) *
                      </label>
                      <input
                        id="aab-size-mb"
                        name="aabSizeMb"
                        type="number"
                        step="0.1"
                        min={0.1}
                        max={1900}
                        required
                        value={gateAabMb}
                        onChange={(e) => setGateAabMb(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                    <div className="min-w-[260px] flex-1">
                      <label htmlFor="aab-notes" className="mb-1 block text-xs font-bold">
                        Build Verification Notes
                      </label>
                      <input
                        id="aab-notes"
                        name="notes"
                        type="text"
                        placeholder="Optional QA notes or release artifact reference..."
                        value={gateNotes}
                        onChange={(e) => setGateNotes(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>
                    <button type="submit" disabled={evaluatingGate} className="ess-btn pri">
                      <ShieldCheck className="h-4 w-4" />
                      {evaluatingGate ? 'Evaluating...' : 'Run Pre-AAB Gate'}
                    </button>
                  </div>
                </form>
              )}

              <div className="ess-card overflow-hidden p-6">
                <h2 className="m-0 mb-3 text-lg font-bold">Recent Release Gate Verifications</h2>
                {aabGates.length === 0 ? (
                  <EmptyState
                    title="No Pre-AAB Release Gates recorded yet"
                    description="Evaluate a candidate Android App Bundle build above before committing a production Play Store rollout."
                  />
                ) : (
                  <div className="space-y-3">
                    {aabGates.map((g) => (
                      <div key={g.id} className="rounded-2xl border border-[var(--line)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <b className="text-base">{g.gameName}</b>{' '}
                            <span className="mono text-xs text-[var(--muted)]">
                              v{g.versionName} ({g.versionCode}) · {g.track} · {g.aabSizeMb} MB
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {g.releaseBlocked && (
                              <span className="ess-pill ess-pill-bad">Production Blocked</span>
                            )}
                            <StatusBadge status={g.status} />
                          </div>
                        </div>

                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {g.checks.map((c) => (
                            <div
                              key={c.key}
                              className={`rounded-xl p-2.5 text-xs ${
                                c.passed
                                  ? 'bg-[var(--soft)]'
                                  : c.blocking
                                    ? 'bg-[var(--coral-s)] text-[var(--coral)]'
                                    : 'bg-[var(--sun-s)] text-[#8a5200]'
                              }`}
                            >
                              <b className="block">{c.label}</b>
                              <span className="block opacity-90">{c.detail}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}

      {/* Review Reply Modal */}
      {replyTarget && (
        <>
          <div className="ess-scrim is-open" onClick={() => setReplyTarget(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="play-reply-title"
            className="ess-modal is-open"
          >
            <form onSubmit={(e) => void handleSendReply(e)}>
              <h3 id="play-reply-title" className="m-0 text-xl font-extrabold">
                Reply to {replyTarget.authorName ?? 'Play User'}
              </h3>
              <p className="mt-1 text-xs text-[var(--muted)]">{replyTarget.commentText}</p>
              <div className="mt-4">
                <label htmlFor="play-reply-input" className="mb-1 block text-xs font-bold">
                  Developer Reply (max 350 chars) *
                </label>
                <textarea
                  id="play-reply-input"
                  name="replyText"
                  required
                  minLength={2}
                  maxLength={350}
                  rows={3}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  className="ess-field-input"
                />
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={replying}
                  onClick={() => setReplyTarget(null)}
                  className="ess-btn"
                >
                  Cancel
                </button>
                <button type="submit" disabled={replying} className="ess-btn pri">
                  {replying ? 'Sending…' : 'Send Reply'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}

export default function GooglePlayPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <GooglePlayContent />
    </Suspense>
  );
}
