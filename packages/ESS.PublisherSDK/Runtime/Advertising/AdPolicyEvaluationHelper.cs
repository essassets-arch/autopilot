using System;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Privacy;

namespace ESS.PublisherSDK.Advertising
{
    /// <summary>
    /// Shared policy and safety guard helper used consistently by both AdMob and Unity Ads lifecycle controllers.
    /// </summary>
    internal static class AdPolicyEvaluationHelper
    {
        public static bool IsGameplayBannerBlocked(
            RemoteConfigPayload payload,
            string placementKey,
            string format,
            bool isGameplayActive)
        {
            if (payload == null || !payload.Policy.GameplayBannerLocked)
            {
                return false;
            }
            if (!string.Equals(format, "BANNER", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            if (isGameplayActive)
            {
                return true;
            }
            string k = (placementKey ?? string.Empty).ToLowerInvariant();
            return k.Contains("gameplay") || k.Contains("in_game") || k.Contains("ingame") || k.Contains("match_banner");
        }

        public static bool ValidateCanLoad(
            RemoteConfigPayload payload,
            ConsentAndPrivacyController privacy,
            PlacementRuntimeState state,
            string placementKey,
            string format,
            bool isGameplayActive,
            DateTime utcNow,
            out string rejectionReason)
        {
            if (!privacy.CanServeFormat(payload, format, placementKey))
            {
                rejectionReason = $"Blocked by policy or privacy gates for '{placementKey}'.";
                return false;
            }
            if (IsGameplayBannerBlocked(payload, placementKey, format, isGameplayActive))
            {
                rejectionReason = "Gameplay banner ads remain hard-locked OFF during active gameplay.";
                return false;
            }
            if (state.IsLoading || state.IsLoaded)
            {
                rejectionReason = null;
                return false; // Prevent duplicate concurrent load calls
            }
            if (utcNow < state.NextRetryAllowedUtc)
            {
                rejectionReason = "Waiting for exponential retry backoff window.";
                return false;
            }

            rejectionReason = null;
            return true;
        }

        public static bool ValidateCanShow(
            RemoteConfigPayload payload,
            ConsentAndPrivacyController privacy,
            PlacementRuntimeState state,
            string placementKey,
            string format,
            int maxPerSession,
            int dailyCap,
            bool isGameplayActive,
            int roundsSinceLastInterstitial,
            DateTime lastInterstitialShownUtc,
            int totalSessionImpressions,
            DateTime utcNow,
            out string rejectionReason)
        {
            if (!privacy.CanServeFormat(payload, format, placementKey))
            {
                rejectionReason = "Blocked by privacy, consent, country, or kill-switch rules.";
                return false;
            }
            if (IsGameplayBannerBlocked(payload, placementKey, format, isGameplayActive))
            {
                rejectionReason = "Gameplay banner ads remain hard-locked OFF during active gameplay.";
                return false;
            }

            if (string.Equals(format, "INTERSTITIAL", StringComparison.OrdinalIgnoreCase))
            {
                if (isGameplayActive)
                {
                    rejectionReason = "Interstitials must never interrupt active gameplay.";
                    return false;
                }
                if (roundsSinceLastInterstitial < payload.Policy.InterstitialIntervalRounds)
                {
                    rejectionReason = $"Interstitial round interval not met ({roundsSinceLastInterstitial}/{payload.Policy.InterstitialIntervalRounds}).";
                    return false;
                }
                if (lastInterstitialShownUtc != DateTime.MinValue &&
                    (utcNow - lastInterstitialShownUtc).TotalSeconds < payload.Policy.CooldownSeconds)
                {
                    rejectionReason = "Global interstitial cooldown window active.";
                    return false;
                }
            }

            if (totalSessionImpressions >= payload.Policy.SessionCap)
            {
                rejectionReason = "Session ad cap reached.";
                return false;
            }

            if (state.SessionImpressions >= maxPerSession ||
                (dailyCap > 0 && state.SessionImpressions >= dailyCap))
            {
                rejectionReason = "Placement session or daily cap reached.";
                return false;
            }

            if (!state.IsLoaded || state.IsShowing)
            {
                rejectionReason = state.IsShowing ? "Ad already presenting." : "Ad not loaded yet.";
                return false;
            }

            rejectionReason = null;
            return true;
        }
    }
}
