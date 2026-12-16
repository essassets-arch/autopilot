using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using ESS.PublisherSDK.Configuration;

namespace ESS.PublisherSDK.Security
{
    public static class ConfigIntegrityVerifier
    {
        public static string Sha256Hex(string input)
        {
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(input ?? string.Empty));
                var sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2", CultureInfo.InvariantCulture));
                }
                return sb.ToString();
            }
        }

        public static VerificationOutcome VerifySignedEnvelope(
            string rawJson,
            string expectedGameKey,
            string embeddedPublicKeyRawBase64,
            long minimumAcceptedVersion,
            DateTime utcNow)
        {
            if (string.IsNullOrWhiteSpace(rawJson))
            {
                return Reject(AckStatus.REJECTED_SCHEMA, "Empty remote configuration response.");
            }

            Dictionary<string, object> root;
            try
            {
                root = MiniJson.Deserialize(rawJson) as Dictionary<string, object>;
            }
            catch (Exception ex)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, $"Malformed configuration JSON: {ex.Message}");
            }

            if (root == null)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, "Root configuration envelope must be a JSON object.");
            }

            string gameKey = GetString(root, "gameKey");
            string gameId = GetString(root, "gameId");
            string versionStr = GetString(root, "versionNumber");
            string payloadSha256 = GetString(root, "payloadSha256");
            string signingKeyId = GetString(root, "signingKeyId");
            string signatureEd25519 = GetString(root, "signatureEd25519");
            string canonicalPayload = GetString(root, "canonicalPayload");
            string expiresAtStr = GetString(root, "expiresAt");
            string publishedAtStr = GetString(root, "publishedAt");

            if (!long.TryParse(versionStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out long versionNumber) || versionNumber <= 0)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, "Invalid or non-positive configuration versionNumber.");
            }

            if (string.IsNullOrEmpty(canonicalPayload) || string.IsNullOrEmpty(payloadSha256) || string.IsNullOrEmpty(signatureEd25519))
            {
                return Reject(AckStatus.REJECTED_SIGNATURE, "Missing canonicalPayload, checksum, or Ed25519 signature.");
            }

            // 1. Verify SHA-256 digest matches canonical payload
            string computedSha = Sha256Hex(canonicalPayload);
            if (!string.Equals(computedSha, payloadSha256, StringComparison.OrdinalIgnoreCase))
            {
                return Reject(AckStatus.REJECTED_SIGNATURE, "Payload SHA-256 checksum mismatch.");
            }

            // 2. Verify Ed25519 asymmetric signature with embedded public key ONLY
            byte[] canonicalBytes = Encoding.UTF8.GetBytes(canonicalPayload);
            if (!Ed25519Verifier.Verify(canonicalBytes, signatureEd25519, embeddedPublicKeyRawBase64))
            {
                return Reject(AckStatus.REJECTED_SIGNATURE, "Ed25519 cryptographic signature verification failed.");
            }

            // 3. Verify expiration
            DateTime? expiresAtUtc = ParseIsoUtc(expiresAtStr);
            if (expiresAtUtc.HasValue && expiresAtUtc.Value < utcNow)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, "Remote configuration envelope has expired.");
            }

            // 4. Parse & validate inner canonical payload schema and game identity
            Dictionary<string, object> payloadDict;
            try
            {
                payloadDict = MiniJson.Deserialize(canonicalPayload) as Dictionary<string, object>;
            }
            catch (Exception ex)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, $"Invalid inner canonical payload JSON: {ex.Message}");
            }

            if (payloadDict == null)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, "Inner configuration payload must be an object.");
            }

            string innerGameKey = GetString(payloadDict, "gameKey");
            if (!string.Equals(innerGameKey, expectedGameKey, StringComparison.Ordinal) ||
                !string.Equals(gameKey, expectedGameKey, StringComparison.Ordinal))
            {
                return Reject(AckStatus.REJECTED_SCHEMA, $"Configuration gameKey mismatch (expected '{expectedGameKey}').");
            }

            int schemaVersion = (int)GetLong(payloadDict, "schemaVersion", 0);
            if (schemaVersion != 1)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, $"Unsupported remote configuration schemaVersion: {schemaVersion}");
            }

            // 5. Monotonic downgrade protection
            if (versionNumber < minimumAcceptedVersion)
            {
                return Reject(AckStatus.REJECTED_SCHEMA, $"Rejected configuration downgrade (received v{versionNumber} < cached v{minimumAcceptedVersion}).");
            }

            RemoteConfigPayload parsedPayload = ParsePayload(payloadDict);

            var envelope = new RemoteConfigEnvelope
            {
                GameId = gameId,
                GameKey = gameKey,
                VersionNumber = versionNumber,
                PayloadSha256 = payloadSha256,
                SigningKeyId = signingKeyId,
                SignatureEd25519 = signatureEd25519,
                PublishedAtUtc = ParseIsoUtc(publishedAtStr),
                ExpiresAtUtc = expiresAtUtc,
                CanonicalPayload = canonicalPayload,
                Payload = parsedPayload,
                RawEnvelopeJson = rawJson
            };

            return new VerificationOutcome
            {
                IsValid = true,
                Envelope = envelope
            };
        }

        private static RemoteConfigPayload ParsePayload(Dictionary<string, object> dict)
        {
            var payload = new RemoteConfigPayload
            {
                SchemaVersion = (int)GetLong(dict, "schemaVersion", 1),
                GameKey = GetString(dict, "gameKey"),
                GameId = GetString(dict, "gameId"),
                AdsEnabled = GetBool(dict, "adsEnabled", false),
                KillSwitchActive = GetBool(dict, "killSwitchActive", false),
            };

            if (dict.TryGetValue("policy", out object policyObj) && policyObj is Dictionary<string, object> p)
            {
                payload.Policy = new AdPolicyConfig
                {
                    IntensityPreset = GetString(p, "intensityPreset") ?? "MEDIUM",
                    EnabledFormats = GetStringList(p, "enabledFormats"),
                    KilledFormats = GetStringList(p, "killedFormats"),
                    InterstitialIntervalRounds = (int)GetLong(p, "interstitialIntervalRounds", 3),
                    CooldownSeconds = (int)GetLong(p, "cooldownSeconds", 120),
                    SessionCap = (int)GetLong(p, "sessionCap", 5),
                    BlockedCountries = GetStringList(p, "blockedCountries"),
                    AllowedCountries = GetStringList(p, "allowedCountries"),
                    ExcludePremiumUsers = GetBool(p, "excludePremiumUsers", true),
                    RequireConsent = GetBool(p, "requireConsent", true),
                    ChildDirectedDefault = GetBool(p, "childDirectedDefault", false),
                    GameplayBannerLocked = GetBool(p, "gameplayBannerLocked", true),
                };

                if (p.TryGetValue("rewardedRules", out object rwObj) && rwObj is Dictionary<string, object> rw)
                {
                    payload.Policy.RewardedRules = new RewardedRulesConfig
                    {
                        RewardedDailyCap = rw.ContainsKey("rewardedDailyCap") && rw["rewardedDailyCap"] != null
                            ? (int?)GetLong(rw, "rewardedDailyCap", 0)
                            : null,
                        RewardedCooldownSeconds = rw.ContainsKey("rewardedCooldownSeconds") && rw["rewardedCooldownSeconds"] != null
                            ? (int?)GetLong(rw, "rewardedCooldownSeconds", 0)
                            : null,
                        RequireServerSideVerification = GetBool(rw, "requireServerSideVerification", true),
                        AllowRewardedWhenInterstitialsDisabled = GetBool(rw, "allowRewardedWhenInterstitialsDisabled", true),
                    };
                }
            }

            if (dict.TryGetValue("placements", out object plObj) && plObj is Dictionary<string, object> plMap)
            {
                foreach (KeyValuePair<string, object> kv in plMap)
                {
                    if (kv.Value is Dictionary<string, object> item)
                    {
                        payload.Placements[kv.Key] = new PlacementConfig
                        {
                            PlacementKey = kv.Key,
                            Format = GetString(item, "format") ?? string.Empty,
                            Enabled = GetBool(item, "enabled", false),
                            AdUnitId = GetString(item, "adUnitId"),
                            AndroidAdUnitId = GetString(item, "androidAdUnitId"),
                            IosAdUnitId = GetString(item, "iosAdUnitId"),
                            RewardItem = GetString(item, "rewardItem"),
                            RewardAmount = item.ContainsKey("rewardAmount") && item["rewardAmount"] != null
                                ? (int?)GetLong(item, "rewardAmount", 0)
                                : null,
                            CooldownSeconds = (int)GetLong(item, "cooldownSeconds", payload.Policy.CooldownSeconds),
                            MaxPerSession = (int)GetLong(item, "maxPerSession", payload.Policy.SessionCap),
                            DailyCap = (int)GetLong(item, "dailyCap", payload.Policy.SessionCap),
                        };
                    }
                }
            }

            if (dict.TryGetValue("liveOps", out object loObj) && loObj is Dictionary<string, object> lo)
            {
                payload.LiveOps = new EssLiveOpsConfig
                {
                    MaintenanceMode = GetBool(lo, "maintenanceMode", false),
                    MaintenanceMessage = GetString(lo, "maintenanceMessage"),
                    CoinMultiplier = GetDouble(lo, "coinMultiplier", 1.0),
                    BotWaitSeconds = (int)GetLong(lo, "botWaitSeconds", 15),
                    MinSupportedVersion = GetString(lo, "minSupportedVersion"),
                    ForceUpdateUrl = GetString(lo, "forceUpdateUrl"),
                    InGameAnnouncement = GetString(lo, "inGameAnnouncement"),
                };
            }

            if (dict.TryGetValue("unityAds", out object uaObj) && uaObj is Dictionary<string, object> ua)
            {
                payload.UnityAds = new UnityAdsSection
                {
                    GameId = GetString(ua, "gameId"),
                    AndroidGameId = GetString(ua, "androidGameId"),
                    IosGameId = GetString(ua, "iosGameId"),
                    TestMode = GetBool(ua, "testMode", false),
                };

                if (ua.TryGetValue("placements", out object uplObj) && uplObj is Dictionary<string, object> uplMap)
                {
                    foreach (KeyValuePair<string, object> kv in uplMap)
                    {
                        if (kv.Value is Dictionary<string, object> item)
                        {
                            payload.UnityAds.Placements[kv.Key] = new UnityPlacementConfig
                            {
                                PlacementKey = kv.Key,
                                Format = GetString(item, "format") ?? string.Empty,
                                Enabled = GetBool(item, "enabled", true),
                                CooldownSeconds = (int)GetLong(item, "cooldownSeconds", payload.Policy.CooldownSeconds),
                                MaxPerSession = (int)GetLong(item, "maxPerSession", payload.Policy.SessionCap),
                            };
                        }
                    }
                }
            }

            return payload;
        }

        private static VerificationOutcome Reject(AckStatus status, string reason)
        {
            return new VerificationOutcome
            {
                IsValid = false,
                FailureStatus = status,
                Reason = reason
            };
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            if (dict.TryGetValue(key, out object val) && val != null)
            {
                return val.ToString();
            }
            return null;
        }

        private static long GetLong(Dictionary<string, object> dict, string key, long fallback)
        {
            if (dict.TryGetValue(key, out object val) && val != null)
            {
                if (val is long l) return l;
                if (val is int i) return i;
                if (long.TryParse(val.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out long parsed))
                {
                    return parsed;
                }
            }
            return fallback;
        }

        private static bool GetBool(Dictionary<string, object> dict, string key, bool fallback)
        {
            if (dict.TryGetValue(key, out object val) && val is bool b)
            {
                return b;
            }
            return fallback;
        }

        private static double GetDouble(Dictionary<string, object> dict, string key, double fallback)
        {
            if (dict.TryGetValue(key, out object val) && val != null)
            {
                if (val is double d) return d;
                if (val is long l) return l;
                if (val is int i) return i;
                if (double.TryParse(val.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out double parsed))
                {
                    return parsed;
                }
            }
            return fallback;
        }

        private static List<string> GetStringList(Dictionary<string, object> dict, string key)
        {
            var result = new List<string>();
            if (dict.TryGetValue(key, out object val) && val is List<object> list)
            {
                foreach (object item in list)
                {
                    if (item != null) result.Add(item.ToString());
                }
            }
            return result;
        }

        private static DateTime? ParseIsoUtc(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return null;
            if (DateTime.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out DateTime dt))
            {
                return dt;
            }
            return null;
        }
    }
}
