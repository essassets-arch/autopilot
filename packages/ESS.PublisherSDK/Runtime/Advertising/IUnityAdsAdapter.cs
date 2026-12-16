using System;
using ESS.PublisherSDK.Privacy;

namespace ESS.PublisherSDK.Advertising
{
    /// <summary>
    /// Abstraction over Unity Ads (LevelPlay / Monetization SDK v4+) so core ESS policy enforcement
    /// remains testable outside the Unity Player runtime.
    /// </summary>
    public interface IUnityAdsAdapter
    {
        bool IsInitialized { get; }

        void Initialize(
            string gameId,
            bool testMode,
            PrivacySnapshot privacy,
            Action<bool> onInitialized);

        void LoadAd(
            string placementId,
            string format,
            Action onLoaded,
            Action<string> onFailedToLoad);

        void ShowAd(
            string placementId,
            string format,
            Action onStart,
            Action onClick,
            Action onComplete,
            Action onSkipped,
            Action<string> onFailedToShow);

        void DestroyPlacement(string placementId);
    }
}
