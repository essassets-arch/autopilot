using System;
using System.Collections.Generic;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Privacy;

namespace ESS.PublisherSDK.Advertising
{
    public sealed class PlacementRuntimeState
    {
        public bool IsLoading { get; set; }
        public bool IsLoaded { get; set; }
        public bool IsShowing { get; set; }
        public int ConsecutiveFailures { get; set; }
        public DateTime NextRetryAllowedUtc { get; set; }
        public DateTime LastShownUtc { get; set; }
        public int SessionImpressions { get; set; }
    }

    public sealed class AdLifecycleController
    {
        private readonly IAdMobAdapter _adapter;
        private readonly ConsentAndPrivacyController _privacy;
        private readonly bool _useTestAdsOnly;
        private readonly bool _isIosPlatform;

        private readonly Dictionary<string, PlacementRuntimeState> _states = new Dictionary<string, PlacementRuntimeState>();
        private readonly HashSet<string> _seenRewardTransactions = new HashSet<string>();

        private RemoteConfigPayload _activePayload;
        private DateTime _lastInterstitialShownUtc = DateTime.MinValue;
        private int _totalSessionImpressions;
        private int _roundsSinceLastInterstitial;

        public bool IsGameplayActive { get; private set; }
        public int MaxRetryBackoffExponent { get; set; } = 5; // 2^5 = 32s cap (base 2s)

        public event Action<string> OnAdLoaded;
        public event Action<string, string> OnAdFailed;
        public event Action<string> OnAdImpression;
        public event Action<string> OnAdClicked;
        public event Action<string> OnAdDismissed;
        public event Action<string, string, int, string> OnRewardGranted;

        public AdLifecycleController(
            IAdMobAdapter adapter,
            ConsentAndPrivacyController privacy,
            bool useTestAdsOnly,
            bool isIosPlatform = false)
        {
            _adapter = adapter ?? throw new ArgumentNullException(nameof(adapter));
            _privacy = privacy ?? throw new ArgumentNullException(nameof(privacy));
            _useTestAdsOnly = useTestAdsOnly;
            _isIosPlatform = isIosPlatform;
        }

        public void ApplyPayload(RemoteConfigPayload payload, Action<bool> onComplete = null)
        {
            _activePayload = payload;
            if (payload == null || !_privacy.CanInitializeAdSdk(payload.Policy))
            {
                onComplete?.Invoke(false);
                return;
            }

            if (_adapter.IsInitialized)
            {
                onComplete?.Invoke(true);
                return;
            }

            _adapter.InitializeMobileAds(_privacy.Snapshot, onComplete);
        }

        public void SetGameplayActive(bool active)
        {
            IsGameplayActive = active;
        }

        public void RecordRoundCompleted()
        {
            _roundsSinceLastInterstitial++;
        }

        public bool TryLoad(string placementKey, DateTime utcNow, out string rejectionReason)
        {
            if (_activePayload == null)
            {
                rejectionReason = "No verified remote configuration loaded.";
                return false;
            }
            if (!_activePayload.Placements.TryGetValue(placementKey, out PlacementConfig placement))
            {
                rejectionReason = $"Unknown placement '{placementKey}'.";
                return false;
            }
            if (!_privacy.CanServeFormat(_activePayload, placement.Format, placementKey))
            {
                rejectionReason = $"Blocked by policy or privacy gates for '{placementKey}'.";
                return false;
            }

            string resolvedUnitId = ResolveAdUnitId(placement);
            if (string.IsNullOrEmpty(resolvedUnitId))
            {
                rejectionReason = $"No AdMob adUnitId configured for '{placementKey}'.";
                return false;
            }
            if (_useTestAdsOnly && !GoogleTestAdUnits.IsGoogleTestUnit(resolvedUnitId))
            {
                rejectionReason = "Safety guard blocked non-test ad unit while running in test/development mode.";
                return false;
            }

            PlacementRuntimeState state = GetOrCreateState(placementKey);
            if (state.IsLoading || state.IsLoaded)
            {
                rejectionReason = null;
                return false; // Avoid duplicate load calls
            }
            if (utcNow < state.NextRetryAllowedUtc)
            {
                rejectionReason = "Waiting for exponential retry backoff window.";
                return false;
            }

            state.IsLoading = true;
            _adapter.LoadAd(
                placementKey,
                placement.Format,
                resolvedUnitId,
                () =>
                {
                    state.IsLoading = false;
                    state.IsLoaded = true;
                    state.ConsecutiveFailures = 0;
                    state.NextRetryAllowedUtc = DateTime.MinValue;
                    OnAdLoaded?.Invoke(placementKey);
                },
                error =>
                {
                    state.IsLoading = false;
                    state.IsLoaded = false;
                    state.ConsecutiveFailures++;
                    int power = Math.Min(state.ConsecutiveFailures, MaxRetryBackoffExponent);
                    double backoffSeconds = Math.Pow(2, power);
                    state.NextRetryAllowedUtc = utcNow.AddSeconds(backoffSeconds);
                    OnAdFailed?.Invoke(placementKey, error);
                });

            rejectionReason = null;
            return true;
        }

        public bool TryShow(string placementKey, DateTime utcNow, out string rejectionReason)
        {
            if (_activePayload == null || !_activePayload.Placements.TryGetValue(placementKey, out PlacementConfig placement))
            {
                rejectionReason = "Missing active configuration or placement.";
                return false;
            }

            if (!_privacy.CanServeFormat(_activePayload, placement.Format, placementKey))
            {
                rejectionReason = "Blocked by privacy, consent, country, or kill-switch rules.";
                return false;
            }

            if (placement.Format == "INTERSTITIAL")
            {
                if (IsGameplayActive)
                {
                    rejectionReason = "Interstitials must never interrupt active gameplay.";
                    return false;
                }
                if (_roundsSinceLastInterstitial < _activePayload.Policy.InterstitialIntervalRounds)
                {
                    rejectionReason = $"Interstitial round interval not met ({_roundsSinceLastInterstitial}/{_activePayload.Policy.InterstitialIntervalRounds}).";
                    return false;
                }
                if (_lastInterstitialShownUtc != DateTime.MinValue &&
                    (utcNow - _lastInterstitialShownUtc).TotalSeconds < _activePayload.Policy.CooldownSeconds)
                {
                    rejectionReason = "Global interstitial cooldown window active.";
                    return false;
                }
            }

            if (_totalSessionImpressions >= _activePayload.Policy.SessionCap)
            {
                rejectionReason = "Session ad cap reached.";
                return false;
            }

            PlacementRuntimeState state = GetOrCreateState(placementKey);
            if (state.SessionImpressions >= placement.MaxPerSession)
            {
                rejectionReason = "Placement session cap reached.";
                return false;
            }

            if (!state.IsLoaded || state.IsShowing)
            {
                rejectionReason = state.IsShowing ? "Ad already presenting." : "Ad not loaded yet.";
                return false;
            }

            state.IsShowing = true;
            state.IsLoaded = false;
            bool impressionRecorded = false;
            bool dismissRecorded = false;

            _adapter.ShowAd(
                placementKey,
                placement.Format,
                onImpression: () =>
                {
                    if (impressionRecorded) return;
                    impressionRecorded = true;
                    state.SessionImpressions++;
                    state.LastShownUtc = utcNow;
                    _totalSessionImpressions++;
                    if (placement.Format == "INTERSTITIAL")
                    {
                        _lastInterstitialShownUtc = utcNow;
                        _roundsSinceLastInterstitial = 0;
                    }
                    OnAdImpression?.Invoke(placementKey);
                },
                onClick: () => OnAdClicked?.Invoke(placementKey),
                onDismissed: () =>
                {
                    if (dismissRecorded) return;
                    dismissRecorded = true;
                    state.IsShowing = false;
                    _adapter.DestroyPlacement(placementKey);
                    OnAdDismissed?.Invoke(placementKey);
                },
                onFailedToShow: err =>
                {
                    state.IsShowing = false;
                    _adapter.DestroyPlacement(placementKey);
                    OnAdFailed?.Invoke(placementKey, err);
                },
                onRewardEarned: (txId, amount, item) =>
                {
                    string uniqueTx = string.IsNullOrEmpty(txId) ? $"{placementKey}:{utcNow.Ticks}" : txId;
                    if (!_seenRewardTransactions.Add(uniqueTx))
                    {
                        return; // Guard against duplicate reward grants for same transaction
                    }
                    OnRewardGranted?.Invoke(placementKey, uniqueTx, amount, item);
                });

            rejectionReason = null;
            return true;
        }

        public void DestroyAll()
        {
            foreach (string key in new List<string>(_states.Keys))
            {
                _adapter.DestroyPlacement(key);
            }
            _states.Clear();
        }

        public PlacementRuntimeState GetState(string placementKey) => GetOrCreateState(placementKey);

        private string ResolveAdUnitId(PlacementConfig placement)
        {
            if (_useTestAdsOnly)
            {
                return GoogleTestAdUnits.GetTestUnitId(placement.Format, _isIosPlatform);
            }
            return placement.AdUnitId;
        }

        private PlacementRuntimeState GetOrCreateState(string placementKey)
        {
            if (!_states.TryGetValue(placementKey, out PlacementRuntimeState state))
            {
                state = new PlacementRuntimeState();
                _states[placementKey] = state;
            }
            return state;
        }
    }
}
