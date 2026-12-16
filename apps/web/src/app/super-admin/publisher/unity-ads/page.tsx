'use client';

import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  PERMISSIONS,
  UNITY_ADS_CREATABLE_FORMATS,
  UNITY_ADS_PLATFORMS,
  UNITY_ADS_STORES,
  type UnityAdsCreatableFormat,
  type UnityAdsPlatform,
  type UnityAdsStore,
} from '@ess/shared';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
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
import { formatInteger, formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto, PaginatedResponse } from '@/lib/publisher-types';

const UNITY_TABS = [
  { id: 'account', label: 'Organization & Credentials' },
  { id: 'apps', label: 'Apps & Game IDs' },
  { id: 'placements', label: 'Placements Studio' },
  { id: 'stats', label: 'Revenue & Stats' },
  { id: 'sync', label: 'Test Devices & Sync' },
] as const;

type UnityTab = (typeof UNITY_TABS)[number]['id'];

interface UnityConnectionDto {
  id: string;
  organizationId: string;
  organizationName: string | null;
  keyIdMasked: string | null;
  hasManageCredentials: boolean;
  hasStatsApiKey: boolean;
  status: string;
  lastVerifiedAt: string | null;
  lastSyncedAt: string | null;
  lastStatsSyncedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  appsCount: number;
  createdAt: string;
  updatedAt: string;
}

interface UnityAppDto {
  id: string;
  connectionId: string;
  gameId: string | null;
  unityAppId: string;
  unityProjectId: string | null;
  unityGameId: string | null;
  displayName: string;
  platform: string;
  store: string | null;
  storeId: string | null;
  testMode: 'forceAll' | 'forceOff' | null;
  kidsSettings: boolean;
  coppa: boolean | null;
  mixedAudience: boolean | null;
  lastSyncedAt: string | null;
  placementsCount: number;
  connection: {
    id: string;
    organizationId: string;
    organizationName: string | null;
    status: string;
  };
  game: {
    id: string;
    gameKey: string;
    displayName: string;
    status: string;
    packageName: string | null;
    bundleId: string | null;
  } | null;
}

interface UnityPlacementDto {
  id: string;
  unityAdsAppId: string;
  unityPlacementUuid: string;
  placementKey: string;
  displayName: string;
  adFormat: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  bannerRefreshRateSec: number | null;
  archivedAt: string | null;
  lastSyncedAt: string | null;
  app: {
    id: string;
    unityAppId: string;
    unityGameId: string | null;
    displayName: string;
    platform: string;
    storeId: string | null;
    gameId: string | null;
    game: { id: string; gameKey: string; displayName: string } | null;
  };
  integrationAssessment?: {
    linkedToEssGame: boolean;
    essPlacementMatched: boolean;
    essConfigPublished: boolean;
    hasStatsRows: boolean;
    isZeroDelivery: boolean;
    requests30d: string;
    starts30d: string;
    views30d: string;
    revenueUsd30d: string | null;
  };
}

interface UnitySyncRunDto {
  id: string;
  jobType: string;
  status: string;
  rowsProcessed: number;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs?: number | null;
  startedAt: string;
  finishedAt: string | null;
  connection: { organizationId: string; organizationName: string | null } | null;
}

interface UnityOverviewResponse {
  connections: UnityConnectionDto[];
  apps: UnityAppDto[];
  placements: UnityPlacementDto[];
  portfolioAssessment?: {
    totalActiveGames: number;
    linkedGamesCount: number;
    unlinkedGamesCount: number;
    totalPlacements: number;
    activePlacementsCount: number;
    archivedPlacementsCount: number;
    placementsWithStatsCount: number;
    zeroDeliveryPlacementsCount: number;
    unlinkedPlacementsCount: number;
  };
  syncRuns: UnitySyncRunDto[];
}

interface UnityStatsReport {
  period: { startDate: string; endDate: string };
  totals: {
    revenueUsd: string;
    revenueMicros: string;
    adRequests: string;
    availableCount: string;
    starts: string;
    views: string;
    eCpmUsd: string | null;
    fillRatePct: string | null;
  };
  byDate: Array<{
    date: string;
    revenueUsd: string;
    adRequests: string;
    starts: string;
    views: string;
    eCpmUsd: string | null;
  }>;
  byGame: Array<{
    key: string;
    label: string;
    gameId: string | null;
    unityGameId: string;
    revenueUsd: string;
    adRequests: string;
    starts: string;
    views: string;
    eCpmUsd: string | null;
  }>;
  byPlacement: Array<{
    placementKey: string;
    platform: string;
    revenueUsd: string;
    adRequests: string;
    starts: string;
    views: string;
    eCpmUsd: string | null;
  }>;
  byCountry: Array<{
    countryCode: string;
    revenueUsd: string;
    adRequests: string;
    starts: string;
    views: string;
    eCpmUsd: string | null;
  }>;
}

interface UnityTestDeviceDto {
  id: string;
  platform: string | null;
  name: string;
  advertisingId: string;
}

function UnityAdsStudioContent() {
  const searchParams = useSearchParams();
  const { hasPermission } = useAuth();

  const canRead = hasPermission(PERMISSIONS.PUBLISHER_UNITY_ADS_READ);
  const canConnect = hasPermission(PERMISSIONS.PUBLISHER_UNITY_ADS_CONNECT);
  const canManage = hasPermission(PERMISSIONS.PUBLISHER_UNITY_ADS_MANAGE);

  const initialTab = (searchParams.get('tab') as UnityTab | null) ?? 'account';
  const [tab, setTab] = useState<UnityTab>(
    UNITY_TABS.some((t) => t.id === initialTab) ? initialTab : 'account',
  );

  const [overview, setOverview] = useState<UnityOverviewResponse | null>(null);
  const [games, setGames] = useState<GameSummaryDto[]>([]);
  const [stats, setStats] = useState<UnityStatsReport | null>(null);
  const [testDevices, setTestDevices] = useState<UnityTestDeviceDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'ok' | 'warn' | 'bad';
    title: string;
    detail: string;
  } | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);

  // Connect / Update Credentials Drawer
  const [connectOpen, setConnectOpen] = useState(false);
  const [orgIdInput, setOrgIdInput] = useState('');
  const [orgNameInput, setOrgNameInput] = useState('');
  const [keyIdInput, setKeyIdInput] = useState('');
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [statsApiKeyInput, setStatsApiKeyInput] = useState('');
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [showStatsKey, setShowStatsKey] = useState(false);
  const [savingConnection, setSavingConnection] = useState(false);

  // Create Unity App Drawer
  const [createAppOpen, setCreateAppOpen] = useState(false);
  const [appNameInput, setAppNameInput] = useState('');
  const [appPlatformInput, setAppPlatformInput] = useState<UnityAdsPlatform>('Android');
  const [appStoreInput, setAppStoreInput] = useState<UnityAdsStore | ''>('GooglePlay');
  const [appStoreIdInput, setAppStoreIdInput] = useState('');
  const [appGameIdInput, setAppGameIdInput] = useState('');
  const [appCoppaInput, setAppCoppaInput] = useState(false);
  const [appDryRun, setAppDryRun] = useState(false);
  const [creatingApp, setCreatingApp] = useState(false);

  // Filters on Apps & Placements
  const [appSearch, setAppSearch] = useState('');
  const [appPlatformFilter, setAppPlatformFilter] = useState('ALL');
  const [placementSearch, setPlacementSearch] = useState('');
  const [placementFormatFilter, setPlacementFormatFilter] = useState('ALL');
  const [placementStatusFilter, setPlacementStatusFilter] = useState('ALL');
  const [placementHealthFilter, setPlacementHealthFilter] = useState<
    'ALL' | 'ZERO_DELIVERY' | 'HAS_STATS' | 'UNLINKED_GAME' | 'CONFIG_DRAFT'
  >('ALL');

  // Create Placement Form
  const [targetAppId, setTargetAppId] = useState('');
  const [placementName, setPlacementName] = useState('');
  const [placementFormat, setPlacementFormat] = useState<UnityAdsCreatableFormat>('rewarded');
  const [bannerRefreshRate, setBannerRefreshRate] = useState('60');
  const [creatingPlacement, setCreatingPlacement] = useState(false);

  // Stats filters
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const thirtyDaysAgoStr = useMemo(
    () => new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10),
    [],
  );
  const [statsStartDate, setStatsStartDate] = useState(thirtyDaysAgoStr);
  const [statsEndDate, setStatsEndDate] = useState(todayStr);
  const [statsGameId, setStatsGameId] = useState('');

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const statsParams = new URLSearchParams({
        startDate: statsStartDate,
        endDate: statsEndDate,
      });
      if (statsGameId) statsParams.set('gameId', statsGameId);

      const [overviewRes, gamesRes, statsRes, devicesRes] = await Promise.all([
        apiRequest<UnityOverviewResponse>('/api/v1/publisher/unity-ads/overview'),
        apiRequest<PaginatedResponse<GameSummaryDto>>('/api/v1/publisher/games?page=1&pageSize=100'),
        apiRequest<UnityStatsReport>(`/api/v1/publisher/unity-ads/stats?${statsParams.toString()}`),
        apiRequest<{ connected: boolean; devices: UnityTestDeviceDto[] }>(
          '/api/v1/publisher/unity-ads/test-devices',
        ).catch(() => ({ connected: false, devices: [] })),
      ]);

      setOverview(overviewRes);
      setGames(gamesRes.items);
      setStats(statsRes);
      setTestDevices(devicesRes.devices ?? []);

      if (!targetAppId && overviewRes.apps.length > 0) {
        setTargetAppId(overviewRes.apps[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Unity Ads data');
    } finally {
      setLoading(false);
    }
  }, [canRead, statsStartDate, statsEndDate, statsGameId, targetAppId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setConnectOpen(false);
        setCreateAppOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  async function handleCopy(val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedValue(val);
      setTimeout(() => setCopiedValue(null), 1600);
    } catch {
      // Ignore clipboard denials
    }
  }

  function openConnectDrawer(existing?: UnityConnectionDto) {
    setOrgIdInput(existing?.organizationId ?? '');
    setOrgNameInput(existing?.organizationName ?? '');
    setKeyIdInput('');
    setSecretKeyInput('');
    setStatsApiKeyInput('');
    setShowSecretKey(false);
    setShowStatsKey(false);
    setConnectOpen(true);
  }

  async function handleConnectSubmit(e: FormEvent) {
    e.preventDefault();
    setSavingConnection(true);
    setBanner(null);
    try {
      const payload: Record<string, string> = {
        organizationId: orgIdInput.trim(),
      };
      if (orgNameInput.trim()) payload.organizationName = orgNameInput.trim();
      if (keyIdInput.trim()) payload.keyId = keyIdInput.trim();
      if (secretKeyInput.trim()) payload.secretKey = secretKeyInput.trim();
      if (statsApiKeyInput.trim()) payload.statsApiKey = statsApiKeyInput.trim();

      const res = await apiRequest<{
        connection: UnityConnectionDto;
        sync: { appsSynced: number; placementsSynced: number; statsRowsSynced: number };
      }>('/api/v1/publisher/unity-ads/connections', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setConnectOpen(false);
      setSecretKeyInput('');
      setStatsApiKeyInput('');
      setBanner({
        tone: 'ok',
        title: `Unity Organization ${res.connection.organizationId} connected`,
        detail: `Verified and synced ${res.sync.appsSynced} apps, ${res.sync.placementsSynced} placements, and ${res.sync.statsRowsSynced} daily stat rows.`,
      });
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to verify Unity Cloud credentials';
      setBanner({
        tone: 'bad',
        title: 'Unity Ads connection failed',
        detail: msg,
      });
    } finally {
      setSavingConnection(false);
    }
  }

  async function handleSync(connectionId?: string) {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await apiRequest<{
        results: Array<{
          organizationId: string;
          status: string;
          appsSynced?: number;
          placementsSynced?: number;
          statsRowsSynced?: number;
          message?: string;
        }>;
      }>('/api/v1/publisher/unity-ads/sync', {
        method: 'POST',
        body: JSON.stringify({
          ...(connectionId ? { connectionId } : {}),
          includeStats: true,
          startDate: statsStartDate,
          endDate: statsEndDate,
        }),
      });
      const failed = res.results.filter((r) => r.status !== 'SUCCEEDED');
      const ok = res.results.filter((r) => r.status === 'SUCCEEDED');
      const totalApps = ok.reduce((s, r) => s + (r.appsSynced ?? 0), 0);
      const totalPlacements = ok.reduce((s, r) => s + (r.placementsSynced ?? 0), 0);
      const totalStats = ok.reduce((s, r) => s + (r.statsRowsSynced ?? 0), 0);

      setBanner({
        tone: failed.length > 0 ? 'warn' : 'ok',
        title:
          failed.length > 0
            ? 'Unity sync completed with warnings'
            : 'Unity inventory & stats synchronized',
        detail:
          failed.length > 0
            ? failed.map((f) => `${f.organizationId}: ${f.message ?? 'Failed'}`).join(' · ')
            : `Synced ${totalApps} apps, ${totalPlacements} placements, and ${totalStats} stats rows.`,
      });
      await loadData();
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: 'Synchronization failed',
        detail: err instanceof Error ? err.message : 'Unable to sync Unity Ads',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleDisconnect(connectionId: string, orgId: string) {
    setBanner(null);
    try {
      await apiRequest(`/api/v1/publisher/unity-ads/connections/${connectionId}/disconnect`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setBanner({
        tone: 'warn',
        title: `Unity Organization ${orgId} disconnected`,
        detail: 'Credentials cleared; historical apps, placements, and stats remain preserved.',
      });
      await loadData();
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: 'Disconnect failed',
        detail: err instanceof Error ? err.message : 'Unable to disconnect organization',
      });
    }
  }

  async function handleMapGame(appId: string, gameId: string) {
    setBanner(null);
    try {
      await apiRequest(`/api/v1/publisher/unity-ads/apps/${appId}/map-game`, {
        method: 'PATCH',
        body: JSON.stringify({ gameId: gameId || null }),
      });
      setBanner({
        tone: 'ok',
        title: 'Game mapping updated',
        detail: gameId
          ? 'Linked Unity Ads app to the selected ESS Platform Core game.'
          : 'Unlinked Unity Ads app from ESS game.',
      });
      await loadData();
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: 'Failed to update mapping',
        detail: err instanceof Error ? err.message : 'Unable to map game',
      });
    }
  }

  async function handleToggleTestMode(app: UnityAppDto) {
    setBanner(null);
    const nextMode = app.testMode === 'forceAll' ? 'forceOff' : 'forceAll';
    try {
      await apiRequest(`/api/v1/publisher/unity-ads/apps/${app.id}/test-mode`, {
        method: 'PATCH',
        body: JSON.stringify({ testMode: nextMode }),
      });
      setBanner({
        tone: 'ok',
        title: `${app.displayName} test mode set to ${nextMode}`,
        detail: `Unity Game ID ${app.unityGameId ?? app.unityAppId} updated live via Unity Publisher API.`,
      });
      await loadData();
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: 'Test mode update failed',
        detail: err instanceof Error ? err.message : 'Unable to toggle test mode',
      });
    }
  }

  async function handleCreateApp(e: FormEvent) {
    e.preventDefault();
    setCreatingApp(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ dryRun: boolean; app?: UnityAppDto; validatedApp?: unknown }>(
        '/api/v1/publisher/unity-ads/apps',
        {
          method: 'POST',
          body: JSON.stringify({
            name: appNameInput.trim(),
            platform: appPlatformInput,
            ...(appStoreInput ? { store: appStoreInput } : {}),
            ...(appStoreIdInput.trim() ? { storeId: appStoreIdInput.trim() } : {}),
            ...(appGameIdInput ? { gameId: appGameIdInput } : {}),
            coppa: appCoppaInput,
            dryrun: appDryRun,
          }),
        },
      );
      setCreateAppOpen(false);
      setAppNameInput('');
      setAppStoreIdInput('');
      setBanner({
        tone: 'ok',
        title: res.dryRun ? 'Dry-run app validation succeeded' : 'Unity Ads app created live',
        detail: res.dryRun
          ? 'Unity validated the application request without mutating Unity Cloud.'
          : `Created ${res.app?.displayName ?? 'app'} (Unity Game ID: ${res.app?.unityGameId ?? 'pending'}).`,
      });
      if (!res.dryRun) await loadData();
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: 'App creation failed',
        detail: err instanceof Error ? err.message : 'Unable to create Unity Ads app',
      });
    } finally {
      setCreatingApp(false);
    }
  }

  async function handleCreatePlacement(dryrun: boolean) {
    if (!targetAppId || !placementName.trim()) {
      setBanner({
        tone: 'warn',
        title: 'Application and placement name are required',
        detail: 'Select a Unity Ads app and enter a placement name before submitting.',
      });
      return;
    }
    setCreatingPlacement(true);
    setBanner(null);
    try {
      const res = await apiRequest<{
        dryRun: boolean;
        placement?: UnityPlacementDto;
        validatedPlacement?: { key?: string; name?: string; adFormat?: string };
      }>('/api/v1/publisher/unity-ads/placements', {
        method: 'POST',
        body: JSON.stringify({
          unityAdsAppId: targetAppId,
          name: placementName.trim(),
          adFormat: placementFormat,
          ...(placementFormat === 'banner'
            ? { bannerRefreshRate: Number(bannerRefreshRate) || 60 }
            : {}),
          dryrun,
        }),
      });

      if (res.dryRun) {
        setBanner({
          tone: 'ok',
          title: 'Dry-run validation passed',
          detail: `Unity validated placement "${res.validatedPlacement?.name ?? placementName}" (${res.validatedPlacement?.adFormat ?? placementFormat}) — key "${res.validatedPlacement?.key ?? ''}" with no live mutation.`,
        });
      } else {
        setPlacementName('');
        setBanner({
          tone: 'ok',
          title: `Live placement "${res.placement?.placementKey ?? ''}" created`,
          detail: `Saved to Unity Cloud & synced locally under ${res.placement?.app?.displayName ?? 'app'}.`,
        });
        await loadData();
      }
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: 'Placement creation failed',
        detail: err instanceof Error ? err.message : 'Unable to create placement',
      });
    } finally {
      setCreatingPlacement(false);
    }
  }

  async function handleArchiveOrRestorePlacement(placement: UnityPlacementDto, archive: boolean) {
    setBanner(null);
    try {
      await apiRequest(
        `/api/v1/publisher/unity-ads/placements/${placement.id}/${archive ? 'archive' : 'restore'}`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setBanner({
        tone: 'ok',
        title: archive
          ? `Archived placement ${placement.placementKey}`
          : `Restored placement ${placement.placementKey}`,
        detail: 'Updated status in Unity Cloud Monetization v2 and ESS registry.',
      });
      await loadData();
    } catch (err) {
      setBanner({
        tone: 'bad',
        title: archive ? 'Archive failed' : 'Restore failed',
        detail: err instanceof Error ? err.message : 'Unable to update placement status',
      });
    }
  }

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_UNITY_ADS_READ} />;
  }

  const connections = overview?.connections ?? [];
  const activeConnections = connections.filter((c) => c.status === 'CONNECTED');
  const apps = overview?.apps ?? [];
  const placements = overview?.placements ?? [];
  const syncRuns = overview?.syncRuns ?? [];

  const filteredApps = apps.filter((a) => {
    const q = appSearch.trim().toLowerCase();
    const matchesQ =
      !q ||
      a.displayName.toLowerCase().includes(q) ||
      (a.unityGameId ?? '').toLowerCase().includes(q) ||
      (a.storeId ?? '').toLowerCase().includes(q) ||
      (a.game?.displayName ?? '').toLowerCase().includes(q);
    const matchesPlatform =
      appPlatformFilter === 'ALL' || a.platform.toLowerCase() === appPlatformFilter.toLowerCase();
    return matchesQ && matchesPlatform;
  });

  const filteredPlacements = placements.filter((p) => {
    const q = placementSearch.trim().toLowerCase();
    const matchesQ =
      !q ||
      p.placementKey.toLowerCase().includes(q) ||
      p.displayName.toLowerCase().includes(q) ||
      p.app.displayName.toLowerCase().includes(q) ||
      (p.app.unityGameId ?? '').toLowerCase().includes(q) ||
      (p.app.game?.displayName ?? '').toLowerCase().includes(q);
    const matchesFmt = placementFormatFilter === 'ALL' || p.adFormat === placementFormatFilter;
    const matchesStatus = placementStatusFilter === 'ALL' || p.status === placementStatusFilter;
    const assess = p.integrationAssessment;
    const matchesHealth =
      placementHealthFilter === 'ALL'
        ? true
        : placementHealthFilter === 'ZERO_DELIVERY'
          ? Boolean(assess?.isZeroDelivery)
          : placementHealthFilter === 'HAS_STATS'
            ? Boolean(assess?.hasStatsRows)
            : placementHealthFilter === 'UNLINKED_GAME'
              ? !assess?.linkedToEssGame
              : Boolean(assess?.linkedToEssGame && !assess?.essConfigPublished);
    return matchesQ && matchesFmt && matchesStatus && matchesHealth;
  });

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-2">
        <div>
          <h1 className="m-0 text-[32px] font-extrabold text-[var(--ink)]">Unity Ads Studio</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Manage Unity Cloud Monetization v2 organizations, Game IDs, live placements, test mode, and earnings.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canConnect && (
            <button
              type="button"
              onClick={() => openConnectDrawer(activeConnections[0])}
              className="ess-btn"
            >
              <Link2 className="h-4 w-4" />
              {activeConnections.length > 0 ? 'Update Org Keys' : '+ Connect Unity Org'}
            </button>
          )}
          <button
            type="button"
            disabled={syncing || activeConnections.length === 0}
            onClick={() => void handleSync()}
            className="ess-btn ess-btn-pri"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing…' : 'Sync Inventory & Stats'}
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role={banner.tone === 'bad' ? 'alert' : 'status'}
          className={`ess-card flex items-start justify-between gap-3 px-5 py-4 text-sm ${
            banner.tone === 'bad'
              ? 'bg-[var(--coral-s)] text-[var(--coral)]'
              : banner.tone === 'warn'
                ? 'bg-[var(--sun-s)] text-[#8a5200]'
                : 'bg-[var(--mint-s)] text-[var(--mint)]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {banner.tone === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <div>
              <strong className="block">{banner.title}</strong>
              <span className="opacity-90">{banner.detail}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss notification"
            className="ess-icon-btn h-7 w-7 text-sm"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <div className="ess-card grid grid-cols-2 p-2 lg:grid-cols-4">
        <div className="border-r border-[var(--line)] px-5 py-3">
          <div className="text-xs font-medium text-[var(--muted)]">Connected Orgs</div>
          <div className="disp mt-1 text-2xl font-extrabold text-[var(--ink)]">
            {activeConnections.length}
          </div>
          <div className="text-xs text-[var(--muted)]">
            {activeConnections[0]?.organizationName ?? 'No org linked yet'}
          </div>
        </div>
        <div className="px-5 py-3 lg:border-r lg:border-[var(--line)]">
          <div className="text-xs font-medium text-[var(--muted)]">Unity Ads Apps</div>
          <div className="disp mt-1 text-2xl font-extrabold text-[var(--ink)]">{apps.length}</div>
          <div className="text-xs text-[var(--muted)]">
            {apps.filter((a) => Boolean(a.gameId)).length} mapped to ESS games
          </div>
        </div>
        <div className="border-r border-t border-[var(--line)] px-5 py-3 lg:border-t-0">
          <div className="text-xs font-medium text-[var(--muted)]">Active Placements</div>
          <div className="disp mt-1 text-2xl font-extrabold text-[var(--ink)]">
            {placements.filter((p) => p.status === 'ACTIVE').length}
          </div>
          <div className="text-xs text-[var(--muted)]">{placements.length} total synced</div>
        </div>
        <div className="border-t border-[var(--line)] px-5 py-3 lg:border-t-0">
          <div className="text-xs font-medium text-[var(--muted)]">Synced Earnings (Period)</div>
          <div className="disp mt-1 text-2xl font-extrabold text-[var(--ink)]">
            {stats ? `$${stats.totals.revenueUsd}` : '$0.00'}
          </div>
          <div className="text-xs text-[var(--muted)]">
            {stats ? `${formatInteger(Number(stats.totals.starts))} starts` : 'Stats API'}
          </div>
        </div>
      </div>

      {/* Tab Bar */}
      <div className="ess-card flex flex-wrap gap-1.5 p-2" role="tablist" aria-label="Unity Ads sections">
        {UNITY_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`ess-btn ${tab === t.id ? 'ess-btn-pri' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingCards count={3} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadData()} />
      ) : tab === 'account' ? (
        <div className="flex flex-col gap-4">
          {connections.length === 0 ? (
            <div className="ess-card p-6">
              <EmptyState
                icon={<ShieldCheck className="h-6 w-6" />}
                title="No Unity Cloud organization connected"
                description="Connect your Unity Organization Core ID using a Service Account Key ID & Secret Key (Ads Publisher Automation) and optional Monetization Stats API Key."
                action={
                  canConnect ? (
                    <button
                      type="button"
                      onClick={() => openConnectDrawer()}
                      className="ess-btn ess-btn-pri"
                    >
                      + Connect Unity Organization
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {connections.map((conn) => (
                <div key={conn.id} className="ess-card flex flex-col gap-3 p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="m-0 text-lg font-extrabold text-[var(--ink)]">
                        {conn.organizationName || `Unity Org ${conn.organizationId}`}
                      </h2>
                      <div className="mono mt-0.5 text-xs text-[var(--muted)]">
                        Org Core ID: {conn.organizationId}
                      </div>
                    </div>
                    <StatusBadge status={conn.status} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--soft)] p-3.5 text-xs">
                    <div>
                      <span className="block text-[var(--muted)]">Publisher Management API</span>
                      <strong className="mt-0.5 block text-[var(--ink)]">
                        {conn.hasManageCredentials
                          ? `Service Account (${conn.keyIdMasked ?? 'configured'})`
                          : 'Not configured'}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[var(--muted)]">Monetization Stats API</span>
                      <strong className="mt-0.5 block text-[var(--ink)]">
                        {conn.hasStatsApiKey ? 'API Key Encrypted' : 'Not set'}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[var(--muted)]">Last Inventory Sync</span>
                      <strong className="mt-0.5 block text-[var(--ink)]">
                        {formatRelativeDate(conn.lastSyncedAt)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[var(--muted)]">Last Stats Sync</span>
                      <strong className="mt-0.5 block text-[var(--ink)]">
                        {formatRelativeDate(conn.lastStatsSyncedAt)}
                      </strong>
                    </div>
                  </div>

                  {conn.lastErrorMessage && (
                    <div className="rounded-xl bg-[var(--coral-s)] px-3 py-2 text-xs text-[var(--coral)]">
                      <strong>{conn.lastErrorCode ?? 'ERROR'}:</strong> {conn.lastErrorMessage}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {conn.status === 'CONNECTED' && (
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void handleSync(conn.id)}
                        className="ess-btn ess-btn-pri"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                        Sync Now
                      </button>
                    )}
                    {canConnect && (
                      <button
                        type="button"
                        onClick={() => openConnectDrawer(conn)}
                        className="ess-btn"
                      >
                        Update Credentials
                      </button>
                    )}
                    {canConnect && conn.status === 'CONNECTED' && (
                      <button
                        type="button"
                        onClick={() => void handleDisconnect(conn.id, conn.organizationId)}
                        className="ess-btn"
                      >
                        <Unplug className="h-3.5 w-3.5" />
                        Disconnect
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="ess-card p-6 text-sm text-[var(--muted)]">
            <strong className="block text-[var(--ink)]">Credential &amp; Security Architecture</strong>
            <p className="mt-1 mb-0">
              Service Account Secret Keys (Basic Auth for{' '}
              <code className="mono">services.api.unity.com/ads/publisher/public/v1</code>) and Monetization
              Stats API Keys (<code className="mono">monetization.api.unity.com/stats/v1</code>) are verified
              live on save, encrypted with AES-256-GCM using your server encryption key, and never exposed back
              to the browser.
            </p>
          </div>
        </div>
      ) : tab === 'apps' ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="search"
              aria-label="Search Unity Ads apps"
              placeholder="Search app name, Unity Game ID, package ID, or ESS game…"
              value={appSearch}
              onChange={(e) => setAppSearch(e.target.value)}
              className="ess-tool-input min-w-[240px] flex-1"
            />
            <select
              aria-label="Filter Unity apps by platform"
              value={appPlatformFilter}
              onChange={(e) => setAppPlatformFilter(e.target.value)}
              className="ess-tool-select"
            >
              <option value="ALL">All platforms</option>
              <option value="Android">Android</option>
              <option value="iOS">iOS</option>
              <option value="WebGL">WebGL</option>
            </select>
            {canManage && activeConnections.length > 0 && (
              <button
                type="button"
                onClick={() => setCreateAppOpen(true)}
                className="ess-btn ess-btn-pri"
              >
                <Plus className="h-4 w-4" />
                Create Unity App
              </button>
            )}
          </div>

          <div className="ess-card">
            {filteredApps.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Smartphone className="h-6 w-6" />}
                  title="No Unity Ads applications synced"
                  description="Connect your Unity Cloud Service Account and run Sync Inventory & Stats to discover your live Unity Game IDs and apps."
                />
              </div>
            ) : (
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Unity Application</th>
                      <th>Unity Game ID</th>
                      <th>Store Package ID</th>
                      <th>ESS Game Mapping</th>
                      <th>Test Mode</th>
                      <th>Placements</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredApps.map((app) => (
                      <tr key={app.id}>
                        <td>
                          <b className="block text-[var(--ink)]">{app.displayName}</b>
                          <span className="sub">
                            {app.platform}
                            {app.store ? ` · ${app.store}` : ''}
                          </span>
                        </td>
                        <td>
                          {app.unityGameId ? (
                            <button
                              type="button"
                              onClick={() => void handleCopy(app.unityGameId!)}
                              className="ess-btn py-1 text-xs"
                              title="Copy Unity Game ID"
                            >
                              <span className="mono font-bold">{app.unityGameId}</span>
                              {copiedValue === app.unityGameId ? (
                                <Check className="h-3 w-3 text-[var(--mint)]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--muted)]">—</span>
                          )}
                        </td>
                        <td>
                          <span className="mono text-xs text-[var(--ink)]">
                            {app.storeId ?? 'Not linked'}
                          </span>
                        </td>
                        <td>
                          {canManage ? (
                            <select
                              aria-label={`Map ${app.displayName} to ESS game`}
                              value={app.gameId ?? ''}
                              onChange={(e) => void handleMapGame(app.id, e.target.value)}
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
                            <span className="text-sm text-[var(--ink)]">
                              {app.game?.displayName ?? 'Unmapped'}
                            </span>
                          )}
                        </td>
                        <td>
                          <StatusBadge
                            status={
                              app.testMode === 'forceAll'
                                ? 'WARNING'
                                : app.testMode === 'forceOff'
                                  ? 'ACTIVE'
                                  : 'NOT_CONFIGURED'
                            }
                            label={
                              app.testMode === 'forceAll'
                                ? 'Force Test'
                                : app.testMode === 'forceOff'
                                  ? 'Live (Force Off)'
                                  : 'Device List'
                            }
                          />
                        </td>
                        <td>{app.placementsCount}</td>
                        <td>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => void handleToggleTestMode(app)}
                              className="ess-btn py-1.5 text-xs"
                            >
                              {app.testMode === 'forceAll' ? 'Set Force Off' : 'Force Test'}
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
      ) : tab === 'placements' ? (
        <div className="flex flex-col gap-4">
          {canManage && apps.length > 0 && (
            <div className="ess-card p-6">
              <div className="mb-4">
                <h2 className="m-0 text-lg font-extrabold text-[var(--ink)]">
                  Create Real Unity Ads Placement
                </h2>
                <p className="mt-1 mb-0 break-words text-xs text-[var(--muted)]">
                  Submits directly to{' '}
                  <code className="mono break-all">
                    POST /public/v1/organizations/&#123;orgId&#125;/applications/&#123;appId&#125;/placements
                  </code>
                  . Supports non-mutating Dry-Run validation.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-4">
                <div>
                  <label htmlFor="unity-placement-app" className="mb-1 block text-xs font-bold">
                    Unity Application *
                  </label>
                  <select
                    id="unity-placement-app"
                    value={targetAppId}
                    onChange={(e) => setTargetAppId(e.target.value)}
                    className="ess-field-select"
                  >
                    {apps.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName} ({a.platform} · {a.unityGameId ?? 'no ID'})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="unity-placement-name" className="mb-1 block text-xs font-bold">
                    Placement Name *
                  </label>
                  <input
                    id="unity-placement-name"
                    type="text"
                    placeholder="e.g. Rewarded_Double_Coins"
                    value={placementName}
                    onChange={(e) => setPlacementName(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
                <div>
                  <label htmlFor="unity-placement-format" className="mb-1 block text-xs font-bold">
                    Ad Format *
                  </label>
                  <select
                    id="unity-placement-format"
                    value={placementFormat}
                    onChange={(e) => setPlacementFormat(e.target.value as UnityAdsCreatableFormat)}
                    className="ess-field-select"
                  >
                    {UNITY_ADS_CREATABLE_FORMATS.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>
                </div>
                {placementFormat === 'banner' ? (
                  <div>
                    <label htmlFor="unity-banner-refresh" className="mb-1 block text-xs font-bold">
                      Banner Refresh (sec)
                    </label>
                    <input
                      id="unity-banner-refresh"
                      type="number"
                      min={10}
                      max={120}
                      value={bannerRefreshRate}
                      onChange={(e) => setBannerRefreshRate(e.target.value)}
                      className="ess-field-input"
                    />
                  </div>
                ) : (
                  <div className="flex items-end gap-2">
                    <button
                      type="button"
                      disabled={creatingPlacement}
                      onClick={() => void handleCreatePlacement(true)}
                      className="ess-btn"
                    >
                      Dry-Run
                    </button>
                    <button
                      type="button"
                      disabled={creatingPlacement}
                      onClick={() => void handleCreatePlacement(false)}
                      className="ess-btn ess-btn-pri"
                    >
                      {creatingPlacement ? 'Creating…' : 'Create Placement'}
                    </button>
                  </div>
                )}
              </div>
              {placementFormat === 'banner' && (
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={creatingPlacement}
                    onClick={() => void handleCreatePlacement(true)}
                    className="ess-btn"
                  >
                    Dry-Run
                  </button>
                  <button
                    type="button"
                    disabled={creatingPlacement}
                    onClick={() => void handleCreatePlacement(false)}
                    className="ess-btn ess-btn-pri"
                  >
                    {creatingPlacement ? 'Creating…' : 'Create Placement'}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5">
            <input
              type="search"
              aria-label="Search placements"
              placeholder="Search placement key, app, Unity Game ID, or ESS game…"
              value={placementSearch}
              onChange={(e) => setPlacementSearch(e.target.value)}
              className="ess-tool-input min-w-[240px] flex-1"
            />
            <select
              aria-label="Filter placements by format"
              value={placementFormatFilter}
              onChange={(e) => setPlacementFormatFilter(e.target.value)}
              className="ess-tool-select"
            >
              <option value="ALL">All formats</option>
              <option value="REWARDED">Rewarded</option>
              <option value="INTERSTITIAL">Interstitial</option>
              <option value="BANNER">Banner</option>
              <option value="REWARDED_OFFERS">Rewarded Offers</option>
            </select>
            <select
              aria-label="Filter placements by status"
              value={placementStatusFilter}
              onChange={(e) => setPlacementStatusFilter(e.target.value)}
              className="ess-tool-select"
            >
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>

          {overview?.portfolioAssessment && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="ess-card p-4 text-xs">
                <span className="text-[var(--muted)]">ESS Games Linked</span>
                <p className="disp mt-1 mb-0 text-xl font-extrabold text-[var(--ink)]">
                  {overview.portfolioAssessment.linkedGamesCount} / {overview.portfolioAssessment.totalActiveGames}
                </p>
              </div>
              <div className="ess-card p-4 text-xs">
                <span className="text-[var(--muted)]">Unlinked ESS Games</span>
                <p className="disp mt-1 mb-0 text-xl font-extrabold text-[var(--sun)]">
                  {overview.portfolioAssessment.unlinkedGamesCount}
                </p>
              </div>
              <div className="ess-card p-4 text-xs">
                <span className="text-[var(--muted)]">Placements Total</span>
                <p className="disp mt-1 mb-0 text-xl font-extrabold text-[var(--ink)]">
                  {overview.portfolioAssessment.activePlacementsCount} active ·{' '}
                  {overview.portfolioAssessment.archivedPlacementsCount} arch
                </p>
              </div>
              <div className="ess-card p-4 text-xs">
                <span className="text-[var(--muted)]">Active Delivery (30d)</span>
                <p className="disp mt-1 mb-0 text-xl font-extrabold text-[var(--mint)]">
                  {overview.portfolioAssessment.placementsWithStatsCount} / {overview.portfolioAssessment.totalPlacements}
                </p>
              </div>
              <div className="ess-card p-4 text-xs">
                <span className="text-[var(--muted)]">Zero-Delivery Placements</span>
                <p className="disp mt-1 mb-0 text-xl font-extrabold text-[var(--coral)]">
                  {overview.portfolioAssessment.zeroDeliveryPlacementsCount}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[var(--muted)]">Assessment Filters:</span>
            {[
              { id: 'ALL' as const, label: `All (${placements.length})` },
              {
                id: 'ZERO_DELIVERY' as const,
                label: `Zero Delivery 30d (${overview?.portfolioAssessment?.zeroDeliveryPlacementsCount ?? 0})`,
              },
              {
                id: 'HAS_STATS' as const,
                label: `Has Stats (${overview?.portfolioAssessment?.placementsWithStatsCount ?? 0})`,
              },
              {
                id: 'UNLINKED_GAME' as const,
                label: `Unlinked to Game (${overview?.portfolioAssessment?.unlinkedPlacementsCount ?? 0})`,
              },
              { id: 'CONFIG_DRAFT' as const, label: 'ESS Config Draft Only' },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setPlacementHealthFilter(chip.id)}
                className={`ess-btn py-1.5 text-xs ${placementHealthFilter === chip.id ? 'ess-btn-pri' : ''}`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="ess-card">
            {filteredPlacements.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Archive className="h-6 w-6" />}
                  title="No Unity Ads placements match"
                  description="Clear placement assessment filters or create a Unity placement above."
                />
              </div>
            ) : (
              <div className="ess-scroll">
                <table className="ess-table ess-table-compact">
                  <thead>
                    <tr>
                      <th>Placement Key</th>
                      <th>Unity App &amp; Game ID</th>
                      <th>ESS Game</th>
                      <th>Format / Status</th>
                      <th>30d Delivery &amp; Assessment</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPlacements.map((p) => {
                      const assess = p.integrationAssessment;
                      return (
                      <tr key={p.id}>
                        <td>
                          <b className="mono block text-[var(--ink)]">{p.placementKey}</b>
                          <span className="sub">{p.displayName}</span>
                        </td>
                        <td>
                          <b className="block text-[var(--ink)]">{p.app.displayName}</b>
                          <span className="sub mono">
                            {p.app.platform} · Game ID {p.app.unityGameId ?? '—'}
                            {p.bannerRefreshRateSec ? ` · ${p.bannerRefreshRateSec}s` : ''}
                          </span>
                        </td>
                        <td>
                          <span className="block font-medium">{p.app.game?.displayName ?? 'Unmapped'}</span>
                          {assess && (
                            <span className="block text-[11px] text-[var(--muted)]">
                              {assess.essConfigPublished ? 'Config Published' : 'Config Draft'}
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status="ACTIVE" label={p.adFormat} />
                            <StatusBadge status={p.status} />
                          </div>
                        </td>
                        <td className="text-xs">
                          {assess?.hasStatsRows && Number(assess.starts30d) > 0 ? (
                            <>
                              <b className="block text-[var(--ink)]">
                                {formatInteger(Number(assess.starts30d))} starts · ${assess.revenueUsd30d}
                              </b>
                              <span className="text-[11px] text-[var(--muted)]">
                                {formatInteger(Number(assess.requests30d))} req
                              </span>
                            </>
                          ) : (
                            <span className="rounded-full bg-[var(--sun-s)] px-2 py-0.5 text-[11px] font-bold text-[#7b4900]">
                              0 starts (30d)
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopy(p.placementKey)}
                              className="ess-btn py-1 text-xs"
                            >
                              {copiedValue === p.placementKey ? (
                                <Check className="h-3 w-3 text-[var(--mint)]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              Copy Key
                            </button>
                            {canManage &&
                              (p.status === 'ARCHIVED' ? (
                                <button
                                  type="button"
                                  onClick={() => void handleArchiveOrRestorePlacement(p, false)}
                                  className="ess-btn py-1 text-xs"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Restore
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleArchiveOrRestorePlacement(p, true)}
                                  className="ess-btn py-1 text-xs"
                                >
                                  <Archive className="h-3 w-3" />
                                  Archive
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'stats' ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label htmlFor="unity-stats-start" className="mb-1 block text-xs font-bold">
                Start date
              </label>
              <input
                id="unity-stats-start"
                type="date"
                value={statsStartDate}
                onChange={(e) => setStatsStartDate(e.target.value)}
                className="ess-tool-select"
              />
            </div>
            <div>
              <label htmlFor="unity-stats-end" className="mb-1 block text-xs font-bold">
                End date
              </label>
              <input
                id="unity-stats-end"
                type="date"
                value={statsEndDate}
                onChange={(e) => setStatsEndDate(e.target.value)}
                className="ess-tool-select"
              />
            </div>
            <div>
              <label htmlFor="unity-stats-game" className="mb-1 block text-xs font-bold">
                ESS Game
              </label>
              <select
                id="unity-stats-game"
                value={statsGameId}
                onChange={(e) => setStatsGameId(e.target.value)}
                className="ess-tool-select"
              >
                <option value="">All games</option>
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.displayName}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={syncing || activeConnections.length === 0}
              onClick={() => void handleSync()}
              className="ess-btn ess-btn-pri"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              Sync Stats API
            </button>
          </div>

          <div className="ess-card grid grid-cols-2 p-2 lg:grid-cols-6">
            <div className="border-r border-[var(--line)] px-4 py-3">
              <div className="text-xs text-[var(--muted)]">Revenue</div>
              <div className="disp mt-1 text-xl font-extrabold">${stats?.totals.revenueUsd ?? '0.00'}</div>
            </div>
            <div className="border-r border-[var(--line)] px-4 py-3">
              <div className="text-xs text-[var(--muted)]">Ad Requests</div>
              <div className="disp mt-1 text-xl font-extrabold">
                {formatInteger(Number(stats?.totals.adRequests ?? 0))}
              </div>
            </div>
            <div className="border-r border-[var(--line)] px-4 py-3">
              <div className="text-xs text-[var(--muted)]">Impressions (Starts)</div>
              <div className="disp mt-1 text-xl font-extrabold">
                {formatInteger(Number(stats?.totals.starts ?? 0))}
              </div>
            </div>
            <div className="border-r border-[var(--line)] px-4 py-3">
              <div className="text-xs text-[var(--muted)]">Completed Views</div>
              <div className="disp mt-1 text-xl font-extrabold">
                {formatInteger(Number(stats?.totals.views ?? 0))}
              </div>
            </div>
            <div className="border-r border-[var(--line)] px-4 py-3">
              <div className="text-xs text-[var(--muted)]">Fill Rate</div>
              <div className="disp mt-1 text-xl font-extrabold">
                {stats?.totals.fillRatePct ? `${stats.totals.fillRatePct}%` : 'N/A'}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-xs text-[var(--muted)]">eCPM</div>
              <div className="disp mt-1 text-xl font-extrabold">
                {stats?.totals.eCpmUsd ? `$${stats.totals.eCpmUsd}` : 'N/A'}
              </div>
            </div>
          </div>

          {!stats || (stats.byGame.length === 0 && stats.byPlacement.length === 0) ? (
            <div className="ess-card p-6">
              <EmptyState
                icon={<RefreshCw className="h-6 w-6" />}
                title="No Unity Ads statistics synced for this period"
                description={
                  activeConnections.some((c) => c.hasStatsApiKey)
                    ? 'Monetization Stats API Key is connected and encrypted. Unity Cloud returned 0 rows for this date range — requests, starts, views, eCPM, and revenue will populate automatically once your builds serve live Unity Ads.'
                    : 'Add your Monetization Stats API Access Key in Organization & Credentials and trigger Sync Inventory & Stats. Once games serve live Unity Ads impressions, revenue, requests, starts, views, and eCPM populate automatically.'
                }
              />
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ess-card">
                <div className="px-6 pt-5 pb-2">
                  <h2 className="m-0 text-lg font-bold">Revenue by Game</h2>
                </div>
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Game</th>
                        <th>Revenue</th>
                        <th>Starts</th>
                        <th>Requests</th>
                        <th>eCPM</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.byGame.map((g) => (
                        <tr key={g.key}>
                          <td>
                            <b className="block">{g.label}</b>
                            <span className="sub mono">Unity ID: {g.unityGameId || '—'}</span>
                          </td>
                          <td className="font-bold">${g.revenueUsd}</td>
                          <td>{formatInteger(Number(g.starts))}</td>
                          <td>{formatInteger(Number(g.adRequests))}</td>
                          <td>{g.eCpmUsd ? `$${g.eCpmUsd}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="ess-card">
                <div className="px-6 pt-5 pb-2">
                  <h2 className="m-0 text-lg font-bold">Revenue by Placement</h2>
                </div>
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Placement</th>
                        <th>Platform</th>
                        <th>Revenue</th>
                        <th>Starts</th>
                        <th>Views</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.byPlacement.map((p) => (
                        <tr key={`${p.placementKey}:${p.platform}`}>
                          <td className="mono font-bold">{p.placementKey}</td>
                          <td>{p.platform}</td>
                          <td className="font-bold">${p.revenueUsd}</td>
                          <td>{formatInteger(Number(p.starts))}</td>
                          <td>{formatInteger(Number(p.views))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="ess-card">
            <div className="px-6 pt-5 pb-2">
              <h2 className="m-0 text-lg font-bold">Organization Test Devices</h2>
            </div>
            {testDevices.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Smartphone className="h-6 w-6" />}
                  title="No test devices registered"
                  description="Devices added in Unity Cloud under Test Devices appear here once Service Account credentials are connected."
                />
              </div>
            ) : (
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>Platform</th>
                      <th>Advertising ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {testDevices.map((d) => (
                      <tr key={d.id}>
                        <td>{d.name}</td>
                        <td>{d.platform ?? 'Any'}</td>
                        <td className="mono">{d.advertisingId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="ess-card">
            <div className="px-6 pt-5 pb-2">
              <h2 className="m-0 text-lg font-bold">Recent Unity Sync History</h2>
            </div>
            {syncRuns.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<RefreshCw className="h-6 w-6" />}
                  title="No Unity sync runs yet"
                  description="Connect an organization or click Sync Inventory & Stats."
                />
              </div>
            ) : (
              <div className="ess-scroll">
                <table className="ess-table ess-table-compact">
                  <thead>
                    <tr>
                      <th>Job &amp; Org</th>
                      <th>Rows / Latency</th>
                      <th>Status / Error</th>
                      <th>Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {syncRuns.map((run) => (
                      <tr key={run.id}>
                        <td>
                          <b className="mono block text-[11px]">{run.jobType}</b>
                          <span className="text-[11px] text-[var(--muted)]">
                            {run.connection?.organizationName ?? run.connection?.organizationId ?? '—'}
                          </span>
                        </td>
                        <td className="mono text-xs">
                          <b className="block text-[var(--ink)]">{run.rowsProcessed} rows</b>
                          <span className="text-[11px] text-[var(--muted)]">
                            {run.durationMs !== null && run.durationMs !== undefined ? `${run.durationMs} ms` : '—'}
                          </span>
                        </td>
                        <td>
                          <StatusBadge status={run.status} />
                          {run.errorMessage && (
                            <span className="mt-1 block max-w-[180px] break-words text-[11px] text-[var(--coral)]">
                              {run.errorCode ? `${run.errorCode}: ` : ''}{run.errorMessage}
                            </span>
                          )}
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
        </div>
      )}

      {/* Connect / Update Credentials Drawer */}
      {connectOpen && (
        <>
          <div className="ess-scrim is-open" onClick={() => setConnectOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="unity-connect-title"
            className="ess-drawer is-open"
          >
            <header>
              <h3 id="unity-connect-title" className="m-0 text-xl font-extrabold">
                Connect Unity Cloud Organization
              </h3>
              <button
                type="button"
                onClick={() => setConnectOpen(false)}
                aria-label="Close drawer"
                className="ess-icon-btn"
              >
                ×
              </button>
            </header>
            <form onSubmit={(e) => void handleConnectSubmit(e)} className="ess-drawer-form">
              <div className="ess-drawer-body">
                <div>
                  <label htmlFor="unity-org-id" className="mb-1 block text-xs font-bold">
                    Unity Organization Core ID *
                  </label>
                  <input
                    id="unity-org-id"
                    name="organizationId"
                    type="text"
                    required
                    placeholder="e.g. 13470006790802"
                    value={orgIdInput}
                    onChange={(e) => setOrgIdInput(e.target.value)}
                    className="ess-field-input mono"
                  />
                </div>
                <div>
                  <label htmlFor="unity-org-name" className="mb-1 block text-xs font-bold">
                    Organization Name
                  </label>
                  <input
                    id="unity-org-name"
                    name="organizationName"
                    type="text"
                    placeholder="e.g. emperorsmartsolutions"
                    value={orgNameInput}
                    onChange={(e) => setOrgNameInput(e.target.value)}
                    className="ess-field-input"
                  />
                </div>
                <div>
                  <label htmlFor="unity-key-id" className="mb-1 block text-xs font-bold">
                    Service Account Key ID
                  </label>
                  <input
                    id="unity-key-id"
                    name="keyId"
                    type="text"
                    autoComplete="off"
                    placeholder="Key ID from Unity Cloud Service Accounts"
                    value={keyIdInput}
                    onChange={(e) => setKeyIdInput(e.target.value)}
                    className="ess-field-input mono"
                  />
                </div>
                <div>
                  <label htmlFor="unity-secret-key" className="mb-1 block text-xs font-bold">
                    Service Account Secret Key
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="unity-secret-key"
                      name="secretKey"
                      type={showSecretKey ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Stored encrypted server-side"
                      value={secretKeyInput}
                      onChange={(e) => setSecretKeyInput(e.target.value)}
                      className="ess-field-input mono pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecretKey((v) => !v)}
                      aria-label={showSecretKey ? 'Hide secret key' : 'Show secret key'}
                      className="absolute right-2 rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--ink)]"
                    >
                      {showSecretKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="unity-stats-key" className="mb-1 block text-xs font-bold">
                    Monetization Stats API Key
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="unity-stats-key"
                      name="statsApiKey"
                      type={showStatsKey ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Monetization -> API Management -> Stats API key"
                      value={statsApiKeyInput}
                      onChange={(e) => setStatsApiKeyInput(e.target.value)}
                      className="ess-field-input mono pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowStatsKey((v) => !v)}
                      aria-label={showStatsKey ? 'Hide stats API key' : 'Show stats API key'}
                      className="absolute right-2 rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--ink)]"
                    >
                      {showStatsKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="ess-drawer-footer">
                <button type="button" onClick={() => setConnectOpen(false)} className="ess-btn">
                  Cancel
                </button>
                <button type="submit" disabled={savingConnection} className="ess-btn ess-btn-pri">
                  {savingConnection ? 'Verifying & Syncing…' : 'Verify & Save'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* Create Unity App Drawer */}
      {createAppOpen && (
        <>
          <div className="ess-scrim is-open" onClick={() => setCreateAppOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="unity-create-app-title"
            className="ess-drawer is-open"
          >
            <header>
              <h3 id="unity-create-app-title" className="m-0 text-xl font-extrabold">
                Create Unity Ads Application
              </h3>
              <button
                type="button"
                onClick={() => setCreateAppOpen(false)}
                aria-label="Close drawer"
                className="ess-icon-btn"
              >
                ×
              </button>
            </header>
            <form onSubmit={(e) => void handleCreateApp(e)} className="ess-drawer-form">
              <div className="ess-drawer-body">
                <div>
                  <label htmlFor="uapp-name" className="mb-1 block text-xs font-bold">
                    Application Name *
                  </label>
                  <input
                    id="uapp-name"
                    type="text"
                    required
                    value={appNameInput}
                    onChange={(e) => setAppNameInput(e.target.value)}
                    placeholder="e.g. Snakes"
                    className="ess-field-input"
                  />
                </div>
                <div>
                  <label htmlFor="uapp-platform" className="mb-1 block text-xs font-bold">
                    Platform *
                  </label>
                  <select
                    id="uapp-platform"
                    value={appPlatformInput}
                    onChange={(e) => setAppPlatformInput(e.target.value as UnityAdsPlatform)}
                    className="ess-field-select"
                  >
                    {UNITY_ADS_PLATFORMS.map((pl) => (
                      <option key={pl} value={pl}>
                        {pl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="uapp-store" className="mb-1 block text-xs font-bold">
                    App Store
                  </label>
                  <select
                    id="uapp-store"
                    value={appStoreInput}
                    onChange={(e) => setAppStoreInput(e.target.value as UnityAdsStore | '')}
                    className="ess-field-select"
                  >
                    <option value="">Not yet published / None</option>
                    {UNITY_ADS_STORES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="uapp-store-id" className="mb-1 block text-xs font-bold">
                    Package Name / Store ID
                  </label>
                  <input
                    id="uapp-store-id"
                    type="text"
                    value={appStoreIdInput}
                    onChange={(e) => setAppStoreIdInput(e.target.value)}
                    placeholder="com.ess.game"
                    className="ess-field-input mono"
                  />
                </div>
                <div>
                  <label htmlFor="uapp-ess-game" className="mb-1 block text-xs font-bold">
                    Link to ESS Game (optional)
                  </label>
                  <select
                    id="uapp-ess-game"
                    value={appGameIdInput}
                    onChange={(e) => setAppGameIdInput(e.target.value)}
                    className="ess-field-select"
                  >
                    <option value="">Auto-match by store package ID</option>
                    {games.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.displayName} ({g.gameKey})
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={appCoppaInput}
                    onChange={(e) => setAppCoppaInput(e.target.checked)}
                  />
                  <span>Directed to children under 13 (COPPA)</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={appDryRun}
                    onChange={(e) => setAppDryRun(e.target.checked)}
                  />
                  <span>Dry-run only (validate without creating live app)</span>
                </label>
              </div>
              <div className="ess-drawer-footer">
                <button type="button" onClick={() => setCreateAppOpen(false)} className="ess-btn">
                  Cancel
                </button>
                <button type="submit" disabled={creatingApp} className="ess-btn ess-btn-pri">
                  {creatingApp ? 'Submitting…' : appDryRun ? 'Validate Dry-Run' : 'Create Unity App'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}

export default function UnityAdsPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <UnityAdsStudioContent />
    </Suspense>
  );
}
