import { describe, expect, it } from 'vitest';
import { resolveEffectiveAdPolicy } from '@ess/shared';

describe('resolveEffectiveAdPolicy', () => {
  const baseGlobal = {
    adsEnabled: true,
    killSwitchActive: false,
    enabledFormats: ['BANNER', 'INTERSTITIAL', 'REWARDED'] as const,
    killedFormats: [] as const,
    maxAdsPerSession: 4,
    minCooldownSeconds: 90,
    minGameplayIntervalRounds: 3,
    blockedCountries: ['KP'],
    requireUmpConsent: true,
    childDirectedDefault: false,
    excludePremiumUsers: true,
  };

  it('clamps game settings that exceed global hard ceilings or conflict with country/consent rules', () => {
    const effective = resolveEffectiveAdPolicy(baseGlobal, {
      adsEnabled: true,
      killSwitchActive: false,
      intensityPreset: 'HIGH',
      enabledFormats: ['BANNER', 'INTERSTITIAL', 'APP_OPEN'],
      killedFormats: ['INTERSTITIAL'],
      interstitialIntervalRounds: 1,
      cooldownSeconds: 30,
      sessionCap: 10,
      blockedCountries: ['CN'],
      allowedCountries: ['IN', 'KP', 'US'],
      excludePremiumUsers: false,
      requireConsent: false,
      customRules: { rewardedDailyCap: 8, requireServerSideVerification: true },
    });

    expect(effective.adsEnabled).toBe(true);
    expect(effective.sessionCap).toBe(4);
    expect(effective.cooldownSeconds).toBe(90);
    expect(effective.interstitialIntervalRounds).toBe(3);
    expect(effective.enabledFormats).toEqual(['BANNER']);
    expect(effective.killedFormats).toEqual(['INTERSTITIAL']);
    expect(effective.blockedCountries).toEqual(['CN', 'KP']);
    expect(effective.allowedCountries).toEqual(['IN', 'US']);
    expect(effective.excludePremiumUsers).toBe(true);
    expect(effective.requireConsent).toBe(true);
    expect(effective.customRules.rewardedDailyCap).toBe(8);
    expect(effective.clampedFields).toContain('sessionCap');
    expect(effective.clampedFields).toContain('cooldownSeconds');
    expect(effective.clampedFields).toContain('interstitialIntervalRounds');
    expect(effective.clampedFields).toContain('enabledFormats');
    expect(effective.clampedFields).toContain('allowedCountries');
  });

  it('suppresses effective adsEnabled when either global or game kill switch is active', () => {
    const killedByGlobal = resolveEffectiveAdPolicy(
      { ...baseGlobal, killSwitchActive: true },
      {
        adsEnabled: true,
        killSwitchActive: false,
        intensityPreset: 'LOW',
        enabledFormats: ['BANNER'],
        interstitialIntervalRounds: 5,
        cooldownSeconds: 240,
        sessionCap: 2,
        blockedCountries: [],
        allowedCountries: [],
        excludePremiumUsers: true,
        requireConsent: true,
      },
    );

    expect(killedByGlobal.adsEnabled).toBe(false);
    expect(killedByGlobal.stopReasons).toContain('GLOBAL_KILL_SWITCH');
  });
});
