import type { AdIntensityPreset, CreatableAdFormat } from './enums.js';

export interface GlobalPolicyLike {
  adsEnabled: boolean;
  killSwitchActive: boolean;
  enabledFormats: readonly CreatableAdFormat[];
  killedFormats?: readonly CreatableAdFormat[];
  maxAdsPerSession: number;
  minCooldownSeconds: number;
  minGameplayIntervalRounds: number;
  blockedCountries: readonly string[];
  requireUmpConsent: boolean;
  childDirectedDefault: boolean;
  excludePremiumUsers: boolean;
}

export interface GameCustomRules {
  rewardedDailyCap?: number;
  rewardedCooldownSeconds?: number;
  requireServerSideVerification: boolean;
  allowRewardedWhenInterstitialsDisabled: boolean;
  notes?: string;
}

export interface GamePolicyLike {
  adsEnabled: boolean;
  killSwitchActive: boolean;
  intensityPreset: AdIntensityPreset;
  enabledFormats: readonly CreatableAdFormat[];
  killedFormats?: readonly CreatableAdFormat[];
  interstitialIntervalRounds: number;
  cooldownSeconds: number;
  sessionCap: number;
  blockedCountries: readonly string[];
  allowedCountries: readonly string[];
  excludePremiumUsers: boolean;
  requireConsent: boolean;
  customRules?: unknown;
}

export interface EffectiveAdPolicy {
  adsEnabled: boolean;
  stopReasons: string[];
  enabledFormats: CreatableAdFormat[];
  killedFormats: CreatableAdFormat[];
  sessionCap: number;
  cooldownSeconds: number;
  interstitialIntervalRounds: number;
  blockedCountries: string[];
  allowedCountries: string[];
  requireConsent: boolean;
  excludePremiumUsers: boolean;
  childDirectedDefault: boolean;
  clampedFields: string[];
  customRules: GameCustomRules;
}

export function normalizeGameCustomRules(raw: unknown): GameCustomRules {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      requireServerSideVerification: true,
      allowRewardedWhenInterstitialsDisabled: true,
    };
  }
  const rec = raw as Record<string, unknown>;
  const rewardedDailyCap =
    typeof rec.rewardedDailyCap === 'number' && Number.isInteger(rec.rewardedDailyCap) && rec.rewardedDailyCap >= 0
      ? rec.rewardedDailyCap
      : undefined;
  const rewardedCooldownSeconds =
    typeof rec.rewardedCooldownSeconds === 'number' &&
    Number.isInteger(rec.rewardedCooldownSeconds) &&
    rec.rewardedCooldownSeconds >= 0
      ? rec.rewardedCooldownSeconds
      : undefined;
  const requireServerSideVerification =
    typeof rec.requireServerSideVerification === 'boolean' ? rec.requireServerSideVerification : true;
  const allowRewardedWhenInterstitialsDisabled =
    typeof rec.allowRewardedWhenInterstitialsDisabled === 'boolean'
      ? rec.allowRewardedWhenInterstitialsDisabled
      : true;
  const notes = typeof rec.notes === 'string' && rec.notes.trim().length > 0 ? rec.notes.trim() : undefined;

  return {
    ...(rewardedDailyCap !== undefined ? { rewardedDailyCap } : {}),
    ...(rewardedCooldownSeconds !== undefined ? { rewardedCooldownSeconds } : {}),
    requireServerSideVerification,
    allowRewardedWhenInterstitialsDisabled,
    ...(notes !== undefined ? { notes } : {}),
  };
}

/**
 * Deterministic runtime ad policy resolution guaranteeing global hard ceilings
 * and emergency kill switches can never be weakened by game-level settings.
 */
export function resolveEffectiveAdPolicy(
  globalPolicy: GlobalPolicyLike,
  gamePolicy: GamePolicyLike,
): EffectiveAdPolicy {
  const stopReasons: string[] = [];
  if (globalPolicy.killSwitchActive) stopReasons.push('GLOBAL_KILL_SWITCH');
  if (gamePolicy.killSwitchActive) stopReasons.push('GAME_KILL_SWITCH');
  if (!globalPolicy.adsEnabled) stopReasons.push('GLOBAL_ADS_DISABLED');
  if (!gamePolicy.adsEnabled) stopReasons.push('GAME_ADS_DISABLED');

  const killedFormats = Array.from(
    new Set([...(globalPolicy.killedFormats ?? []), ...(gamePolicy.killedFormats ?? [])]),
  );
  const killedSet = new Set(killedFormats);
  const globalFormatsSet = new Set(globalPolicy.enabledFormats);

  const enabledFormats = Array.from(
    new Set(
      gamePolicy.enabledFormats.filter((fmt) => globalFormatsSet.has(fmt) && !killedSet.has(fmt)),
    ),
  );

  const clampedFields: string[] = [];

  if (
    gamePolicy.enabledFormats.some((fmt) => !globalFormatsSet.has(fmt) || killedSet.has(fmt))
  ) {
    clampedFields.push('enabledFormats');
  }

  const sessionCap = Math.min(gamePolicy.sessionCap, globalPolicy.maxAdsPerSession);
  if (sessionCap !== gamePolicy.sessionCap) {
    clampedFields.push('sessionCap');
  }

  const cooldownSeconds = Math.max(gamePolicy.cooldownSeconds, globalPolicy.minCooldownSeconds);
  if (cooldownSeconds !== gamePolicy.cooldownSeconds) {
    clampedFields.push('cooldownSeconds');
  }

  const interstitialIntervalRounds = Math.max(
    gamePolicy.interstitialIntervalRounds,
    globalPolicy.minGameplayIntervalRounds,
  );
  if (interstitialIntervalRounds !== gamePolicy.interstitialIntervalRounds) {
    clampedFields.push('interstitialIntervalRounds');
  }

  const blockedCountries = Array.from(
    new Set([...globalPolicy.blockedCountries, ...gamePolicy.blockedCountries]),
  ).sort();
  const blockedSet = new Set(blockedCountries);

  const allowedCountries = Array.from(
    new Set(gamePolicy.allowedCountries.filter((code) => !blockedSet.has(code))),
  ).sort();
  if (allowedCountries.length !== gamePolicy.allowedCountries.length) {
    clampedFields.push('allowedCountries');
  }

  const requireConsent = globalPolicy.requireUmpConsent || gamePolicy.requireConsent;
  if (requireConsent !== gamePolicy.requireConsent) {
    clampedFields.push('requireConsent');
  }

  const excludePremiumUsers = globalPolicy.excludePremiumUsers || gamePolicy.excludePremiumUsers;
  if (excludePremiumUsers !== gamePolicy.excludePremiumUsers) {
    clampedFields.push('excludePremiumUsers');
  }

  return {
    adsEnabled: stopReasons.length === 0,
    stopReasons,
    enabledFormats,
    killedFormats,
    sessionCap,
    cooldownSeconds,
    interstitialIntervalRounds,
    blockedCountries,
    allowedCountries,
    requireConsent,
    excludePremiumUsers,
    childDirectedDefault: globalPolicy.childDirectedDefault,
    clampedFields,
    customRules: normalizeGameCustomRules(gamePolicy.customRules),
  };
}

export interface LiveOpsConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  coinMultiplier: number;
  botWaitSeconds: number;
  minSupportedVersion: string | null;
  forceUpdateUrl: string | null;
  inGameAnnouncement: string | null;
}

export const DEFAULT_LIVE_OPS_CONFIG: LiveOpsConfig = {
  maintenanceMode: false,
  maintenanceMessage: null,
  coinMultiplier: 1,
  botWaitSeconds: 15,
  minSupportedVersion: null,
  forceUpdateUrl: null,
  inGameAnnouncement: null,
};

export function normalizeLiveOpsConfig(raw: unknown): LiveOpsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_LIVE_OPS_CONFIG };
  }
  const rec = raw as Record<string, unknown>;
  const maintenanceMode = typeof rec.maintenanceMode === 'boolean' ? rec.maintenanceMode : false;
  const maintenanceMessage =
    typeof rec.maintenanceMessage === 'string' && rec.maintenanceMessage.trim().length > 0
      ? rec.maintenanceMessage.trim().slice(0, 280)
      : null;
  const rawMult = Number(rec.coinMultiplier);
  const coinMultiplier =
    Number.isFinite(rawMult) && rawMult >= 0.1 && rawMult <= 10 ? Math.round(rawMult * 100) / 100 : 1;
  const rawWait = Number(rec.botWaitSeconds);
  const botWaitSeconds =
    Number.isFinite(rawWait) && rawWait >= 0 && rawWait <= 300 ? Math.round(rawWait) : 15;
  const minSupportedVersion =
    typeof rec.minSupportedVersion === 'string' && rec.minSupportedVersion.trim().length > 0
      ? rec.minSupportedVersion.trim().slice(0, 32)
      : null;
  const rawForceUrl = typeof rec.forceUpdateUrl === 'string' ? rec.forceUpdateUrl.trim() : '';
  const forceUpdateUrl =
    /^https:\/\/(?!localhost(?:[:/]|$)|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?)/i.test(
      rawForceUrl,
    )
      ? rawForceUrl.slice(0, 500)
      : null;
  const inGameAnnouncement =
    typeof rec.inGameAnnouncement === 'string' && rec.inGameAnnouncement.trim().length > 0
      ? rec.inGameAnnouncement.trim().slice(0, 400)
      : null;

  return {
    maintenanceMode,
    maintenanceMessage,
    coinMultiplier,
    botWaitSeconds,
    minSupportedVersion,
    forceUpdateUrl,
    inGameAnnouncement,
  };
}
