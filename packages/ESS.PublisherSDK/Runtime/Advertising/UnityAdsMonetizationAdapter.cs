#if ESS_UNITY_ADS_ENABLED
using System;
using System.Collections.Generic;
using ESS.PublisherSDK.Privacy;
using UnityEngine.Advertisements;

namespace ESS.PublisherSDK.Advertising
{
    /// <summary>
    /// Concrete Unity Ads SDK v4+ bridge compiled automatically inside Unity 6 when
    /// com.unity.ads (>= 4.0.0) is installed.
    /// </summary>
    public sealed class UnityAdsMonetizationAdapter :
        IUnityAdsAdapter,
        IUnityAdsInitializationListener,
        IUnityAdsLoadListener,
        IUnityAdsShowListener
    {
        private readonly Dictionary<string, (Action onLoaded, Action<string> onFailed)> _pendingLoads =
            new Dictionary<string, (Action, Action<string>)>();
        private readonly Dictionary<string, (Action onStart, Action onClick, Action onComplete, Action onSkipped, Action<string> onFailed)> _pendingShows =
            new Dictionary<string, (Action, Action, Action, Action, Action<string>)>();
        private readonly HashSet<string> _activeBanners = new HashSet<string>();

        private Action<bool> _pendingInitCallback;

        public bool IsInitialized { get; private set; }

        public void Initialize(
            string gameId,
            bool testMode,
            PrivacySnapshot privacy,
            Action<bool> onInitialized)
        {
            if (string.IsNullOrWhiteSpace(gameId))
            {
                onInitialized?.Invoke(false);
                return;
            }

            ApplyPrivacyMetadata(privacy);

            if (Advertisement.isInitialized || IsInitialized)
            {
                IsInitialized = true;
                onInitialized?.Invoke(true);
                return;
            }

            _pendingInitCallback = onInitialized;
            Advertisement.Initialize(gameId.Trim(), testMode, this);
        }

        public void LoadAd(
            string placementId,
            string format,
            Action onLoaded,
            Action<string> onFailedToLoad)
        {
            if (string.IsNullOrWhiteSpace(placementId))
            {
                onFailedToLoad?.Invoke("Unity Ads placementId is required.");
                return;
            }

            if (string.Equals(format, "BANNER", StringComparison.OrdinalIgnoreCase))
            {
                Advertisement.Banner.SetPosition(BannerPosition.BOTTOM_CENTER);
                var bannerOptions = new BannerLoadOptions
                {
                    loadCallback = () =>
                    {
                        _activeBanners.Add(placementId);
                        onLoaded?.Invoke();
                    },
                    errorCallback = msg => onFailedToLoad?.Invoke(msg ?? "Unity banner load failed.")
                };
                Advertisement.Banner.Load(placementId, bannerOptions);
                return;
            }

            _pendingLoads[placementId] = (onLoaded, onFailedToLoad);
            Advertisement.Load(placementId, this);
        }

        public void ShowAd(
            string placementId,
            string format,
            Action onStart,
            Action onClick,
            Action onComplete,
            Action onSkipped,
            Action<string> onFailedToShow)
        {
            if (string.IsNullOrWhiteSpace(placementId))
            {
                onFailedToShow?.Invoke("Unity Ads placementId is required.");
                return;
            }

            if (string.Equals(format, "BANNER", StringComparison.OrdinalIgnoreCase))
            {
                if (!_activeBanners.Contains(placementId))
                {
                    onFailedToShow?.Invoke($"Unity banner '{placementId}' is not loaded.");
                    return;
                }
                Advertisement.Banner.Show(placementId);
                onStart?.Invoke();
                onComplete?.Invoke();
                return;
            }

            _pendingShows[placementId] = (onStart, onClick, onComplete, onSkipped, onFailedToShow);
            Advertisement.Show(placementId, this);
        }

        public void DestroyPlacement(string placementId)
        {
            if (_activeBanners.Remove(placementId))
            {
                Advertisement.Banner.Hide(destroy: true);
            }
            _pendingLoads.Remove(placementId);
            _pendingShows.Remove(placementId);
        }

        public void OnInitializationComplete()
        {
            IsInitialized = true;
            Action<bool> cb = _pendingInitCallback;
            _pendingInitCallback = null;
            cb?.Invoke(true);
        }

        public void OnInitializationFailed(UnityAdsInitializationError error, string message)
        {
            IsInitialized = false;
            Action<bool> cb = _pendingInitCallback;
            _pendingInitCallback = null;
            cb?.Invoke(false);
        }

        public void OnUnityAdsAdLoaded(string placementId)
        {
            if (_pendingLoads.TryGetValue(placementId, out var cbs))
            {
                _pendingLoads.Remove(placementId);
                cbs.onLoaded?.Invoke();
            }
        }

        public void OnUnityAdsFailedToLoad(string placementId, UnityAdsLoadError error, string message)
        {
            if (_pendingLoads.TryGetValue(placementId, out var cbs))
            {
                _pendingLoads.Remove(placementId);
                cbs.onFailed?.Invoke($"{error}: {message}");
            }
        }

        public void OnUnityAdsShowStart(string placementId)
        {
            if (_pendingShows.TryGetValue(placementId, out var cbs))
            {
                cbs.onStart?.Invoke();
            }
        }

        public void OnUnityAdsShowClick(string placementId)
        {
            if (_pendingShows.TryGetValue(placementId, out var cbs))
            {
                cbs.onClick?.Invoke();
            }
        }

        public void OnUnityAdsShowComplete(string placementId, UnityAdsShowCompletionState showCompletionState)
        {
            if (!_pendingShows.TryGetValue(placementId, out var cbs))
            {
                return;
            }
            _pendingShows.Remove(placementId);

            if (showCompletionState == UnityAdsShowCompletionState.COMPLETED)
            {
                cbs.onComplete?.Invoke();
            }
            else if (showCompletionState == UnityAdsShowCompletionState.SKIPPED)
            {
                cbs.onSkipped?.Invoke();
            }
            else
            {
                cbs.onFailed?.Invoke($"Unity show ended with state: {showCompletionState}");
            }
        }

        public void OnUnityAdsShowFailure(string placementId, UnityAdsShowError error, string message)
        {
            if (_pendingShows.TryGetValue(placementId, out var cbs))
            {
                _pendingShows.Remove(placementId);
                cbs.onFailed?.Invoke($"{error}: {message}");
            }
        }

        private static void ApplyPrivacyMetadata(PrivacySnapshot privacy)
        {
            var gdprMeta = new MetaData("gdpr");
            gdprMeta.Set("consent", privacy.ConsentState == ConsentState.Obtained ? "true" : "false");
            Advertisement.SetMetaData(gdprMeta);

            var privacyMeta = new MetaData("privacy");
            privacyMeta.Set("consent", privacy.ConsentState == ConsentState.Obtained ? "true" : "false");
            Advertisement.SetMetaData(privacyMeta);

            if (privacy.IsChildDirected || privacy.IsUnderAgeOfConsent)
            {
                var userMeta = new MetaData("user");
                userMeta.Set("nonbehavioral", "true");
                Advertisement.SetMetaData(userMeta);
            }
        }
    }
}
#endif
