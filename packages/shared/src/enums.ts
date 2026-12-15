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
