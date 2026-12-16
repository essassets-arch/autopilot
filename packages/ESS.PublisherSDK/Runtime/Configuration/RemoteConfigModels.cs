using System;
using System.Collections.Generic;

namespace ESS.PublisherSDK.Configuration
{
    public enum AckStatus
    {
        APPLIED,
        REJECTED_SIGNATURE,
        REJECTED_SCHEMA,
        OFFLINE_CACHE
    }

    public sealed class RemoteConfigEnvelope
    {
        public string GameId { get; set; }
        public string GameKey { get; set; }
        public long VersionNumber { get; set; }
        public string PayloadSha256 { get; set; }
        public string SigningKeyId { get; set; }
        public string SignatureEd25519 { get; set; }
        public DateTime? PublishedAtUtc { get; set; }
        public DateTime? ExpiresAtUtc { get; set; }
        public string CanonicalPayload { get; set; }
        public RemoteConfigPayload Payload { get; set; }

        public string RawEnvelopeJson { get; set; }
    }

    public sealed class RemoteConfigPayload
    {
        public int SchemaVersion { get; set; }
        public string GameKey { get; set; }
        public string GameId { get; set; }
        public bool AdsEnabled { get; set; }
        public bool KillSwitchActive { get; set; }
        public AdPolicyConfig Policy { get; set; } = new AdPolicyConfig();
        public Dictionary<string, PlacementConfig> Placements { get; set; } = new Dictionary<string, PlacementConfig>();
        public UnityAdsSection UnityAds { get; set; } = new UnityAdsSection();
        public EssLiveOpsConfig LiveOps { get; set; } = new EssLiveOpsConfig();
    }

    public sealed class UnityAdsSection
    {
        public string GameId { get; set; }
        public string AndroidGameId { get; set; }
        public string IosGameId { get; set; }
        public bool TestMode { get; set; }
        public Dictionary<string, UnityPlacementConfig> Placements { get; set; } = new Dictionary<string, UnityPlacementConfig>();
    }

    public sealed class UnityPlacementConfig
    {
        public string PlacementKey { get; set; }
        public string Format { get; set; }
        public bool Enabled { get; set; } = true;
        public int CooldownSeconds { get; set; }
        public int MaxPerSession { get; set; }
    }

    public sealed class EssLiveOpsConfig
    {
        public bool MaintenanceMode { get; set; }
        public string MaintenanceMessage { get; set; }
        public double CoinMultiplier { get; set; } = 1.0;
        public int BotWaitSeconds { get; set; } = 15;
        public string MinSupportedVersion { get; set; }
        public string ForceUpdateUrl { get; set; }
        public string InGameAnnouncement { get; set; }
    }

    public sealed class BanCheckResult
    {
        public bool Banned { get; set; }
        public bool ChatMuted { get; set; }
        public bool ChatShadowMuted { get; set; }
        public string BanReason { get; set; }
    }

    public sealed class AdPolicyConfig
    {
        public string IntensityPreset { get; set; } = "MEDIUM";
        public List<string> EnabledFormats { get; set; } = new List<string>();
        public List<string> KilledFormats { get; set; } = new List<string>();
        public int InterstitialIntervalRounds { get; set; } = 3;
        public int CooldownSeconds { get; set; } = 120;
        public int SessionCap { get; set; } = 5;
        public List<string> BlockedCountries { get; set; } = new List<string>();
        public List<string> AllowedCountries { get; set; } = new List<string>();
        public bool ExcludePremiumUsers { get; set; } = true;
        public bool RequireConsent { get; set; } = true;
        public bool ChildDirectedDefault { get; set; } = false;
        public bool GameplayBannerLocked { get; set; } = true;
        public RewardedRulesConfig RewardedRules { get; set; } = new RewardedRulesConfig();
    }

    public sealed class RewardedRulesConfig
    {
        public int? RewardedDailyCap { get; set; }
        public int? RewardedCooldownSeconds { get; set; }
        public bool RequireServerSideVerification { get; set; } = true;
        public bool AllowRewardedWhenInterstitialsDisabled { get; set; } = true;
    }

    public sealed class PlacementConfig
    {
        public string PlacementKey { get; set; }
        public string Format { get; set; }
        public bool Enabled { get; set; }
        public string AdUnitId { get; set; }
        public string AndroidAdUnitId { get; set; }
        public string IosAdUnitId { get; set; }
        public string RewardItem { get; set; }
        public int? RewardAmount { get; set; }
        public int CooldownSeconds { get; set; }
        public int MaxPerSession { get; set; }
        public int DailyCap { get; set; }
    }

    public sealed class VerificationOutcome
    {
        public bool IsValid { get; set; }
        public AckStatus FailureStatus { get; set; }
        public string Reason { get; set; }
        public RemoteConfigEnvelope Envelope { get; set; }
    }
}
