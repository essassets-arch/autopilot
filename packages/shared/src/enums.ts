export const GAME_PLATFORMS = ['ANDROID', 'IOS', 'WEBGL', 'WINDOWS', 'CROSS_PLATFORM'] as const;
export type GamePlatform = (typeof GAME_PLATFORMS)[number];

export const GAME_ENVIRONMENTS = ['PRODUCTION', 'STAGING', 'DEVELOPMENT'] as const;
export type GameEnvironment = (typeof GAME_ENVIRONMENTS)[number];

export const GAME_STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED', 'DISABLED'] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];

export const CREATABLE_AD_FORMATS = [
  'BANNER',
  'INTERSTITIAL',
  'REWARDED',
  'REWARDED_INTERSTITIAL',
  'NATIVE',
  'APP_OPEN',
] as const;
export type CreatableAdFormat = (typeof CREATABLE_AD_FORMATS)[number];

export const AD_MEDIA_TYPES = ['RICH_MEDIA', 'VIDEO'] as const;
export type AdMediaType = (typeof AD_MEDIA_TYPES)[number];

export const AD_INTENSITY_PRESETS = ['LOW', 'MEDIUM', 'HIGH', 'CUSTOM'] as const;
export type AdIntensityPreset = (typeof AD_INTENSITY_PRESETS)[number];

export const ESS_INTENSITY_DEFAULTS: Record<
  Exclude<AdIntensityPreset, 'CUSTOM'>,
  { interstitialIntervalRounds: number; cooldownSeconds: number; sessionCap: number }
> = {
  LOW: { interstitialIntervalRounds: 5, cooldownSeconds: 240, sessionCap: 2 },
  MEDIUM: { interstitialIntervalRounds: 3, cooldownSeconds: 120, sessionCap: 5 },
  HIGH: { interstitialIntervalRounds: 2, cooldownSeconds: 90, sessionCap: 6 },
};

export const INTEGRATION_HEALTH_STATUSES = [
  'HEALTHY',
  'DEGRADED',
  'DISCONNECTED',
  'LIMITED_ACCESS',
  'NOT_CONFIGURED',
] as const;
export type IntegrationHealthStatus = (typeof INTEGRATION_HEALTH_STATUSES)[number];

export const GOOGLE_PROVIDERS = ['ADMOB', 'PLAY', 'GA4'] as const;
export type GoogleProvider = (typeof GOOGLE_PROVIDERS)[number];

export const ADMOB_SCOPE_TIERS = ['READ_ONLY', 'MONETIZATION'] as const;
export type AdMobScopeTier = (typeof ADMOB_SCOPE_TIERS)[number];

export const ALLOWED_AD_TYPES_BY_FORMAT: Record<
  CreatableAdFormat,
  readonly AdMediaType[]
> = {
  BANNER: ['RICH_MEDIA', 'VIDEO'],
  INTERSTITIAL: ['RICH_MEDIA', 'VIDEO'],
  REWARDED: ['RICH_MEDIA', 'VIDEO'],
  REWARDED_INTERSTITIAL: ['VIDEO'],
  NATIVE: ['RICH_MEDIA', 'VIDEO'],
  APP_OPEN: ['RICH_MEDIA', 'VIDEO'],
};

export const KILL_SWITCH_SCOPES = ['GLOBAL', 'GAME', 'FORMAT', 'PLACEMENT', 'COUNTRY'] as const;
export type KillSwitchScope = (typeof KILL_SWITCH_SCOPES)[number];

export const KILL_SWITCH_ACTIONS = ['ACTIVATE', 'DEACTIVATE'] as const;
export type KillSwitchAction = (typeof KILL_SWITCH_ACTIONS)[number];

export const REMOTE_CONFIG_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'PUBLISHED',
  'ROLLED_BACK',
  'REJECTED',
] as const;
export type RemoteConfigStatus = (typeof REMOTE_CONFIG_STATUSES)[number];

export const DEVICE_ACK_STATUSES = [
  'APPLIED',
  'REJECTED_SIGNATURE',
  'REJECTED_SCHEMA',
  'OFFLINE_CACHE',
] as const;
export type DeviceAckStatus = (typeof DEVICE_ACK_STATUSES)[number];

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const ANALYTICS_DATE_PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
  'this_year',
  'custom',
] as const;
export type AnalyticsDatePreset = (typeof ANALYTICS_DATE_PRESETS)[number];

export const ANALYTICS_COMPARE_MODES = ['none', 'previous_period', 'previous_year'] as const;
export type AnalyticsCompareMode = (typeof ANALYTICS_COMPARE_MODES)[number];

export const ANALYTICS_GROUP_BY = ['daily', 'weekly', 'monthly'] as const;
export type AnalyticsGroupBy = (typeof ANALYTICS_GROUP_BY)[number];

export const PLAY_RELEASE_TRACKS = ['internal', 'alpha', 'beta', 'production'] as const;
export type PlayReleaseTrack = (typeof PLAY_RELEASE_TRACKS)[number];

export const CURRENCY_TYPES = ['COINS', 'GEMS', 'GOLDEN_KEYS'] as const;
export type CurrencyType = (typeof CURRENCY_TYPES)[number];

export const LEDGER_TX_TYPES = [
  'ADMIN_GRANT',
  'ADMIN_DEDUCT',
  'MATCH_REWARD',
  'MATCH_ENTRY',
  'AD_REWARD',
  'IAP_PURCHASE',
  'REFUND',
  'DAILY_STREAK',
  'CHEST_OPEN',
  'REVERSAL',
] as const;
export type LedgerTxType = (typeof LEDGER_TX_TYPES)[number];

export const BAN_SCOPES = ['PLAYER', 'DEVICE_HASH', 'IP_HASH'] as const;
export type BanScope = (typeof BAN_SCOPES)[number];

export const BAN_STATUSES = ['ACTIVE', 'EXPIRED', 'REVOKED'] as const;
export type BanStatus = (typeof BAN_STATUSES)[number];

export const CHAT_REPORT_STATUSES = ['PENDING', 'MUTED', 'SHADOW_MUTED', 'BANNED', 'DISMISSED'] as const;
export type ChatReportStatus = (typeof CHAT_REPORT_STATUSES)[number];

export const MODERATION_ACTIONS = ['NONE', 'WARN', 'MUTE', 'SHADOW_MUTE', 'BAN', 'DISMISS'] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const SERVER_POD_STATUSES = ['HEALTHY', 'DEGRADED', 'UNRESPONSIVE', 'DRAINING', 'OFFLINE'] as const;
export type ServerPodStatus = (typeof SERVER_POD_STATUSES)[number];

export const LIVE_TABLE_STATUSES = ['WAITING', 'ACTIVE', 'FINISHED', 'ABORTED'] as const;
export type LiveTableStatus = (typeof LIVE_TABLE_STATUSES)[number];

export const AAB_GATE_STATUSES = ['PASSED', 'FAILED', 'BLOCKED', 'WARNING'] as const;
export type AabGateStatus = (typeof AAB_GATE_STATUSES)[number];

export const SOCIAL_LOGIN_PROVIDERS = ['GOOGLE', 'APPLE', 'FACEBOOK', 'PHONE', 'GUEST', 'CUSTOM'] as const;
export type SocialLoginProvider = (typeof SOCIAL_LOGIN_PROVIDERS)[number];

export const UNITY_ADS_PLATFORMS = [
  'Android',
  'iOS',
  'OSX',
  'Windows',
  'Linux',
  'WebGL',
  'Windows_Store',
  'PS4',
  'PS5',
  'XboxOne',
  'tvOS',
  'Switch',
  'VisionOS',
] as const;
export type UnityAdsPlatform = (typeof UNITY_ADS_PLATFORMS)[number];

export const UNITY_ADS_STORES = [
  'GooglePlay',
  'AppleAppStore',
  'SamsungGalaxy',
  'AmazonAppStore',
  'MacAppStore',
  'UDP',
  'MicrosoftStore',
  'HuaweiAppGallery',
  'APK',
] as const;
export type UnityAdsStore = (typeof UNITY_ADS_STORES)[number];

export const UNITY_ADS_CREATABLE_FORMATS = [
  'rewarded',
  'interstitial',
  'banner',
  'rewarded_offers',
] as const;
export type UnityAdsCreatableFormat = (typeof UNITY_ADS_CREATABLE_FORMATS)[number];

export const UNITY_ADS_FORMAT_ENUMS = [
  'BANNER',
  'INTERSTITIAL',
  'REWARDED',
  'NATIVE',
  'REWARDED_OFFERS',
] as const;
export type UnityAdsFormatEnum = (typeof UNITY_ADS_FORMAT_ENUMS)[number];

export const UNITY_ADS_TEST_MODES = ['forceAll', 'forceOff'] as const;
export type UnityAdsTestMode = (typeof UNITY_ADS_TEST_MODES)[number];

export const ALERT_METRIC_TYPES = [
  'REVENUE_DROP_PCT',
  'ZERO_IMPRESSIONS_HOURS',
  'ADMOB_DISCONNECTED',
  'UNITY_ADS_SYNC_ERROR',
  'PLAY_SYNC_ERROR',
  'SYNC_DELAYED_HOURS',
  'GAME_HEARTBEAT_STALE_HOURS',
  'CONFIG_ACK_REJECTION_COUNT',
  'CRASH_RATE_PPM',
  'ANR_RATE_PPM',
] as const;
export type AlertMetricType = (typeof ALERT_METRIC_TYPES)[number];

export const ALERT_SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'INFO'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const NOTIFICATION_STATUSES = ['ACTIVE', 'ACKNOWLEDGED', 'RESOLVED'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const RECONCILIATION_STATUSES = [
  'CLEAN',
  'MEDIATION_OVERLAP_RISK',
  'SINGLE_NETWORK_ONLY',
  'MISSING_DATA',
] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];

export const DUAL_OPERATOR_MODES = [
  'AUTO_WHEN_MULTI_ADMIN',
  'ALWAYS_ENFORCE',
  'DISABLED',
] as const;
export type DualOperatorMode = (typeof DUAL_OPERATOR_MODES)[number];

export const REPORT_SCHEDULE_CADENCES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type ReportScheduleCadence = (typeof REPORT_SCHEDULE_CADENCES)[number];

export const SCHEDULED_REPORT_SCOPES = [
  'games',
  'daily',
  'countries',
  'formats',
  'ad_units',
  'ad_sources',
] as const;
export type ScheduledReportScope = (typeof SCHEDULED_REPORT_SCOPES)[number];

export const SCHEDULED_REPORT_FORMATS = ['csv', 'json'] as const;
export type ScheduledReportFormat = (typeof SCHEDULED_REPORT_FORMATS)[number];

export const SCHEDULED_REPORT_RUN_STATUSES = ['SUCCEEDED', 'FAILED'] as const;
export type ScheduledReportRunStatus = (typeof SCHEDULED_REPORT_RUN_STATUSES)[number];
