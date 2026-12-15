using System;
using ESS.PublisherSDK.Privacy;

namespace ESS.PublisherSDK.Advertising
{
    public interface IAdMobAdapter
    {
        bool IsInitialized { get; }

        void RequestAndUpdateUmpConsent(PrivacySnapshot privacy, Action<ConsentState> onComplete);

        void InitializeMobileAds(PrivacySnapshot privacy, Action<bool> onInitialized);

        void LoadAd(
            string placementKey,
            string format,
            string adUnitId,
            Action onLoaded,
            Action<string> onFailedToLoad);

        void ShowAd(
            string placementKey,
            string format,
            Action onImpression,
            Action onClick,
            Action onDismissed,
            Action<string> onFailedToShow,
            Action<string, int, string> onRewardEarned);

        void DestroyPlacement(string placementKey);
    }

    /// <summary>
    /// Standard Google AdMob documented test ad unit IDs (Android/iOS).
    /// Used in development and automated test verification; NEVER click-test production ad units.
    /// </summary>
    public static class GoogleTestAdUnits
    {
        public static string GetTestUnitId(string format, bool ios = false)
        {
            if (ios)
            {
                switch (format)
                {
                    case "BANNER": return "ca-app-pub-3940256099942544/2934735716";
                    case "INTERSTITIAL": return "ca-app-pub-3940256099942544/4411468910";
                    case "REWARDED": return "ca-app-pub-3940256099942544/1712485313";
                    case "REWARDED_INTERSTITIAL": return "ca-app-pub-3940256099942544/6978759866";
                    case "NATIVE": return "ca-app-pub-3940256099942544/3986624511";
                    case "APP_OPEN": return "ca-app-pub-3940256099942544/5575463023";
                    default: return "ca-app-pub-3940256099942544/2934735716";
                }
            }

            switch (format)
            {
                case "BANNER": return "ca-app-pub-3940256099942544/6300978111";
                case "INTERSTITIAL": return "ca-app-pub-3940256099942544/1033173712";
                case "REWARDED": return "ca-app-pub-3940256099942544/5224354917";
                case "REWARDED_INTERSTITIAL": return "ca-app-pub-3940256099942544/5354046379";
                case "NATIVE": return "ca-app-pub-3940256099942544/2247696110";
                case "APP_OPEN": return "ca-app-pub-3940256099942544/9257395921";
                default: return "ca-app-pub-3940256099942544/6300978111";
            }
        }

        public static bool IsGoogleTestUnit(string adUnitId)
        {
            return !string.IsNullOrEmpty(adUnitId) &&
                   adUnitId.StartsWith("ca-app-pub-3940256099942544/", StringComparison.Ordinal);
        }
    }
}
