import type { EffectiveAdPolicy } from '@ess/shared';

export interface PlacementMappingSource {
  id: string;
  placementKey: string;
  displayName: string;
  adFormat: string;
  enabled: boolean;
  cooldownSeconds: number | null;
  maxPerSession: number | null;
  mappings: Array<{
    isPrimary: boolean;
    active: boolean;
    adMobAdUnit: {
      googleAdUnitId: string;
      rewardItem: string | null;
      rewardAmount: number | null;
      adMobApp?: {
        platform: string;
      } | null;
    };
  }>;
}

export interface SerializedPlacementEntry {
  format: string;
  enabled: boolean;
  gameplayBannerLocked: boolean;
  adUnitId: string | null;
  androidAdUnitId: string | null;
  iosAdUnitId: string | null;
  rewardItem: string | null;
  rewardAmount: number | null;
  cooldownSeconds: number;
  maxPerSession: number;
  dailyCap: number;
}

/**
 * Hard-locked ESS monetization rule: gameplay banners during active match play are always OFF.
 */
export function isGameplayBannerPlacement(placementKey: string, adFormat: string): boolean {
  if (adFormat !== 'BANNER') {
    return false;
  }
  return /(gameplay|in[_-]?game|match[_-]?banner|board[_-]?banner|active[_-]?play)/i.test(
    placementKey,
  );
}

/**
 * Canonical remote config placement builder shared across AdMob Studio, Ad Controls, and Remote Config.
 * Preserves separate Android and iOS unit IDs per ESS placement key without duplicating config formats.
 */
export function buildPlacementPayloadMap(
  placements: readonly PlacementMappingSource[],
  effective: Pick<
    EffectiveAdPolicy,
    | 'adsEnabled'
    | 'enabledFormats'
    | 'killedFormats'
    | 'cooldownSeconds'
    | 'sessionCap'
    | 'customRules'
  >,
): Record<string, SerializedPlacementEntry> {
  const result: Record<string, SerializedPlacementEntry> = {};

  const sorted = [...placements].sort((a, b) => a.placementKey.localeCompare(b.placementKey));
  for (const p of sorted) {
    const activeMappings = p.mappings.filter((m) => m.active);
    const androidMapping =
      activeMappings.find(
        (m) => m.isPrimary && m.adMobAdUnit.adMobApp?.platform === 'ANDROID',
      ) ?? activeMappings.find((m) => m.adMobAdUnit.adMobApp?.platform === 'ANDROID');
    const iosMapping =
      activeMappings.find((m) => m.isPrimary && m.adMobAdUnit.adMobApp?.platform === 'IOS') ??
      activeMappings.find((m) => m.adMobAdUnit.adMobApp?.platform === 'IOS');
    const primary = activeMappings.find((m) => m.isPrimary) ?? activeMappings[0];

    const gameplayBannerLocked = isGameplayBannerPlacement(p.placementKey, p.adFormat);
    const formatKilled =
      effective.killedFormats.includes(p.adFormat as never) ||
      !effective.enabledFormats.includes(p.adFormat as never);

    const enabled =
      !gameplayBannerLocked && effective.adsEnabled && p.enabled && !formatKilled;

    const cooldownSeconds =
      p.cooldownSeconds !== null
        ? Math.max(p.cooldownSeconds, effective.cooldownSeconds)
        : effective.cooldownSeconds;
    const maxPerSession =
      p.maxPerSession !== null
        ? Math.min(p.maxPerSession, effective.sessionCap)
        : effective.sessionCap;
    const dailyCap =
      p.maxPerSession ?? effective.customRules.rewardedDailyCap ?? effective.sessionCap;

    result[p.placementKey] = {
      format: p.adFormat,
      enabled,
      gameplayBannerLocked,
      adUnitId:
        primary?.adMobAdUnit.googleAdUnitId ??
        androidMapping?.adMobAdUnit.googleAdUnitId ??
        iosMapping?.adMobAdUnit.googleAdUnitId ??
        null,
      androidAdUnitId: androidMapping?.adMobAdUnit.googleAdUnitId ?? null,
      iosAdUnitId: iosMapping?.adMobAdUnit.googleAdUnitId ?? null,
      rewardItem: primary?.adMobAdUnit.rewardItem ?? null,
      rewardAmount: primary?.adMobAdUnit.rewardAmount ?? null,
      cooldownSeconds,
      maxPerSession,
      dailyCap,
    };
  }

  return result;
}

export interface UnityAdsAppSource {
  platform: string;
  unityGameId: string | null;
  testMode: string | null;
  placements: Array<{
    placementKey: string;
    adFormat: string;
    status: string;
  }>;
}

export interface SerializedUnityAdsSection {
  gameId: string | null;
  androidGameId: string | null;
  iosGameId: string | null;
  testMode: boolean;
  placements: Record<
    string,
    {
      format: string;
      enabled: boolean;
      cooldownSeconds: number;
      maxPerSession: number;
    }
  >;
}

/**
 * Builds optional Unity Ads section for signed remote config envelopes when a game links Unity Ads apps.
 */
export function buildUnityAdsConfigSection(
  unityApps: readonly UnityAdsAppSource[],
  effective: Pick<
    EffectiveAdPolicy,
    'adsEnabled' | 'enabledFormats' | 'killedFormats' | 'cooldownSeconds' | 'sessionCap'
  >,
): SerializedUnityAdsSection | undefined {
  if (unityApps.length === 0) {
    return undefined;
  }

  const androidApp = unityApps.find((a) => /android/i.test(a.platform) && a.unityGameId);
  const iosApp = unityApps.find((a) => /ios/i.test(a.platform) && a.unityGameId);
  const anyGameId = unityApps.find((a) => a.unityGameId)?.unityGameId ?? null;
  const testMode = unityApps.some((a) => /forced|test/i.test(a.testMode ?? ''));

  const placements: SerializedUnityAdsSection['placements'] = {};
  const allPlacements = unityApps
    .flatMap((a) => a.placements)
    .sort((a, b) => a.placementKey.localeCompare(b.placementKey));

  for (const p of allPlacements) {
    const gameplayLocked = isGameplayBannerPlacement(p.placementKey, p.adFormat);
    const formatKilled =
      effective.killedFormats.includes(p.adFormat as never) ||
      !effective.enabledFormats.includes(p.adFormat as never);
    const enabled =
      !gameplayLocked && effective.adsEnabled && p.status === 'ACTIVE' && !formatKilled;

    placements[p.placementKey] = {
      format: p.adFormat,
      enabled,
      cooldownSeconds: effective.cooldownSeconds,
      maxPerSession: effective.sessionCap,
    };
  }

  return {
    gameId: androidApp?.unityGameId ?? iosApp?.unityGameId ?? anyGameId,
    androidGameId: androidApp?.unityGameId ?? null,
    iosGameId: iosApp?.unityGameId ?? null,
    testMode,
    placements,
  };
}
