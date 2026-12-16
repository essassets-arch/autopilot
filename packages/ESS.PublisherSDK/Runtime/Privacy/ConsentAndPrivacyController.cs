using ESS.PublisherSDK.Configuration;

namespace ESS.PublisherSDK.Privacy
{
    public enum ConsentState
    {
        Unknown,
        Required,
        Obtained,
        NotRequired
    }

    public sealed class PrivacySnapshot
    {
        public ConsentState ConsentState { get; set; } = ConsentState.Unknown;
        public bool IsChildDirected { get; set; }
        public bool IsUnderAgeOfConsent { get; set; }
        public bool IsPremiumUser { get; set; }
        public string CountryCode { get; set; } = string.Empty;
        public bool RestrictPersonalizedAds { get; set; }
    }

    public sealed class ConsentAndPrivacyController
    {
        public PrivacySnapshot Snapshot { get; } = new PrivacySnapshot();

        public void SetConsentStatus(ConsentState state)
        {
            Snapshot.ConsentState = state;
        }

        public void SetAgeAndChildDirected(bool childDirected, bool underAgeOfConsent)
        {
            Snapshot.IsChildDirected = childDirected;
            Snapshot.IsUnderAgeOfConsent = underAgeOfConsent;
            if (childDirected || underAgeOfConsent)
            {
                Snapshot.RestrictPersonalizedAds = true;
            }
        }

        public void SetPremiumUser(bool isPremium)
        {
            Snapshot.IsPremiumUser = isPremium;
        }

        public void SetCountryCode(string isoAlpha2)
        {
            Snapshot.CountryCode = (isoAlpha2 ?? string.Empty).Trim().ToUpperInvariant();
        }

        public bool CanInitializeAdSdk(AdPolicyConfig policy)
        {
            if (policy == null) return false;
            if (Snapshot.IsPremiumUser && policy.ExcludePremiumUsers)
            {
                return false;
            }
            if (policy.RequireConsent)
            {
                return Snapshot.ConsentState == ConsentState.Obtained || Snapshot.ConsentState == ConsentState.NotRequired;
            }
            return true;
        }

        public bool CanServeFormat(RemoteConfigPayload payload, string format, string placementKey = null)
        {
            if (payload == null || !payload.AdsEnabled || payload.KillSwitchActive)
            {
                return false;
            }
            if (Snapshot.IsPremiumUser && payload.Policy.ExcludePremiumUsers)
            {
                return false;
            }
            if (!CanInitializeAdSdk(payload.Policy))
            {
                return false;
            }
            if (!string.IsNullOrEmpty(Snapshot.CountryCode))
            {
                if (payload.Policy.BlockedCountries.Contains(Snapshot.CountryCode))
                {
                    return false;
                }
                if (payload.Policy.AllowedCountries.Count > 0 && !payload.Policy.AllowedCountries.Contains(Snapshot.CountryCode))
                {
                    return false;
                }
            }
            if (payload.Policy.KilledFormats.Contains(format) || !payload.Policy.EnabledFormats.Contains(format))
            {
                return false;
            }
            if (!string.IsNullOrEmpty(placementKey))
            {
                if (payload.Placements.TryGetValue(placementKey, out PlacementConfig adMobPlacement))
                {
                    if (!adMobPlacement.Enabled) return false;
                }
                else if (payload.UnityAds != null &&
                         payload.UnityAds.Placements != null &&
                         payload.UnityAds.Placements.TryGetValue(placementKey, out UnityPlacementConfig unityPlacement))
                {
                    if (!unityPlacement.Enabled) return false;
                }
                else
                {
                    return false;
                }
            }
            return true;
        }
    }
}
