using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using ESS.PublisherSDK.Advertising;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Core;
using ESS.PublisherSDK.Diagnostics;
using ESS.PublisherSDK.Privacy;
using ESS.PublisherSDK.Security;
using NUnit.Framework;

namespace ESS.PublisherSDK.Tests
{
    [TestFixture]
    public sealed class EssSdkCoreTests
    {
        private const string TestPubRawBase64 = "uRJVvS98sZc2ez/TbZHDtjU8jcGL0uAVBQ3KfmNconE=";
        private const string TestCanonicalPayload =
            "{\"adsEnabled\":true,\"gameId\":\"11111111-1111-4111-8111-111111111111\",\"gameKey\":\"ludo-vibe\",\"killSwitchActive\":false,\"placements\":{\"banner_bottom\":{\"adUnitId\":\"ca-app-pub-3940256099942544/6300978111\",\"cooldownSeconds\":90,\"enabled\":true,\"format\":\"BANNER\",\"maxPerSession\":5},\"interstitial_round\":{\"adUnitId\":\"ca-app-pub-3940256099942544/1033173712\",\"cooldownSeconds\":90,\"enabled\":true,\"format\":\"INTERSTITIAL\",\"maxPerSession\":4},\"rewarded_bonus\":{\"adUnitId\":\"ca-app-pub-3940256099942544/5224354917\",\"cooldownSeconds\":90,\"enabled\":true,\"format\":\"REWARDED\",\"maxPerSession\":4,\"rewardAmount\":50,\"rewardItem\":\"coins\"}},\"policy\":{\"allowedCountries\":[],\"blockedCountries\":[\"KP\"],\"childDirectedDefault\":false,\"cooldownSeconds\":90,\"enabledFormats\":[\"BANNER\",\"INTERSTITIAL\",\"REWARDED\"],\"excludePremiumUsers\":true,\"intensityPreset\":\"MEDIUM\",\"interstitialIntervalRounds\":3,\"killedFormats\":[],\"requireConsent\":true,\"rewardedRules\":{\"allowRewardedWhenInterstitialsDisabled\":true,\"requireServerSideVerification\":true},\"sessionCap\":4},\"schemaVersion\":1}";
        private const string TestSha256 = "74dbe02d55d2d75a36b0714fe1a2e91b29d873825a2501635ae1e074b57eb052";
        private const string TestSignature =
            "ou4NJqHckwCjuVIIxWxrDnSZfYomwQj/oxOcWebp6YD4kYEJFxUI80qWzIH90l38kxzEoUc35nQ7OgH2MA+aAA==";

        private static string BuildEnvelopeJson(
            string versionNumber = "5",
            string gameKey = "ludo-vibe",
            string canonical = TestCanonicalPayload,
            string sha = TestSha256,
            string sig = TestSignature,
            string expiresAt = "2099-01-01T00:00:00.000Z")
        {
            return MiniJson.Serialize(new Dictionary<string, object>
            {
                { "gameId", "11111111-1111-4111-8111-111111111111" },
                { "gameKey", gameKey },
                { "versionNumber", versionNumber },
                { "payloadSha256", sha },
                { "signingKeyId", "ess-rc-2026-v1" },
                { "signatureEd25519", sig },
                { "publishedAt", "2026-12-14T10:00:00.000Z" },
                { "expiresAt", expiresAt },
                { "canonicalPayload", canonical }
            });
        }

        private sealed class InMemoryCacheStore : IConfigCacheStore
        {
            public string RawJson { get; set; }
            public string ReadLastKnownGood() => RawJson;
            public void WriteLastKnownGood(string rawEnvelopeJson) => RawJson = rawEnvelopeJson;
            public void Clear() => RawJson = null;
        }

        private sealed class MockHttpTransport : IEssHttpTransport
        {
            public EssHttpResponse NextGetResponse { get; set; } = new EssHttpResponse { StatusCode = 200, Body = BuildEnvelopeJson() };
            public List<(string url, string body)> PostedRequests { get; } = new List<(string, string)>();
            public EssHttpResponse NextPostResponse { get; set; } = new EssHttpResponse { StatusCode = 200, Body = "{\"ok\":true,\"verified\":true,\"status\":\"VERIFIED\",\"currencyType\":\"coins\",\"amountUnits\":\"50\"}" };

            public Task<EssHttpResponse> GetAsync(string url, IDictionary<string, string> headers) =>
                Task.FromResult(NextGetResponse);

            public Task<EssHttpResponse> PostJsonAsync(string url, string jsonBody, IDictionary<string, string> headers)
            {
                PostedRequests.Add((url, jsonBody));
                return Task.FromResult(NextPostResponse);
            }
        }

        private sealed class MockAdMobAdapter : IAdMobAdapter
        {
            public bool IsInitialized { get; private set; }
            public ConsentState ConsentToReturn { get; set; } = ConsentState.Obtained;
            public int InitCallCount { get; private set; }
            public int LoadCallCount { get; private set; }
            public int ShowCallCount { get; private set; }
            public bool FailNextLoad { get; set; }
            public string LastLoadedUnitId { get; private set; }

            private Action _pendingLoaded;
            private Action<string> _pendingFailed;
            private Action _pendingImpression;
            private Action<string, int, string> _pendingReward;

            public void RequestAndUpdateUmpConsent(PrivacySnapshot privacy, Action<ConsentState> onComplete) =>
                onComplete?.Invoke(ConsentToReturn);

            public void InitializeMobileAds(PrivacySnapshot privacy, Action<bool> onInitialized)
            {
                InitCallCount++;
                IsInitialized = true;
                onInitialized?.Invoke(true);
            }

            public void LoadAd(string placementKey, string format, string adUnitId, Action onLoaded, Action<string> onFailedToLoad)
            {
                LoadCallCount++;
                LastLoadedUnitId = adUnitId;
                _pendingLoaded = onLoaded;
                _pendingFailed = onFailedToLoad;
                if (FailNextLoad)
                {
                    FailNextLoad = false;
                    onFailedToLoad?.Invoke("No fill");
                    return;
                }
                onLoaded?.Invoke();
            }

            public void ShowAd(string placementKey, string format, Action onImpression, Action onClick, Action onDismissed, Action<string> onFailedToShow, Action<string, int, string> onRewardEarned)
            {
                ShowCallCount++;
                _pendingImpression = onImpression;
                _pendingReward = onRewardEarned;
                onImpression?.Invoke();
                // Simulate accidental duplicate impression callback from native bridge
                onImpression?.Invoke();
                if (format == "REWARDED")
                {
                    onRewardEarned?.Invoke("tx-unit-001", 50, "coins");
                    // Simulate accidental duplicate reward callback
                    onRewardEarned?.Invoke("tx-unit-001", 50, "coins");
                }
                onDismissed?.Invoke();
            }

            public void DestroyPlacement(string placementKey) { }
        }

        private sealed class MockUnityAdsAdapter : IUnityAdsAdapter
        {
            public bool IsInitialized { get; private set; }
            public string LastGameId { get; private set; }
            public bool LastTestMode { get; private set; }
            public int InitCallCount { get; private set; }
            public int LoadCallCount { get; private set; }
            public int ShowCallCount { get; private set; }
            public bool FailNextLoad { get; set; }
            public bool SimulateSkippedNextShow { get; set; }

            public void Initialize(string gameId, bool testMode, PrivacySnapshot privacy, Action<bool> onInitialized)
            {
                InitCallCount++;
                LastGameId = gameId;
                LastTestMode = testMode;
                IsInitialized = true;
                onInitialized?.Invoke(true);
            }

            public void LoadAd(string placementId, string format, Action onLoaded, Action<string> onFailedToLoad)
            {
                LoadCallCount++;
                if (FailNextLoad)
                {
                    FailNextLoad = false;
                    onFailedToLoad?.Invoke("Unity fill unavailable");
                    return;
                }
                onLoaded?.Invoke();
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
                ShowCallCount++;
                onStart?.Invoke();
                // Duplicate start callback must be ignored
                onStart?.Invoke();
                if (SimulateSkippedNextShow)
                {
                    SimulateSkippedNextShow = false;
                    onSkipped?.Invoke();
                    return;
                }
                onComplete?.Invoke();
                // Duplicate completion callback must be ignored
                onComplete?.Invoke();
            }

            public void DestroyPlacement(string placementId) { }
        }

        [Test]
        public void Ed25519Verifier_MatchesRfc8032EmptyVectorAndNodeGeneratedEnvelopeSignature()
        {
            // Official RFC 8032 Section 7.1 Test Vector 1 (empty message)
            byte[] rfcPub = HexToBytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
            byte[] rfcSig = HexToBytes("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b");
            Assert.That(Ed25519Verifier.Verify(Array.Empty<byte>(), rfcSig, rfcPub), Is.True);

            // Live Node.js crypto.sign Ed25519 signature over full ESS RemoteConfig JSON
            byte[] msgBytes = Encoding.UTF8.GetBytes(TestCanonicalPayload);
            Assert.That(Ed25519Verifier.Verify(msgBytes, TestSignature, TestPubRawBase64), Is.True);

            // Tampering 1 byte invalidates signature
            byte[] tampered = Encoding.UTF8.GetBytes(TestCanonicalPayload.Replace("\"sessionCap\":4", "\"sessionCap\":9"));
            Assert.That(Ed25519Verifier.Verify(tampered, TestSignature, TestPubRawBase64), Is.False);
        }

        [Test]
        public void ConfigIntegrityVerifier_RejectsTamperWrongGameDowngradeAndExpiry()
        {
            DateTime now = new DateTime(2026, 12, 14, 12, 0, 0, DateTimeKind.Utc);

            // Valid envelope passes
            VerificationOutcome valid = ConfigIntegrityVerifier.VerifySignedEnvelope(
                BuildEnvelopeJson(), "ludo-vibe", TestPubRawBase64, 1, now);
            Assert.That(valid.IsValid, Is.True, () => valid.Reason);
            Assert.That(valid.Envelope.VersionNumber, Is.EqualTo(5));
            Assert.That(valid.Envelope.Payload.Placements.ContainsKey("rewarded_bonus"), Is.True);

            // Tampered signature rejected
            VerificationOutcome badSig = ConfigIntegrityVerifier.VerifySignedEnvelope(
                BuildEnvelopeJson(sig: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=="),
                "ludo-vibe",
                TestPubRawBase64,
                1,
                now);
            Assert.That(badSig.IsValid, Is.False);
            Assert.That(badSig.FailureStatus, Is.EqualTo(AckStatus.REJECTED_SIGNATURE));

            // Wrong game identity rejected
            VerificationOutcome wrongGame = ConfigIntegrityVerifier.VerifySignedEnvelope(
                BuildEnvelopeJson(), "other-game", TestPubRawBase64, 1, now);
            Assert.That(wrongGame.IsValid, Is.False);
            Assert.That(wrongGame.FailureStatus, Is.EqualTo(AckStatus.REJECTED_SCHEMA));

            // Monotonic downgrade attack rejected (cached v6 vs received v5)
            VerificationOutcome downgrade = ConfigIntegrityVerifier.VerifySignedEnvelope(
                BuildEnvelopeJson(versionNumber: "5"), "ludo-vibe", TestPubRawBase64, 6, now);
            Assert.That(downgrade.IsValid, Is.False);
            Assert.That(downgrade.FailureStatus, Is.EqualTo(AckStatus.REJECTED_SCHEMA));

            // Expired configuration rejected
            VerificationOutcome expired = ConfigIntegrityVerifier.VerifySignedEnvelope(
                BuildEnvelopeJson(expiresAt: "2025-01-01T00:00:00.000Z"),
                "ludo-vibe",
                TestPubRawBase64,
                1,
                now);
            Assert.That(expired.IsValid, Is.False);
            Assert.That(expired.FailureStatus, Is.EqualTo(AckStatus.REJECTED_SCHEMA));
        }

        [Test]
        public async Task EssPublisherSdk_InitializesCachesFallsBackOfflineAndEnforcesAdPoliciesAndPrivacy()
        {
            var cache = new InMemoryCacheStore();
            var transport = new MockHttpTransport();
            var adapter = new MockAdMobAdapter { ConsentToReturn = ConsentState.Obtained };
            var options = new EssSdkOptions
            {
                BaseApiUrl = "http://127.0.0.1:4100",
                GameKey = "ludo-vibe",
                SdkClientKey = "ess_sdk_unit_test_key",
                EmbeddedPublicKeyRawBase64 = TestPubRawBase64,
                UseTestAdsOnly = true
            };

            var sdk = new EssPublisherSdk(options, transport, adapter, cache);
            DateTime t0 = new DateTime(2026, 12, 14, 12, 0, 0, DateTimeKind.Utc);

            // 1. Live initialization loads signed config v5, obtains consent, inits ads, writes cache, sends ACK+heartbeat
            InitializationReport init = await sdk.InitializeInternalAsync(t0, "player-1");
            Assert.That(init.Succeeded, Is.True, () => init.Message);
            Assert.That(init.ActiveConfigVersion, Is.EqualTo(5));
            Assert.That(init.AckStatus, Is.EqualTo(AckStatus.APPLIED));
            Assert.That(adapter.IsInitialized, Is.True);
            Assert.That(cache.RawJson, Is.Not.Null.And.Not.Empty);
            Assert.That(transport.PostedRequests.Count, Is.EqualTo(2)); // config/ack + heartbeat

            // 2. Test-mode loads Google Test unit ID, enforces active-gameplay interstitial lock
            Assert.That(sdk.Ads.TryLoad("interstitial_round", t0, out _), Is.True);
            Assert.That(GoogleTestAdUnits.IsGoogleTestUnit(adapter.LastLoadedUnitId), Is.True);

            sdk.Ads.SetGameplayActive(true);
            Assert.That(sdk.Ads.TryShow("interstitial_round", t0, out string activeGameplayReason), Is.False);
            Assert.That(activeGameplayReason, Does.Contain("active gameplay"));

            // Exit active gameplay + satisfy 3 completed rounds
            sdk.Ads.SetGameplayActive(false);
            sdk.Ads.RecordRoundCompleted();
            sdk.Ads.RecordRoundCompleted();
            sdk.Ads.RecordRoundCompleted();
            Assert.That(sdk.Ads.TryShow("interstitial_round", t0, out _), Is.True);
            Assert.That(sdk.Ads.GetState("interstitial_round").SessionImpressions, Is.EqualTo(1));

            // 3. Cooldown enforcement blocks immediate second interstitial show
            Assert.That(sdk.Ads.TryLoad("interstitial_round", t0.AddSeconds(10), out _), Is.True);
            sdk.Ads.RecordRoundCompleted();
            sdk.Ads.RecordRoundCompleted();
            sdk.Ads.RecordRoundCompleted();
            Assert.That(sdk.Ads.TryShow("interstitial_round", t0.AddSeconds(10), out string cooldownReason), Is.False);
            Assert.That(cooldownReason, Does.Contain("cooldown"));

            // 4. Duplicate reward callback suppression + SSV client idempotency check
            int grantedEvents = 0;
            sdk.Ads.OnRewardGranted += (pl, tx, amt, item) => grantedEvents++;
            Assert.That(sdk.Ads.TryLoad("rewarded_bonus", t0.AddMinutes(5), out _), Is.True);
            Assert.That(sdk.Ads.TryShow("rewarded_bonus", t0.AddMinutes(5), out _), Is.True);
            Assert.That(grantedEvents, Is.EqualTo(1)); // Second duplicate callback suppressed

            ServerRewardVerificationResult firstSsv = await sdk.Rewards.VerifyRewardAsync("tx-unit-001", "player-1");
            Assert.That(firstSsv.Verified, Is.True);
            Assert.That(firstSsv.AmountUnits, Is.EqualTo(50));

            ServerRewardVerificationResult dupSsv = await sdk.Rewards.VerifyRewardAsync("tx-unit-001", "player-1");
            Assert.That(dupSsv.Verified, Is.False);
            Assert.That(dupSsv.DuplicateBlocked, Is.True);

            // 5. Premium user exclusion blocks ad serving
            sdk.Privacy.SetPremiumUser(true);
            Assert.That(sdk.Ads.TryLoad("banner_bottom", t0.AddMinutes(6), out string premReason), Is.False);
            Assert.That(premReason, Does.Contain("privacy"));
            sdk.Privacy.SetPremiumUser(false);

            // 6. Country block (KP) enforced
            sdk.Privacy.SetCountryCode("KP");
            Assert.That(sdk.Ads.TryLoad("banner_bottom", t0.AddMinutes(7), out _), Is.False);
            sdk.Privacy.SetCountryCode("IN");

            // 7. Exponential backoff after load failure
            adapter.FailNextLoad = true;
            Assert.That(sdk.Ads.TryLoad("banner_bottom", t0.AddMinutes(8), out _), Is.True);
            Assert.That(sdk.Ads.GetState("banner_bottom").ConsecutiveFailures, Is.EqualTo(1));
            Assert.That(sdk.Ads.TryLoad("banner_bottom", t0.AddMinutes(8).AddSeconds(1), out string backoffReason), Is.False);
            Assert.That(backoffReason, Does.Contain("backoff"));

            // 8. Offline network fallback preserves last-known-good cached config v5
            transport.NextGetResponse = new EssHttpResponse { StatusCode = 0, Error = "Network unreachable" };
            var offlineSdk = new EssPublisherSdk(options, transport, new MockAdMobAdapter(), cache);
            InitializationReport offlineInit = await offlineSdk.InitializeInternalAsync(t0.AddHours(1), "player-1");
            Assert.That(offlineInit.Succeeded, Is.True);
            Assert.That(offlineInit.LoadedFromCache, Is.True);
            Assert.That(offlineInit.ActiveConfigVersion, Is.EqualTo(5));
            Assert.That(offlineInit.AckStatus, Is.EqualTo(AckStatus.OFFLINE_CACHE));
        }

        [Test]
        public async Task LiveOpsTelemetryBanCheckAndChatReportEndpointsWorkSafely()
        {
            var transport = new MockHttpTransport();
            var options = new EssSdkOptions
            {
                BaseApiUrl = "https://api.ess.example.com",
                GameKey = "ludo-vibe",
                SdkClientKey = "ess_sdk_dummy_test_key",
                EmbeddedPublicKeyRawBase64 = TestPubRawBase64,
                Platform = "ANDROID",
                AppVersion = "2.1.0",
                UseTestAdsOnly = true
            };
            var sdk = new EssPublisherSdk(options, transport, new MockAdMobAdapter(), new InMemoryCacheStore());
            await sdk.InitializeInternalAsync(new DateTime(2026, 12, 15, 10, 0, 0, DateTimeKind.Utc), "player-1");
            Assert.That(sdk.Config.ActiveEnvelope.Payload.LiveOps.CoinMultiplier, Is.EqualTo(1.0));
            Assert.That(sdk.Config.ActiveEnvelope.Payload.LiveOps.BotWaitSeconds, Is.EqualTo(15));

            bool podOk = await sdk.Diagnostics.SendServerPodHeartbeatAsync("pod-in-1", "ap-south-1", "HEALTHY", 48, 12, "2.1.0");
            bool telOk = await sdk.Diagnostics.SendTelemetryAsync(10, 42, 19, 48, new Dictionary<string, int> { { "GOOGLE", 8 } });
            bool chatOk = await sdk.Diagnostics.ReportChatAbuseAsync("p1", "p2", "Player2", "tbl-1", "spam text", "Harassment");
            transport.NextPostResponse = new EssHttpResponse
            {
                StatusCode = 200,
                Body = "{\"banned\":true,\"chatMuted\":false,\"chatShadowMuted\":true,\"bans\":[{\"reason\":\"Speed exploit\"}]}"
            };
            BanCheckResult banRes = await sdk.Diagnostics.CheckBanAsync("p2", "dev-999");

            Assert.That(podOk, Is.True);
            Assert.That(telOk, Is.True);
            Assert.That(chatOk, Is.True);
            Assert.That(banRes.Banned, Is.True);
            Assert.That(banRes.ChatShadowMuted, Is.True);
            Assert.That(banRes.BanReason, Is.EqualTo("Speed exploit"));
        }

        [Test]
        public async Task EnforcesPlatformAdUnitSelectionGameplayBannerLockAndAdEventTelemetry()
        {
            var androidAdapter = new MockAdMobAdapter();
            var iosAdapter = new MockAdMobAdapter();
            var privacy = new ConsentAndPrivacyController();
            privacy.SetConsentStatus(ConsentState.Obtained);

            var payload = new RemoteConfigPayload
            {
                SchemaVersion = 1,
                GameKey = "flipora",
                GameId = "22222222-2222-4222-8222-222222222222",
                AdsEnabled = true,
                KillSwitchActive = false,
                Policy = new AdPolicyConfig
                {
                    EnabledFormats = new List<string> { "BANNER", "REWARDED" },
                    GameplayBannerLocked = true,
                    SessionCap = 5,
                    CooldownSeconds = 0,
                    RequireConsent = true
                },
                Placements = new Dictionary<string, PlacementConfig>
                {
                    {
                        "banner_bottom",
                        new PlacementConfig
                        {
                            PlacementKey = "banner_bottom",
                            Format = "BANNER",
                            Enabled = true,
                            AdUnitId = "ca-app-pub-9661048212416719/1111111111",
                            AndroidAdUnitId = "ca-app-pub-9661048212416719/2222222222",
                            IosAdUnitId = "ca-app-pub-9661048212416719/3333333333",
                            MaxPerSession = 2,
                            DailyCap = 2
                        }
                    },
                    {
                        "gameplay_banner",
                        new PlacementConfig
                        {
                            PlacementKey = "gameplay_banner",
                            Format = "BANNER",
                            Enabled = true,
                            AdUnitId = "ca-app-pub-9661048212416719/4444444444",
                            AndroidAdUnitId = "ca-app-pub-9661048212416719/4444444444",
                            MaxPerSession = 2,
                            DailyCap = 2
                        }
                    }
                }
            };

            var androidAds = new AdLifecycleController(androidAdapter, privacy, useTestAdsOnly: false, isIosPlatform: false);
            var iosAds = new AdLifecycleController(iosAdapter, privacy, useTestAdsOnly: false, isIosPlatform: true);
            androidAds.ApplyPayload(payload);
            iosAds.ApplyPayload(payload);

            // 1. Platform selection chooses separate Android vs iOS unit IDs
            Assert.That(
                androidAds.ResolveUnitIdForCurrentPlatform(payload.Placements["banner_bottom"]),
                Is.EqualTo("ca-app-pub-9661048212416719/2222222222"));
            Assert.That(
                iosAds.ResolveUnitIdForCurrentPlatform(payload.Placements["banner_bottom"]),
                Is.EqualTo("ca-app-pub-9661048212416719/3333333333"));

            // 2. Hard-locked gameplay banner OFF blocks gameplay_banner and active gameplay banners
            var now = new DateTime(2026, 12, 15, 11, 0, 0, DateTimeKind.Utc);
            Assert.That(androidAds.TryLoad("gameplay_banner", now, out string gpReason), Is.False);
            Assert.That(gpReason, Does.Contain("hard-locked OFF"));

            androidAds.SetGameplayActive(true);
            Assert.That(androidAds.TryLoad("banner_bottom", now, out string activeReason), Is.False);
            Assert.That(activeReason, Does.Contain("hard-locked OFF"));
            androidAds.SetGameplayActive(false);

            // 3. ReportAdEventAsync sends telemetry cleanly
            var transport = new MockHttpTransport();
            var diag = new ESS.PublisherSDK.Diagnostics.DiagnosticsClient("https://api.ess.example.com", "flipora", "key", transport);
            bool reported = await diag.ReportAdEventAsync("banner_bottom", "BANNER", "IMPRESSION", "ca-app-pub-9661048212416719/2222222222");
            Assert.That(reported, Is.True);
            Assert.That(transport.PostedRequests.Count, Is.EqualTo(1));
        }

        [Test]
        public async Task SyncPlayerProfileAndLiveTablesSerializePayloadsAndParseWallets()
        {
            var transport = new MockHttpTransport
            {
                NextPostResponse = new EssHttpResponse
                {
                    StatusCode = 200,
                    Body = "{\"ok\":true,\"playerId\":\"p-uuid-1\",\"externalPlayerId\":\"uid-42\",\"isShadowMuted\":true,\"wallet\":{\"coinsBalance\":\"1250\",\"gemsBalance\":\"30\",\"goldenKeysBalance\":\"3\"}}"
                }
            };
            var diag = new DiagnosticsClient("https://api.ess.example.com", "flipora", "sdk_key", transport);

            PlayerSyncResult playerRes = await diag.SyncPlayerProfileAsync(new PlayerSyncRequest
            {
                ExternalPlayerId = "uid-42",
                DisplayName = "Aarav",
                LoginProvider = "google",
                CountryCode = "in",
                Level = 12,
                Trophies = 450,
                AppVersion = "1.4.0",
                DeviceId = "dev-abc",
            });

            Assert.That(playerRes.Ok, Is.True);
            Assert.That(playerRes.PlayerId, Is.EqualTo("p-uuid-1"));
            Assert.That(playerRes.IsShadowMuted, Is.True);
            Assert.That(playerRes.CoinsBalance, Is.EqualTo(1250));
            Assert.That(playerRes.GemsBalance, Is.EqualTo(30));
            Assert.That(playerRes.GoldenKeysBalance, Is.EqualTo(3));
            Assert.That(transport.PostedRequests[0].url, Does.EndWith("/api/v1/sdk/games/flipora/players/sync"));
            Assert.That(transport.PostedRequests[0].body, Does.Contain("\"loginProvider\":\"GOOGLE\""));

            bool tablesOk = await diag.SyncLiveTablesAsync("pod-mumbai-1", new List<LiveTableSyncItem>
            {
                new LiveTableSyncItem
                {
                    TableKey = "tbl-vip-9",
                    ModeKey = "classic",
                    Status = "ACTIVE",
                    PlayerCount = 3,
                    MaxPlayers = 4
                }
            });
            Assert.That(tablesOk, Is.True);
            Assert.That(transport.PostedRequests[1].url, Does.EndWith("/api/v1/sdk/games/flipora/tables/sync"));
            Assert.That(transport.PostedRequests[1].body, Does.Contain("\"podKey\":\"pod-mumbai-1\""));
            Assert.That(transport.PostedRequests[1].body, Does.Contain("\"tableKey\":\"tbl-vip-9\""));
        }

        [Test]
        public void UnityAdsLifecycleController_EnforcesPrivacyGameplayBannerLockCooldownAndCompletion()
        {
            var unityAdapter = new MockUnityAdsAdapter();
            var privacy = new ConsentAndPrivacyController();
            privacy.SetConsentStatus(ConsentState.Obtained);

            var payload = new RemoteConfigPayload
            {
                SchemaVersion = 1,
                GameKey = "flipora",
                GameId = "22222222-2222-4222-8222-222222222222",
                AdsEnabled = true,
                KillSwitchActive = false,
                Policy = new AdPolicyConfig
                {
                    EnabledFormats = new List<string> { "BANNER", "INTERSTITIAL", "REWARDED" },
                    GameplayBannerLocked = true,
                    InterstitialIntervalRounds = 2,
                    CooldownSeconds = 60,
                    SessionCap = 5,
                    BlockedCountries = new List<string> { "KP" },
                    RequireConsent = true
                },
                UnityAds = new UnityAdsSection
                {
                    GameId = "5890123",
                    AndroidGameId = "5890123",
                    IosGameId = "5890124",
                    TestMode = true,
                    Placements = new Dictionary<string, UnityPlacementConfig>
                    {
                        { "BP_Banner_Android", new UnityPlacementConfig { PlacementKey = "BP_Banner_Android", Format = "BANNER", Enabled = true, MaxPerSession = 2 } },
                        { "BP_Interstitial_Android", new UnityPlacementConfig { PlacementKey = "BP_Interstitial_Android", Format = "INTERSTITIAL", Enabled = true, MaxPerSession = 3 } },
                        { "BP_Rewarded_Android", new UnityPlacementConfig { PlacementKey = "BP_Rewarded_Android", Format = "REWARDED", Enabled = true, MaxPerSession = 3 } },
                    }
                }
            };

            var unityController = new UnityAdsLifecycleController(unityAdapter, privacy, isIosPlatform: false);
            unityController.ApplyPayload(payload);
            Assert.That(unityAdapter.IsInitialized, Is.True);
            Assert.That(unityAdapter.LastGameId, Is.EqualTo("5890123"));
            Assert.That(unityAdapter.LastTestMode, Is.True);

            var now = new DateTime(2026, 12, 16, 9, 0, 0, DateTimeKind.Utc);

            // Active gameplay blocks banner & interstitial
            unityController.SetGameplayActive(true);
            Assert.That(unityController.TryLoad("BP_Banner_Android", now, out string bannerLockReason), Is.False);
            Assert.That(bannerLockReason, Does.Contain("hard-locked OFF"));

            unityController.SetGameplayActive(false);
            Assert.That(unityController.TryLoad("BP_Interstitial_Android", now, out _), Is.True);
            Assert.That(unityController.TryShow("BP_Interstitial_Android", now, out string roundReason), Is.False);
            Assert.That(roundReason, Does.Contain("round interval"));

            unityController.RecordRoundCompleted();
            unityController.RecordRoundCompleted();
            Assert.That(unityController.TryShow("BP_Interstitial_Android", now, out _), Is.True);
            Assert.That(unityController.GetState("BP_Interstitial_Android").SessionImpressions, Is.EqualTo(1));

            // Exponential backoff + duplicate reward completion suppression
            int completedEvents = 0;
            int impressionEvents = 0;
            unityController.OnAdCompleted += _ => completedEvents++;
            unityController.OnAdImpression += _ => impressionEvents++;

            unityAdapter.FailNextLoad = true;
            Assert.That(unityController.TryLoad("BP_Rewarded_Android", now, out _), Is.True);
            Assert.That(unityController.TryLoad("BP_Rewarded_Android", now.AddSeconds(1), out string backoffMsg), Is.False);
            Assert.That(backoffMsg, Does.Contain("backoff"));

            Assert.That(unityController.TryLoad("BP_Rewarded_Android", now.AddSeconds(5), out _), Is.True);
            Assert.That(unityController.TryShow("BP_Rewarded_Android", now.AddSeconds(5), out _), Is.True);
            Assert.That(completedEvents, Is.EqualTo(1));
            Assert.That(impressionEvents, Is.EqualTo(1));
        }

        [Test]
        public void EssSdkOptions_RejectsNonLoopbackHttpByDefaultAndAllowsHttps()
        {
            var insecureOpts = new EssSdkOptions
            {
                BaseApiUrl = "http://api.emperorsmartsolutions.com",
                GameKey = "flipora",
                SdkClientKey = "sdk_key_123",
                EmbeddedPublicKeyRawBase64 = TestPubRawBase64,
            };
            Assert.Throws<ArgumentException>(() => insecureOpts.Validate());

            var localLoopbackOpts = new EssSdkOptions
            {
                BaseApiUrl = "http://127.0.0.1:4100",
                GameKey = "flipora",
                SdkClientKey = "sdk_key_123",
                EmbeddedPublicKeyRawBase64 = TestPubRawBase64,
            };
            Assert.DoesNotThrow(() => localLoopbackOpts.Validate());

            var prodHttpsOpts = new EssSdkOptions
            {
                BaseApiUrl = "https://api.emperorsmartsolutions.com",
                GameKey = "flipora",
                SdkClientKey = "sdk_key_123",
                EmbeddedPublicKeyRawBase64 = TestPubRawBase64,
            };
            Assert.DoesNotThrow(() => prodHttpsOpts.Validate());
        }

        private static byte[] HexToBytes(string hex)
        {
            byte[] bytes = new byte[hex.Length / 2];
            for (int i = 0; i < bytes.Length; i++)
            {
                bytes[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
            }
            return bytes;
        }
    }
}
