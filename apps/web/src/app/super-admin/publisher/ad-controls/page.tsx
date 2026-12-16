'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Check, Info, RotateCcw, Save, ShieldAlert, Sliders } from 'lucide-react';
import {
  AD_INTENSITY_PRESETS,
  CREATABLE_AD_FORMATS,
  ESS_INTENSITY_DEFAULTS,
  KILL_SWITCH_SCOPES,
  PERMISSIONS,
  resolveEffectiveAdPolicy,
  type AdIntensityPreset,
  type CreatableAdFormat,
  type KillSwitchAction,
  type KillSwitchScope,
} from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { GameTile } from '@/components/shell/GameTile';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/formatters';
import type {
  AdControlPlacementDto,
  AdControlsOverviewDto,
  GameAdControlDto,
  KillSwitchEventDto,
  PaginatedResponse,
} from '@/lib/publisher-types';

const CONTROL_TABS = [
  { id: 'global', label: 'Global Controls' },
  { id: 'games', label: 'Game Controls' },
  { id: 'intensity', label: 'Ad Intensity' },
  { id: 'kill-switch', label: 'Kill Switch' },
] as const;

type ControlTab = (typeof CONTROL_TABS)[number]['id'];

const FORMAT_LABELS: Record<CreatableAdFormat, string> = {
  BANNER: 'Banner',
  INTERSTITIAL: 'Interstitial',
  REWARDED: 'Rewarded Video',
  REWARDED_INTERSTITIAL: 'Rewarded Interstitial',
  NATIVE: 'Native',
  APP_OPEN: 'App Open',
};

function parseCountryList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c)),
    ),
  ).sort();
}

function findInvalidCountryTokens(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((c) => c.trim().toUpperCase())
    .filter((c) => c.length > 0 && !/^[A-Z]{2}$/.test(c));
}

function formatKillTarget(ev: KillSwitchEventDto): string {
  switch (ev.scope) {
    case 'GLOBAL':
      return 'All ESS Games';
    case 'GAME':
      return ev.targetGameName ?? ev.targetGameKey ?? 'Single Game';
    case 'FORMAT':
      return `${ev.targetFormat ?? 'Format'}${ev.targetGameName ? ` · ${ev.targetGameName}` : ' · All Games'}`;
    case 'PLACEMENT':
      return `${ev.targetPlacementKey ?? 'Placement'}${ev.targetGameName ? ` · ${ev.targetGameName}` : ''}`;
    case 'COUNTRY':
      return `${ev.targetCountryCode ?? 'Country'}${ev.targetGameName ? ` · ${ev.targetGameName}` : ' · All Games'}`;
  }
}

function PlacementEditorRow({
  placement,
  canManage,
  globalMinCooldown,
  globalMaxSession,
  onSaved,
}: {
  placement: AdControlPlacementDto;
  canManage: boolean;
  globalMinCooldown: number;
  globalMaxSession: number;
  onSaved: (message: string) => Promise<void>;
}) {
  const [enabled, setEnabled] = useState(placement.enabled);
  const [cooldown, setCooldown] = useState(
    placement.cooldownSeconds !== null ? String(placement.cooldownSeconds) : '',
  );
  const [maxSession, setMaxSession] = useState(
    placement.maxPerSession !== null ? String(placement.maxPerSession) : '',
  );
  const [saving, setSaving] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(placement.enabled);
    setCooldown(placement.cooldownSeconds !== null ? String(placement.cooldownSeconds) : '');
    setMaxSession(placement.maxPerSession !== null ? String(placement.maxPerSession) : '');
  }, [placement]);

  const handleSave = async () => {
    setRowError(null);
    setSaving(true);
    try {
      await apiRequest(`/api/v1/publisher/ad-controls/placements/${placement.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          enabled,
          cooldownSeconds: cooldown.trim() === '' ? null : Number(cooldown),
          maxPerSession: maxSession.trim() === '' ? null : Number(maxSession),
        }),
      });
      await onSaved(`Updated placement rule for ${placement.placementKey}.`);
    } catch (err) {
      setRowError(err instanceof Error ? err.message : 'Unable to save placement rule');
    } finally {
      setSaving(false);
    }
  };

  return (
    <tr>
      <td>
        <b className="mono text-[var(--ink)]">{placement.placementKey}</b>
        <span className="block text-xs text-[var(--muted)]">{placement.displayName}</span>
        {rowError && <span className="mt-1 block text-xs font-bold text-[var(--coral)]">{rowError}</span>}
      </td>
      <td>
        <span className="ess-pill ess-pill-blue">{placement.adFormat}</span>
      </td>
      <td>
        {placement.mappedUnits.length > 0 ? (
          <span className="mono text-xs text-[var(--ink)]">
            {placement.mappedUnits[0].googleAdUnitId}
          </span>
        ) : (
          <span className="text-xs text-[var(--muted)]">Not mapped yet</span>
        )}
      </td>
      <td>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold">
          <input
            id={`placement-enabled-${placement.id}`}
            name={`placementEnabled-${placement.id}`}
            type="checkbox"
            checked={enabled}
            disabled={!canManage || saving}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 accent-[var(--blue)]"
          />
          <span>{enabled ? 'Active' : 'Disabled'}</span>
        </label>
      </td>
      <td>
        <input
          id={`placement-cooldown-${placement.id}`}
          name={`placementCooldown-${placement.id}`}
          aria-label={`Cooldown override in seconds for ${placement.placementKey}`}
          type="number"
          min={globalMinCooldown}
          max={86400}
          placeholder={`Default (min ${globalMinCooldown}s)`}
          disabled={!canManage || saving}
          value={cooldown}
          onChange={(e) => setCooldown(e.target.value)}
          className="ess-field-input min-w-[120px] py-1.5 text-xs"
        />
      </td>
      <td>
        <input
          id={`placement-cap-${placement.id}`}
          name={`placementCap-${placement.id}`}
          aria-label={`Session cap override for ${placement.placementKey}`}
          type="number"
          min={0}
          max={globalMaxSession}
          placeholder={`Default (max ${globalMaxSession})`}
          disabled={!canManage || saving}
          value={maxSession}
          onChange={(e) => setMaxSession(e.target.value)}
          className="ess-field-input min-w-[120px] py-1.5 text-xs"
        />
      </td>
      <td className="text-right">
        {canManage && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="ess-btn py-1.5 text-xs"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        )}
      </td>
    </tr>
  );
}

function AdControlsContent() {
  const searchParams = useSearchParams();
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_ADS_POLICY_READ);
  const canManage = hasPermission(PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE);
  const canKillSwitch = hasPermission(PERMISSIONS.PUBLISHER_ADS_KILL_SWITCH);

  const initialTabParam = searchParams.get('tab');
  const initialGameParam = searchParams.get('gameId');
  const validInitialTab: ControlTab =
    initialTabParam === 'games' ||
    initialTabParam === 'intensity' ||
    initialTabParam === 'kill-switch'
      ? initialTabParam
      : 'global';

  const [tab, setTab] = useState<ControlTab>(validInitialTab);
  const [data, setData] = useState<AdControlsOverviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Global form state
  const [globalAdsEnabled, setGlobalAdsEnabled] = useState(true);
  const [globalFormats, setGlobalFormats] = useState<CreatableAdFormat[]>([
    ...CREATABLE_AD_FORMATS,
  ]);
  const [globalMaxSession, setGlobalMaxSession] = useState('6');
  const [globalMinCooldown, setGlobalMinCooldown] = useState('60');
  const [globalMinRounds, setGlobalMinRounds] = useState('2');
  const [globalBlockedInput, setGlobalBlockedInput] = useState('');
  const [globalRequireUmp, setGlobalRequireUmp] = useState(true);
  const [globalChildDirected, setGlobalChildDirected] = useState(false);
  const [globalExcludePremium, setGlobalExcludePremium] = useState(true);
  const [savingGlobal, setSavingGlobal] = useState(false);

  // Selected game & editor state
  const [gameSearch, setGameSearch] = useState('');
  const [gameFilter, setGameFilter] = useState<'ALL' | 'ENABLED' | 'KILLED'>('ALL');
  const [selectedGameId, setSelectedGameId] = useState<string | null>(initialGameParam);
  const [gameAdsEnabled, setGameAdsEnabled] = useState(false);
  const [gamePreset, setGamePreset] = useState<AdIntensityPreset>('MEDIUM');
  const [gameFormats, setGameFormats] = useState<CreatableAdFormat[]>([
    'BANNER',
    'INTERSTITIAL',
    'REWARDED',
  ]);
  const [gameRounds, setGameRounds] = useState('3');
  const [gameCooldown, setGameCooldown] = useState('120');
  const [gameSessionCap, setGameSessionCap] = useState('5');
  const [gameAllowedCountries, setGameAllowedCountries] = useState('');
  const [gameBlockedCountries, setGameBlockedCountries] = useState('');
  const [gameExcludePremium, setGameExcludePremium] = useState(true);
  const [gameRequireConsent, setGameRequireConsent] = useState(true);
  const [gameRewardDailyCap, setGameRewardDailyCap] = useState('');
  const [gameRewardCooldown, setGameRewardCooldown] = useState('');
  const [gameRewardSsv, setGameRewardSsv] = useState(true);
  const [gameRewardIndependent, setGameRewardIndependent] = useState(true);
  const [savingGame, setSavingGame] = useState(false);
  const [gameFormErrors, setGameFormErrors] = useState<string[]>([]);

  // Quick intensity applier
  const [quickGameId, setQuickGameId] = useState<string>('');
  const [quickPreset, setQuickPreset] = useState<'LOW' | 'MEDIUM' | 'HIGH'>('MEDIUM');
  const [applyingPreset, setApplyingPreset] = useState(false);

  // Kill switch console + history state
  const [ksScope, setKsScope] = useState<KillSwitchScope>('GLOBAL');
  const [ksAction, setKsAction] = useState<KillSwitchAction>('ACTIVATE');
  const [ksGameId, setKsGameId] = useState<string>('');
  const [ksFormat, setKsFormat] = useState<CreatableAdFormat>('INTERSTITIAL');
  const [ksPlacementId, setKsPlacementId] = useState<string>('');
  const [ksCountry, setKsCountry] = useState<string>('');
  const [ksReason, setKsReason] = useState<string>('');
  const [ksConfirmOpen, setKsConfirmOpen] = useState(false);
  const [ksExecuting, setKsExecuting] = useState(false);
  const [ksEvents, setKsEvents] = useState<KillSwitchEventDto[]>([]);
  const [ksPage, setKsPage] = useState(1);
  const [ksTotalPages, setKsTotalPages] = useState(1);
  const [ksTotalEvents, setKsTotalEvents] = useState(0);

  const hydrateGlobalForm = useCallback((overview: AdControlsOverviewDto) => {
    const gp = overview.globalPolicy;
    setGlobalAdsEnabled(gp.adsEnabled);
    setGlobalFormats(gp.enabledFormats as CreatableAdFormat[]);
    setGlobalMaxSession(String(gp.maxAdsPerSession));
    setGlobalMinCooldown(String(gp.minCooldownSeconds));
    setGlobalMinRounds(String(gp.minGameplayIntervalRounds));
    setGlobalBlockedInput(gp.blockedCountries.join(', '));
    setGlobalRequireUmp(gp.requireUmpConsent);
    setGlobalChildDirected(gp.childDirectedDefault);
    setGlobalExcludePremium(gp.excludePremiumUsers);
  }, []);

  const hydrateGameForm = useCallback((game: GameAdControlDto) => {
    setGameAdsEnabled(game.adPolicy.adsEnabled);
    setGamePreset(
      (AD_INTENSITY_PRESETS.includes(game.adPolicy.intensityPreset as AdIntensityPreset)
        ? game.adPolicy.intensityPreset
        : 'CUSTOM') as AdIntensityPreset,
    );
    setGameFormats(game.adPolicy.enabledFormats as CreatableAdFormat[]);
    setGameRounds(String(game.adPolicy.interstitialIntervalRounds));
    setGameCooldown(String(game.adPolicy.cooldownSeconds));
    setGameSessionCap(String(game.adPolicy.sessionCap));
    setGameAllowedCountries(game.adPolicy.allowedCountries.join(', '));
    setGameBlockedCountries(game.adPolicy.blockedCountries.join(', '));
    setGameExcludePremium(game.adPolicy.excludePremiumUsers);
    setGameRequireConsent(game.adPolicy.requireConsent);
    setGameRewardDailyCap(
      game.adPolicy.customRules.rewardedDailyCap !== undefined
        ? String(game.adPolicy.customRules.rewardedDailyCap)
        : '',
    );
    setGameRewardCooldown(
      game.adPolicy.customRules.rewardedCooldownSeconds !== undefined
        ? String(game.adPolicy.customRules.rewardedCooldownSeconds)
        : '',
    );
    setGameRewardSsv(game.adPolicy.customRules.requireServerSideVerification);
    setGameRewardIndependent(game.adPolicy.customRules.allowRewardedWhenInterstitialsDisabled);
    setGameFormErrors([]);
  }, []);

  const loadKillEvents = useCallback(async (pageNum: number) => {
    const res = await apiRequest<PaginatedResponse<KillSwitchEventDto>>(
      `/api/v1/publisher/ad-controls/kill-switch/events?page=${pageNum}&pageSize=10`,
    );
    setKsEvents(res.items);
    setKsPage(res.pagination.page);
    setKsTotalPages(res.pagination.totalPages);
    setKsTotalEvents(res.pagination.total);
  }, []);

  const loadAll = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const overview = await apiRequest<AdControlsOverviewDto>('/api/v1/publisher/ad-controls');
      setData(overview);
      hydrateGlobalForm(overview);

      const firstGame =
        overview.games.find((g) => g.gameId === (selectedGameId ?? initialGameParam)) ??
        overview.games[0] ??
        null;

      if (firstGame) {
        setSelectedGameId(firstGame.gameId);
        hydrateGameForm(firstGame);
        setQuickGameId((prev) => prev || firstGame.gameId);
        setKsGameId((prev) => prev || firstGame.gameId);
      }

      const firstPlacement = overview.games.flatMap((g) => g.placements)[0];
      if (firstPlacement) {
        setKsPlacementId((prev) => prev || firstPlacement.id);
      }

      await loadKillEvents(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load advertising controls');
    } finally {
      setLoading(false);
    }
  }, [canRead, hydrateGlobalForm, hydrateGameForm, initialGameParam, loadKillEvents, selectedGameId]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setKsConfirmOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const selectedGame = useMemo(() => {
    if (!data) return null;
    return data.games.find((g) => g.gameId === selectedGameId) ?? data.games[0] ?? null;
  }, [data, selectedGameId]);

  const filteredGames = useMemo(() => {
    if (!data) return [];
    const term = gameSearch.trim().toLowerCase();
    return data.games.filter((g) => {
      const matchesSearch =
        !term ||
        g.displayName.toLowerCase().includes(term) ||
        g.gameKey.toLowerCase().includes(term);
      const matchesFilter =
        gameFilter === 'ALL'
          ? true
          : gameFilter === 'ENABLED'
            ? g.effectivePolicy.adsEnabled
            : g.adPolicy.killSwitchActive || g.effectivePolicy.killedFormats.length > 0;
      return matchesSearch && matchesFilter;
    });
  }, [data, gameFilter, gameSearch]);

  const liveEffectivePreview = useMemo(() => {
    if (!data || !selectedGame) return null;
    return resolveEffectiveAdPolicy(
      {
        adsEnabled: data.globalPolicy.adsEnabled,
        killSwitchActive: data.globalPolicy.killSwitchActive,
        enabledFormats: data.globalPolicy.enabledFormats as CreatableAdFormat[],
        killedFormats: data.globalPolicy.killedFormats as CreatableAdFormat[],
        maxAdsPerSession: data.globalPolicy.maxAdsPerSession,
        minCooldownSeconds: data.globalPolicy.minCooldownSeconds,
        minGameplayIntervalRounds: data.globalPolicy.minGameplayIntervalRounds,
        blockedCountries: data.globalPolicy.blockedCountries,
        requireUmpConsent: data.globalPolicy.requireUmpConsent,
        childDirectedDefault: data.globalPolicy.childDirectedDefault,
        excludePremiumUsers: data.globalPolicy.excludePremiumUsers,
      },
      {
        adsEnabled: gameAdsEnabled,
        killSwitchActive: selectedGame.adPolicy.killSwitchActive,
        intensityPreset: gamePreset,
        enabledFormats: gameFormats,
        killedFormats: selectedGame.adPolicy.killedFormats as CreatableAdFormat[],
        interstitialIntervalRounds: Math.max(0, Number(gameRounds) || 0),
        cooldownSeconds: Math.max(0, Number(gameCooldown) || 0),
        sessionCap: Math.max(0, Number(gameSessionCap) || 0),
        blockedCountries: parseCountryList(gameBlockedCountries),
        allowedCountries: parseCountryList(gameAllowedCountries),
        excludePremiumUsers: gameExcludePremium,
        requireConsent: gameRequireConsent,
      },
    );
  }, [
    data,
    gameAdsEnabled,
    gameAllowedCountries,
    gameBlockedCountries,
    gameCooldown,
    gameExcludePremium,
    gameFormats,
    gamePreset,
    gameRequireConsent,
    gameRounds,
    gameSessionCap,
    selectedGame,
  ]);

  const allPlacements = useMemo(() => {
    if (!data) return [];
    return data.games.flatMap((g) =>
      g.placements.map((p) => ({
        ...p,
        gameId: g.gameId,
        gameName: g.displayName,
      })),
    );
  }, [data]);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_ADS_POLICY_READ} />;
  }

  const handleSelectGame = (game: GameAdControlDto) => {
    setSelectedGameId(game.gameId);
    hydrateGameForm(game);
    setBannerError(null);
  };

  const handleSaveGlobal = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerNotice(null);
    setBannerError(null);

    const badCountries = findInvalidCountryTokens(globalBlockedInput);
    if (badCountries.length > 0) {
      setBannerError(
        `Invalid 2-letter country code(s): ${badCountries.join(', ')}. Use ISO alpha-2 codes like IN, US, GB.`,
      );
      return;
    }

    setSavingGlobal(true);
    try {
      const res = await apiRequest<{ draftedGamesCount: number }>(
        '/api/v1/publisher/ad-controls/global',
        {
          method: 'PUT',
          body: JSON.stringify({
            adsEnabled: globalAdsEnabled,
            enabledFormats: globalFormats,
            maxAdsPerSession: Number(globalMaxSession),
            minCooldownSeconds: Number(globalMinCooldown),
            minGameplayIntervalRounds: Number(globalMinRounds),
            blockedCountries: parseCountryList(globalBlockedInput),
            requireUmpConsent: globalRequireUmp,
            childDirectedDefault: globalChildDirected,
            excludePremiumUsers: globalExcludePremium,
          }),
        },
      );
      await loadAll();
      setBannerNotice(
        `Global Ad Controls saved. Staged updated configuration drafts for ${res.draftedGamesCount} active game(s).`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to save global controls');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleApplyPresetToForm = (preset: AdIntensityPreset) => {
    setGamePreset(preset);
    if (preset === 'CUSTOM' || !data) return;
    const base = ESS_INTENSITY_DEFAULTS[preset];
    const gp = data.globalPolicy;
    setGameRounds(String(Math.max(base.interstitialIntervalRounds, gp.minGameplayIntervalRounds)));
    setGameCooldown(String(Math.max(base.cooldownSeconds, gp.minCooldownSeconds)));
    setGameSessionCap(String(Math.min(base.sessionCap, gp.maxAdsPerSession)));
  };

  const handleSaveGamePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGame) return;

    setBannerNotice(null);
    setBannerError(null);
    setGameFormErrors([]);

    const badAllowed = findInvalidCountryTokens(gameAllowedCountries);
    const badBlocked = findInvalidCountryTokens(gameBlockedCountries);
    const localErrors: string[] = [];
    if (badAllowed.length > 0) {
      localErrors.push(`Invalid allowed country code(s): ${badAllowed.join(', ')}`);
    }
    if (badBlocked.length > 0) {
      localErrors.push(`Invalid blocked country code(s): ${badBlocked.join(', ')}`);
    }
    if (localErrors.length > 0) {
      setGameFormErrors(localErrors);
      return;
    }

    setSavingGame(true);
    try {
      const res = await apiRequest<{ stagedConfigVersion: string | null }>(
        `/api/v1/publisher/ad-controls/games/${selectedGame.gameId}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            adsEnabled: gameAdsEnabled,
            intensityPreset: gamePreset,
            enabledFormats: gameFormats,
            interstitialIntervalRounds: Number(gameRounds),
            cooldownSeconds: Number(gameCooldown),
            sessionCap: Number(gameSessionCap),
            allowedCountries: parseCountryList(gameAllowedCountries),
            blockedCountries: parseCountryList(gameBlockedCountries),
            excludePremiumUsers: gameExcludePremium,
            requireConsent: gameRequireConsent,
            customRules: {
              ...(gameRewardDailyCap.trim() !== ''
                ? { rewardedDailyCap: Number(gameRewardDailyCap) }
                : {}),
              ...(gameRewardCooldown.trim() !== ''
                ? { rewardedCooldownSeconds: Number(gameRewardCooldown) }
                : {}),
              requireServerSideVerification: gameRewardSsv,
              allowRewardedWhenInterstitialsDisabled: gameRewardIndependent,
            },
          }),
        },
      );
      await loadAll();
      setBannerNotice(
        `Saved controls for ${selectedGame.displayName}${res.stagedConfigVersion ? ` (staged draft v${res.stagedConfigVersion})` : ''}.`,
      );
    } catch (err: unknown) {
      const apiErr = err as Error & { details?: { violations?: string[] } };
      if (Array.isArray(apiErr.details?.violations) && apiErr.details.violations.length > 0) {
        setGameFormErrors(apiErr.details.violations);
      } else {
        setGameFormErrors([apiErr.message || 'Unable to save game policy']);
      }
    } finally {
      setSavingGame(false);
    }
  };

  const handleQuickApplyPreset = async () => {
    if (!data || !quickGameId) return;
    const target = data.games.find((g) => g.gameId === quickGameId);
    if (!target) return;

    setBannerNotice(null);
    setBannerError(null);
    setApplyingPreset(true);
    try {
      const base = ESS_INTENSITY_DEFAULTS[quickPreset];
      const gp = data.globalPolicy;
      await apiRequest(`/api/v1/publisher/ad-controls/games/${target.gameId}`, {
        method: 'PUT',
        body: JSON.stringify({
          adsEnabled: target.adPolicy.adsEnabled,
          intensityPreset: quickPreset,
          enabledFormats: target.adPolicy.enabledFormats,
          interstitialIntervalRounds: Math.max(
            base.interstitialIntervalRounds,
            gp.minGameplayIntervalRounds,
          ),
          cooldownSeconds: Math.max(base.cooldownSeconds, gp.minCooldownSeconds),
          sessionCap: Math.min(base.sessionCap, gp.maxAdsPerSession),
          allowedCountries: target.adPolicy.allowedCountries,
          blockedCountries: target.adPolicy.blockedCountries,
          excludePremiumUsers: gp.excludePremiumUsers || target.adPolicy.excludePremiumUsers,
          requireConsent: gp.requireUmpConsent || target.adPolicy.requireConsent,
          customRules: target.adPolicy.customRules,
        }),
      });
      await loadAll();
      setBannerNotice(`Applied ${quickPreset} intensity preset to ${target.displayName}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to apply intensity preset');
    } finally {
      setApplyingPreset(false);
    }
  };

  const handleReviewKillSwitch = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);

    if (ksReason.trim().length < 5) {
      setBannerError('Please provide an audit reason of at least 5 characters.');
      return;
    }
    if (ksScope === 'GAME' && !ksGameId) {
      setBannerError('Select the target game for Game-scope emergency stop.');
      return;
    }
    if (ksScope === 'PLACEMENT' && !ksPlacementId) {
      setBannerError('Select an existing ad placement to disable or restore.');
      return;
    }
    if (ksScope === 'COUNTRY' && !/^[A-Z]{2}$/.test(ksCountry.trim().toUpperCase())) {
      setBannerError('Enter a valid 2-letter ISO country code (for example, IN or US).');
      return;
    }

    setKsConfirmOpen(true);
  };

  const handleExecuteKillSwitch = async () => {
    setKsExecuting(true);
    setBannerNotice(null);
    setBannerError(null);
    try {
      const payload: Record<string, unknown> = {
        scope: ksScope,
        action: ksAction,
        reason: ksReason.trim(),
        confirmed: true,
      };
      if (ksScope === 'GAME' || ((ksScope === 'FORMAT' || ksScope === 'COUNTRY') && ksGameId)) {
        payload.gameId = ksGameId;
      }
      if (ksScope === 'FORMAT') {
        payload.targetFormat = ksFormat;
      }
      if (ksScope === 'PLACEMENT') {
        payload.targetPlacementId = ksPlacementId;
      }
      if (ksScope === 'COUNTRY') {
        payload.targetCountryCode = ksCountry.trim().toUpperCase();
      }

      const res = await apiRequest<{
        event: KillSwitchEventDto;
        offlineNotice: string;
      }>('/api/v1/publisher/ad-controls/kill-switch', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setKsConfirmOpen(false);
      setKsReason('');
      await loadAll();
      setBannerNotice(
        `Emergency ${res.event.action === 'ACTIVATE' ? 'stop activated' : 'stop lifted'} (${res.event.scope}) across ${res.event.affectedGamesCount} game(s). Draft configs staged.`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Emergency stop action failed');
      setKsConfirmOpen(false);
    } finally {
      setKsExecuting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-2 pt-1">
        <div>
          <h1 className="m-0 text-[28px] font-extrabold text-[var(--ink)] sm:text-[34px]">
            Ad Controls
          </h1>
          <p className="mt-0.5 text-[var(--muted)]">
            Global advertising ceilings, individual game policies, intensity presets, country rules, and emergency kill switches.
          </p>
        </div>

        {data && (
          <StatusBadge
            status={
              data.globalPolicy.killSwitchActive
                ? 'ERROR'
                : data.globalPolicy.adsEnabled
                  ? 'HEALTHY'
                  : 'PAUSED'
            }
            label={
              data.globalPolicy.killSwitchActive
                ? 'Global Kill Switch Active'
                : data.globalPolicy.adsEnabled
                  ? 'Global Ads Enabled'
                  : 'Global Ads Paused'
            }
          />
        )}
      </div>

      {data?.globalPolicy.killSwitchActive && (
        <div
          role="alert"
          className="ess-card flex flex-wrap items-center justify-between gap-3 border-2 border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-4 text-sm text-[var(--coral)]"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <b>Emergency Global Ad Kill Switch is ACTIVE.</b>
              <p className="mt-0.5 text-xs opacity-90">
                Reason: {data.globalPolicy.killSwitchReason ?? 'Emergency shutdown'} · By{' '}
                {data.globalPolicy.killSwitchByEmail ?? 'Administrator'}{' '}
                {data.globalPolicy.killSwitchAt
                  ? `(${formatRelativeDate(data.globalPolicy.killSwitchAt)})`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTab('kill-switch')}
            className="ess-btn bg-[var(--surface)] text-xs text-[var(--coral)]"
          >
            Manage in Kill Switch →
          </button>
        </div>
      )}

      {bannerNotice && (
        <div
          role="status"
          className="ess-card flex items-center gap-2.5 border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{bannerNotice}</span>
        </div>
      )}

      {bannerError && (
        <div
          role="alert"
          className="ess-card border border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-3 text-sm font-bold text-[var(--coral)]"
        >
          {bannerError}
        </div>
      )}

      <div className="ess-tabs self-start" role="tablist" aria-label="Ad control sections">
        {CONTROL_TABS.map((t) => (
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
      ) : data ? (
        <>
          {/* TAB 1: GLOBAL CONTROLS */}
          {tab === 'global' && (
            <form onSubmit={(e) => void handleSaveGlobal(e)} className="ess-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="m-0 text-xl font-bold">Global Advertising Ceilings</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    Hard portfolio-wide limits that individual game settings can never weaken.
                  </p>
                </div>
                {data.globalPolicy.updatedByEmail && (
                  <span className="text-xs text-[var(--muted)]">
                    Updated by {data.globalPolicy.updatedByEmail} (
                    {formatRelativeDate(data.globalPolicy.updatedAt)})
                  </span>
                )}
              </div>

              <div className="mt-5 grid gap-5">
                <div className="rounded-2xl bg-[var(--soft)] p-4">
                  <label className="flex cursor-pointer items-center gap-3 font-bold">
                    <input
                      id="global-ads-enabled"
                      name="globalAdsEnabled"
                      type="checkbox"
                      checked={globalAdsEnabled}
                      disabled={!canManage || savingGlobal}
                      onChange={(e) => setGlobalAdsEnabled(e.target.checked)}
                      className="h-5 w-5 accent-[var(--blue)]"
                    />
                    <span>Enable ESS-managed advertising across the portfolio</span>
                  </label>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="global-max-session" className="mb-1.5 block text-sm font-bold">
                      Max ads per session (ceiling)
                    </label>
                    <input
                      id="global-max-session"
                      name="maxAdsPerSession"
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canManage || savingGlobal}
                      value={globalMaxSession}
                      onChange={(e) => setGlobalMaxSession(e.target.value)}
                      className="ess-field-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="global-min-cooldown" className="mb-1.5 block text-sm font-bold">
                      Minimum cooldown (seconds)
                    </label>
                    <input
                      id="global-min-cooldown"
                      name="minCooldownSeconds"
                      type="number"
                      min={0}
                      max={86400}
                      disabled={!canManage || savingGlobal}
                      value={globalMinCooldown}
                      onChange={(e) => setGlobalMinCooldown(e.target.value)}
                      className="ess-field-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="global-min-rounds" className="mb-1.5 block text-sm font-bold">
                      Min completed rounds interval
                    </label>
                    <input
                      id="global-min-rounds"
                      name="minGameplayIntervalRounds"
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canManage || savingGlobal}
                      value={globalMinRounds}
                      onChange={(e) => setGlobalMinRounds(e.target.value)}
                      className="ess-field-input"
                    />
                  </div>
                </div>

                <div>
                  <span className="mb-2 block text-sm font-bold">Globally Allowed Ad Formats</span>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {CREATABLE_AD_FORMATS.map((fmt) => {
                      const checked = globalFormats.includes(fmt);
                      const killed = data.globalPolicy.killedFormats.includes(fmt);
                      return (
                        <label
                          key={fmt}
                          htmlFor={`global-fmt-${fmt}`}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-sm ${
                            killed
                              ? 'border-[var(--coral-s)] bg-[var(--coral-s)]'
                              : 'border-[var(--line)] bg-[var(--soft)]'
                          }`}
                        >
                          <span className="flex items-center gap-2 font-bold">
                            <input
                              id={`global-fmt-${fmt}`}
                              name={`globalFormat-${fmt}`}
                              type="checkbox"
                              checked={checked}
                              disabled={!canManage || savingGlobal}
                              onChange={(e) => {
                                setGlobalFormats((prev) =>
                                  e.target.checked ? [...prev, fmt] : prev.filter((x) => x !== fmt),
                                );
                              }}
                              className="h-4 w-4 accent-[var(--blue)]"
                            />
                            {FORMAT_LABELS[fmt]}
                          </span>
                          {killed && <span className="ess-pill ess-pill-bad">Stopped</span>}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="global-blocked-countries" className="mb-1.5 block text-sm font-bold">
                    Globally Blocked Countries (2-letter ISO codes, comma-separated)
                  </label>
                  <input
                    id="global-blocked-countries"
                    name="globalBlockedCountries"
                    type="text"
                    placeholder="e.g., KP, RU (leave empty for none)"
                    disabled={!canManage || savingGlobal}
                    value={globalBlockedInput}
                    onChange={(e) => setGlobalBlockedInput(e.target.value)}
                    className="ess-field-input mono"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <label
                    htmlFor="global-require-ump"
                    className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-[var(--soft)] p-3.5 text-sm font-bold"
                  >
                    <input
                      id="global-require-ump"
                      name="requireUmpConsent"
                      type="checkbox"
                      checked={globalRequireUmp}
                      disabled={!canManage || savingGlobal}
                      onChange={(e) => setGlobalRequireUmp(e.target.checked)}
                      className="h-4 w-4 accent-[var(--blue)]"
                    />
                    Require UMP Consent
                  </label>
                  <label
                    htmlFor="global-child-directed"
                    className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-[var(--soft)] p-3.5 text-sm font-bold"
                  >
                    <input
                      id="global-child-directed"
                      name="childDirectedDefault"
                      type="checkbox"
                      checked={globalChildDirected}
                      disabled={!canManage || savingGlobal}
                      onChange={(e) => setGlobalChildDirected(e.target.checked)}
                      className="h-4 w-4 accent-[var(--blue)]"
                    />
                    Child-Directed Default
                  </label>
                  <label
                    htmlFor="global-exclude-premium"
                    className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-[var(--soft)] p-3.5 text-sm font-bold"
                  >
                    <input
                      id="global-exclude-premium"
                      name="excludePremiumUsers"
                      type="checkbox"
                      checked={globalExcludePremium}
                      disabled={!canManage || savingGlobal}
                      onChange={(e) => setGlobalExcludePremium(e.target.checked)}
                      className="h-4 w-4 accent-[var(--blue)]"
                    />
                    Exclude Premium Users
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
                  <span className="text-xs text-[var(--muted)]">
                    Saving global controls stages updated configuration drafts across all active games.
                  </span>
                  {canManage ? (
                    <button type="submit" disabled={savingGlobal} className="ess-btn pri">
                      <Save className="h-4 w-4" />
                      {savingGlobal ? 'Saving Global Controls…' : 'Save Global Controls'}
                    </button>
                  ) : (
                    <span className="ess-pill">Read-only access</span>
                  )}
                </div>
              </div>
            </form>
          )}

          {/* TAB 2: PER-GAME CONTROLS */}
          {tab === 'games' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2.5">
                <input
                  id="ad-controls-game-search"
                  name="adControlsGameSearch"
                  type="search"
                  placeholder="Search games by name or key…"
                  aria-label="Search games in ad controls"
                  value={gameSearch}
                  onChange={(e) => setGameSearch(e.target.value)}
                  className="ess-input flex-1 min-w-[220px]"
                />
                <select
                  id="ad-controls-game-filter"
                  name="adControlsGameFilter"
                  aria-label="Filter games by advertising status"
                  value={gameFilter}
                  onChange={(e) => setGameFilter(e.target.value as 'ALL' | 'ENABLED' | 'KILLED')}
                  className="ess-select"
                >
                  <option value="ALL">All games</option>
                  <option value="ENABLED">Effective ads enabled</option>
                  <option value="KILLED">Emergency stop active</option>
                </select>
              </div>

              <div className="ess-card overflow-hidden">
                <div className="px-6 pt-5 pb-2">
                  <h2 className="m-0 text-xl font-bold">Portfolio Games ({filteredGames.length})</h2>
                </div>
                {filteredGames.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No matching games found"
                      description="Register a game in All Games or adjust your search filter."
                    />
                  </div>
                ) : (
                  <div className="ess-scroll">
                    <table className="ess-table">
                      <thead>
                        <tr>
                          <th>Game</th>
                          <th>Effective Ads</th>
                          <th>Intensity</th>
                          <th>Effective Caps</th>
                          <th>Stop Status</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredGames.map((g) => {
                          const isSelected = selectedGame?.gameId === g.gameId;
                          return (
                            <tr
                              key={g.gameId}
                              className={isSelected ? 'bg-[var(--soft)]' : undefined}
                            >
                              <td>
                                <div className="flex items-center gap-3">
                                  <GameTile
                                    gameKey={g.gameKey}
                                    displayName={g.displayName}
                                    iconUrl={g.iconUrl}
                                  />
                                  <div>
                                    <b>{g.displayName}</b>
                                    <span className="mono block text-[var(--muted)]">{g.gameKey}</span>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <StatusBadge
                                  status={g.effectivePolicy.adsEnabled ? 'ACTIVE' : 'PAUSED'}
                                  label={g.effectivePolicy.adsEnabled ? 'Live Eligible' : 'Off'}
                                />
                              </td>
                              <td className="mono font-bold">{g.adPolicy.intensityPreset}</td>
                              <td className="text-xs">
                                {g.effectivePolicy.sessionCap}/session ·{' '}
                                {g.effectivePolicy.cooldownSeconds}s ·{' '}
                                {g.effectivePolicy.interstitialIntervalRounds} rounds
                                {g.effectivePolicy.clampedFields.length > 0 && (
                                  <span className="mt-1 block font-bold text-[var(--coral)]">
                                    Global ceiling applied
                                  </span>
                                )}
                              </td>
                              <td>
                                <StatusBadge
                                  status={
                                    g.adPolicy.killSwitchActive ||
                                    g.effectivePolicy.killedFormats.length > 0
                                      ? 'ERROR'
                                      : 'HEALTHY'
                                  }
                                  label={
                                    g.adPolicy.killSwitchActive
                                      ? 'Game Killed'
                                      : g.effectivePolicy.killedFormats.length > 0
                                        ? `${g.effectivePolicy.killedFormats.length} Format Killed`
                                        : 'Clear'
                                  }
                                />
                              </td>
                              <td className="text-right">
                                <button
                                  type="button"
                                  onClick={() => handleSelectGame(g)}
                                  className={`ess-btn py-1.5 text-xs ${isSelected ? 'pri' : ''}`}
                                >
                                  {isSelected ? 'Editing' : 'Configure'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {selectedGame && (
                <div className="ess-card p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
                    <div className="flex items-center gap-3">
                      <GameTile
                        gameKey={selectedGame.gameKey}
                        displayName={selectedGame.displayName}
                        iconUrl={selectedGame.iconUrl}
                      />
                      <div>
                        <h3 className="m-0 text-xl font-bold">{selectedGame.displayName} Policies</h3>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          Latest config:{' '}
                          {selectedGame.latestConfig
                            ? `v${selectedGame.latestConfig.versionNumber} (${selectedGame.latestConfig.status})`
                            : 'None'}{' '}
                          · Device ACK:{' '}
                          {selectedGame.lastConfigAckVersion
                            ? `v${selectedGame.lastConfigAckVersion}`
                            : 'None yet'}
                        </p>
                      </div>
                    </div>
                    <Link
                      href={`/super-admin/publisher/games/${selectedGame.gameId}`}
                      className="ess-btn text-xs"
                    >
                      Open Game Details →
                    </Link>
                  </div>

                  {liveEffectivePreview && (
                    <div className="mt-4 rounded-2xl bg-[var(--soft)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                          Effective Runtime Result (After Global Limits)
                        </span>
                        <StatusBadge
                          status={liveEffectivePreview.adsEnabled ? 'ACTIVE' : 'PAUSED'}
                          label={liveEffectivePreview.adsEnabled ? 'Eligible to Serve' : 'Suppressed'}
                        />
                      </div>
                      <p className="mt-2 text-sm">
                        Effective Cap: <b>{liveEffectivePreview.sessionCap}/session</b> · Cooldown:{' '}
                        <b>{liveEffectivePreview.cooldownSeconds}s</b> · Interstitial every{' '}
                        <b>{liveEffectivePreview.interstitialIntervalRounds} rounds</b> · Formats:{' '}
                        <b>
                          {liveEffectivePreview.enabledFormats.length > 0
                            ? liveEffectivePreview.enabledFormats.join(', ')
                            : 'None'}
                        </b>
                      </p>
                      {liveEffectivePreview.clampedFields.length > 0 && (
                        <p className="mt-1 text-xs font-bold text-[var(--coral)]">
                          Global restrictions constrain: {liveEffectivePreview.clampedFields.join(', ')}
                        </p>
                      )}
                    </div>
                  )}

                  {gameFormErrors.length > 0 && (
                    <div
                      role="alert"
                      className="mt-4 rounded-2xl bg-[var(--coral-s)] p-4 text-sm text-[var(--coral)]"
                    >
                      <b>Cannot save — Global ceiling or validation rule violated:</b>
                      <ul className="mt-1 mb-0 list-disc pl-5">
                        {gameFormErrors.map((msg) => (
                          <li key={msg}>{msg}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <form onSubmit={(e) => void handleSaveGamePolicy(e)} className="mt-5 grid gap-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="flex items-center rounded-2xl bg-[var(--soft)] p-4">
                        <label
                          htmlFor="game-ads-enabled"
                          className="flex cursor-pointer items-center gap-3 font-bold"
                        >
                          <input
                            id="game-ads-enabled"
                            name="gameAdsEnabled"
                            type="checkbox"
                            checked={gameAdsEnabled}
                            disabled={!canManage || savingGame}
                            onChange={(e) => setGameAdsEnabled(e.target.checked)}
                            className="h-5 w-5 accent-[var(--blue)]"
                          />
                          <span>Enable ads for {selectedGame.displayName}</span>
                        </label>
                      </div>
                      <div>
                        <label htmlFor="game-intensity-preset" className="mb-1.5 block text-sm font-bold">
                          Ad Intensity Preset
                        </label>
                        <select
                          id="game-intensity-preset"
                          name="intensityPreset"
                          disabled={!canManage || savingGame}
                          value={gamePreset}
                          onChange={(e) =>
                            handleApplyPresetToForm(e.target.value as AdIntensityPreset)
                          }
                          className="ess-field-select"
                        >
                          {AD_INTENSITY_PRESETS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-3">
                      <div>
                        <label htmlFor="game-rounds" className="mb-1.5 block text-sm font-bold">
                          Interstitial interval (rounds)
                        </label>
                        <input
                          id="game-rounds"
                          name="interstitialIntervalRounds"
                          type="number"
                          min={0}
                          max={100}
                          disabled={!canManage || savingGame}
                          value={gameRounds}
                          onChange={(e) => {
                            setGameRounds(e.target.value);
                            setGamePreset('CUSTOM');
                          }}
                          className="ess-field-input"
                        />
                        <span className="mt-1 block text-xs text-[var(--muted)]">
                          Global min: {data.globalPolicy.minGameplayIntervalRounds} rounds
                        </span>
                      </div>
                      <div>
                        <label htmlFor="game-cooldown" className="mb-1.5 block text-sm font-bold">
                          Cooldown (seconds)
                        </label>
                        <input
                          id="game-cooldown"
                          name="cooldownSeconds"
                          type="number"
                          min={0}
                          max={86400}
                          disabled={!canManage || savingGame}
                          value={gameCooldown}
                          onChange={(e) => {
                            setGameCooldown(e.target.value);
                            setGamePreset('CUSTOM');
                          }}
                          className="ess-field-input"
                        />
                        <span className="mt-1 block text-xs text-[var(--muted)]">
                          Global min: {data.globalPolicy.minCooldownSeconds}s
                        </span>
                      </div>
                      <div>
                        <label htmlFor="game-session-cap" className="mb-1.5 block text-sm font-bold">
                          Session ad cap
                        </label>
                        <input
                          id="game-session-cap"
                          name="sessionCap"
                          type="number"
                          min={0}
                          max={100}
                          disabled={!canManage || savingGame}
                          value={gameSessionCap}
                          onChange={(e) => {
                            setGameSessionCap(e.target.value);
                            setGamePreset('CUSTOM');
                          }}
                          className="ess-field-input"
                        />
                        <span className="mt-1 block text-xs text-[var(--muted)]">
                          Global ceiling: {data.globalPolicy.maxAdsPerSession}/session
                        </span>
                      </div>
                    </div>

                    <div>
                      <span className="mb-2 block text-sm font-bold">Allowed Formats for This Game</span>
                      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                        {CREATABLE_AD_FORMATS.map((fmt) => {
                          const globalEnabled = data.globalPolicy.enabledFormats.includes(fmt);
                          const globalKilled = data.globalPolicy.killedFormats.includes(fmt);
                          const gameKilled = selectedGame.adPolicy.killedFormats.includes(fmt);
                          const checked = gameFormats.includes(fmt);
                          return (
                            <label
                              key={fmt}
                              htmlFor={`game-fmt-${fmt}`}
                              className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-sm ${
                                !globalEnabled || globalKilled || gameKilled
                                  ? 'border-[var(--line)] bg-[var(--soft)] opacity-75'
                                  : 'border-[var(--line)] bg-[var(--surface)]'
                              }`}
                            >
                              <span className="flex items-center gap-2 font-bold">
                                <input
                                  id={`game-fmt-${fmt}`}
                                  name={`gameFormat-${fmt}`}
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!canManage || savingGame || !globalEnabled}
                                  onChange={(e) => {
                                    setGameFormats((prev) =>
                                      e.target.checked
                                        ? [...prev, fmt]
                                        : prev.filter((x) => x !== fmt),
                                    );
                                  }}
                                  className="h-4 w-4 accent-[var(--blue)]"
                                />
                                {FORMAT_LABELS[fmt]}
                              </span>
                              {!globalEnabled ? (
                                <span className="text-[11px] font-bold text-[var(--muted)]">
                                  Global off
                                </span>
                              ) : globalKilled || gameKilled ? (
                                <span className="ess-pill ess-pill-bad">Stopped</span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="game-allowed-countries" className="mb-1.5 block text-sm font-bold">
                          Allowed Countries (blank = worldwide)
                        </label>
                        <input
                          id="game-allowed-countries"
                          name="allowedCountries"
                          type="text"
                          placeholder="e.g., IN, US, GB"
                          disabled={!canManage || savingGame}
                          value={gameAllowedCountries}
                          onChange={(e) => setGameAllowedCountries(e.target.value)}
                          className="ess-field-input mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="game-blocked-countries" className="mb-1.5 block text-sm font-bold">
                          Blocked Countries (game-specific)
                        </label>
                        <input
                          id="game-blocked-countries"
                          name="blockedCountries"
                          type="text"
                          placeholder="e.g., CN"
                          disabled={!canManage || savingGame}
                          value={gameBlockedCountries}
                          onChange={(e) => setGameBlockedCountries(e.target.value)}
                          className="ess-field-input mono"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label
                        htmlFor="game-exclude-premium"
                        className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-[var(--soft)] p-3.5 text-sm font-bold"
                      >
                        <input
                          id="game-exclude-premium"
                          name="gameExcludePremium"
                          type="checkbox"
                          checked={gameExcludePremium}
                          disabled={!canManage || savingGame || data.globalPolicy.excludePremiumUsers}
                          onChange={(e) => setGameExcludePremium(e.target.checked)}
                          className="h-4 w-4 accent-[var(--blue)]"
                        />
                        <span>
                          Exclude premium ad-free users
                          {data.globalPolicy.excludePremiumUsers ? ' (enforced globally)' : ''}
                        </span>
                      </label>
                      <label
                        htmlFor="game-require-consent"
                        className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-[var(--soft)] p-3.5 text-sm font-bold"
                      >
                        <input
                          id="game-require-consent"
                          name="gameRequireConsent"
                          type="checkbox"
                          checked={gameRequireConsent}
                          disabled={!canManage || savingGame || data.globalPolicy.requireUmpConsent}
                          onChange={(e) => setGameRequireConsent(e.target.checked)}
                          className="h-4 w-4 accent-[var(--blue)]"
                        />
                        <span>
                          Require user consent before ads
                          {data.globalPolicy.requireUmpConsent ? ' (enforced globally)' : ''}
                        </span>
                      </label>
                    </div>

                    {/* Rewarded Ad Rules */}
                    <div className="rounded-2xl border border-[var(--line)] p-4">
                      <h4 className="m-0 text-sm font-bold">Rewarded Ad Rules (User-Initiated Only)</h4>
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        <div>
                          <label htmlFor="game-reward-daily-cap" className="mb-1 block text-xs font-bold">
                            Daily rewarded limit per player (optional)
                          </label>
                          <input
                            id="game-reward-daily-cap"
                            name="rewardedDailyCap"
                            type="number"
                            min={0}
                            max={500}
                            placeholder="Unlimited"
                            disabled={!canManage || savingGame}
                            value={gameRewardDailyCap}
                            onChange={(e) => setGameRewardDailyCap(e.target.value)}
                            className="ess-field-input text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="game-reward-cooldown" className="mb-1 block text-xs font-bold">
                            Cooldown between rewarded prompts (seconds, optional)
                          </label>
                          <input
                            id="game-reward-cooldown"
                            name="rewardedCooldownSeconds"
                            type="number"
                            min={0}
                            max={86400}
                            placeholder="No extra cooldown"
                            disabled={!canManage || savingGame}
                            value={gameRewardCooldown}
                            onChange={(e) => setGameRewardCooldown(e.target.value)}
                            className="ess-field-input text-sm"
                          />
                        </div>
                      </div>
                      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                        <label
                          htmlFor="game-reward-ssv"
                          className="flex cursor-pointer items-center gap-2 text-xs font-bold"
                        >
                          <input
                            id="game-reward-ssv"
                            name="requireServerSideVerification"
                            type="checkbox"
                            checked={gameRewardSsv}
                            disabled={!canManage || savingGame}
                            onChange={(e) => setGameRewardSsv(e.target.checked)}
                            className="h-4 w-4 accent-[var(--blue)]"
                          />
                          Require server verification before crediting rewards
                        </label>
                        <label
                          htmlFor="game-reward-independent"
                          className="flex cursor-pointer items-center gap-2 text-xs font-bold"
                        >
                          <input
                            id="game-reward-independent"
                            name="allowRewardedWhenInterstitialsDisabled"
                            type="checkbox"
                            checked={gameRewardIndependent}
                            disabled={!canManage || savingGame}
                            onChange={(e) => setGameRewardIndependent(e.target.checked)}
                            className="h-4 w-4 accent-[var(--blue)]"
                          />
                          Keep rewarded placements active when interstitials pause
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      {canManage && (
                        <button type="submit" disabled={savingGame} className="ess-btn pri">
                          <Save className="h-4 w-4" />
                          {savingGame ? 'Saving Game Controls…' : 'Save Game Controls'}
                        </button>
                      )}
                    </div>
                  </form>

                  {/* Per-Placement Controls Table */}
                  <div className="mt-6 border-t border-[var(--line)] pt-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="m-0 text-base font-bold">
                          Placement Controls ({selectedGame.placements.length})
                        </h4>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          Enable, disable, or tighten frequency limits per placement.
                        </p>
                      </div>
                      <Link href="/super-admin/publisher/admob" className="text-xs font-bold text-[var(--blue)]">
                        Create / Map Units in AdMob Studio →
                      </Link>
                    </div>

                    {selectedGame.placements.length === 0 ? (
                      <EmptyState
                        title="No placements mapped for this game yet"
                        description="Create or map an AdMob ad unit in AdMob Studio to configure per-placement rules."
                      />
                    ) : (
                      <div className="ess-scroll rounded-2xl border border-[var(--line)]">
                        <table className="ess-table">
                          <thead>
                            <tr>
                              <th>Placement</th>
                              <th>Format</th>
                              <th>Mapped Unit</th>
                              <th>Status</th>
                              <th>Cooldown Override</th>
                              <th>Session Cap Override</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedGame.placements.map((p) => (
                              <PlacementEditorRow
                                key={p.id}
                                placement={p}
                                canManage={canManage}
                                globalMinCooldown={data.globalPolicy.minCooldownSeconds}
                                globalMaxSession={data.globalPolicy.maxAdsPerSession}
                                onSaved={async (msg) => {
                                  await loadAll();
                                  setBannerNotice(msg);
                                }}
                              />
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: AD INTENSITY */}
          {tab === 'intensity' && (
            <div className="flex flex-col gap-4">
              <div className="ess-card p-6">
                <h2 className="m-0 text-xl font-bold">ESS Ad Intensity Presets</h2>
                <p className="mt-1 mb-5 text-sm text-[var(--muted)]">
                  Baseline ESS presets never interrupt active gameplay, rewarded ads remain strictly user-initiated, and global hard restrictions clamp every preset automatically.
                </p>

                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                  {(['LOW', 'MEDIUM', 'HIGH'] as const).map((preset) => {
                    const cfg = ESS_INTENSITY_DEFAULTS[preset];
                    const effRounds = Math.max(
                      cfg.interstitialIntervalRounds,
                      data.globalPolicy.minGameplayIntervalRounds,
                    );
                    const effCooldown = Math.max(
                      cfg.cooldownSeconds,
                      data.globalPolicy.minCooldownSeconds,
                    );
                    const effCap = Math.min(cfg.sessionCap, data.globalPolicy.maxAdsPerSession);
                    const isClamped =
                      effRounds !== cfg.interstitialIntervalRounds ||
                      effCooldown !== cfg.cooldownSeconds ||
                      effCap !== cfg.sessionCap;

                    return (
                      <div key={preset} className="rounded-2xl bg-[var(--soft)] p-5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="ess-pill ess-pill-blue">{preset}</span>
                          {isClamped && <span className="ess-pill ess-pill-warn">Global Clamped</span>}
                        </div>
                        <dl className="mt-4 space-y-2 text-sm">
                          <div className="flex justify-between">
                            <dt className="text-[var(--muted)]">Interstitial Interval</dt>
                            <dd className="font-bold">{effRounds} rounds</dd>
                          </div>
                          <div className="flex justify-between">
                            <dt className="text-[var(--muted)]">Cooldown</dt>
                            <dd className="font-bold">{effCooldown} sec</dd>
                          </div>
                          <div className="flex justify-between">
                            <dt className="text-[var(--muted)]">Session Cap</dt>
                            <dd className="font-bold">{effCap}</dd>
                          </div>
                        </dl>
                        {isClamped && (
                          <p className="mt-3 text-xs text-[var(--muted)]">
                            Baseline ({cfg.interstitialIntervalRounds}r · {cfg.cooldownSeconds}s ·{' '}
                            {cfg.sessionCap}/sess) clamped to Global Ceilings.
                          </p>
                        )}
                      </div>
                    );
                  })}

                  <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-5">
                    <span className="ess-pill">CUSTOM</span>
                    <p className="mt-3 text-sm text-[var(--muted)]">
                      Tailored round interval, cooldown, and session caps configured per game in Game Controls, always subject to global hard ceilings.
                    </p>
                  </div>
                </div>
              </div>

              {data.games.length > 0 && canManage && (
                <div className="ess-card p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                    <div className="grid w-full flex-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="quick-apply-game" className="mb-1.5 block text-sm font-bold">
                          Apply Intensity Preset to Game
                        </label>
                        <select
                          id="quick-apply-game"
                          name="quickApplyGame"
                          value={quickGameId}
                          onChange={(e) => setQuickGameId(e.target.value)}
                          className="ess-field-select"
                        >
                          {data.games.map((g) => (
                            <option key={g.gameId} value={g.gameId}>
                              {g.displayName} ({g.adPolicy.intensityPreset})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="quick-apply-preset" className="mb-1.5 block text-sm font-bold">
                          Target Preset
                        </label>
                        <select
                          id="quick-apply-preset"
                          name="quickApplyPreset"
                          value={quickPreset}
                          onChange={(e) =>
                            setQuickPreset(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH')
                          }
                          className="ess-field-select"
                        >
                          <option value="LOW">LOW (Conservative)</option>
                          <option value="MEDIUM">MEDIUM (Balanced)</option>
                          <option value="HIGH">HIGH (Aggressive within Global Caps)</option>
                        </select>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={applyingPreset || !quickGameId}
                      onClick={() => void handleQuickApplyPreset()}
                      className="ess-btn pri"
                    >
                      <Sliders className="h-4 w-4" />
                      {applyingPreset ? 'Applying…' : 'Apply Preset Now'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: EMERGENCY KILL SWITCH */}
          {tab === 'kill-switch' && (
            <div className="flex flex-col gap-4">
              <div className="ess-card border border-[var(--sun-s)] bg-[var(--sun-s)] p-5 text-sm text-[#6b4200] dark:text-[var(--sun)]">
                <div className="flex items-start gap-3">
                  <Info className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <b>Remote Kill Switch & Offline Device Behavior</b>
                    <p className="mt-1 mb-0 text-xs opacity-90">{data.offlineNotice}</p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleReviewKillSwitch} className="ess-card p-6">
                <div className="flex items-start gap-3">
                  <div className="rounded-xl bg-[var(--coral-s)] p-2.5 text-[var(--coral)]">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="m-0 text-xl font-bold">Emergency Ad Kill Switch</h2>
                    <p className="mt-0.5 text-sm text-[var(--muted)]">
                      Suspend or restore ad delivery globally, for one game, by ad format, by placement, or by country with full audit accountability.
                    </p>
                  </div>
                </div>

                {!canKillSwitch ? (
                  <div className="mt-4 rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--muted)]">
                    Your role does not have emergency kill switch execution permission (
                    <span className="mono">{PERMISSIONS.PUBLISHER_ADS_KILL_SWITCH}</span>). You can inspect event history and device acknowledgement status below.
                  </div>
                ) : (
                  <div className="mt-5 grid gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="ks-scope" className="mb-1.5 block text-sm font-bold">
                          Target Scope
                        </label>
                        <select
                          id="ks-scope"
                          name="killSwitchScope"
                          value={ksScope}
                          onChange={(e) => setKsScope(e.target.value as KillSwitchScope)}
                          className="ess-field-select"
                        >
                          {KILL_SWITCH_SCOPES.map((s) => (
                            <option key={s} value={s}>
                              {s === 'GLOBAL'
                                ? 'Global (All ESS Games)'
                                : s === 'GAME'
                                  ? 'Single Game'
                                  : s === 'FORMAT'
                                    ? 'Ad Format (Global or Game)'
                                    : s === 'PLACEMENT'
                                      ? 'Single Ad Placement'
                                      : 'Country Code (Global or Game)'}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label htmlFor="ks-action" className="mb-1.5 block text-sm font-bold">
                          Action
                        </label>
                        <select
                          id="ks-action"
                          name="killSwitchAction"
                          value={ksAction}
                          onChange={(e) => setKsAction(e.target.value as KillSwitchAction)}
                          className="ess-field-select"
                        >
                          <option value="ACTIVATE">ACTIVATE (Stop Ads Immediately)</option>
                          <option value="DEACTIVATE">DEACTIVATE (Lift Emergency Stop)</option>
                        </select>
                      </div>
                    </div>

                    {(ksScope === 'GAME' || ksScope === 'FORMAT' || ksScope === 'COUNTRY') && (
                      <div>
                        <label htmlFor="ks-game" className="mb-1.5 block text-sm font-bold">
                          Target Game{' '}
                          {ksScope === 'GAME'
                            ? '(required)'
                            : '(optional — leave All Games for portfolio-wide)'}
                        </label>
                        <select
                          id="ks-game"
                          name="killSwitchGameId"
                          value={ksGameId}
                          onChange={(e) => setKsGameId(e.target.value)}
                          className="ess-field-select"
                        >
                          {ksScope !== 'GAME' && <option value="">All ESS Games (Global)</option>}
                          {data.games.map((g) => (
                            <option key={g.gameId} value={g.gameId}>
                              {g.displayName} ({g.gameKey})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {ksScope === 'FORMAT' && (
                      <div>
                        <label htmlFor="ks-format" className="mb-1.5 block text-sm font-bold">
                          Target Ad Format
                        </label>
                        <select
                          id="ks-format"
                          name="killSwitchFormat"
                          value={ksFormat}
                          onChange={(e) => setKsFormat(e.target.value as CreatableAdFormat)}
                          className="ess-field-select"
                        >
                          {CREATABLE_AD_FORMATS.map((fmt) => (
                            <option key={fmt} value={fmt}>
                              {FORMAT_LABELS[fmt]} ({fmt})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {ksScope === 'PLACEMENT' && (
                      <div>
                        <label htmlFor="ks-placement" className="mb-1.5 block text-sm font-bold">
                          Target Ad Placement
                        </label>
                        {allPlacements.length === 0 ? (
                          <p className="rounded-xl bg-[var(--soft)] p-3 text-xs text-[var(--muted)]">
                            No ad placements exist yet. Map an ad unit in AdMob Studio first.
                          </p>
                        ) : (
                          <select
                            id="ks-placement"
                            name="killSwitchPlacementId"
                            value={ksPlacementId}
                            onChange={(e) => setKsPlacementId(e.target.value)}
                            className="ess-field-select"
                          >
                            {allPlacements.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.gameName} · {p.placementKey} ({p.adFormat}) —{' '}
                                {p.enabled ? 'Active' : 'Disabled'}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}

                    {ksScope === 'COUNTRY' && (
                      <div>
                        <label htmlFor="ks-country" className="mb-1.5 block text-sm font-bold">
                          Target 2-Letter Country Code (ISO-3166 alpha-2)
                        </label>
                        <input
                          id="ks-country"
                          name="killSwitchCountryCode"
                          type="text"
                          maxLength={2}
                          placeholder="e.g., US or IN"
                          value={ksCountry}
                          onChange={(e) => setKsCountry(e.target.value.toUpperCase())}
                          className="ess-field-input mono uppercase"
                        />
                      </div>
                    )}

                    <div>
                      <label htmlFor="ks-reason" className="mb-1.5 block text-sm font-bold">
                        Mandatory Audit Reason *
                      </label>
                      <textarea
                        id="ks-reason"
                        name="killSwitchReason"
                        rows={2}
                        placeholder="Describe why this emergency action is required (e.g., Crash spike in 1.4.2 interstitial flow)"
                        value={ksReason}
                        onChange={(e) => setKsReason(e.target.value)}
                        className="ess-field-input"
                      />
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="submit"
                        disabled={ksScope === 'PLACEMENT' && allPlacements.length === 0}
                        className={`ess-btn ${
                          ksAction === 'ACTIVATE'
                            ? 'bg-[var(--coral)] text-white hover:opacity-90'
                            : 'pri'
                        }`}
                      >
                        {ksAction === 'ACTIVATE' ? (
                          <ShieldAlert className="h-4 w-4" />
                        ) : (
                          <RotateCcw className="h-4 w-4" />
                        )}
                        {ksAction === 'ACTIVATE'
                          ? 'Review & Trigger Emergency Stop'
                          : 'Review & Lift Emergency Stop'}
                      </button>
                    </div>
                  </div>
                )}
              </form>

              {/* Device Config Acknowledgement Status */}
              <div className="ess-card overflow-hidden">
                <div className="px-6 pt-5 pb-2">
                  <h3 className="m-0 text-lg font-bold">Game Configuration Acknowledgement</h3>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    Compares the latest staged Remote Configuration version against the most recent Unity device acknowledgement.
                  </p>
                </div>
                <div className="ess-scroll">
                  <table className="ess-table">
                    <thead>
                      <tr>
                        <th>Game</th>
                        <th>Latest Config</th>
                        <th>Unity Device Ack</th>
                        <th>Last Heartbeat</th>
                        <th>Effective Ads</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.games.map((g) => (
                        <tr key={g.gameId}>
                          <td>
                            <b>{g.displayName}</b>
                            <span className="mono block text-xs text-[var(--muted)]">{g.gameKey}</span>
                          </td>
                          <td>
                            {g.latestConfig ? (
                              <span className="mono text-xs font-bold">
                                v{g.latestConfig.versionNumber} · {g.latestConfig.status}
                              </span>
                            ) : (
                              'None'
                            )}
                          </td>
                          <td className="mono text-xs">
                            {g.lastConfigAckVersion
                              ? `v${g.lastConfigAckVersion} (${formatRelativeDate(g.lastConfigAckAt)})`
                              : 'Awaiting device sync'}
                          </td>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(g.lastHeartbeatAt)}
                          </td>
                          <td>
                            <StatusBadge
                              status={g.effectivePolicy.adsEnabled ? 'ACTIVE' : 'ERROR'}
                              label={g.effectivePolicy.adsEnabled ? 'Eligible' : 'Stopped'}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Kill Switch Audit History */}
              <div className="ess-card overflow-hidden">
                <div className="px-6 pt-5 pb-2">
                  <h3 className="m-0 text-lg font-bold">
                    Kill Switch Event Ledger ({ksTotalEvents})
                  </h3>
                </div>
                {ksEvents.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No emergency kill switch events recorded"
                      description="All emergency activations and restorations appear here with full before/after state and operator audit details."
                    />
                  </div>
                ) : (
                  <>
                    <div className="ess-scroll">
                      <table className="ess-table">
                        <thead>
                          <tr>
                            <th>Timestamp</th>
                            <th>Action</th>
                            <th>Scope & Target</th>
                            <th>Operator</th>
                            <th>Reason</th>
                            <th>Publication & Ack</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ksEvents.map((ev) => (
                            <tr key={ev.id}>
                              <td className="text-xs text-[var(--muted)]">
                                {formatRelativeDate(ev.createdAt)}
                              </td>
                              <td>
                                <StatusBadge
                                  status={ev.action}
                                  label={ev.action === 'ACTIVATE' ? 'Activated' : 'Lifted'}
                                />
                              </td>
                              <td>
                                <b className="text-xs">{ev.scope}</b>
                                <span className="block text-xs text-[var(--muted)]">
                                  {formatKillTarget(ev)}
                                </span>
                              </td>
                              <td className="text-xs">{ev.actorEmail}</td>
                              <td className="max-w-[260px] text-xs">{ev.reason}</td>
                              <td className="text-xs">
                                <StatusBadge
                                  status={ev.publicationStatus}
                                  label={
                                    ev.publicationStatus === 'DRAFT_PENDING_PUBLISH'
                                      ? 'Draft Pending Publish'
                                      : ev.publicationStatus
                                  }
                                />
                                <span className="mt-1 block text-[var(--muted)]">
                                  {ev.ackedGamesCount}/{ev.affectedGamesCount} game(s) acked
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-6 py-3 text-sm text-[var(--muted)]">
                      <span>
                        Page {ksPage} of {ksTotalPages}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={ksPage <= 1}
                          onClick={() => void loadKillEvents(ksPage - 1)}
                          className="ess-btn py-1.5 text-xs"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={ksPage >= ksTotalPages}
                          onClick={() => void loadKillEvents(ksPage + 1)}
                          className="ess-btn py-1.5 text-xs"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}

      {/* Emergency Kill Switch Confirmation Modal */}
      {ksConfirmOpen && (
        <>
          <div className="ess-scrim is-open" onClick={() => setKsConfirmOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ks-confirm-title"
            className="ess-modal is-open"
          >
            <h3 id="ks-confirm-title" className="m-0 text-xl font-extrabold">
              Confirm Emergency {ksAction === 'ACTIVATE' ? 'Stop' : 'Restore'}
            </h3>
            <p className="mt-2 text-sm text-[var(--muted)]">
              This immediately updates Platform Core advertising policy and stages new Remote Configuration drafts across affected games.
            </p>
            <div className="mt-4 space-y-2 rounded-2xl bg-[var(--soft)] p-4 text-sm">
              <div>
                <span className="text-[var(--muted)]">Scope:</span> <b>{ksScope}</b>
              </div>
              <div>
                <span className="text-[var(--muted)]">Action:</span> <b>{ksAction}</b>
              </div>
              <div>
                <span className="text-[var(--muted)]">Reason:</span> <b>{ksReason}</b>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={ksExecuting}
                onClick={() => setKsConfirmOpen(false)}
                className="ess-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={ksExecuting}
                onClick={() => void handleExecuteKillSwitch()}
                className={`ess-btn ${
                  ksAction === 'ACTIVATE'
                    ? 'bg-[var(--coral)] text-white hover:opacity-90'
                    : 'pri'
                }`}
              >
                {ksExecuting
                  ? 'Executing…'
                  : ksAction === 'ACTIVATE'
                    ? 'Confirm Emergency Stop'
                    : 'Confirm Restore Ads'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function AdControlsPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <AdControlsContent />
    </Suspense>
  );
}
