using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using ESS.PublisherSDK.Advertising;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Core;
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
