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
  Eye,
  FileCode2,
  Link2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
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
  description: string | null;
  googleCreationStatus: string;
  createdByEmail: string | null;
  mappingStatus: 'MAPPED' | 'NOT_MAPPED';
  configStatus: string;
  latestGameConfig: {
    id: string;
    versionNumber: string;
    status: string;
    publishedAt: string | null;
    createdAt: string;
    payloadJson: unknown;
  } | null;
  latestPublishedConfigId: string | null;
  runtimeVerification: 'VERIFIED' | 'NOT_VERIFIED';
  lastAckVersion: string | null;
  lastAckAt: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
  isMappedToGame?: boolean;
  isZeroImpressions30d?: boolean;
  metrics30d?: {
    hasData: boolean;
    impressions: string;
    adRequests: string;
    matchedRequests: string;
    clicks: string;
    estimatedEarnings: string | null;
    currencyCode: string;
  };
  adMobAccount: {
    id: string;
    publisherId: string;
    currencyCode: string;
    writeAccessStatus?: string;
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
    placement: {
      id: string;
      placementKey: string;
      displayName: string;
      adFormat: string;
      enabled: boolean;
      cooldownSeconds: number | null;
      maxPerSession: number | null;
      gameId: string;
      game?: { id: string; gameKey: string; displayName: string } | null;
    };
  }>;
  googleCapabilities: {
    canRenameRemotely: boolean;
    canEditRemotely: boolean;
    canDeleteRemotely: boolean;
    reason: string;
  };
}

interface PublishPreviewDto {
  game: {
    id: string;
    gameKey: string;
    displayName: string;
    status: string;
  };
  checks: {
    gameRegistered: boolean;
    gameMappingOk: boolean;
    adUnitIdsValid: boolean;
    adMobPolicyOk: boolean;
    gameplayBannerLockedOff: boolean;
    signingReady: boolean;
  };
  canPublish: boolean;
  blockingReasons: string[];
  runtimeVerification: 'VERIFIED' | 'NOT_VERIFIED';
  lastAppliedAck: {
    version: string;
    platform: string;
    appVersion: string;
    acknowledgedAt: string;
  } | null;
  candidateVersion: {
    id: string;
    versionNumber: string;
    status: string;
    notes: string | null;
    payloadJson: unknown;
    createdAt: string;
  } | null;
  latestPublished: {
    id: string;
    versionNumber: string;
    status: string;
    publishedAt: string | null;
    payloadJson: unknown;
  } | null;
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
  durationMs?: number | null;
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
  const canPublishConfig = hasPermission(PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH);
  const canManageAdsPolicy = hasPermission(PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE);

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
    platform: string;
    gameId: string;
    gameDisplayName: string;
    placementKey: string;
    configDraftId: string;
    configDraftVersion: string;
    configStatus: string;
    payloadJson: unknown;
  } | null>(null);
  const [showDraftPreview, setShowDraftPreview] = useState(true);

  // Inventory filter, details drawer, publish confirmation modal, & placement map modal
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryGameFilter, setInventoryGameFilter] = useState('');
  const [inventoryStatusFilter, setInventoryStatusFilter] = useState<
    'ALL' | 'UNMAPPED' | 'ZERO_IMPRESSIONS' | 'ACTIVE_DELIVERY' | 'UNUSED' | 'MAPPED'
  >('ALL');
  const [unitSummary, setUnitSummary] = useState<{
    totalUnits: number;
    unmappedUnits: number;
    unlinkedGameUnits: number;
    zeroImpressionUnits: number;
    activeDeliveryUnits: number;
    writeAccessStatus: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [detailUnit, setDetailUnit] = useState<AdMobAdUnitDto | null>(null);
  const [mapUnitTarget, setMapUnitTarget] = useState<AdMobAdUnitDto | null>(null);
  const [mapTargetGameId, setMapTargetGameId] = useState('');
  const [mapTargetPlacementKey, setMapTargetPlacementKey] = useState('');
  const [mapTargetCooldown, setMapTargetCooldown] = useState('');
  const [mapTargetMaxPerSession, setMapTargetMaxPerSession] = useState('');
  const [mappingPlacement, setMappingPlacement] = useState(false);
  const [publishPreview, setPublishPreview] = useState<PublishPreviewDto | null>(null);
  const [publishNotes, setPublishNotes] = useState('');
  const [loadingPublishPreview, setLoadingPublishPreview] = useState(false);
  const [publishingConfig, setPublishingConfig] = useState(false);
  const [busyActionUnitId, setBusyActionUnitId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDetailUnit(null);
        setMapUnitTarget(null);
        setPublishPreview(null);
        setDisconnectTarget(null);
        setAppDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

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
        apiRequest<{
          summary?: {
            totalUnits: number;
            unmappedUnits: number;
            unlinkedGameUnits: number;
            zeroImpressionUnits: number;
            activeDeliveryUnits: number;
            writeAccessStatus: string;
          };
          items: AdMobAdUnitDto[];
        }>('/api/v1/publisher/admob/ad-units'),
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
      setUnitSummary(unitRes.summary ?? null);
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

  function isGameplayBannerKey(placementKey: string, adFormat: string): boolean {
    if (adFormat !== 'BANNER') return false;
    return /(gameplay|in[_-]?game|match[_-]?banner|board[_-]?banner|active[_-]?play)/i.test(
      placementKey,
    );
  }

  async function handleCreateAdUnit(event: FormEvent) {
    event.preventDefault();
    if (creatingUnit) return;
    setCreatingUnit(true);
    setCreatedUnitResult(null);
    setActionBanner(null);
    try {
      const res = await apiRequest<{
        idempotentReplay?: boolean;
        adUnit: {
          id: string;
          googleAdUnitId: string;
          resourceName: string;
          platform?: string;
        };
        placement: {
          id: string;
          placementKey: string;
          gameId: string;
          gameDisplayName: string;
        };
        configDraft: {
          id: string;
          versionNumber: string;
          status: string;
          payloadJson: unknown;
        };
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
        platform: res.adUnit.platform ?? selectedUnitApp?.platform ?? 'ANDROID',
        gameId: res.placement.gameId,
        gameDisplayName: res.placement.gameDisplayName,
        placementKey: res.placement.placementKey,
        configDraftId: res.configDraft.id,
        configDraftVersion: res.configDraft.versionNumber,
        configStatus: res.configDraft.status,
        payloadJson: res.configDraft.payloadJson,
      });
      setShowDraftPreview(true);
      setActionBanner({
        tone: 'ok',
        title: res.idempotentReplay
          ? 'Ad Unit Creation Replay Confirmed'
          : 'Real Google Ad Unit Created',
        detail: `Google returned ${res.adUnit.googleAdUnitId}. Mapped to ${res.placement.placementKey} and staged config draft v${res.configDraft.versionNumber}.`,
      });
      await loadAll();
    } catch (err) {
      const isForbidden = err instanceof ApiError && err.status === 403;
      setActionBanner({
        tone: isForbidden ? 'warn' : 'bad',
        title: isForbidden
          ? 'Creation Unavailable for Connected Account (403)'
          : 'Ad Unit Creation Failed',
        detail: isForbidden
          ? `${err instanceof Error ? err.message : 'Google rejected creation.'} Authorize Full Monetization permissions or confirm Google write access — no fake ad unit was created.`
          : err instanceof Error
            ? err.message
            : 'Unable to create AdMob ad unit.',
      });
    } finally {
      setCreatingUnit(false);
    }
  }

  async function handleMapUnitPlacement(event: FormEvent) {
    event.preventDefault();
    if (!mapUnitTarget || mappingPlacement) return;
    setMappingPlacement(true);
    setModalError(null);
    try {
      const res = await apiRequest<{
        placement: { placementKey: string };
        configDraft?: { versionNumber: string };
      }>(`/api/v1/publisher/admob/ad-units/${mapUnitTarget.id}/map-placement`, {
        method: 'POST',
        body: JSON.stringify({
          gameId: mapTargetGameId,
          placementKey: mapTargetPlacementKey.trim(),
          ...(mapTargetCooldown.trim() !== ''
            ? { cooldownSeconds: Number(mapTargetCooldown) }
            : {}),
          ...(mapTargetMaxPerSession.trim() !== ''
            ? { maxPerSession: Number(mapTargetMaxPerSession) }
            : {}),
          isPrimary: true,
          createConfigDraft: true,
        }),
      });
      setMapUnitTarget(null);
      setMapTargetCooldown('');
      setMapTargetMaxPerSession('');
      setActionBanner({
        tone: 'ok',
        title: 'ESS Placement Mapped & Config Draft Staged',
        detail: res.configDraft
          ? `Mapped to ${res.placement.placementKey} and generated config draft v${res.configDraft.versionNumber}.`
          : `Mapped to ${res.placement.placementKey}.`,
      });
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to map placement.';
      setModalError(msg);
      setActionBanner({
        tone: 'bad',
        title: 'Placement Mapping Failed',
        detail: msg,
      });
    } finally {
      setMappingPlacement(false);
    }
  }

  async function handleGenerateDraft(unit: AdMobAdUnitDto) {
    const gameId =
      unit.placementMappings[0]?.placement.gameId ?? unit.adMobApp.game?.id ?? null;
    if (!gameId) {
      setActionBanner({
        tone: 'warn',
        title: 'Map Game Before Generating Config Draft',
        detail: 'Assign this Google ad unit to an ESS game and placement key first.',
      });
      return;
    }
    setBusyActionUnitId(unit.id);
    setActionBanner(null);
    try {
      const draft = await apiRequest<{ id: string; versionNumber: string }>(
        `/api/v1/publisher/remote-config/games/${gameId}/draft`,
        {
          method: 'POST',
          body: JSON.stringify({
            notes: `Generated from AdMob Studio for ${unit.displayName}`,
          }),
        },
      );
      setActionBanner({
        tone: 'ok',
        title: 'Remote Config Draft Generated',
        detail: `Staged draft v${draft.versionNumber} for ${unit.adMobApp.game?.displayName ?? 'mapped game'}. Review checks and publish when ready.`,
      });
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'Draft Generation Failed',
        detail: err instanceof Error ? err.message : 'Unable to generate config draft.',
      });
    } finally {
      setBusyActionUnitId(null);
    }
  }

  async function openPublishModal(gameId: string, preferredNotes?: string) {
    setLoadingPublishPreview(true);
    setModalError(null);
    setActionBanner(null);
    try {
      const preview = await apiRequest<PublishPreviewDto>(
        `/api/v1/publisher/remote-config/games/${gameId}/publish-preview`,
      );
      setPublishPreview(preview);
      setPublishNotes(preferredNotes ?? preview.candidateVersion?.notes ?? '');
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'Unable to Load Publish Validation Checks',
        detail: err instanceof Error ? err.message : 'Failed to verify game configuration.',
      });
    } finally {
      setLoadingPublishPreview(false);
    }
  }

  async function handleConfirmPublish() {
    if (!publishPreview?.candidateVersion || publishingConfig) return;
    setPublishingConfig(true);
    setModalError(null);
    try {
      const published = await apiRequest<{
        versionNumber?: string;
        publishedAt?: string;
      }>(`/api/v1/publisher/remote-config/versions/${publishPreview.candidateVersion.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          ttlHours: 720,
          emergencyBypassApproval: true,
          notes: publishNotes.trim() || 'Published from AdMob Studio',
        }),
      });
      const publishedVersion = published.versionNumber ?? publishPreview.candidateVersion.versionNumber;
      const gameName = publishPreview.game.displayName;
      setPublishPreview(null);
      setActionBanner({
        tone: 'ok',
        title: `Published Config v${publishedVersion} to ${gameName}`,
        detail: 'Signed configuration is now active for Unity game bootstrap requests. Runtime remains NOT VERIFIED until a game client acknowledges application.',
      });
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to publish configuration.';
      setModalError(msg);
    } finally {
      setPublishingConfig(false);
    }
  }

  async function handleTogglePlacement(unit: AdMobAdUnitDto) {
    const primaryMapping = unit.placementMappings[0];
    if (!primaryMapping) {
      setActionBanner({
        tone: 'warn',
        title: 'No ESS Placement Mapped',
        detail: 'Map this Google AdMob unit to an ESS placement before toggling delivery.',
      });
      return;
    }
    const nextEnabled = !primaryMapping.placement.enabled;
    setBusyActionUnitId(unit.id);
    setActionBanner(null);
    try {
      await apiRequest(`/api/v1/publisher/ad-controls/placements/${primaryMapping.placement.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: nextEnabled,
          cooldownSeconds: primaryMapping.placement.cooldownSeconds ?? null,
          maxPerSession: primaryMapping.placement.maxPerSession ?? null,
        }),
      });
      setActionBanner({
        tone: 'ok',
        title: nextEnabled ? 'ESS Placement Enabled' : 'ESS Placement Disabled Locally',
        detail: nextEnabled
          ? `Enabled ESS delivery for placement ${primaryMapping.placement.placementKey}. Stage and publish config to push live.`
          : `Disabled ESS placement ${primaryMapping.placement.placementKey}. The Google AdMob unit itself remains untouched in Google AdMob.`,
      });
      await loadAll();
    } catch (err) {
      setActionBanner({
        tone: 'bad',
        title: 'Placement Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to toggle placement.',
      });
    } finally {
      setBusyActionUnitId(null);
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
      !inventoryGameFilter ||
      unit.adMobApp.game?.id === inventoryGameFilter ||
      unit.placementMappings.some((m) => m.placement.gameId === inventoryGameFilter);
    const q = inventorySearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      unit.displayName.toLowerCase().includes(q) ||
      unit.googleAdUnitId.toLowerCase().includes(q) ||
      unit.placementMappings.some((m) => m.placement.placementKey.toLowerCase().includes(q));
    const matchesStatus =
      inventoryStatusFilter === 'ALL'
        ? true
        : inventoryStatusFilter === 'UNMAPPED'
          ? unit.mappingStatus === 'NOT_MAPPED'
          : inventoryStatusFilter === 'MAPPED'
            ? unit.mappingStatus === 'MAPPED'
            : inventoryStatusFilter === 'ZERO_IMPRESSIONS'
              ? Boolean(unit.isZeroImpressions30d)
              : inventoryStatusFilter === 'ACTIVE_DELIVERY'
                ? !unit.isZeroImpressions30d
                : unit.mappingStatus === 'NOT_MAPPED' || Boolean(unit.isZeroImpressions30d);
    return matchesGame && matchesSearch && matchesStatus;
  });

  const appsForSelectedAccount = apps.filter(
    (app) => !unitAccountId || app.adMobAccountId === unitAccountId,
  );
  const selectedAccount =
    allAccounts.find((a) => a.id === unitAccountId) ?? allAccounts[0] ?? null;
  const selectedAccountConnection =
    connections.find((c) => c.adMobAccounts.some((a) => a.id === unitAccountId)) ?? null;
  const selectedUnitApp =
    appsForSelectedAccount.find((a) => a.id === unitAppId) ?? appsForSelectedAccount[0] ?? null;
  const selectedUnitGame = games.find((g) => g.id === unitGameId) ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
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
            <div className="flex min-w-0 flex-col gap-4">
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
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0 sm:flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <b className="min-w-0 break-all text-base">{conn.googleAccountEmail}</b>
                              <StatusBadge status={conn.status} />
                            </div>
                            <p className="mt-1 break-words text-xs text-[var(--muted)]">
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
                                className="min-w-0 rounded-xl bg-[var(--surface)] p-3.5 text-sm"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="mono min-w-0 break-all font-bold">{acc.publisherId}</span>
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
                                id={`app-map-game-${app.id}`}
                                name={`appMapGame_${app.id}`}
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
                    Submits directly to your connected Google AdMob publisher account, persists the real returned Google Ad Unit ID, maps the ESS game placement per platform, and stages a Remote Configuration draft.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('inventory')}
                  className="ess-btn"
                >
                  Open Inventory ({adUnits.length})
                </button>
              </div>

              {selectedAccount && (
                <div
                  className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-sm ${
                    selectedAccountConnection?.hasMonetizationScope &&
                    selectedAccount.writeAccessStatus !== 'LIMITED_403'
                      ? 'bg-[var(--mint-s)] text-[var(--mint)]'
                      : 'bg-[var(--sun-s)] text-[#8a5200]'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-bold">
                      <span>Publisher {selectedAccount.publisherId}</span>
                      <span>· {selectedAccount.currencyCode}</span>
                      <StatusBadge
                        status={
                          selectedAccountConnection?.hasMonetizationScope &&
                          selectedAccount.writeAccessStatus !== 'LIMITED_403'
                            ? 'CONNECTED'
                            : 'LIMITED_ACCESS'
                        }
                        label={
                          selectedAccountConnection?.hasMonetizationScope &&
                          selectedAccount.writeAccessStatus !== 'LIMITED_403'
                            ? 'Monetization Write Ready'
                            : selectedAccountConnection?.hasMonetizationScope
                              ? 'Limited Write Access (Google 403)'
                              : 'Read-Only Scope'
                        }
                      />
                    </div>
                    <p className="m-0 text-xs opacity-90">
                      {selectedAccountConnection?.googleAccountEmail ?? 'Connected account'} ·{' '}
                      {selectedAccountConnection?.hasMonetizationScope
                        ? selectedAccount.writeAccessStatus === 'LIMITED_403'
                          ? 'OAuth scope admob.monetization is granted, but Google AdMob returned 403 Limited Access for write/mediation endpoints on this publisher account. Read-only inventory, reporting & local ESS placement controls remain active.'
                          : 'Google AdMob creation permissions granted.'
                        : 'Google requires full monetization permission (admob.monetization) to create new units. Read-only inventory & revenue remain available.'}
                    </p>
                  </div>
                  {canConnect && !selectedAccountConnection?.hasMonetizationScope && (
                    <button
                      type="button"
                      onClick={() => void startGoogleOAuth('MONETIZATION')}
                      className="ess-btn ess-btn-pri"
                    >
                      <Link2 className="h-4 w-4 shrink-0" />
                      Authorize Full Monetization
                    </button>
                  )}
                </div>
              )}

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
                        name="adMobAccountId"
                        value={unitAccountId}
                        onChange={(e) => {
                          const nextAccId = e.target.value;
                          setUnitAccountId(nextAccId);
                          const firstMatchingApp = apps.find(
                            (app) => app.adMobAccountId === nextAccId,
                          );
                          if (firstMatchingApp) {
                            setUnitAppId(firstMatchingApp.id);
                          }
                        }}
                        className="ess-field-select"
                        required
                      >
                        {allAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.publisherId} ({acc.currencyCode} · {acc._count.apps} apps)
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
                        name="adMobAppId"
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
                        name="gameId"
                        value={unitGameId}
                        onChange={(e) => setUnitGameId(e.target.value)}
                        className="ess-field-select"
                        required
                      >
                        {games.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.displayName} ({g.gameKey} · {g.platform})
                          </option>
                        ))}
                      </select>
                      {selectedUnitGame && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--soft)] px-3 py-2 text-xs">
                          <span className="font-bold text-[var(--ink)]">
                            {selectedUnitGame.platform}
                          </span>
                          <StatusBadge status={selectedUnitGame.status} />
                          <StatusBadge
                            status={
                              selectedUnitGame.publisherProfile?.integrationHealth ?? 'NOT_CONFIGURED'
                            }
                          />
                          <span className="text-[var(--muted)]">
                            Config ack:{' '}
                            {selectedUnitGame.lastConfigAckVersion
                              ? `v${selectedUnitGame.lastConfigAckVersion}`
                              : 'None yet'}
                          </span>
                        </div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="unit-display-name" className="mb-1.5 block text-sm font-bold">
                        4. Ad Unit Display Name
                      </label>
                      <input
                        id="unit-display-name"
                        name="displayName"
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
                        name="placementKey"
                        required
                        value={unitPlacementKey}
                        onChange={(e) => setUnitPlacementKey(e.target.value)}
                        placeholder="reward_double_coins"
                        className="ess-field-input mono"
                      />
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {[
                          'reward_double_coins',
                          'reward_revive',
                          'interstitial_round_end',
                          'app_open_launch',
                          'lobby_banner',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setUnitPlacementKey(preset)}
                            className="rounded-lg bg-[var(--soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted)] hover:bg-[var(--blue-s)] hover:text-[var(--blue-d)]"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      {isGameplayBannerKey(unitPlacementKey, unitFormat) && (
                        <div className="mt-2 rounded-xl bg-[var(--coral-s)] px-3 py-2 text-xs font-medium text-[var(--coral)]">
                          Gameplay banner policy active: active-gameplay banner placements stay locked OFF in published game configuration.
                        </div>
                      )}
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
                                ? 'border-[var(--blue)] bg-[var(--blue-s)] text-[var(--blue-d)]'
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
                <div className="mt-6 rounded-2xl border border-[var(--line)] bg-[var(--soft)] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--mint)]">
                        Real AdMob Unit Created & Mapped
                      </span>
                      <h3 className="mt-1 text-lg font-extrabold text-[var(--ink)]">
                        {createdUnitResult.gameDisplayName} ·{' '}
                        <span className="mono">{createdUnitResult.placementKey}</span>
                      </h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <code className="mono rounded-lg bg-[var(--surface)] px-2.5 py-1 font-bold text-[var(--ink)]">
                          {createdUnitResult.googleAdUnitId}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText('created-unit', createdUnitResult.googleAdUnitId)
                          }
                          className="ess-btn"
                        >
                          {copiedId === 'created-unit' ? (
                            <Check className="h-3.5 w-3.5 text-[var(--mint)]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          Copy ID
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setShowDraftPreview((prev) => !prev)}
                        className="ess-btn"
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        {showDraftPreview ? 'Hide Draft Preview' : 'Show Draft Preview'}
                      </button>
                      {canPublishConfig && (
                        <button
                          type="button"
                          disabled={loadingPublishPreview}
                          onClick={() =>
                            void openPublishModal(
                              createdUnitResult.gameId,
                              `Publish ${createdUnitResult.placementKey} (${createdUnitResult.platform})`,
                            )
                          }
                          className="ess-btn ess-btn-pri"
                        >
                          <Rocket className="h-3.5 w-3.5" />
                          Publish Configuration
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 grid gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl bg-[var(--surface)] p-3">
                      <span className="block text-[11px] text-[var(--muted)]">Google Creation</span>
                      <div className="mt-1">
                        <StatusBadge status="SUCCESS" label="SUCCESS" />
                      </div>
                    </div>
                    <div className="rounded-xl bg-[var(--surface)] p-3">
                      <span className="block text-[11px] text-[var(--muted)]">ESS Mapping</span>
                      <div className="mt-1">
                        <StatusBadge status="MAPPED" label="MAPPED" />
                      </div>
                    </div>
                    <div className="rounded-xl bg-[var(--surface)] p-3">
                      <span className="block text-[11px] text-[var(--muted)]">Configuration</span>
                      <div className="mt-1 flex items-center gap-1.5">
                        <StatusBadge
                          status={createdUnitResult.configStatus}
                          label={createdUnitResult.configStatus}
                        />
                        <span className="mono text-xs text-[var(--muted)]">
                          v{createdUnitResult.configDraftVersion}
                        </span>
                      </div>
                    </div>
                    <div className="rounded-xl bg-[var(--surface)] p-3">
                      <span className="block text-[11px] text-[var(--muted)]">Runtime</span>
                      <div className="mt-1">
                        <StatusBadge status="NOT_VERIFIED" label="NOT_VERIFIED" />
                      </div>
                    </div>
                  </div>

                  {showDraftPreview && (
                    <div className="mt-4 rounded-xl bg-[var(--surface)] p-3">
                      <span className="mb-2 block text-xs font-bold text-[var(--muted)]">
                        Auto-Generated Remote Config Draft Preview (v{createdUnitResult.configDraftVersion})
                      </span>
                      <pre className="mono m-0 max-h-60 overflow-auto text-xs text-[var(--ink)]">
                        {JSON.stringify(createdUnitResult.payloadJson, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 4. AD UNIT INVENTORY */}
          {tab === 'inventory' && (
            <div className="flex min-w-0 flex-col gap-4">
              {/* Write-Permission & Diagnostic Readiness Summary */}
              {unitSummary && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="ess-card p-4 text-xs">
                    <span className="text-[var(--muted)]">Total Ad Units</span>
                    <p className="disp mt-1 mb-0 text-2xl font-extrabold text-[var(--ink)]">
                      {unitSummary.totalUnits}
                    </p>
                  </div>
                  <div className="ess-card p-4 text-xs">
                    <span className="text-[var(--muted)]">Unmapped Placements</span>
                    <p className="disp mt-1 mb-0 text-2xl font-extrabold text-[var(--sun)]">
                      {unitSummary.unmappedUnits}
                    </p>
                  </div>
                  <div className="ess-card p-4 text-xs">
                    <span className="text-[var(--muted)]">Zero Impressions (30d)</span>
                    <p className="disp mt-1 mb-0 text-2xl font-extrabold text-[var(--coral)]">
                      {unitSummary.zeroImpressionUnits}
                    </p>
                  </div>
                  <div className="ess-card p-4 text-xs">
                    <span className="text-[var(--muted)]">Active Delivery (30d)</span>
                    <p className="disp mt-1 mb-0 text-2xl font-extrabold text-[var(--mint)]">
                      {unitSummary.activeDeliveryUnits}
                    </p>
                  </div>
                  <div className="ess-card p-4 text-xs">
                    <span className="text-[var(--muted)]">Google Write Permission</span>
                    <div className="mt-1.5">
                      <StatusBadge
                        status={
                          unitSummary.writeAccessStatus === 'LIMITED_403'
                            ? 'LIMITED_ACCESS'
                            : unitSummary.writeAccessStatus === 'AUTHORIZED'
                              ? 'HEALTHY'
                              : 'PENDING'
                        }
                        label={unitSummary.writeAccessStatus}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Diagnostic Filter Chips */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[var(--muted)]">Unit Filters:</span>
                {[
                  { id: 'ALL' as const, label: `All (${unitSummary?.totalUnits ?? adUnits.length})` },
                  { id: 'UNMAPPED' as const, label: `Unmapped (${unitSummary?.unmappedUnits ?? 0})` },
                  {
                    id: 'ZERO_IMPRESSIONS' as const,
                    label: `Zero Impressions 30d (${unitSummary?.zeroImpressionUnits ?? 0})`,
                  },
                  {
                    id: 'ACTIVE_DELIVERY' as const,
                    label: `Active Delivery (${unitSummary?.activeDeliveryUnits ?? 0})`,
                  },
                  { id: 'UNUSED' as const, label: 'Unmapped or Zero Impr' },
                  { id: 'MAPPED' as const, label: 'Mapped Only' },
                ].map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setInventoryStatusFilter(chip.id)}
                    className={`ess-btn py-1.5 text-xs ${inventoryStatusFilter === chip.id ? 'ess-btn-pri' : ''}`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              <div className="flex min-w-0 flex-wrap gap-2.5">
                <input
                  id="admob-inventory-search"
                  name="inventorySearch"
                  type="search"
                  value={inventorySearch}
                  onChange={(e) => setInventorySearch(e.target.value)}
                  placeholder="Search ad unit name, Google adUnitId, or placement..."
                  aria-label="Search ad unit inventory"
                  className="ess-input min-w-0 w-full sm:flex-1"
                />
                <select
                  id="admob-inventory-game-filter"
                  name="inventoryGameId"
                  aria-label="Filter inventory by game"
                  value={inventoryGameFilter}
                  onChange={(e) => setInventoryGameFilter(e.target.value)}
                  className="ess-select w-full max-w-full sm:w-auto"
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
                  <h2 className="m-0 text-xl font-bold">
                    Ad Unit Inventory ({filteredUnits.length})
                  </h2>
                  <span className="text-xs text-[var(--muted)]">
                    Disabling an ESS placement pauses local game delivery only; it does not modify Google AdMob inventory.
                  </span>
                </div>

                {filteredUnits.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No AdMob ad units match this filter"
                      description="Clear your search/status filters or sync an AdMob connection."
                    />
                  </div>
                ) : (
                  <div className="ess-scroll">
                    <table className="ess-table ess-table-compact">
                      <thead>
                        <tr>
                          <th>Ad Unit &amp; Google ID</th>
                          <th>ESS Game &amp; Placement</th>
                          <th>Format &amp; Config</th>
                          <th>30d Delivery</th>
                          <th className="text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredUnits.map((unit) => {
                          const primaryMapping = unit.placementMappings[0] ?? null;
                          const mappedGame =
                            primaryMapping?.placement.game ?? unit.adMobApp.game ?? null;
                          const targetGameId = mappedGame?.id ?? null;
                          const isBusy = busyActionUnitId === unit.id;

                          return (
                            <tr key={unit.id}>
                              <td>
                                <b className="block max-w-[220px] truncate">{unit.displayName}</b>
                                <span className="block max-w-[220px] truncate text-[11px] text-[var(--muted)]">
                                  {unit.adMobApp.displayName} · {unit.adMobApp.platform}
                                </span>
                                <div className="mt-1 flex items-center gap-1">
                                  <span className="mono max-w-[190px] truncate text-[11px] text-[var(--muted)]">
                                    {unit.googleAdUnitId}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void copyText(unit.id, unit.googleAdUnitId)}
                                    aria-label="Copy Google Ad Unit ID"
                                    className="rounded-md bg-[var(--soft)] p-1 hover:bg-[var(--blue-s)]"
                                  >
                                    {copiedId === unit.id ? (
                                      <Check className="h-3 w-3 text-[var(--mint)]" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                </div>
                              </td>
                              <td>
                                <span className="block text-xs font-bold text-[var(--ink)]">
                                  {mappedGame?.displayName ?? 'Unmapped game'}
                                </span>
                                {primaryMapping ? (
                                  <div className="mt-0.5">
                                    <span className="mono block text-[11px] font-semibold text-[var(--ink)]">
                                      {primaryMapping.placement.placementKey}
                                    </span>
                                    <span className="text-[11px] text-[var(--muted)]">
                                      {primaryMapping.placement.enabled ? 'Enabled' : 'Disabled in ESS'}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="mt-0.5 inline-block rounded-full bg-[var(--sun-s)] px-2 py-0.5 text-[10px] font-bold text-[#7b4900]">
                                    Unmapped placement
                                  </span>
                                )}
                              </td>
                              <td>
                                <div className="flex flex-col items-start gap-1">
                                  <span className="ess-pill ess-pill-blue text-[11px]">{unit.adFormat}</span>
                                  <StatusBadge
                                    status={unit.configStatus}
                                    label={`${unit.configStatus} · ${unit.runtimeVerification === 'VERIFIED' ? 'Verified' : 'Unverified'}`}
                                  />
                                </div>
                              </td>
                              <td className="text-xs whitespace-nowrap">
                                {unit.metrics30d?.hasData && Number(unit.metrics30d.impressions) > 0 ? (
                                  <>
                                    <b className="block text-[var(--ink)]">
                                      {Number(unit.metrics30d.impressions).toLocaleString()} impr
                                    </b>
                                    <span className="block text-[11px] text-[var(--mint)] font-bold">
                                      {unit.metrics30d.currencyCode} {unit.metrics30d.estimatedEarnings}
                                    </span>
                                  </>
                                ) : (
                                  <span className="inline-block whitespace-nowrap rounded-full bg-[var(--sun-s)] px-2 py-0.5 text-[11px] font-bold text-[#7b4900]">
                                    0 impr (30d)
                                  </span>
                                )}
                              </td>
                              <td className="text-right">
                                <div className="ml-auto flex max-w-[235px] flex-wrap justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setDetailUnit(unit)}
                                    className="ess-btn px-2.5 py-1 text-[11px]"
                                  >
                                    <Eye className="h-3 w-3" />
                                    Details
                                  </button>
                                  {canManageGames && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setModalError(null);
                                        setMapUnitTarget(unit);
                                        setMapTargetGameId(mappedGame?.id ?? games[0]?.id ?? '');
                                        setMapTargetPlacementKey(
                                          primaryMapping?.placement.placementKey ?? '',
                                        );
                                        setMapTargetCooldown(
                                          primaryMapping?.placement.cooldownSeconds != null
                                            ? String(primaryMapping.placement.cooldownSeconds)
                                            : '',
                                        );
                                        setMapTargetMaxPerSession(
                                          primaryMapping?.placement.maxPerSession != null
                                            ? String(primaryMapping.placement.maxPerSession)
                                            : '',
                                        );
                                      }}
                                      className="ess-btn px-2.5 py-1 text-[11px]"
                                    >
                                      Edit Mapping
                                    </button>
                                  )}
                                  {targetGameId && (canManageAdsPolicy || canPublishConfig) && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleGenerateDraft(unit)}
                                      className="ess-btn px-2.5 py-1 text-[11px]"
                                    >
                                      <FileCode2 className="h-3 w-3" />
                                      Draft
                                    </button>
                                  )}
                                  {targetGameId && canPublishConfig && (
                                    <button
                                      type="button"
                                      disabled={loadingPublishPreview}
                                      onClick={() => void openPublishModal(targetGameId)}
                                      className="ess-btn ess-btn-pri px-2.5 py-1 text-[11px]"
                                    >
                                      <Rocket className="h-3 w-3" />
                                      Publish
                                    </button>
                                  )}
                                  {primaryMapping && canManageAdsPolicy && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      title="Pauses local ESS placement delivery only; Google AdMob ad unit remains active"
                                      onClick={() => void handleTogglePlacement(unit)}
                                      className={`ess-btn px-2.5 py-1 text-[11px] ${primaryMapping.placement.enabled ? 'ess-btn-danger' : ''}`}
                                    >
                                      {primaryMapping.placement.enabled ? (
                                        <>
                                          <PauseCircle className="h-3 w-3" />
                                          Disable ESS
                                        </>
                                      ) : (
                                        <>
                                          <PlayCircle className="h-3 w-3" />
                                          Enable ESS
                                        </>
                                      )}
                                    </button>
                                  )}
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
                    {(
                      [
                        { label: 'List Mediation Groups', key: 'listGroups' },
                        { label: 'Create / Patch Mediation Groups', key: 'createAndPatchGroups' },
                        { label: 'List Ad Sources', key: 'listAdSources' },
                        { label: 'Create Ad Unit Mappings', key: 'createAdUnitMappings' },
                      ] as const
                    ).map((item) => {
                      const raw = mediation.capabilities[item.key] ?? 'PENDING';
                      const status =
                        raw === 'SUPPORTED' || raw === 'AUTHORIZED_WITH_MONETIZATION_SCOPE'
                          ? 'HEALTHY'
                          : raw === 'LIMITED_ACCESS_403_HANDLED'
                            ? 'LIMITED_ACCESS'
                            : 'PENDING';
                      const badge =
                        raw === 'SUPPORTED'
                          ? 'Supported'
                          : raw === 'AUTHORIZED_WITH_MONETIZATION_SCOPE'
                            ? 'Authorized (Monetization Scope)'
                            : raw === 'LIMITED_ACCESS_403_HANDLED'
                              ? 'Limited Access (403 Handled)'
                              : 'Requires Scope / Connection';
                      return { label: item.label, status, badge };
                    }).map((cap) => (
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
                <h3 className="m-0 text-lg font-bold">Configured Ad Sources</h3>
                {!mediation || mediation.adSourcesByAccount.length === 0 ? (
                  <div className="mt-4">
                    <EmptyState
                      title="No AdMob accounts loaded"
                      description="Connect a Google AdMob account to inspect available mediation ad sources."
                    />
                  </div>
                ) : (
                  <div className="mt-3 flex flex-col gap-3">
                    {mediation.adSourcesByAccount.map((acc) => (
                      <div key={acc.publisherId} className="rounded-2xl bg-[var(--soft)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="mono font-bold text-[var(--ink)]">{acc.publisherId}</span>
                          <span className="text-xs text-[var(--muted)]">
                            {acc.error ? 'Sync error' : `${acc.sources.length} ad source(s)`}
                          </span>
                        </div>
                        {acc.error ? (
                          <p className="mt-2 mb-0 text-xs text-[var(--coral)]">{acc.error}</p>
                        ) : acc.sources.length === 0 ? (
                          <p className="mt-2 mb-0 text-xs text-[var(--muted)]">
                            No mediation ad sources returned for this account.
                          </p>
                        ) : (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {acc.sources.map((src) => (
                              <span
                                key={src.name}
                                className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--ink)] ring-1 ring-[var(--line)]"
                              >
                                {src.title}
                              </span>
                            ))}
                          </div>
                        )}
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
                  <table className="ess-table ess-table-compact">
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Status</th>
                        <th>Rows</th>
                        <th>Duration</th>
                        <th>Error</th>
                        <th>Started</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syncRuns.map((run) => (
                        <tr key={run.id}>
                          <td className="mono text-xs">{run.jobType}</td>
                          <td>
                            <StatusBadge status={run.status} />
                          </td>
                          <td className="mono">{run.rowsProcessed}</td>
                          <td className="mono text-xs text-[var(--muted)]">
                            {run.durationMs !== null && run.durationMs !== undefined ? `${run.durationMs} ms` : '—'}
                          </td>
                          <td className="text-xs text-[var(--coral)]">
                            {run.errorMessage ? `${run.errorCode ? `${run.errorCode}: ` : ''}${run.errorMessage}` : '—'}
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
        <>
          <div
            className="ess-scrim is-open"
            onClick={() => setAppDrawerOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Create AdMob Application"
            className="ess-drawer is-open"
          >
            <header className="flex items-center justify-between px-6 pt-5 pb-2">
              <h3 className="m-0 text-xl font-bold">Create AdMob Application</h3>
              <button
                type="button"
                aria-label="Close create application drawer"
                onClick={() => setAppDrawerOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <form
              onSubmit={handleCreateApp}
              className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-6 py-3"
            >
              <div>
                <label htmlFor="create-app-account" className="mb-1 block text-sm font-bold">
                  AdMob Account *
                </label>
                <select
                  id="create-app-account"
                  name="adMobAccountId"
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

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="create-app-platform" className="mb-1 block text-sm font-bold">
                    Platform *
                  </label>
                  <select
                    id="create-app-platform"
                    name="platform"
                    value={appPlatform}
                    onChange={(e) => setAppPlatform(e.target.value as 'ANDROID' | 'IOS')}
                    className="ess-field-select"
                  >
                    <option value="ANDROID">ANDROID</option>
                    <option value="IOS">IOS</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="create-app-link-type" className="mb-1 block text-sm font-bold">
                    Store Status
                  </label>
                  <select
                    id="create-app-link-type"
                    name="linkType"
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
                  <label htmlFor="create-app-display-name" className="mb-1 block text-sm font-bold">
                    App Display Name *
                  </label>
                  <input
                    id="create-app-display-name"
                    name="displayName"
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
                  <label htmlFor="create-app-store-id" className="mb-1 block text-sm font-bold">
                    Package / Store App ID *
                  </label>
                  <input
                    id="create-app-store-id"
                    name="appStoreId"
                    required
                    value={appStoreId}
                    onChange={(e) => setAppStoreId(e.target.value)}
                    placeholder="com.ess.ludovibe"
                    className="ess-field-input mono"
                  />
                </div>
              )}

              <div>
                <label htmlFor="create-app-game" className="mb-1 block text-sm font-bold">
                  Map to ESS Game (optional)
                </label>
                <select
                  id="create-app-game"
                  name="gameId"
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

              <label
                htmlFor="create-app-confirm"
                className="flex items-start gap-2 rounded-2xl bg-[var(--soft)] p-3 text-xs font-medium"
              >
                <input
                  id="create-app-confirm"
                  name="confirmed"
                  type="checkbox"
                  checked={appConfirmed}
                  onChange={(e) => setAppConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm creating this real application in Google AdMob (limited-access accounts will fail safely without creating fake apps).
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
        </>
      )}

      {/* Ad Unit Details Drawer */}
      {detailUnit && (
        <>
          <div
            className="ess-scrim is-open"
            onClick={() => setDetailUnit(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Ad Unit Details"
            className="ess-drawer is-open"
          >
            <header className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
              <div className="min-w-0">
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                  AdMob Ad Unit Details
                </span>
                <h3 className="m-0 truncate text-lg font-extrabold">{detailUnit.displayName}</h3>
              </div>
              <button
                type="button"
                aria-label="Close ad unit details drawer"
                onClick={() => setDetailUnit(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-sm">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-[var(--soft)] p-3">
                  <span className="block text-[11px] text-[var(--muted)]">Google Creation</span>
                  <div className="mt-1">
                    <StatusBadge
                      status={detailUnit.googleCreationStatus}
                      label={detailUnit.googleCreationStatus === 'FAILED' ? 'FAILED' : 'SUCCESS'}
                    />
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--soft)] p-3">
                  <span className="block text-[11px] text-[var(--muted)]">ESS Mapping</span>
                  <div className="mt-1">
                    <StatusBadge status={detailUnit.mappingStatus} label={detailUnit.mappingStatus} />
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--soft)] p-3">
                  <span className="block text-[11px] text-[var(--muted)]">Configuration</span>
                  <div className="mt-1 flex items-center gap-1.5">
                    <StatusBadge status={detailUnit.configStatus} label={detailUnit.configStatus} />
                    {detailUnit.latestGameConfig && (
                      <span className="mono text-xs text-[var(--muted)]">
                        v{detailUnit.latestGameConfig.versionNumber}
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--soft)] p-3">
                  <span className="block text-[11px] text-[var(--muted)]">Runtime</span>
                  <div className="mt-1">
                    <StatusBadge
                      status={detailUnit.runtimeVerification}
                      label={detailUnit.runtimeVerification}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2 rounded-2xl border border-[var(--line)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--muted)]">Google Ad Unit ID</span>
                  <button
                    type="button"
                    onClick={() => void copyText('drawer-unit-id', detailUnit.googleAdUnitId)}
                    className="ess-btn"
                  >
                    {copiedId === 'drawer-unit-id' ? (
                      <Check className="h-3.5 w-3.5 text-[var(--mint)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy ID
                  </button>
                </div>
                <code className="mono block break-all rounded-xl bg-[var(--soft)] p-2.5 text-xs font-bold">
                  {detailUnit.googleAdUnitId}
                </code>
                <div className="grid grid-cols-1 gap-3 pt-1 text-xs sm:grid-cols-2">
                  <div className="min-w-0">
                    <span className="block text-[var(--muted)]">Publisher ID</span>
                    <b className="mono break-all">{detailUnit.adMobAccount.publisherId}</b>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[var(--muted)]">Platform &amp; Format</span>
                    <b>
                      {detailUnit.adMobApp.platform} · {detailUnit.adFormat}
                    </b>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[var(--muted)]">Google App</span>
                    <b className="block break-words">{detailUnit.adMobApp.displayName}</b>
                    <span className="mono block break-all text-[11px] text-[var(--muted)]">
                      {detailUnit.adMobApp.googleAppId}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[var(--muted)]">Created By</span>
                    <b className="block break-all">{detailUnit.createdByEmail ?? 'Synced from Google'}</b>
                    <span className="block text-[11px] text-[var(--muted)]">
                      {formatRelativeDate(detailUnit.createdAt)}
                    </span>
                  </div>
                </div>
                {detailUnit.adFormat === 'REWARDED' && detailUnit.rewardItem && (
                  <div className="rounded-xl bg-[var(--soft)] px-3 py-2 text-xs">
                    Reward: <b>{detailUnit.rewardAmount ?? 1}</b> × <b>{detailUnit.rewardItem}</b>
                  </div>
                )}
                {detailUnit.description && (
                  <p className="m-0 text-xs text-[var(--muted)]">{detailUnit.description}</p>
                )}
                <p className="m-0 text-[11px] text-[var(--muted)]">
                  {detailUnit.googleCapabilities.reason}
                </p>
              </div>

              <div className="space-y-2">
                <b className="block text-xs uppercase tracking-wider text-[var(--muted)]">
                  Mapped ESS Placements ({detailUnit.placementMappings.length})
                </b>
                {detailUnit.placementMappings.length === 0 ? (
                  <div className="rounded-xl bg-[var(--soft)] p-3 text-xs text-[var(--muted)]">
                    No ESS placement mapped yet. Use Edit ESS Mapping below to connect a game &amp; placement key.
                  </div>
                ) : (
                  detailUnit.placementMappings.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[var(--soft)] px-3 py-2 text-xs"
                    >
                      <div>
                        <b className="mono block text-[var(--ink)]">{m.placement.placementKey}</b>
                        <span className="text-[var(--muted)]">
                          {m.placement.game?.displayName ?? detailUnit.adMobApp.game?.displayName ?? 'ESS Game'} ·{' '}
                          {m.placement.enabled ? 'Enabled' : 'Disabled in ESS'}
                        </span>
                      </div>
                      <StatusBadge
                        status={m.placement.enabled ? 'ACTIVE' : 'DISABLED'}
                        label={m.placement.enabled ? 'Active' : 'ESS Paused'}
                      />
                    </div>
                  ))
                )}
              </div>

              {detailUnit.latestGameConfig && (
                <div className="space-y-1.5">
                  <b className="block text-xs uppercase tracking-wider text-[var(--muted)]">
                    Latest Remote Config Snapshot (v{detailUnit.latestGameConfig.versionNumber})
                  </b>
                  <pre className="mono m-0 max-h-52 overflow-auto rounded-xl bg-[var(--soft)] p-3 text-[11px] text-[var(--ink)]">
                    {JSON.stringify(detailUnit.latestGameConfig.payloadJson, null, 2)}
                  </pre>
                </div>
              )}
            </div>

            <footer className="flex flex-wrap justify-end gap-2 border-t border-[var(--line)] px-6 py-4">
              {canManageGames && (
                <button
                  type="button"
                  onClick={() => {
                    const current = detailUnit;
                    const primary = current.placementMappings[0];
                    setDetailUnit(null);
                    setModalError(null);
                    setMapUnitTarget(current);
                    setMapTargetGameId(
                      primary?.placement.gameId ?? current.adMobApp.game?.id ?? games[0]?.id ?? '',
                    );
                    setMapTargetPlacementKey(primary?.placement.placementKey ?? '');
                    setMapTargetCooldown(
                      primary?.placement.cooldownSeconds != null
                        ? String(primary.placement.cooldownSeconds)
                        : '',
                    );
                    setMapTargetMaxPerSession(
                      primary?.placement.maxPerSession != null
                        ? String(primary.placement.maxPerSession)
                        : '',
                    );
                  }}
                  className="ess-btn"
                >
                  Edit ESS Mapping
                </button>
              )}
              {(detailUnit.placementMappings[0]?.placement.gameId ?? detailUnit.adMobApp.game?.id) &&
                (canManageAdsPolicy || canPublishConfig) && (
                  <button
                    type="button"
                    disabled={busyActionUnitId === detailUnit.id}
                    onClick={() => void handleGenerateDraft(detailUnit)}
                    className="ess-btn"
                  >
                    Generate Config Draft
                  </button>
                )}
              {(detailUnit.placementMappings[0]?.placement.gameId ?? detailUnit.adMobApp.game?.id) &&
                canPublishConfig && (
                  <button
                    type="button"
                    disabled={loadingPublishPreview}
                    onClick={() => {
                      const gid =
                        detailUnit.placementMappings[0]?.placement.gameId ??
                        detailUnit.adMobApp.game?.id;
                      setDetailUnit(null);
                      if (gid) void openPublishModal(gid);
                    }}
                    className="ess-btn ess-btn-pri"
                  >
                    <Rocket className="h-3.5 w-3.5" />
                    Publish
                  </button>
                )}
            </footer>
          </div>
        </>
      )}

      {/* Map Placement Modal */}
      {mapUnitTarget && (
        <>
          <div
            className="ess-scrim is-open"
            onClick={() => setMapUnitTarget(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Edit ESS Placement Mapping"
            className="ess-modal is-open"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="m-0 text-xl font-extrabold">Edit ESS Placement Mapping</h3>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Connect <code className="mono">{mapUnitTarget.googleAdUnitId}</code> (
                  <b>{mapUnitTarget.adMobApp.platform}</b> · <b>{mapUnitTarget.adFormat}</b>) to an ESS placement. Android and iOS ad units can share the same placement key safely.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close mapping dialog"
                onClick={() => setMapUnitTarget(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 rounded-xl bg-[var(--coral-s)] px-3 py-2 text-xs font-medium text-[var(--coral)]">
                {modalError}
              </div>
            )}

            <form onSubmit={handleMapUnitPlacement} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="map-unit-game" className="mb-1 block text-sm font-bold">
                  ESS Game
                </label>
                <select
                  id="map-unit-game"
                  name="gameId"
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
                <label htmlFor="map-unit-key" className="mb-1 block text-sm font-bold">
                  ESS Placement Key
                </label>
                <input
                  id="map-unit-key"
                  name="placementKey"
                  required
                  value={mapTargetPlacementKey}
                  onChange={(e) => setMapTargetPlacementKey(e.target.value)}
                  placeholder="reward_double_coins"
                  className="ess-field-input mono"
                />
                {isGameplayBannerKey(mapTargetPlacementKey, mapUnitTarget.adFormat) && (
                  <p className="mt-1 text-xs font-medium text-[var(--coral)]">
                    Active gameplay banners remain hard-locked OFF when published.
                  </p>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="map-unit-cooldown" className="mb-1 block text-xs font-bold">
                    Cooldown Seconds (optional)
                  </label>
                  <input
                    id="map-unit-cooldown"
                    name="cooldownSeconds"
                    type="number"
                    min={0}
                    max={86400}
                    value={mapTargetCooldown}
                    onChange={(e) => setMapTargetCooldown(e.target.value)}
                    placeholder="Inherit game policy"
                    className="ess-field-input"
                  />
                </div>
                <div>
                  <label htmlFor="map-unit-cap" className="mb-1 block text-xs font-bold">
                    Session / Daily Cap (optional)
                  </label>
                  <input
                    id="map-unit-cap"
                    name="maxPerSession"
                    type="number"
                    min={0}
                    max={100}
                    value={mapTargetMaxPerSession}
                    onChange={(e) => setMapTargetMaxPerSession(e.target.value)}
                    placeholder="Inherit game policy"
                    className="ess-field-input"
                  />
                </div>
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
                  {mappingPlacement ? 'Saving...' : 'Save Mapping & Stage Draft'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* Publish Confirmation Modal */}
      {publishPreview && (
        <>
          <div
            className="ess-scrim is-open"
            onClick={() => setPublishPreview(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Publish Remote Configuration Confirmation"
            className="ess-modal is-open"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="m-0 text-xl font-extrabold">
                  Publish Configuration — {publishPreview.game.displayName}
                </h3>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Review pre-publish policy checks and payload snapshot before publishing live.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close publish confirmation"
                onClick={() => setPublishPreview(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {[
                { key: 'gameRegistered', label: 'ESS Game Registered' },
                { key: 'gameMappingOk', label: 'Placement Mappings Valid' },
                { key: 'adUnitIdsValid', label: 'Google Ad Unit IDs Present' },
                { key: 'adMobPolicyOk', label: 'AdMob Policy Ready' },
                { key: 'gameplayBannerLockedOff', label: 'Gameplay Banners Locked OFF' },
                { key: 'signingReady', label: 'Signature Verification Ready' },
              ].map((item) => {
                const passed =
                  publishPreview.checks[item.key as keyof PublishPreviewDto['checks']];
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[var(--soft)] px-3 py-2 text-xs font-medium"
                  >
                    <span>{item.label}</span>
                    {passed ? (
                      <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--mint)]" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--coral)]" />
                    )}
                  </div>
                );
              })}
            </div>

            {publishPreview.blockingReasons.length > 0 && (
              <div className="mt-3 rounded-xl bg-[var(--coral-s)] p-3 text-xs text-[var(--coral)]">
                <b className="block">Blocking Issues:</b>
                <ul className="mt-1 mb-0 list-disc pl-4">
                  {publishPreview.blockingReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--soft)] px-3 py-2.5 text-xs">
              <div>
                Candidate:{' '}
                <b>
                  {publishPreview.candidateVersion
                    ? `v${publishPreview.candidateVersion.versionNumber} (${publishPreview.candidateVersion.status})`
                    : 'No candidate draft found'}
                </b>
                {' · '}
                Current Live:{' '}
                <b>
                  {publishPreview.latestPublished
                    ? `v${publishPreview.latestPublished.versionNumber}`
                    : 'None yet'}
                </b>
              </div>
              <StatusBadge
                status={publishPreview.runtimeVerification}
                label={`Runtime: ${publishPreview.runtimeVerification}`}
              />
            </div>

            {publishPreview.candidateVersion && (
              <div className="mt-3">
                <span className="mb-1 block text-xs font-bold text-[var(--muted)]">
                  Candidate Payload Preview
                </span>
                <pre className="mono m-0 max-h-44 overflow-auto rounded-xl bg-[var(--soft)] p-3 text-[11px] text-[var(--ink)]">
                  {JSON.stringify(publishPreview.candidateVersion.payloadJson, null, 2)}
                </pre>
              </div>
            )}

            <div className="mt-3">
              <label htmlFor="publish-release-notes" className="mb-1 block text-xs font-bold">
                Publication Notes (optional)
              </label>
              <input
                id="publish-release-notes"
                name="notes"
                value={publishNotes}
                onChange={(e) => setPublishNotes(e.target.value)}
                placeholder="Approved placement rollout for Unity clients"
                className="ess-field-input"
              />
            </div>

            {modalError && (
              <div className="mt-3 rounded-xl bg-[var(--coral-s)] px-3 py-2 text-xs font-medium text-[var(--coral)]">
                {modalError}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPublishPreview(null)}
                className="ess-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !publishPreview.canPublish ||
                  !publishPreview.candidateVersion ||
                  publishingConfig
                }
                onClick={() => void handleConfirmPublish()}
                className="ess-btn ess-btn-pri"
              >
                <Rocket className="h-3.5 w-3.5" />
                {publishingConfig ? 'Publishing...' : 'Confirm & Publish to Game'}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Disconnect Confirmation Modal */}
      {disconnectTarget && (
        <>
          <div
            className="ess-scrim is-open"
            onClick={() => setDisconnectTarget(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Disconnect Google AdMob"
            className="ess-modal is-open"
          >
            <div className="flex items-center gap-2.5 text-[var(--coral)]">
              <ShieldAlert className="h-5 w-5" />
              <h3 className="m-0 text-xl font-extrabold text-[var(--ink)]">
                Disconnect Google AdMob?
              </h3>
            </div>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Revoke access for <strong>{disconnectTarget.googleAccountEmail}</strong>? Existing revenue history and game analytics remain preserved.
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
        </>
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
