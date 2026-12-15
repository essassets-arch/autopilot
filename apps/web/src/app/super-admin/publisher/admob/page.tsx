'use client';

import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ALLOWED_AD_TYPES_BY_FORMAT,
  CREATABLE_AD_FORMATS,
  PERMISSIONS,
  type AdMediaType,
  type CreatableAdFormat,
} from '@ess/shared';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Unplug,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/auth/AuthContext';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { ApiError, apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto, PaginatedResponse } from '@/lib/publisher-types';

const ADMOB_TABS = [
  { id: 'account', label: 'Account' },
  { id: 'apps', label: 'Applications' },
  { id: 'create-unit', label: 'Create Ad Unit' },
  { id: 'inventory', label: 'Ad Unit Inventory' },
  { id: 'mediation', label: 'Mediation' },
  { id: 'sync', label: 'Synchronization' },
] as const;

type AdMobTab = (typeof ADMOB_TABS)[number]['id'];

interface AdMobAccountDto {
  id: string;
  connectionId: string;
  publisherId: string;
  resourceName: string;
  currencyCode: string;
  reportingTimeZone: string;
  accountStatus: string | null;
  writeAccessStatus: string;
  lastSyncedAt: string | null;
  _count: { apps: number; adUnits: number; mediationGroups: number };
}

interface GoogleConnectionDto {
  id: string;
  provider: string;
  googleAccountEmail: string;
  grantedScopes: string[];
  hasMonetizationScope: boolean;
  status: string;
  lastVerifiedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  adMobAccounts: AdMobAccountDto[];
}

interface AdMobAppDto {
  id: string;
  adMobAccountId: string;
  gameId: string | null;
  googleAppId: string;
  resourceName: string;
  displayName: string;
  platform: string;
  storeAppId: string | null;
  approvalState: string | null;
  lastSyncedAt: string | null;
  adMobAccount: { id: string; publisherId: string; currencyCode: string; writeAccessStatus: string };
  game: { id: string; gameKey: string; displayName: string; status: string } | null;
  _count: { adUnits: number };
}

interface AdMobAdUnitDto {
  id: string;
  adMobAccountId: string;
  adMobAppId: string;
  googleAdUnitId: string;
  resourceName: string;
  displayName: string;
  adFormat: CreatableAdFormat;
  adTypes: string[];
  rewardItem: string | null;
  rewardAmount: number | null;
  lastSyncedAt: string | null;
  adMobAccount: {
    id: string;
    publisherId: string;
    currencyCode: string;
    connection: { googleAccountEmail: string };
  };
  adMobApp: {
    id: string;
    googleAppId: string;
    displayName: string;
    platform: string;
    game: { id: string; gameKey: string; displayName: string } | null;
  };
  placementMappings: Array<{
    id: string;
    isPrimary: boolean;
    active: boolean;
    placement: { id: string; placementKey: string; displayName: string; gameId: string };
  }>;
  googleCapabilities: {
    canRenameRemotely: boolean;
    canEditRemotely: boolean;
    canDeleteRemotely: boolean;
    reason: string;
  };
}

interface MediationOverviewDto {
  mediationGroups: Array<{
    id: string;
    googleGroupId: string;
    displayName: string;
    platform: string;
    format: string;
    state: string;
    adMobAccount: { publisherId: string };
  }>;
  adSourcesByAccount: Array<{
    publisherId: string;
    sources: Array<{ name: string; adSourceId: string; title: string }>;
    error?: string;
  }>;
  capabilities: Record<string, string>;
}

interface SyncJobDto {
  id: string;
  jobType: string;
  provider: string;
  status: string;
  rowsProcessed: number;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

function AdMobStudioContent() {
  const searchParams = useSearchParams();
  const { hasPermission } = useAuth();

  const canRead = hasPermission(PERMISSIONS.PUBLISHER_ADMOB_READ);
  const canConnect = hasPermission(PERMISSIONS.PUBLISHER_ADMOB_CONNECT);
  const canCreateApps = hasPermission(PERMISSIONS.PUBLISHER_ADMOB_APPS_CREATE);
  const canCreateUnits = hasPermission(PERMISSIONS.PUBLISHER_ADMOB_UNITS_CREATE);
  const canManageGames = hasPermission(PERMISSIONS.PUBLISHER_GAMES_MANAGE);

  const [tab, setTab] = useState<AdMobTab>('account');
  const [oauthConfigured, setOauthConfigured] = useState(true);
  const [connections, setConnections] = useState<GoogleConnectionDto[]>([]);
  const [apps, setApps] = useState<AdMobAppDto[]>([]);
  const [adUnits, setAdUnits] = useState<AdMobAdUnitDto[]>([]);
  const [games, setGames] = useState<GameSummaryDto[]>([]);
  const [mediation, setMediation] = useState<MediationOverviewDto | null>(null);
  const [syncRuns, setSyncRuns] = useState<SyncJobDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    tone: 'ok' | 'warn' | 'bad';
    title: string;
    detail: string;
  } | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<GoogleConnectionDto | null>(null);

  // Create App Drawer State
  const [appDrawerOpen, setAppDrawerOpen] = useState(false);
  const [appAccountId, setAppAccountId] = useState('');
  const [appGameId, setAppGameId] = useState('');
  const [appPlatform, setAppPlatform] = useState<'ANDROID' | 'IOS'>('ANDROID');
  const [appLinkType, setAppLinkType] = useState<'MANUAL' | 'STORE_LINKED'>('MANUAL');
  const [appDisplayName, setAppDisplayName] = useState('');
  const [appStoreId, setAppStoreId] = useState('');
  const [appConfirmed, setAppConfirmed] = useState(false);
  const [creatingApp, setCreatingApp] = useState(false);

  // Create Ad Unit Studio State
  const [unitAccountId, setUnitAccountId] = useState('');
  const [unitAppId, setUnitAppId] = useState('');
  const [unitGameId, setUnitGameId] = useState('');
  const [unitDisplayName, setUnitDisplayName] = useState('');
  const [unitFormat, setUnitFormat] = useState<CreatableAdFormat>('REWARDED');
  const [unitAdTypes, setUnitAdTypes] = useState<AdMediaType[]>(['RICH_MEDIA', 'VIDEO']);
  const [unitRewardItem, setUnitRewardItem] = useState('coins');
  const [unitRewardAmount, setUnitRewardAmount] = useState('25');
  const [unitPlacementKey, setUnitPlacementKey] = useState('');
  const [unitDescription, setUnitDescription] = useState('');
  const [creatingUnit, setCreatingUnit] = useState(false);
  const [createdUnitResult, setCreatedUnitResult] = useState<{
    googleAdUnitId: string;
    resourceName: string;
    placementKey: string;
    configDraftVersion: string;
  } | null>(null);

  // Inventory filter & placement map modal
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryGameFilter, setInventoryGameFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mapUnitTarget, setMapUnitTarget] = useState<AdMobAdUnitDto | null>(null);
  const [mapTargetGameId, setMapTargetGameId] = useState('');
  const [mapTargetPlacementKey, setMapTargetPlacementKey] = useState('');
  const [mappingPlacement, setMappingPlacement] = useState(false);

  useEffect(() => {
    const oauthStatus = searchParams.get('oauth');
    const reason = searchParams.get('reason');
    if (oauthStatus === 'connected') {
      setActionBanner({
        tone: 'ok',
        title: 'Google AdMob Connected',
        detail:
          searchParams.get('sync') === 'synced'
            ? 'OAuth credentials encrypted and AdMob inventory synced.'
            : 'OAuth credentials encrypted. Click Sync Now to refresh inventory.',
      });
    } else if (oauthStatus === 'error') {
      setActionBanner({
        tone: 'bad',
        title: 'Google Authorization Failed',
        detail: reason || 'Unable to complete Google OAuth authorization.',
      });
    }
  }, [searchParams]);

  const allAccounts = useMemo(
    () => connections.flatMap((c) => c.adMobAccounts),
    [connections],
  );

  const loadAll = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [accRes, appRes, unitRes, gamesRes, medRes, syncRes] = await Promise.all([
        apiRequest<{ oauthConfigured: boolean; connections: GoogleConnectionDto[] }>(
          '/api/v1/publisher/admob/accounts',
        ),
        apiRequest<{ items: AdMobAppDto[] }>('/api/v1/publisher/admob/apps'),
        apiRequest<{ items: AdMobAdUnitDto[] }>('/api/v1/publisher/admob/ad-units'),
        apiRequest<PaginatedResponse<GameSummaryDto>>(
          '/api/v1/publisher/games?page=1&pageSize=100',
        ),
        apiRequest<MediationOverviewDto>('/api/v1/publisher/admob/mediation'),
        apiRequest<{ items: SyncJobDto[] }>('/api/v1/publisher/sync/history'),
      ]);

      setOauthConfigured(accRes.oauthConfigured);
      setConnections(accRes.connections);
      setApps(appRes.items);
      setAdUnits(unitRes.items);
      setGames(gamesRes.items);
      setMediation(medRes);
      setSyncRuns(syncRes.items.filter((s) => s.provider === 'ADMOB'));

      const firstAcc = accRes.connections.flatMap((c) => c.adMobAccounts)[0];
      if (firstAcc && !unitAccountId) setUnitAccountId(firstAcc.id);
      if (firstAcc && !appAccountId) setAppAccountId(firstAcc.id);
      if (appRes.items[0] && !unitAppId) setUnitAppId(appRes.items[0].id);
      if (gamesRes.items[0] && !unitGameId) setUnitGameId(gamesRes.items[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AdMob Studio data');
    } finally {
      setLoading(false);
    }
  }, [canRead, unitAccountId, appAccountId, unitAppId, unitGameId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function startGoogleOAuth(scopeTier: 'READ_ONLY' | 'MONETIZATION') {
    setActionBanner(null);
    try {
      const res = await apiRequest<{ authorizationUrl: string }>(
        '/api/v1/publisher/admob/connections/start',
        {
          method: 'POST',
          body: JSON.stringify({ scopeTier }),
        },
      );
      window.location.href = res.authorizationUrl;
    } catch (err) {
      if (err instanceof ApiError) {
        setActionBanner({
          tone: 'warn',
          title: err.code === 'OAUTH_NOT_CONFIGURED' ? 'Google OAuth Not Configured' : 'OAuth Error',
          detail: err.message,
        });
      }
    }
  }

  async function syncConnection(connectionId?: string) {
    setSyncing(true);
    setActionBanner(null);
    try {
      await apiRequest('/api/v1/publisher/admob/sync', {
        method: 'POST',
        body: JSON.stringify(connectionId ? { connectionId } : {}),
      });
      setActionBanner({
        tone: 'ok',
        title: 'AdMob Synchronized',
        detail: 'Discovered accounts, apps, ad units, and authorized mediation groups.',
      });
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'Synchronization Failed',
        detail: err instanceof Error ? err.message : 'Unable to sync AdMob inventory.',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function confirmDisconnect() {
    if (!disconnectTarget) return;
    try {
      await apiRequest(`/api/v1/publisher/admob/connections/${disconnectTarget.id}`, {
        method: 'DELETE',
      });
      setDisconnectTarget(null);
      setActionBanner({
        tone: 'ok',
        title: 'Google Account Disconnected',
        detail: 'Tokens were revoked locally and historical analytics remain preserved.',
      });
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'Disconnect Failed',
        detail: err instanceof Error ? err.message : 'Unable to disconnect Google account.',
      });
    }
  }

  async function handleMapAppToGame(adMobAppId: string, gameId: string) {
    try {
      await apiRequest(`/api/v1/publisher/admob/apps/${adMobAppId}/map-game`, {
        method: 'PATCH',
        body: JSON.stringify({ gameId: gameId || null }),
      });
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'App Mapping Failed',
        detail: err instanceof Error ? err.message : 'Unable to map app to game.',
      });
    }
  }

  async function handleCreateApp(event: FormEvent) {
    event.preventDefault();
    if (creatingApp || !appConfirmed) return;
    setCreatingApp(true);
    setActionBanner(null);
    try {
      const created = await apiRequest<{ googleAppId: string; displayName: string }>(
        '/api/v1/publisher/admob/apps',
        {
          method: 'POST',
          body: JSON.stringify({
            adMobAccountId: appAccountId,
            gameId: appGameId || undefined,
            platform: appPlatform,
            linkType: appLinkType,
            displayName: appLinkType === 'MANUAL' ? appDisplayName.trim() : undefined,
            appStoreId: appLinkType === 'STORE_LINKED' ? appStoreId.trim() : undefined,
            confirmed: true,
          }),
        },
      );
      setAppDrawerOpen(false);
      setAppConfirmed(false);
      setAppDisplayName('');
      setAppStoreId('');
      setActionBanner({
        tone: 'ok',
        title: 'AdMob App Created in Google',
        detail: `${created.displayName} (${created.googleAppId}) stored from Google response.`,
      });
      await loadAll();
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details && typeof err.details === 'object'
          ? err.message
          : err instanceof Error
            ? err.message
            : 'App creation failed.';
      setActionBanner({
        tone: err instanceof ApiError && err.status === 403 ? 'warn' : 'bad',
        title:
          err instanceof ApiError && err.status === 403
            ? 'Creation Unavailable (Limited Access / 403)'
            : 'AdMob App Creation Failed',
        detail,
      });
    } finally {
      setCreatingApp(false);
    }
  }

  function handleFormatSelect(fmt: CreatableAdFormat) {
    setUnitFormat(fmt);
    if (fmt === 'REWARDED_INTERSTITIAL') {
      setUnitAdTypes(['VIDEO']);
    } else if (fmt === 'REWARDED') {
      setUnitAdTypes(['RICH_MEDIA', 'VIDEO']);
    } else {
      setUnitAdTypes(['RICH_MEDIA', 'VIDEO']);
    }
  }

  function toggleAdType(type: AdMediaType) {
    const allowed = ALLOWED_AD_TYPES_BY_FORMAT[unitFormat];
    if (!allowed.includes(type)) return;
    if (unitFormat === 'REWARDED_INTERSTITIAL') return;
    if (unitFormat === 'REWARDED' && type === 'VIDEO') return;

    setUnitAdTypes((prev) => {
      const exists = prev.includes(type);
      if (exists && prev.length === 1) return prev;
      return exists ? prev.filter((item) => item !== type) : [...prev, type];
    });
  }

  async function handleCreateAdUnit(event: FormEvent) {
    event.preventDefault();
    if (creatingUnit) return;
    setCreatingUnit(true);
    setCreatedUnitResult(null);
    setActionBanner(null);
    try {
      const res = await apiRequest<{
        adUnit: { googleAdUnitId: string; resourceName: string };
        placement: { placementKey: string };
        configDraft: { versionNumber: string };
      }>('/api/v1/publisher/admob/ad-units', {
        method: 'POST',
        body: JSON.stringify({
          adMobAccountId: unitAccountId,
          adMobAppId: unitAppId,
          gameId: unitGameId,
          displayName: unitDisplayName.trim(),
          adFormat: unitFormat,
          adTypes: unitAdTypes,
          ...(unitFormat === 'REWARDED'
            ? {
                rewardItem: unitRewardItem.trim(),
                rewardAmount: Number(unitRewardAmount),
              }
            : {}),
          placementKey: unitPlacementKey.trim(),
          description: unitDescription.trim() || undefined,
        }),
      });
      setCreatedUnitResult({
        googleAdUnitId: res.adUnit.googleAdUnitId,
        resourceName: res.adUnit.resourceName,
        placementKey: res.placement.placementKey,
        configDraftVersion: res.configDraft.versionNumber,
      });
      setActionBanner({
        tone: 'ok',
        title: 'Real Google Ad Unit Created',
        detail: `Google returned ${res.adUnit.googleAdUnitId}. Mapped to ${res.placement.placementKey} and saved config draft v${res.configDraft.versionNumber}.`,
      });
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: err instanceof ApiError && err.status === 403 ? 'warn' : 'bad',
        title:
          err instanceof ApiError && err.status === 403
            ? 'Creation Unavailable for Connected Account (403)'
            : 'Ad Unit Creation Failed',
        detail: err instanceof Error ? err.message : 'Unable to create AdMob ad unit.',
      });
    } finally {
      setCreatingUnit(false);
    }
  }

  async function handleMapUnitPlacement(event: FormEvent) {
    event.preventDefault();
    if (!mapUnitTarget || mappingPlacement) return;
    setMappingPlacement(true);
    try {
      await apiRequest(`/api/v1/publisher/admob/ad-units/${mapUnitTarget.id}/map-placement`, {
        method: 'POST',
        body: JSON.stringify({
          gameId: mapTargetGameId,
          placementKey: mapTargetPlacementKey.trim(),
          isPrimary: true,
        }),
      });
      setMapUnitTarget(null);
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'Placement Mapping Failed',
        detail: err instanceof Error ? err.message : 'Unable to map placement.',
      });
    } finally {
      setMappingPlacement(false);
    }
  }

  async function copyText(idKey: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(idKey);
    setTimeout(() => setCopiedId((curr) => (curr === idKey ? null : curr)), 1500);
  }

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_ADMOB_READ} />;
  }

  const activeConnections = connections.filter((c) => c.status === 'CONNECTED');
  const filteredUnits = adUnits.filter((unit) => {
    const matchesGame =
      !inventoryGameFilter || unit.adMobApp.game?.id === inventoryGameFilter;
    const q = inventorySearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      unit.displayName.toLowerCase().includes(q) ||
      unit.googleAdUnitId.toLowerCase().includes(q) ||
      unit.placementMappings.some((m) => m.placement.placementKey.toLowerCase().includes(q));
    return matchesGame && matchesSearch;
  });

  const appsForSelectedAccount = apps.filter(
    (app) => !unitAccountId || app.adMobAccountId === unitAccountId,
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-2 pt-1">
        <div>
          <h1 className="m-0 text-[28px] font-extrabold text-[var(--ink)] sm:text-[34px]">
            AdMob Studio
          </h1>
          <p className="mt-0.5 text-[var(--muted)]">
            Connect Google AdMob, manage applications, create real ad units, map placements, and monitor mediation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            status={activeConnections.length > 0 ? 'CONNECTED' : 'NOT_CONFIGURED'}
            label={
              activeConnections.length > 0
                ? `${activeConnections.length} account connected`
                : 'Not connected'
            }
          />
          {activeConnections.length > 0 && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncConnection()}
              className="ess-btn ess-btn-pri"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Sync now'}
            </button>
          )}
        </div>
      </div>

      {actionBanner && (
        <div
          role="alert"
          className={`ess-card flex items-start gap-3 p-4 text-sm ${
            actionBanner.tone === 'ok'
              ? 'bg-[var(--mint-s)] text-[var(--mint)]'
              : actionBanner.tone === 'warn'
                ? 'bg-[var(--sun-s)] text-[#8a5200]'
                : 'bg-[var(--coral-s)] text-[var(--coral)]'
          }`}
        >
          {actionBanner.tone === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          )}
          <div>
            <b className="block">{actionBanner.title}</b>
            <span>{actionBanner.detail}</span>
          </div>
        </div>
      )}

      <div className="ess-tabs self-start" role="tablist" aria-label="AdMob Studio sections">
        {ADMOB_TABS.map((t) => (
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

      {loading ? (
        <LoadingCards count={3} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadAll()} />
      ) : (
        <>
          {/* 1. ACCOUNT CONNECTION & OVERVIEW */}
          {tab === 'account' && (
            <div className="flex flex-col gap-4">
              <div className="ess-card p-6">
                <h2 className="m-0 text-xl font-bold">Google AdMob OAuth Connection</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Connect Google server-side using OAuth 2.0 (AdMob API does not support service accounts). Tokens are stored securely encrypted on the server and never exposed to browsers or game clients.
                </p>

                {!oauthConfigured && (
                  <div className="mt-4 rounded-2xl bg-[var(--sun-s)] p-4 text-sm font-medium text-[#8a5200]">
                    Google OAuth sign-in is not configured for this workspace yet. Ask a workspace administrator to connect Google API credentials before linking AdMob accounts.
                  </div>
                )}

                {canConnect && (
                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => void startGoogleOAuth('READ_ONLY')}
                      className="ess-btn"
                    >
                      <Link2 className="h-4 w-4 shrink-0" />
                      Connect Read-Only (admob.readonly)
                    </button>
                    <button
                      type="button"
                      onClick={() => void startGoogleOAuth('MONETIZATION')}
                      className="ess-btn ess-btn-pri"
                    >
                      <Link2 className="h-4 w-4 shrink-0" />
                      Connect Full Monetization (Read + Create)
                    </button>
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h3 className="m-0 text-lg font-bold">Connected Google Accounts & Publishers</h3>
                {connections.length === 0 ? (
                  <div className="mt-4">
                    <EmptyState
                      icon={<Unplug className="h-6 w-6" />}
                      title="No Google AdMob account connected"
                      description="Use the OAuth connection options above to discover your AdMob publisher IDs, apps, and real ad units."
                    />
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    {connections.map((conn) => (
                      <div
                        key={conn.id}
                        className="rounded-2xl border border-[var(--line)] bg-[var(--soft)] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2.5">
                              <b className="text-base">{conn.googleAccountEmail}</b>
                              <StatusBadge status={conn.status} />
                            </div>
                            <p className="mt-1 text-xs text-[var(--muted)]">
                              Scopes:{' '}
                              {conn.hasMonetizationScope
                                ? 'admob.readonly + admob.monetization'
                                : 'admob.readonly (read-only)'}{' '}
                              · Verified: {formatRelativeDate(conn.lastVerifiedAt)}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {conn.status === 'CONNECTED' && (
                              <button
                                type="button"
                                disabled={syncing}
                                onClick={() => void syncConnection(conn.id)}
                                className="ess-btn"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Verify & Sync
                              </button>
                            )}
                            {canConnect && conn.status !== 'REVOKED' && (
                              <button
                                type="button"
                                onClick={() => setDisconnectTarget(conn)}
                                className="ess-btn ess-btn-danger"
                              >
                                Disconnect
                              </button>
                            )}
                          </div>
                        </div>

                        {conn.adMobAccounts.length > 0 && (
                          <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            {conn.adMobAccounts.map((acc) => (
                              <div
                                key={acc.id}
                                className="rounded-xl bg-[var(--surface)] p-3.5 text-sm"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="mono font-bold">{acc.publisherId}</span>
                                  <StatusBadge
                                    status={
                                      acc.writeAccessStatus === 'LIMITED_403'
                                        ? 'LIMITED_ACCESS'
                                        : acc.writeAccessStatus === 'AUTHORIZED'
                                          ? 'HEALTHY'
                                          : 'PENDING'
                                    }
                                    label={
                                      acc.writeAccessStatus === 'LIMITED_403'
                                        ? 'Limited Access (403)'
                                        : acc.writeAccessStatus === 'AUTHORIZED'
                                          ? 'Write Authorized'
                                          : 'Write Unverified'
                                    }
                                  />
                                </div>
                                <p className="mt-1 text-xs text-[var(--muted)]">
                                  {acc.currencyCode} · {acc.reportingTimeZone} ·{' '}
                                  {acc._count.apps} app(s) · {acc._count.adUnits} unit(s)
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. ADMOB APPLICATIONS */}
          {tab === 'apps' && (
            <div className="ess-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
                <div>
                  <h2 className="m-0 text-xl font-bold">AdMob Applications</h2>
                  <p className="mt-0.5 text-sm text-[var(--muted)]">
                    Real applications returned by Google AdMob mapped to Core ESS games.
                  </p>
                </div>
                {canCreateApps && allAccounts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAppDrawerOpen(true)}
                    className="ess-btn ess-btn-pri"
                  >
                    <Plus className="h-4 w-4" />
                    Create AdMob app
                  </button>
                )}
              </div>

              {apps.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="No AdMob applications synced"
                    description="Connect a Google AdMob account and run Sync to retrieve real applications."
                  />
                </div>
              ) : (
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Application</th>
                        <th>Google App ID</th>
                        <th>Platform</th>
                        <th>Approval</th>
                        <th>Mapped ESS Game</th>
                        <th>Ad Units</th>
                      </tr>
                    </thead>
                    <tbody>
                      {apps.map((app) => (
                        <tr key={app.id}>
                          <td>
                            <b>{app.displayName}</b>
                            <span className="mono block text-[var(--muted)]">
                              {app.storeAppId ?? app.adMobAccount.publisherId}
                            </span>
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <span className="mono">{app.googleAppId}</span>
                              <button
                                type="button"
                                onClick={() => void copyText(app.id, app.googleAppId)}
                                aria-label="Copy Google App ID"
                                className="rounded-lg bg-[var(--soft)] p-1.5"
                              >
                                {copiedId === app.id ? (
                                  <Check className="h-3.5 w-3.5 text-[var(--mint)]" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                          <td>{app.platform}</td>
                          <td>
                            <StatusBadge status={app.approvalState ?? 'PENDING'} />
                          </td>
                          <td>
                            {canManageGames ? (
                              <select
                                aria-label={`Map ${app.displayName} to ESS game`}
                                value={app.gameId ?? ''}
                                onChange={(e) => void handleMapAppToGame(app.id, e.target.value)}
                                className="ess-field-select py-1.5 text-xs"
                              >
                                <option value="">Unmapped</option>
                                {games.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.displayName} ({g.gameKey})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              app.game?.displayName ?? 'Unmapped'
                            )}
                          </td>
                          <td className="mono">{app._count.adUnits}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 3. CREATE AD UNIT STUDIO */}
          {tab === 'create-unit' && (
            <div className="ess-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="m-0 text-xl font-bold">Ad Unit Studio — Create Real Google Ad Unit</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    Submits directly to Google AdMob <code className="mono">accounts.adUnits.create</code>, stores the real returned <code className="mono">adUnitId</code>, maps the ESS placement, and generates a remote config draft.
                  </p>
                </div>
              </div>

              {!canCreateUnits ? (
                <div className="mt-4">
                  <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_ADMOB_UNITS_CREATE} />
                </div>
              ) : allAccounts.length === 0 || apps.length === 0 || games.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    title="Prerequisites required before creating an ad unit"
                    description="Ensure at least one Google AdMob account + app is synced and at least one ESS game is registered in Games."
                  />
                </div>
              ) : (
                <form onSubmit={handleCreateAdUnit} className="mt-6 grid gap-5 lg:grid-cols-2">
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="unit-account" className="mb-1.5 block text-sm font-bold">
                        1. Google AdMob Account
                      </label>
                      <select
                        id="unit-account"
                        value={unitAccountId}
                        onChange={(e) => setUnitAccountId(e.target.value)}
                        className="ess-field-select"
                        required
                      >
                        {allAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.publisherId} ({acc.currencyCode})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="unit-app" className="mb-1.5 block text-sm font-bold">
                        2. AdMob Application
                      </label>
                      <select
                        id="unit-app"
                        value={unitAppId}
                        onChange={(e) => setUnitAppId(e.target.value)}
                        className="ess-field-select"
                        required
                      >
                        {appsForSelectedAccount.map((app) => (
                          <option key={app.id} value={app.id}>
                            {app.displayName} ({app.platform} · {app.googleAppId})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="unit-game" className="mb-1.5 block text-sm font-bold">
                        3. ESS Game
                      </label>
                      <select
                        id="unit-game"
                        value={unitGameId}
                        onChange={(e) => setUnitGameId(e.target.value)}
                        className="ess-field-select"
                        required
                      >
                        {games.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.displayName} ({g.gameKey})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="unit-display-name" className="mb-1.5 block text-sm font-bold">
                        4. Ad Unit Display Name
                      </label>
                      <input
                        id="unit-display-name"
                        required
                        value={unitDisplayName}
                        onChange={(e) => setUnitDisplayName(e.target.value)}
                        placeholder="Ludo Double Coins Rewarded"
                        className="ess-field-input"
                      />
                    </div>

                    <div>
                      <label htmlFor="unit-placement-key" className="mb-1.5 block text-sm font-bold">
                        5. ESS Placement Key
                      </label>
                      <input
                        id="unit-placement-key"
                        required
                        value={unitPlacementKey}
                        onChange={(e) => setUnitPlacementKey(e.target.value)}
                        placeholder="reward_double_coins"
                        className="ess-field-input mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <span className="mb-1.5 block text-sm font-bold">
                        6. Supported Google Ad Format
                      </span>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {CREATABLE_AD_FORMATS.map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => handleFormatSelect(fmt)}
                            className={`rounded-2xl border-2 px-3 py-2.5 text-left text-xs font-bold transition ${
                              unitFormat === fmt
                                ? 'border-[var(--blue)] bg-[var(--blue-s)] text-[var(--blue)]'
                                : 'border-transparent bg-[var(--soft)] text-[var(--ink)]'
                            }`}
                          >
                            {fmt.replaceAll('_', ' ')}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1.5 block text-sm font-bold">7. Ad Media Types</span>
                      <div className="flex flex-wrap gap-2">
                        {ALLOWED_AD_TYPES_BY_FORMAT[unitFormat].map((mediaType) => {
                          const selected = unitAdTypes.includes(mediaType);
                          return (
                            <button
                              key={mediaType}
                              type="button"
                              onClick={() => toggleAdType(mediaType)}
                              className={`ess-btn ${selected ? 'ess-btn-pri' : ''}`}
                            >
                              {mediaType}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {unitFormat === 'REWARDED' && (
                      <div className="grid gap-3 rounded-2xl bg-[var(--soft)] p-4 sm:grid-cols-2">
                        <div>
                          <label htmlFor="unit-reward-item" className="mb-1 block text-xs font-bold">
                            Reward Item Name *
                          </label>
                          <input
                            id="unit-reward-item"
                            required
                            value={unitRewardItem}
                            onChange={(e) => setUnitRewardItem(e.target.value)}
                            placeholder="coins"
                            className="ess-field-input bg-[var(--surface)]"
                          />
                        </div>
                        <div>
                          <label htmlFor="unit-reward-amount" className="mb-1 block text-xs font-bold">
                            Reward Amount *
                          </label>
                          <input
                            id="unit-reward-amount"
                            type="number"
                            min={1}
                            required
                            value={unitRewardAmount}
                            onChange={(e) => setUnitRewardAmount(e.target.value)}
                            className="ess-field-input bg-[var(--surface)]"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label htmlFor="unit-description" className="mb-1.5 block text-sm font-bold">
                        Internal Description <span className="font-normal text-[var(--muted)]">(optional)</span>
                      </label>
                      <input
                        id="unit-description"
                        value={unitDescription}
                        onChange={(e) => setUnitDescription(e.target.value)}
                        placeholder="End-of-match double coins prompt"
                        className="ess-field-input"
                      />
                    </div>

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={creatingUnit}
                        className="ess-btn ess-btn-pri w-full py-3"
                      >
                        {creatingUnit ? 'Creating in Google AdMob...' : 'Create Ad Unit in Google'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {createdUnitResult && (
                <div className="mt-6 rounded-2xl bg-[var(--mint-s)] p-5 text-sm text-[var(--mint)]">
                  <b className="block text-base">Created Real AdMob Ad Unit</b>
                  <p className="mt-1">
                    Ad Unit ID: <code className="mono font-bold">{createdUnitResult.googleAdUnitId}</code> ·
                    Placement: <code className="mono">{createdUnitResult.placementKey}</code> ·
                    Config Draft: <code className="mono">v{createdUnitResult.configDraftVersion}</code>
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 4. AD UNIT INVENTORY */}
          {tab === 'inventory' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2.5">
                <input
                  id="admob-inventory-search"
                  name="inventorySearch"
                  type="search"
                  value={inventorySearch}
                  onChange={(e) => setInventorySearch(e.target.value)}
                  placeholder="Search ad unit name, Google adUnitId, or placement..."
                  aria-label="Search ad unit inventory"
                  className="ess-input min-w-[240px] flex-1"
                />
                <select
                  id="admob-inventory-game-filter"
                  name="inventoryGameId"
                  aria-label="Filter inventory by game"
                  value={inventoryGameFilter}
                  onChange={(e) => setInventoryGameFilter(e.target.value)}
                  className="ess-select"
                >
                  <option value="">All games</option>
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ess-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 px-6 pt-5 pb-2">
                  <h2 className="m-0 text-xl font-bold">Ad Unit Inventory</h2>
                  <span className="text-xs text-[var(--muted)]">
                    Google API supports list/create only; edit placements locally via Map Placement.
                  </span>
                </div>

                {filteredUnits.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No AdMob ad units in inventory"
                      description="Sync an AdMob connection or create a new ad unit in Create Ad Unit."
                    />
                  </div>
                ) : (
                  <div className="ess-scroll">
                    <table className="ess-table">
                      <thead>
                        <tr>
                          <th>Ad Unit / App</th>
                          <th>Google Ad Unit ID</th>
                          <th>Format</th>
                          <th>ESS Game & Placement</th>
                          <th>Revenue / Impr.</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredUnits.map((unit) => (
                          <tr key={unit.id}>
                            <td>
                              <b>{unit.displayName}</b>
                              <span className="block text-xs text-[var(--muted)]">
                                {unit.adMobApp.displayName} ({unit.adMobApp.platform})
                              </span>
                            </td>
                            <td>
                              <div className="flex items-center gap-2">
                                <span className="mono">{unit.googleAdUnitId}</span>
                                <button
                                  type="button"
                                  onClick={() => void copyText(unit.id, unit.googleAdUnitId)}
                                  aria-label="Copy Google Ad Unit ID"
                                  className="rounded-lg bg-[var(--soft)] p-1.5"
                                >
                                  {copiedId === unit.id ? (
                                    <Check className="h-3.5 w-3.5 text-[var(--mint)]" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>
                            <td>
                              <span className="ess-pill ess-pill-blue">{unit.adFormat}</span>
                            </td>
                            <td>
                              <span className="block text-sm font-medium">
                                {unit.adMobApp.game?.displayName ?? 'Unmapped game'}
                              </span>
                              <span className="mono text-xs text-[var(--muted)]">
                                {unit.placementMappings.length > 0
                                  ? unit.placementMappings
                                      .map((m) => m.placement.placementKey)
                                      .join(', ')
                                  : 'No placement mapped'}
                              </span>
                            </td>
                            <td className="text-xs text-[var(--muted)]">See Analytics</td>
                            <td className="text-right">
                              {canManageGames && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMapUnitTarget(unit);
                                    setMapTargetGameId(
                                      unit.adMobApp.game?.id ?? games[0]?.id ?? '',
                                    );
                                    setMapTargetPlacementKey(
                                      unit.placementMappings[0]?.placement.placementKey ?? '',
                                    );
                                  }}
                                  className="ess-btn"
                                >
                                  Map placement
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

          {/* 5. MEDIATION */}
          {tab === 'mediation' && (
            <div className="flex flex-col gap-4">
              <div className="ess-card p-6">
                <h2 className="m-0 text-xl font-bold">Mediation Studio</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Mediation group creation and ad unit mappings require <code className="mono">admob.monetization</code> limited-access authorization. Capability availability is tracked per account.
                </p>

                {mediation && (
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                    {[
                      {
                        label: 'List Mediation Groups',
                        status: 'PENDING',
                        badge: 'Requires Monetization Scope',
                      },
                      {
                        label: 'Create / Patch Mediation Groups',
                        status: 'LIMITED_ACCESS',
                        badge: 'Limited Access (403 Handled)',
                      },
                      {
                        label: 'List Ad Sources',
                        status: 'HEALTHY',
                        badge: 'Supported',
                      },
                      {
                        label: 'Create Ad Unit Mappings',
                        status: 'LIMITED_ACCESS',
                        badge: 'Limited Access (403 Handled)',
                      },
                    ].map((cap) => (
                      <div
                        key={cap.label}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--soft)] px-4 py-2.5 text-sm"
                      >
                        <span className="font-medium text-[var(--ink)]">{cap.label}</span>
                        <StatusBadge status={cap.status} label={cap.badge} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="ess-card p-6">
                <h3 className="m-0 text-lg font-bold">Mediation Groups</h3>
                {!mediation || mediation.mediationGroups.length === 0 ? (
                  <div className="mt-4">
                    <EmptyState
                      title="No mediation groups synced"
                      description="Connect an AdMob account with monetization permissions to view mediation groups."
                    />
                  </div>
                ) : (
                  <div className="ess-scroll mt-3">
                    <table className="ess-table">
                      <thead>
                        <tr>
                          <th>Group</th>
                          <th>Publisher</th>
                          <th>Platform / Format</th>
                          <th>State</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mediation.mediationGroups.map((g) => (
                          <tr key={g.id}>
                            <td>
                              <b>{g.displayName}</b>
                              <span className="mono block text-[var(--muted)]">
                                {g.googleGroupId}
                              </span>
                            </td>
                            <td className="mono">{g.adMobAccount.publisherId}</td>
                            <td>
                              {g.platform} · {g.format}
                            </td>
                            <td>
                              <StatusBadge status={g.state === 'ENABLED' ? 'ACTIVE' : 'PAUSED'} label={g.state} />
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

          {/* 6. SYNCHRONIZATION */}
          {tab === 'sync' && (
            <div className="ess-card p-6">
              <h2 className="m-0 text-xl font-bold">AdMob Synchronization History</h2>
              {syncRuns.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    title="No AdMob sync runs yet"
                    description="Sync runs appear automatically after connecting Google AdMob or clicking Sync now."
                  />
                </div>
              ) : (
                <div className="ess-scroll mt-3">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Status</th>
                        <th>Rows</th>
                        <th>Error</th>
                        <th>Started</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syncRuns.map((run) => (
                        <tr key={run.id}>
                          <td className="mono">{run.jobType}</td>
                          <td>
                            <StatusBadge status={run.status} />
                          </td>
                          <td className="mono">{run.rowsProcessed}</td>
                          <td className="text-xs text-[var(--coral)]">
                            {run.errorMessage ?? '—'}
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
          )}
        </>
      )}

      {/* Create App Drawer */}
      {appDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#0e1730]/50"
            onClick={() => setAppDrawerOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Create AdMob Application"
            className="relative z-10 m-3 flex w-[min(440px,calc(100%-24px))] flex-col rounded-[26px] bg-[var(--surface)] shadow-2xl"
          >
            <header className="flex items-center justify-between px-6 pt-5 pb-2">
              <h3 className="m-0 text-xl font-bold">Create AdMob Application</h3>
              <button
                type="button"
                onClick={() => setAppDrawerOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <form onSubmit={handleCreateApp} className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-6 py-3">
              <div>
                <label className="mb-1 block text-sm font-bold">AdMob Account *</label>
                <select
                  value={appAccountId}
                  onChange={(e) => setAppAccountId(e.target.value)}
                  className="ess-field-select"
                  required
                >
                  {allAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.publisherId}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-sm font-bold">Platform *</label>
                  <select
                    value={appPlatform}
                    onChange={(e) => setAppPlatform(e.target.value as 'ANDROID' | 'IOS')}
                    className="ess-field-select"
                  >
                    <option value="ANDROID">ANDROID</option>
                    <option value="IOS">IOS</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold">Store Status</label>
                  <select
                    value={appLinkType}
                    onChange={(e) =>
                      setAppLinkType(e.target.value as 'MANUAL' | 'STORE_LINKED')
                    }
                    className="ess-field-select"
                  >
                    <option value="MANUAL">Unpublished / Manual</option>
                    <option value="STORE_LINKED">Store Linked</option>
                  </select>
                </div>
              </div>

              {appLinkType === 'MANUAL' ? (
                <div>
                  <label className="mb-1 block text-sm font-bold">App Display Name *</label>
                  <input
                    required
                    maxLength={80}
                    value={appDisplayName}
                    onChange={(e) => setAppDisplayName(e.target.value)}
                    placeholder="Ludo Vibe"
                    className="ess-field-input"
                  />
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-sm font-bold">Package / Store App ID *</label>
                  <input
                    required
                    value={appStoreId}
                    onChange={(e) => setAppStoreId(e.target.value)}
                    placeholder="com.ess.ludovibe"
                    className="ess-field-input mono"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-sm font-bold">Map to ESS Game (optional)</label>
                <select
                  value={appGameId}
                  onChange={(e) => setAppGameId(e.target.value)}
                  className="ess-field-select"
                >
                  <option value="">Map later</option>
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.displayName} ({g.gameKey})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2 rounded-2xl bg-[var(--soft)] p-3 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={appConfirmed}
                  onChange={(e) => setAppConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm creating this real application in Google AdMob (limited-access accounts will return 403 without creating fake apps).
                </span>
              </label>

              <div className="mt-auto flex justify-end gap-2 pt-3 pb-2">
                <button type="button" onClick={() => setAppDrawerOpen(false)} className="ess-btn">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!appConfirmed || creatingApp}
                  className="ess-btn ess-btn-pri"
                >
                  {creatingApp ? 'Creating...' : 'Create App in Google'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Map Placement Modal */}
      {mapUnitTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0e1730]/50 p-4">
          <div
            role="dialog"
            aria-label="Map ESS Placement"
            className="w-[min(460px,100%)] rounded-[28px] bg-[var(--surface)] p-7 shadow-2xl"
          >
            <h3 className="m-0 text-xl font-extrabold">Map ESS Placement</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Assign local ESS game placement for{' '}
              <code className="mono">{mapUnitTarget.googleAdUnitId}</code>.
            </p>
            <form onSubmit={handleMapUnitPlacement} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-sm font-bold">ESS Game</label>
                <select
                  value={mapTargetGameId}
                  onChange={(e) => setMapTargetGameId(e.target.value)}
                  className="ess-field-select"
                  required
                >
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.displayName} ({g.gameKey})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-bold">ESS Placement Key</label>
                <input
                  required
                  value={mapTargetPlacementKey}
                  onChange={(e) => setMapTargetPlacementKey(e.target.value)}
                  placeholder="reward_double_coins"
                  className="ess-field-input mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMapUnitTarget(null)}
                  className="ess-btn"
                >
                  Cancel
                </button>
                <button type="submit" disabled={mappingPlacement} className="ess-btn ess-btn-pri">
                  {mappingPlacement ? 'Saving...' : 'Save Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Disconnect Confirmation Modal */}
      {disconnectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0e1730]/50 p-4">
          <div className="w-[min(460px,100%)] rounded-[28px] bg-[var(--surface)] p-7 shadow-2xl">
            <div className="flex items-center gap-2.5 text-[var(--coral)]">
              <ShieldAlert className="h-5 w-5" />
              <h3 className="m-0 text-xl font-extrabold text-[var(--ink)]">
                Disconnect Google AdMob?
              </h3>
            </div>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Revoke OAuth access for <strong>{disconnectTarget.googleAccountEmail}</strong>? Existing revenue history and game analytics remain preserved.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDisconnectTarget(null)}
                className="ess-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDisconnect()}
                className="ess-btn ess-btn-danger"
              >
                Disconnect Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdMobStudioPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <AdMobStudioContent />
    </Suspense>
  );
}
