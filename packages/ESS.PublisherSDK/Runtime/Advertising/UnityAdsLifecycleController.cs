using System;
using System.Collections.Generic;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Privacy;

namespace ESS.PublisherSDK.Advertising
{
    /// <summary>
    /// Policy-safe runtime lifecycle controller for Unity Ads placements, enforcing ESS kill switches,
    /// consent/COPPA gating, gameplay banner locks, round intervals, cooldowns, caps, and retry backoff.
    /// </summary>
    public sealed class UnityAdsLifecycleController
    {
        private readonly IUnityAdsAdapter _adapter;
        private readonly ConsentAndPrivacyController _privacy;
        private readonly string _configuredGameId;
        private readonly bool _forceTestMode;
        private readonly bool _isIosPlatform;

        private readonly Dictionary<string, PlacementRuntimeState> _states = new Dictionary<string, PlacementRuntimeState>();
        private RemoteConfigPayload _activePayload;
        private DateTime _lastInterstitialShownUtc = DateTime.MinValue;
        private int _totalSessionImpressions;
        private int _roundsSinceLastInterstitial;

        public bool IsConfigured => _adapter != null;
        public bool IsGameplayActive { get; private set; }
        public int MaxRetryBackoffExponent { get; set; } = 5; // 2^5 = 32s cap (base 2s)

        public event Action<string> OnAdLoaded;
        public event Action<string, string> OnAdFailed;
        public event Action<string> OnAdImpression;
        public event Action<string> OnAdClicked;
        public event Action<string> OnAdCompleted;
        public event Action<string> OnAdSkipped;

        public UnityAdsLifecycleController(
            IUnityAdsAdapter adapter,
            ConsentAndPrivacyController privacy,
            string configuredGameId = null,
            bool forceTestMode = false,
            bool isIosPlatform = false)
        {
            _adapter = adapter;
            _privacy = privacy ?? throw new ArgumentNullException(nameof(privacy));
            _configuredGameId = configuredGameId;
            _forceTestMode = forceTestMode;
            _isIosPlatform = isIosPlatform;
        }

        public void ApplyPayload(RemoteConfigPayload payload, Action<bool> onComplete = null)
        {
            _activePayload = payload;
            if (_adapter == null)
            {
                onComplete?.Invoke(false);
                return;
            }
            if (payload == null || !_privacy.CanInitializeAdSdk(payload.Policy))
            {
                onComplete?.Invoke(false);
                return;
            }

            string gameId = ResolveUnityGameId(payload);
            if (string.IsNullOrWhiteSpace(gameId))
            {
                onComplete?.Invoke(false);
                return;
            }

            if (_adapter.IsInitialized)
            {
                onComplete?.Invoke(true);
                return;
            }

            bool useTestMode = _forceTestMode || (payload.UnityAds?.TestMode ?? false);
            _adapter.Initialize(gameId, useTestMode, _privacy.Snapshot, onComplete);
        }

        public string ResolveUnityGameId(RemoteConfigPayload payload = null)
        {
            RemoteConfigPayload target = payload ?? _activePayload;
            if (target?.UnityAds != null)
            {
                if (_isIosPlatform && !string.IsNullOrWhiteSpace(target.UnityAds.IosGameId))
                {
                    return target.UnityAds.IosGameId;
                }
                if (!_isIosPlatform && !string.IsNullOrWhiteSpace(target.UnityAds.AndroidGameId))
                {
                    return target.UnityAds.AndroidGameId;
                }
                if (!string.IsNullOrWhiteSpace(target.UnityAds.GameId))
                {
                    return target.UnityAds.GameId;
                }
            }
            return _configuredGameId;
        }

        public void SetGameplayActive(bool active) => IsGameplayActive = active;

        public void RecordRoundCompleted() => _roundsSinceLastInterstitial++;

        public PlacementRuntimeState GetState(string placementKey)
        {
            if (!_states.TryGetValue(placementKey, out PlacementRuntimeState state))
            {
                state = new PlacementRuntimeState();
                _states[placementKey] = state;
            }
            return state;
        }

        public bool TryLoad(string placementKey, DateTime utcNow, out string rejectionReason)
        {
            if (_adapter == null)
            {
                rejectionReason = "Unity Ads adapter is not configured.";
                return false;
            }
            if (_activePayload == null)
            {
                rejectionReason = "No verified remote configuration loaded.";
                return false;
            }
            if (!TryResolvePlacement(placementKey, out UnityPlacementConfig placement, out rejectionReason))
            {
                return false;
            }

            PlacementRuntimeState state = GetState(placementKey);
            if (!AdPolicyEvaluationHelper.ValidateCanLoad(
                    _activePayload,
                    _privacy,
                    state,
                    placementKey,
                    placement.Format,
                    IsGameplayActive,
                    utcNow,
                    out rejectionReason))
            {
                return false;
            }

            state.IsLoading = true;
            _adapter.LoadAd(
                placementKey,
                placement.Format,
                onLoaded: () =>
                {
                    state.IsLoading = false;
                    state.IsLoaded = true;
                    state.ConsecutiveFailures = 0;
                    state.NextRetryAllowedUtc = DateTime.MinValue;
                    OnAdLoaded?.Invoke(placementKey);
                },
                onFailedToLoad: error =>
                {
                    state.IsLoading = false;
                    state.IsLoaded = false;
                    state.ConsecutiveFailures++;
                    int power = Math.Min(state.ConsecutiveFailures, MaxRetryBackoffExponent);
                    state.NextRetryAllowedUtc = utcNow.AddSeconds(Math.Pow(2, power));
                    OnAdFailed?.Invoke(placementKey, error);
                });

            rejectionReason = null;
            return true;
        }

        public bool TryShow(string placementKey, DateTime utcNow, out string rejectionReason)
        {
            if (_adapter == null)
            {
                rejectionReason = "Unity Ads adapter is not configured.";
                return false;
            }
            if (_activePayload == null)
            {
                rejectionReason = "Missing active remote configuration.";
                return false;
            }
            if (!TryResolvePlacement(placementKey, out UnityPlacementConfig placement, out rejectionReason))
            {
                return false;
            }

            PlacementRuntimeState state = GetState(placementKey);
            int maxPerSession = placement.MaxPerSession > 0
                ? placement.MaxPerSession
                : _activePayload.Policy.SessionCap;

            if (!AdPolicyEvaluationHelper.ValidateCanShow(
                    _activePayload,
                    _privacy,
                    state,
                    placementKey,
                    placement.Format,
                    maxPerSession,
                    dailyCap: 0,
                    IsGameplayActive,
                    _roundsSinceLastInterstitial,
                    _lastInterstitialShownUtc,
                    _totalSessionImpressions,
                    utcNow,
                    out rejectionReason))
            {
                return false;
            }

            state.IsShowing = true;
            state.IsLoaded = false;
            bool startedRecorded = false;
            bool finishedRecorded = false;

            _adapter.ShowAd(
                placementKey,
                placement.Format,
                onStart: () =>
                {
                    if (startedRecorded) return;
                    startedRecorded = true;
                    state.SessionImpressions++;
                    state.LastShownUtc = utcNow;
                    _totalSessionImpressions++;
                    if (string.Equals(placement.Format, "INTERSTITIAL", StringComparison.OrdinalIgnoreCase))
                    {
                        _lastInterstitialShownUtc = utcNow;
                        _roundsSinceLastInterstitial = 0;
                    }
                    OnAdImpression?.Invoke(placementKey);
                },
                onClick: () => OnAdClicked?.Invoke(placementKey),
                onComplete: () =>
                {
                    if (finishedRecorded) return;
                    finishedRecorded = true;
                    state.IsShowing = false;
                    _adapter.DestroyPlacement(placementKey);
                    OnAdCompleted?.Invoke(placementKey);
                },
                onSkipped: () =>
                {
                    if (finishedRecorded) return;
                    finishedRecorded = true;
                    state.IsShowing = false;
                    _adapter.DestroyPlacement(placementKey);
                    OnAdSkipped?.Invoke(placementKey);
                },
                onFailedToShow: err =>
                {
                    if (finishedRecorded) return;
                    finishedRecorded = true;
                    state.IsShowing = false;
                    _adapter.DestroyPlacement(placementKey);
                    OnAdFailed?.Invoke(placementKey, err);
                });

            rejectionReason = null;
            return true;
        }

        public void DestroyAll()
        {
            if (_adapter != null)
            {
                foreach (string key in new List<string>(_states.Keys))
                {
                    _adapter.DestroyPlacement(key);
                }
            }
            _states.Clear();
        }

        private bool TryResolvePlacement(
            string placementKey,
            out UnityPlacementConfig placement,
            out string rejectionReason)
        {
            if (string.IsNullOrWhiteSpace(placementKey))
            {
                placement = null;
                rejectionReason = "Placement key is required.";
                return false;
            }

            if (_activePayload.UnityAds?.Placements != null &&
                _activePayload.UnityAds.Placements.TryGetValue(placementKey, out placement))
            {
                if (!placement.Enabled)
                {
                    rejectionReason = $"Unity placement '{placementKey}' is disabled by configuration.";
                    return false;
                }
                rejectionReason = null;
                return true;
            }

            // Fallback lookup if Unity placement key shares a canonical key in main Placements map
            if (_activePayload.Placements != null &&
                _activePayload.Placements.TryGetValue(placementKey, out PlacementConfig shared))
            {
                placement = new UnityPlacementConfig
                {
                    PlacementKey = placementKey,
                    Format = shared.Format,
                    Enabled = shared.Enabled,
                    CooldownSeconds = shared.CooldownSeconds,
                    MaxPerSession = shared.MaxPerSession,
                };
                if (!placement.Enabled)
                {
                    rejectionReason = $"Placement '{placementKey}' is disabled by configuration.";
                    return false;
                }
                rejectionReason = null;
                return true;
            }

            placement = null;
            rejectionReason = $"Unknown Unity Ads placement '{placementKey}'.";
            return false;
        }
    }
}
