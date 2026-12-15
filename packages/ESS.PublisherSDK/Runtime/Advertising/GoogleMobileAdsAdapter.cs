#if ESS_ADMOB_ENABLED
using System;
using System.Collections.Generic;
using ESS.PublisherSDK.Privacy;
using GoogleMobileAds.Api;
using GoogleMobileAds.Ump.Api;

namespace ESS.PublisherSDK.Advertising
{
    /// <summary>
    /// Concrete Google Mobile Ads + UMP SDK bridge compiled automatically in Unity 6 when
    /// Google Mobile Ads Unity Plugin (>= 9.0.0) is installed in the project.
    /// </summary>
    public sealed class GoogleMobileAdsAdapter : IAdMobAdapter
    {
        private readonly Dictionary<string, InterstitialAd> _interstitials = new Dictionary<string, InterstitialAd>();
        private readonly Dictionary<string, RewardedAd> _rewarded = new Dictionary<string, RewardedAd>();
        private readonly Dictionary<string, BannerView> _banners = new Dictionary<string, BannerView>();
        private readonly Dictionary<string, AppOpenAd> _appOpens = new Dictionary<string, AppOpenAd>();

        public bool IsInitialized { get; private set; }

        public void RequestAndUpdateUmpConsent(PrivacySnapshot privacy, Action<ConsentState> onComplete)
        {
            var requestParams = new ConsentRequestParameters
            {
                TagForUnderAgeOfConsent = privacy.IsUnderAgeOfConsent || privacy.IsChildDirected
            };

            ConsentInformation.Update(requestParams, updateError =>
            {
                if (updateError != null)
                {
                    onComplete?.Invoke(ConsentState.Required);
                    return;
                }

                ConsentForm.LoadAndShowConsentFormIfRequired(formError =>
                {
                    if (formError != null)
                    {
                        onComplete?.Invoke(ConsentState.Required);
                        return;
                    }

                    ConsentState state = ConsentInformation.CanRequestAds()
                        ? ConsentState.Obtained
                        : ConsentState.Required;
                    onComplete?.Invoke(state);
                });
            });
        }

        public void InitializeMobileAds(PrivacySnapshot privacy, Action<bool> onInitialized)
        {
            var config = new RequestConfiguration
            {
                TagForChildDirectedTreatment = privacy.IsChildDirected
                    ? TagForChildDirectedTreatment.True
                    : TagForChildDirectedTreatment.Unspecified,
                TagForUnderAgeOfConsent = privacy.IsUnderAgeOfConsent
                    ? TagForUnderAgeOfConsent.True
                    : TagForUnderAgeOfConsent.Unspecified
            };
            MobileAds.SetRequestConfiguration(config);
            MobileAds.Initialize(_ =>
            {
                IsInitialized = true;
                onInitialized?.Invoke(true);
            });
        }

        public void LoadAd(string placementKey, string format, string adUnitId, Action onLoaded, Action<string> onFailedToLoad)
        {
            DestroyPlacement(placementKey);
            var request = new AdRequest();

            if (format == "INTERSTITIAL")
            {
                InterstitialAd.Load(adUnitId, request, (ad, error) =>
                {
                    if (error != null || ad == null)
                    {
                        onFailedToLoad?.Invoke(error?.GetMessage() ?? "Interstitial load failed");
                        return;
                    }
                    _interstitials[placementKey] = ad;
                    onLoaded?.Invoke();
                });
                return;
            }

            if (format == "REWARDED")
            {
                RewardedAd.Load(adUnitId, request, (ad, error) =>
                {
                    if (error != null || ad == null)
                    {
                        onFailedToLoad?.Invoke(error?.GetMessage() ?? "Rewarded load failed");
                        return;
                    }
                    _rewarded[placementKey] = ad;
                    onLoaded?.Invoke();
                });
                return;
            }

            if (format == "BANNER")
            {
                var banner = new BannerView(adUnitId, AdSize.Banner, AdPosition.Bottom);
                banner.OnBannerAdLoaded += () => onLoaded?.Invoke();
                banner.OnBannerAdLoadFailed += err => onFailedToLoad?.Invoke(err.GetMessage());
                banner.LoadAd(request);
                _banners[placementKey] = banner;
                return;
            }

            if (format == "APP_OPEN")
            {
                AppOpenAd.Load(adUnitId, request, (ad, error) =>
                {
                    if (error != null || ad == null)
                    {
                        onFailedToLoad?.Invoke(error?.GetMessage() ?? "App Open load failed");
                        return;
                    }
                    _appOpens[placementKey] = ad;
                    onLoaded?.Invoke();
                });
                return;
            }

            onFailedToLoad?.Invoke($"Unsupported or custom-bound format '{format}' in default adapter.");
        }

        public void ShowAd(
            string placementKey,
            string format,
            Action onImpression,
            Action onClick,
            Action onDismissed,
            Action<string> onFailedToShow,
            Action<string, int, string> onRewardEarned)
        {
            if (format == "INTERSTITIAL" && _interstitials.TryGetValue(placementKey, out InterstitialAd interstitial))
            {
                interstitial.OnAdImpressionRecorded += () => onImpression?.Invoke();
                interstitial.OnAdClicked += () => onClick?.Invoke();
                interstitial.OnAdFullScreenContentClosed += () => onDismissed?.Invoke();
                interstitial.OnAdFullScreenContentFailed += err => onFailedToShow?.Invoke(err.GetMessage());
                interstitial.Show();
                return;
            }

            if (format == "REWARDED" && _rewarded.TryGetValue(placementKey, out RewardedAd rewarded))
            {
                rewarded.OnAdImpressionRecorded += () => onImpression?.Invoke();
                rewarded.OnAdClicked += () => onClick?.Invoke();
                rewarded.OnAdFullScreenContentClosed += () => onDismissed?.Invoke();
                rewarded.OnAdFullScreenContentFailed += err => onFailedToShow?.Invoke(err.GetMessage());
                rewarded.Show(reward =>
                {
                    string txId = Guid.NewGuid().ToString("N");
                    onRewardEarned?.Invoke(txId, (int)reward.Amount, reward.Type);
                });
                return;
            }

            if (format == "BANNER" && _banners.TryGetValue(placementKey, out BannerView banner))
            {
                banner.Show();
                onImpression?.Invoke();
                return;
            }

            if (format == "APP_OPEN" && _appOpens.TryGetValue(placementKey, out AppOpenAd appOpen))
            {
                appOpen.OnAdImpressionRecorded += () => onImpression?.Invoke();
                appOpen.OnAdClicked += () => onClick?.Invoke();
                appOpen.OnAdFullScreenContentClosed += () => onDismissed?.Invoke();
                appOpen.OnAdFullScreenContentFailed += err => onFailedToShow?.Invoke(err.GetMessage());
                appOpen.Show();
                return;
            }

            onFailedToShow?.Invoke($"No loaded ad instance ready for '{placementKey}'.");
        }

        public void DestroyPlacement(string placementKey)
        {
            if (_interstitials.TryGetValue(placementKey, out InterstitialAd interstitial))
            {
                interstitial.Destroy();
                _interstitials.Remove(placementKey);
            }
            if (_rewarded.TryGetValue(placementKey, out RewardedAd rewarded))
            {
                rewarded.Destroy();
                _rewarded.Remove(placementKey);
            }
            if (_banners.TryGetValue(placementKey, out BannerView banner))
            {
                banner.Destroy();
                _banners.Remove(placementKey);
            }
            if (_appOpens.TryGetValue(placementKey, out AppOpenAd appOpen))
            {
                appOpen.Destroy();
                _appOpens.Remove(placementKey);
            }
        }
    }
}
#endif
