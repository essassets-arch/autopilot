using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using ESS.PublisherSDK.Advertising;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Diagnostics;
using ESS.PublisherSDK.Privacy;

namespace ESS.PublisherSDK.Core
{
    public sealed class InitializationReport
    {
        public bool Succeeded { get; set; }
        public bool LoadedFromCache { get; set; }
        public long? ActiveConfigVersion { get; set; }
        public AckStatus AckStatus { get; set; }
        public string Message { get; set; }
    }

    public sealed class EssPublisherSdk
    {
        private readonly EssSdkOptions _options;
        private readonly IEssHttpTransport _transport;
        private readonly RemoteConfigManager _configManager;
        private readonly ConsentAndPrivacyController _privacy;
        private readonly AdLifecycleController _ads;
        private readonly DiagnosticsClient _diagnostics;
        private readonly RewardVerifierClient _rewards;
        private readonly IAdMobAdapter _adapter;
        private readonly UnityAdsLifecycleController _unityAds;

        public RemoteConfigManager Config => _configManager;
        public ConsentAndPrivacyController Privacy => _privacy;
        public AdLifecycleController Ads => _ads;
        public UnityAdsLifecycleController UnityAds => _unityAds;
        public DiagnosticsClient Diagnostics => _diagnostics;
        public RewardVerifierClient Rewards => _rewards;

        public EssPublisherSdk(
            EssSdkOptions options,
            IEssHttpTransport transport,
            IAdMobAdapter adMobAdapter,
            IConfigCacheStore cacheStore,
            IUnityAdsAdapter unityAdsAdapter = null)
        {
            options.Validate();
            _options = options;
            _transport = transport ?? throw new ArgumentNullException(nameof(transport));
            _adapter = adMobAdapter ?? throw new ArgumentNullException(nameof(adMobAdapter));

            _configManager = new RemoteConfigManager(
                options.GameKey,
                options.EmbeddedPublicKeyRawBase64,
                cacheStore);

            _privacy = new ConsentAndPrivacyController();
            bool isIos = string.Equals(options.Platform, "IOS", StringComparison.OrdinalIgnoreCase);
            _ads = new AdLifecycleController(_adapter, _privacy, options.UseTestAdsOnly, isIos);
            _unityAds = new UnityAdsLifecycleController(
                unityAdsAdapter,
                _privacy,
                options.UnityGameId,
                options.UseUnityAdsTestMode,
                isIos);
            _diagnostics = new DiagnosticsClient(options.BaseApiUrl, options.GameKey, options.SdkClientKey, _transport);
            _rewards = new RewardVerifierClient(options.BaseApiUrl, options.GameKey, options.SdkClientKey, _transport);
        }

        public Task<InitializationReport> InitializeAsync(string playerId = null)
        {
            return InitializeInternalAsync(DateTime.UtcNow, playerId);
        }

        public async Task<InitializationReport> InitializeInternalAsync(DateTime utcNow, string playerId = null)
        {
            string deviceHash = string.IsNullOrWhiteSpace(_options.DeviceIdHash)
                ? Security.ConfigIntegrityVerifier.Sha256Hex($"{_options.GameKey}:{_options.Platform}:local")
                : _options.DeviceIdHash;

            // 1. Load last-known-good cached config first for offline resilience
            VerificationOutcome cachedOutcome = _configManager.LoadCachedLastKnownGood(utcNow);
            if (cachedOutcome.IsValid)
            {
                _diagnostics.RecordDiagnostic($"Loaded cached LKG config v{cachedOutcome.Envelope.VersionNumber}");
            }

            // 2. Request current signed configuration from Platform Core API
            var headers = new Dictionary<string, string>
            {
                { "x-ess-sdk-key", _options.SdkClientKey },
                { "Accept", "application/json" }
            };

            string configUrl = $"{_options.BaseApiUrl.TrimEnd('/')}/api/v1/sdk/games/{_options.GameKey}/config";
            EssHttpResponse resp = await _transport.GetAsync(configUrl, headers);

            if (!resp.IsSuccess)
            {
                _diagnostics.RecordDiagnostic($"Remote config pull failed ({resp.StatusCode}): {resp.Error}");
                if (_configManager.ActiveEnvelope != null)
                {
                    ApplyPrivacyAndInitializeAds(_configManager.ActiveEnvelope.Payload);
                    await _diagnostics.SendHeartbeatAsync(_options.AppVersion, _options.Platform, _options.UnityVersion, _configManager.ActiveEnvelope.VersionNumber);
                    await _diagnostics.SendConfigAckAsync(deviceHash, _options.AppVersion, _options.Platform, _configManager.ActiveEnvelope.VersionNumber, AckStatus.OFFLINE_CACHE, playerId);

                    return new InitializationReport
                    {
                        Succeeded = true,
                        LoadedFromCache = true,
                        ActiveConfigVersion = _configManager.ActiveEnvelope.VersionNumber,
                        AckStatus = AckStatus.OFFLINE_CACHE,
                        Message = "Using verified last-known-good cached configuration."
                    };
                }

                return new InitializationReport
                {
                    Succeeded = false,
                    LoadedFromCache = false,
                    AckStatus = AckStatus.OFFLINE_CACHE,
                    Message = $"Failed to retrieve published configuration ({resp.StatusCode})."
                };
            }

            // 3. Verify signature, SHA-256, schema, game identity, expiry, and monotonicity
            VerificationOutcome remoteOutcome = _configManager.ApplyRemoteEnvelopeJson(resp.Body, utcNow);
            if (!remoteOutcome.IsValid)
            {
                _diagnostics.RecordDiagnostic($"Config rejected ({remoteOutcome.FailureStatus}): {remoteOutcome.Reason}");
                long reportedVersion = _configManager.ActiveEnvelope?.VersionNumber ?? 0;
                await _diagnostics.SendConfigAckAsync(deviceHash, _options.AppVersion, _options.Platform, reportedVersion, remoteOutcome.FailureStatus, playerId);

                if (_configManager.ActiveEnvelope != null)
                {
                    ApplyPrivacyAndInitializeAds(_configManager.ActiveEnvelope.Payload);
                }

                return new InitializationReport
                {
                    Succeeded = false,
                    LoadedFromCache = _configManager.ActiveEnvelope != null,
                    ActiveConfigVersion = _configManager.ActiveEnvelope?.VersionNumber,
                    AckStatus = remoteOutcome.FailureStatus,
                    Message = remoteOutcome.Reason
                };
            }

            // 4. Apply UMP privacy/consent requirements & initialize Mobile Ads if eligible
            ApplyPrivacyAndInitializeAds(remoteOutcome.Envelope.Payload);

            // 5. Acknowledge configuration & report heartbeat
            await _diagnostics.SendConfigAckAsync(
                deviceHash,
                _options.AppVersion,
                _options.Platform,
                remoteOutcome.Envelope.VersionNumber,
                AckStatus.APPLIED,
                playerId);
            await _diagnostics.SendHeartbeatAsync(
                _options.AppVersion,
                _options.Platform,
                _options.UnityVersion,
                remoteOutcome.Envelope.VersionNumber);

            return new InitializationReport
            {
                Succeeded = true,
                LoadedFromCache = false,
                ActiveConfigVersion = remoteOutcome.Envelope.VersionNumber,
                AckStatus = AckStatus.APPLIED,
                Message = $"Verified & applied signed config v{remoteOutcome.Envelope.VersionNumber}."
            };
        }

        private void ApplyPrivacyAndInitializeAds(RemoteConfigPayload payload)
        {
            if (payload.Policy.ChildDirectedDefault)
            {
                _privacy.SetAgeAndChildDirected(true, true);
            }

            if (payload.Policy.RequireConsent &&
                _privacy.Snapshot.ConsentState == ConsentState.Unknown)
            {
                _adapter.RequestAndUpdateUmpConsent(_privacy.Snapshot, state =>
                {
                    _privacy.SetConsentStatus(state);
                    _ads.ApplyPayload(payload);
                    _unityAds.ApplyPayload(payload);
                });
                return;
            }

            _ads.ApplyPayload(payload);
            _unityAds.ApplyPayload(payload);
        }
    }
}
