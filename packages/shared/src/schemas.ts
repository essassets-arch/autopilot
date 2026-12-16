import { z } from 'zod';
import {
  AAB_GATE_STATUSES,
  AD_INTENSITY_PRESETS,
  AD_MEDIA_TYPES,
  ADMOB_SCOPE_TIERS,
  ALERT_METRIC_TYPES,
  ALERT_SEVERITIES,
  ALLOWED_AD_TYPES_BY_FORMAT,
  ANALYTICS_COMPARE_MODES,
  ANALYTICS_DATE_PRESETS,
  ANALYTICS_GROUP_BY,
  APPROVAL_STATUSES,
  BAN_SCOPES,
  BAN_STATUSES,
  CHAT_REPORT_STATUSES,
  CREATABLE_AD_FORMATS,
  CURRENCY_TYPES,
  DEVICE_ACK_STATUSES,
  DUAL_OPERATOR_MODES,
  GAME_ENVIRONMENTS,
  GAME_PLATFORMS,
  GAME_STATUSES,
  KILL_SWITCH_ACTIONS,
  KILL_SWITCH_SCOPES,
  LEDGER_TX_TYPES,
  LIVE_TABLE_STATUSES,
  MODERATION_ACTIONS,
  NOTIFICATION_STATUSES,
  PLAY_RELEASE_TRACKS,
  REPORT_SCHEDULE_CADENCES,
  SCHEDULED_REPORT_FORMATS,
  SCHEDULED_REPORT_SCOPES,
  SERVER_POD_STATUSES,
  SOCIAL_LOGIN_PROVIDERS,
  UNITY_ADS_CREATABLE_FORMATS,
  UNITY_ADS_FORMAT_ENUMS,
  UNITY_ADS_PLATFORMS,
  UNITY_ADS_STORES,
  UNITY_ADS_TEST_MODES,
} from './enums.js';

export const LoginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
  totpCode: z.string().trim().min(6).max(32).optional(),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const MfaChallengeVerifySchema = z.object({
  mfaChallengeToken: z.string().trim().min(16).max(1024),
  code: z.string().trim().min(6).max(32),
});
export type MfaChallengeVerifyInput = z.infer<typeof MfaChallengeVerifySchema>;

export const MfaEnableSchema = z.object({
  setupToken: z.string().trim().min(16).max(1024),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code'),
});
export type MfaEnableInput = z.infer<typeof MfaEnableSchema>;

export const MfaDisableSchema = z.object({
  password: z.string().min(1).max(256),
  code: z.string().trim().min(6).max(32),
});
export type MfaDisableInput = z.infer<typeof MfaDisableSchema>;

const HttpsImageUrlSchema = z
  .string()
  .trim()
  .max(512)
  .regex(
    /^https:\/\/(?!localhost(?:[:/]|$)|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d+)?\/\S+$/,
    'Icon URL must be a public HTTPS image URL',
  );

export const CreateGameSchema = z.object({
  gameKey: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'gameKey must be lowercase alphanumeric with dashes/underscores'),
  displayName: z.string().trim().min(2).max(120),
  packageName: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/, 'Invalid reverse-DNS package name')
    .optional()
    .or(z.literal('')),
  bundleId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_-]*(\.[a-zA-Z][a-zA-Z0-9_-]*)+$/, 'Invalid iOS bundle ID')
    .optional()
    .or(z.literal('')),
  platform: z.enum(GAME_PLATFORMS).default('ANDROID'),
  environment: z.enum(GAME_ENVIRONMENTS).default('PRODUCTION'),
  unityVersion: z.string().trim().max(40).optional().or(z.literal('')),
  iconUrl: HttpsImageUrlSchema.optional().or(z.literal('')),
});
export type CreateGameInput = z.infer<typeof CreateGameSchema>;

export const UpdateGameSchema = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  packageName: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/, 'Invalid reverse-DNS package name')
    .nullable()
    .optional(),
  bundleId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_-]*(\.[a-zA-Z][a-zA-Z0-9_-]*)+$/, 'Invalid iOS bundle ID')
    .nullable()
    .optional(),
  platform: z.enum(GAME_PLATFORMS).optional(),
  environment: z.enum(GAME_ENVIRONMENTS).optional(),
  status: z.enum(GAME_STATUSES).optional(),
  unityVersion: z.string().trim().max(40).nullable().optional(),
  iconUrl: HttpsImageUrlSchema.nullable().optional(),
});
export type UpdateGameInput = z.infer<typeof UpdateGameSchema>;

export const ListGamesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  platform: z.enum(GAME_PLATFORMS).optional(),
  status: z.enum(GAME_STATUSES).optional(),
  environment: z.enum(GAME_ENVIRONMENTS).optional(),
  sortBy: z.enum(['displayName', 'gameKey', 'createdAt', 'lastHeartbeatAt', 'status']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListGamesQuery = z.infer<typeof ListGamesQuerySchema>;

export const ListAuditQuerySchema = z.object({
  action: z.string().trim().max(120).optional(),
  resourceType: z.string().trim().max(80).optional(),
  gameId: z.string().uuid().optional(),
  status: z.enum(['SUCCESS', 'DENIED', 'FAILED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListAuditQuery = z.infer<typeof ListAuditQuerySchema>;

export const SdkHeartbeatSchema = z.object({
  appVersion: z.string().trim().min(1).max(40),
  platform: z.enum(GAME_PLATFORMS),
  unityVersion: z.string().trim().max(40).optional(),
  configVersion: z.coerce.bigint().nonnegative().optional(),
});
export type SdkHeartbeatInput = z.infer<typeof SdkHeartbeatSchema>;

export const UuidParamSchema = z.object({
  gameId: z.string().uuid(),
});

export const StartAdMobOAuthSchema = z.object({
  scopeTier: z.enum(ADMOB_SCOPE_TIERS).default('READ_ONLY'),
});
export type StartAdMobOAuthInput = z.infer<typeof StartAdMobOAuthSchema>;

export const CreateAdMobAppSchema = z
  .object({
    adMobAccountId: z.string().uuid(),
    gameId: z.string().uuid().optional(),
    platform: z.enum(['ANDROID', 'IOS']),
    linkType: z.enum(['MANUAL', 'STORE_LINKED']).default('MANUAL'),
    displayName: z.string().trim().min(1).max(80).optional(),
    appStoreId: z.string().trim().min(2).max(200).optional(),
    confirmed: z.literal(true),
  })
  .superRefine((val, ctx) => {
    if (val.linkType === 'MANUAL' && !val.displayName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['displayName'],
        message: 'Display name is required for manual AdMob app creation.',
      });
    }
    if (val.linkType === 'STORE_LINKED' && !val.appStoreId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['appStoreId'],
        message: 'Store App ID / package name is required for store-linked AdMob app creation.',
      });
    }
  });
export type CreateAdMobAppInput = z.infer<typeof CreateAdMobAppSchema>;

export const MapAdMobAppToGameSchema = z.object({
  gameId: z.string().uuid().nullable(),
});
export type MapAdMobAppToGameInput = z.infer<typeof MapAdMobAppToGameSchema>;

export const CreateAdMobAdUnitSchema = z
  .object({
    adMobAccountId: z.string().uuid(),
    adMobAppId: z.string().uuid(),
    gameId: z.string().uuid(),
    displayName: z.string().trim().min(2).max(80),
    adFormat: z.enum(CREATABLE_AD_FORMATS),
    adTypes: z.array(z.enum(AD_MEDIA_TYPES)).min(1).max(2),
    rewardItem: z.string().trim().min(1).max(60).optional(),
    rewardAmount: z.coerce.number().int().min(1).max(1_000_000).optional(),
    placementKey: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Placement key must be lowercase alphanumeric with dashes/underscores'),
    description: z.string().trim().max(300).optional(),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .superRefine((val, ctx) => {
    const allowed = ALLOWED_AD_TYPES_BY_FORMAT[val.adFormat];
    for (const t of val.adTypes) {
      if (!allowed.includes(t)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['adTypes'],
          message: `Ad media type ${t} is not supported for format ${val.adFormat}.`,
        });
      }
    }
    if (val.adFormat === 'REWARDED' && !val.adTypes.includes('VIDEO')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['adTypes'],
        message: 'REWARDED format requires VIDEO ad type.',
      });
    }
    if (val.adFormat === 'REWARDED_INTERSTITIAL' && (val.adTypes.length !== 1 || val.adTypes[0] !== 'VIDEO')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['adTypes'],
        message: 'REWARDED_INTERSTITIAL supports VIDEO ad type only.',
      });
    }
    if (val.adFormat === 'REWARDED') {
      if (!val.rewardItem) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rewardItem'],
          message: 'Reward item name is required for REWARDED ad units.',
        });
      }
      if (val.rewardAmount === undefined || val.rewardAmount < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rewardAmount'],
          message: 'Reward amount must be a positive integer for REWARDED ad units.',
        });
      }
    }
  });
export type CreateAdMobAdUnitInput = z.infer<typeof CreateAdMobAdUnitSchema>;

export const MapAdUnitPlacementSchema = z.object({
  gameId: z.string().uuid(),
  placementKey: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Placement key must be lowercase alphanumeric with dashes/underscores'),
  placementDisplayName: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(300).optional(),
  cooldownSeconds: z.coerce.number().int().min(0).max(86_400).nullable().optional(),
  maxPerSession: z.coerce.number().int().min(0).max(100).nullable().optional(),
  isPrimary: z.boolean().default(true),
  createConfigDraft: z.boolean().default(true),
});
export type MapAdUnitPlacementInput = z.infer<typeof MapAdUnitPlacementSchema>;

export const CreateAdUnitMappingSchema = z.object({
  adMobAdUnitId: z.string().uuid(),
  displayName: z.string().trim().min(2).max(120),
  adapterId: z.string().trim().min(1).max(64),
  adUnitConfigurations: z.record(z.string(), z.string()),
});
export type CreateAdUnitMappingInput = z.infer<typeof CreateAdUnitMappingSchema>;

export const CreateMediationGroupSchema = z.object({
  adMobAccountId: z.string().uuid(),
  displayName: z.string().trim().min(2).max(120),
  platform: z.enum(['ANDROID', 'IOS']),
  format: z.enum(CREATABLE_AD_FORMATS),
  adUnitIds: z.array(z.string().min(5)).min(1),
  state: z.enum(['ENABLED', 'DISABLED']).default('ENABLED'),
  targetedRegionCodes: z.array(z.string().length(2)).optional(),
  excludedRegionCodes: z.array(z.string().length(2)).optional(),
});
export type CreateMediationGroupInput = z.infer<typeof CreateMediationGroupSchema>;

export const SyncAdMobSchema = z.object({
  adMobAccountId: z.string().uuid().optional(),
  connectionId: z.string().uuid().optional(),
});
export type SyncAdMobInput = z.infer<typeof SyncAdMobSchema>;

export const CountryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Use ISO-3166 alpha-2 country code (e.g., IN, US)');

export const GameAdCustomRulesSchema = z.object({
  rewardedDailyCap: z.coerce.number().int().min(0).max(500).optional(),
  rewardedCooldownSeconds: z.coerce.number().int().min(0).max(86_400).optional(),
  requireServerSideVerification: z.boolean().default(true),
  allowRewardedWhenInterstitialsDisabled: z.boolean().default(true),
  notes: z.string().trim().max(400).optional(),
});
export type GameAdCustomRulesInput = z.infer<typeof GameAdCustomRulesSchema>;

export const UpdateGlobalAdPolicySchema = z.object({
  adsEnabled: z.boolean(),
  enabledFormats: z.array(z.enum(CREATABLE_AD_FORMATS)),
  maxAdsPerSession: z.coerce.number().int().min(0).max(100),
  minCooldownSeconds: z.coerce.number().int().min(0).max(86_400),
  minGameplayIntervalRounds: z.coerce.number().int().min(0).max(100),
  blockedCountries: z.array(CountryCodeSchema).max(260),
  requireUmpConsent: z.boolean(),
  childDirectedDefault: z.boolean(),
  excludePremiumUsers: z.boolean(),
});
export type UpdateGlobalAdPolicyInput = z.infer<typeof UpdateGlobalAdPolicySchema>;

export const UpdateGameAdPolicySchema = z
  .object({
    adsEnabled: z.boolean(),
    intensityPreset: z.enum(AD_INTENSITY_PRESETS),
    enabledFormats: z.array(z.enum(CREATABLE_AD_FORMATS)),
    interstitialIntervalRounds: z.coerce.number().int().min(0).max(100),
    cooldownSeconds: z.coerce.number().int().min(0).max(86_400),
    sessionCap: z.coerce.number().int().min(0).max(100),
    blockedCountries: z.array(CountryCodeSchema).max(260),
    allowedCountries: z.array(CountryCodeSchema).max(260),
    excludePremiumUsers: z.boolean(),
    requireConsent: z.boolean(),
    customRules: GameAdCustomRulesSchema.optional(),
    liveOpsConfig: z.lazy(() => LiveOpsConfigSchema).optional(),
  })
  .superRefine((val, ctx) => {
    const blockedSet = new Set(val.blockedCountries);
    const overlap = val.allowedCountries.filter((c) => blockedSet.has(c));
    if (overlap.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allowedCountries'],
        message: `Country code(s) cannot appear in both allowed and blocked lists: ${overlap.join(', ')}`,
      });
    }
  });
export type UpdateGameAdPolicyInput = z.infer<typeof UpdateGameAdPolicySchema>;

export const UpdateAdPlacementSchema = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  enabled: z.boolean(),
  cooldownSeconds: z.coerce.number().int().min(0).max(86_400).nullable(),
  maxPerSession: z.coerce.number().int().min(0).max(100).nullable(),
  description: z.string().trim().max(300).nullable().optional(),
});
export type UpdateAdPlacementInput = z.infer<typeof UpdateAdPlacementSchema>;

export const ExecuteKillSwitchSchema = z
  .object({
    scope: z.enum(KILL_SWITCH_SCOPES),
    action: z.enum(KILL_SWITCH_ACTIONS),
    gameId: z.string().uuid().optional(),
    targetFormat: z.enum(CREATABLE_AD_FORMATS).optional(),
    targetPlacementId: z.string().uuid().optional(),
    targetCountryCode: CountryCodeSchema.optional(),
    reason: z.string().trim().min(5, 'Provide a clear audit reason (min 5 characters)').max(500),
    confirmed: z.literal(true),
  })
  .superRefine((val, ctx) => {
    if (val.scope === 'GAME' && !val.gameId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['gameId'],
        message: 'Target game is required for GAME scope kill switch.',
      });
    }
    if (val.scope === 'FORMAT' && !val.targetFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetFormat'],
        message: 'Target ad format is required for FORMAT scope kill switch.',
      });
    }
    if (val.scope === 'PLACEMENT' && !val.targetPlacementId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetPlacementId'],
        message: 'Target placement is required for PLACEMENT scope kill switch.',
      });
    }
    if (val.scope === 'COUNTRY' && !val.targetCountryCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetCountryCode'],
        message: 'Target country code is required for COUNTRY scope kill switch.',
      });
    }
  });
export type ExecuteKillSwitchInput = z.infer<typeof ExecuteKillSwitchSchema>;

export const ListKillSwitchEventsQuerySchema = z.object({
  scope: z.enum(KILL_SWITCH_SCOPES).optional(),
  action: z.enum(KILL_SWITCH_ACTIONS).optional(),
  gameId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListKillSwitchEventsQuery = z.infer<typeof ListKillSwitchEventsQuerySchema>;

export const SubmitRemoteConfigApprovalSchema = z.object({
  reason: z.string().trim().min(5, 'Provide a reason for requesting approval').max(500),
  notes: z.string().trim().max(400).optional(),
});
export type SubmitRemoteConfigApprovalInput = z.infer<typeof SubmitRemoteConfigApprovalSchema>;

export const ReviewApprovalSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNotes: z.string().trim().min(3, 'Review notes are required').max(500),
});
export type ReviewApprovalInput = z.infer<typeof ReviewApprovalSchema>;

export const PublishRemoteConfigSchema = z.object({
  ttlHours: z.coerce.number().int().min(1).max(8760).default(720),
  emergencyBypassApproval: z.boolean().default(false),
  notes: z.string().trim().max(400).optional(),
});
export type PublishRemoteConfigInput = z.infer<typeof PublishRemoteConfigSchema>;

export const RollbackRemoteConfigSchema = z.object({
  reason: z.string().trim().min(5, 'Provide a rollback reason').max(500),
  ttlHours: z.coerce.number().int().min(1).max(8760).default(720),
});
export type RollbackRemoteConfigInput = z.infer<typeof RollbackRemoteConfigSchema>;

export const ListApprovalsQuerySchema = z.object({
  status: z.enum(APPROVAL_STATUSES).optional(),
  entityType: z.string().trim().max(64).optional(),
  gameId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListApprovalsQuery = z.infer<typeof ListApprovalsQuerySchema>;

export const SdkConfigAckSchema = z.object({
  deviceIdHash: z.string().trim().min(8).max(128),
  playerId: z.string().trim().max(128).optional(),
  appVersion: z.string().trim().min(1).max(40),
  platform: z.enum(GAME_PLATFORMS),
  configVersion: z.coerce.bigint().nonnegative(),
  status: z.enum(DEVICE_ACK_STATUSES),
});
export type SdkConfigAckInput = z.infer<typeof SdkConfigAckSchema>;

export const SdkVerifyRewardSchema = z.object({
  transactionId: z.string().trim().min(3).max(160),
  playerId: z.string().trim().max(128).optional(),
});
export type SdkVerifyRewardInput = z.infer<typeof SdkVerifyRewardSchema>;

export const AnalyticsFilterQuerySchema = z.object({
  datePreset: z.enum(ANALYTICS_DATE_PRESETS).default('last_7_days'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  compare: z.enum(ANALYTICS_COMPARE_MODES).default('none'),
  groupBy: z.enum(ANALYTICS_GROUP_BY).default('daily'),
  gameId: z.string().uuid().optional(),
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
  adFormat: z.string().trim().toUpperCase().max(40).optional(),
  adUnitId: z.string().uuid().optional(),
  adSourceId: z.string().trim().max(64).optional(),
  adMobAppId: z.string().uuid().optional(),
  platform: z.string().trim().toUpperCase().max(32).optional(),
  currencyCode: z.string().trim().toUpperCase().length(3).optional(),
});
export type AnalyticsFilterQuery = z.infer<typeof AnalyticsFilterQuerySchema>;

export const AnalyticsGamesQuerySchema = AnalyticsFilterQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  sortBy: z
    .enum(['revenue', 'impressions', 'requests', 'matchedRequests', 'ecpm', 'clicks', 'gameName'])
    .default('revenue'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type AnalyticsGamesQuery = z.infer<typeof AnalyticsGamesQuerySchema>;

export const AnalyticsExportQuerySchema = AnalyticsFilterQuerySchema.extend({
  format: z.enum(['csv', 'json']).default('csv'),
  scope: z.enum(['games', 'daily', 'countries', 'formats', 'ad_units', 'ad_sources']).default('games'),
});
export type AnalyticsExportQuery = z.infer<typeof AnalyticsExportQuerySchema>;

export const SyncAnalyticsSchema = z.object({
  adMobAccountId: z.string().uuid().optional(),
  gameId: z.string().uuid().optional(),
  datePreset: z.enum(ANALYTICS_DATE_PRESETS).default('last_30_days'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  includeGa4: z.boolean().default(true),
  includeUnity: z.boolean().default(true),
});
export type SyncAnalyticsInput = z.infer<typeof SyncAnalyticsSchema>;

export const SetGameGa4PropertySchema = z.object({
  ga4PropertyId: z
    .string()
    .trim()
    .regex(/^\d{5,20}$/, 'GA4 Property ID must be the numeric property ID (e.g., 123456789)'),
});
export type SetGameGa4PropertyInput = z.infer<typeof SetGameGa4PropertySchema>;

export const LinkPlayAppSchema = z.object({
  gameId: z.string().uuid(),
  connectionId: z.string().uuid(),
  packageName: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/, 'Invalid Android package name'),
  developerAccountLabel: z.string().trim().max(120).optional(),
});
export type LinkPlayAppInput = z.infer<typeof LinkPlayAppSchema>;

export const PlayReviewsQuerySchema = z.object({
  starRating: z.coerce.number().int().min(1).max(5).optional(),
  unansweredOnly: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PlayReviewsQuery = z.infer<typeof PlayReviewsQuerySchema>;

export const ReplyPlayReviewSchema = z.object({
  replyText: z.string().trim().min(2).max(350),
});
export type ReplyPlayReviewInput = z.infer<typeof ReplyPlayReviewSchema>;

export const CreatePlayReleaseDraftSchema = z.object({
  track: z.enum(PLAY_RELEASE_TRACKS).default('internal'),
  versionCode: z.coerce.number().int().min(1),
  versionName: z.string().trim().min(1).max(64),
  rolloutFraction: z.coerce.number().min(0.01).max(1).optional(),
  releaseNotesText: z.string().trim().max(500).optional(),
  releaseNotesLanguage: z.string().trim().max(16).default('en-US'),
  submitForApproval: z.boolean().default(true),
});
export type CreatePlayReleaseDraftInput = z.infer<typeof CreatePlayReleaseDraftSchema>;

export const CommitPlayReleaseSchema = z.object({
  approvalNotes: z.string().trim().max(400).optional(),
});

export const VerifyPlayPurchaseSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  purchaseToken: z.string().trim().min(5).max(512),
  isSubscription: z.boolean().default(false),
  acknowledge: z.boolean().default(false),
  playerId: z.string().trim().max(128).optional(),
});
export type VerifyPlayPurchaseInput = z.infer<typeof VerifyPlayPurchaseSchema>;

export const LiveOpsConfigSchema = z.object({
  maintenanceMode: z.boolean().default(false),
  maintenanceMessage: z.string().trim().max(280).nullable().optional(),
  coinMultiplier: z.coerce.number().min(0.1).max(10).default(1),
  botWaitSeconds: z.coerce.number().int().min(0).max(300).default(15),
  minSupportedVersion: z.string().trim().max(32).nullable().optional(),
  forceUpdateUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => !v || /^https?:\/\//i.test(v), 'Force update URL must start with http:// or https://')
    .nullable()
    .optional(),
  inGameAnnouncement: z.string().trim().max(400).nullable().optional(),
});
export type LiveOpsConfigInput = z.infer<typeof LiveOpsConfigSchema>;

export const UpdateGameLiveOpsSchema = z.object({
  liveOpsConfig: LiveOpsConfigSchema,
  publishNote: z.string().trim().max(300).optional(),
  publishNow: z.boolean().default(false),
});
export type UpdateGameLiveOpsInput = z.infer<typeof UpdateGameLiveOpsSchema>;

export const PodsQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  status: z.enum(SERVER_POD_STATUSES).optional(),
  region: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PodsQuery = z.infer<typeof PodsQuerySchema>;

export const LiveTablesQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  status: z.enum(LIVE_TABLE_STATUSES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type LiveTablesQuery = z.infer<typeof LiveTablesQuerySchema>;

export const SdkPodHeartbeatSchema = z.object({
  podKey: z.string().trim().min(2).max(120),
  region: z.string().trim().min(2).max(64).default('ap-south-1'),
  status: z.enum(SERVER_POD_STATUSES).default('HEALTHY'),
  activePlayers: z.coerce.number().int().min(0).max(1_000_000).default(0),
  activeTables: z.coerce.number().int().min(0).max(500_000).default(0),
  cpuPercent: z.coerce.number().min(0).max(100).optional(),
  memoryPercent: z.coerce.number().min(0).max(100).optional(),
  latencyMs: z.coerce.number().int().min(0).max(60_000).optional(),
  appVersion: z.string().trim().max(32).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type SdkPodHeartbeatInput = z.infer<typeof SdkPodHeartbeatSchema>;

export const SdkSyncTablesSchema = z.object({
  podKey: z.string().trim().min(2).max(120),
  tables: z
    .array(
      z.object({
        tableKey: z.string().trim().min(2).max(120),
        modeKey: z.string().trim().min(1).max(64).default('classic'),
        status: z.enum(LIVE_TABLE_STATUSES).default('ACTIVE'),
        playerCount: z.coerce.number().int().min(0).max(1000).default(0),
        maxPlayers: z.coerce.number().int().min(1).max(1000).default(4),
        startedAt: z.string().datetime().optional(),
        endedAt: z.string().datetime().nullable().optional(),
      }),
    )
    .max(200),
});
export type SdkSyncTablesInput = z.infer<typeof SdkSyncTablesSchema>;

export const SdkTelemetryEventSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  downloads: z.coerce.number().int().min(0).max(10_000_000).default(0),
  matchesPlayed: z.coerce.number().int().min(0).max(100_000_000).default(0),
  adsWatched: z.coerce.number().int().min(0).max(100_000_000).default(0),
  activePlayers: z.coerce.number().int().min(0).max(100_000_000).default(0),
  socialLogins: z
    .record(z.string(), z.coerce.number().int().min(0))
    .refine(
      (rec) => Object.keys(rec).every((k) => (SOCIAL_LOGIN_PROVIDERS as readonly string[]).includes(k)),
      'Invalid social login provider key',
    )
    .optional(),
  subscriptionPlanKey: z.string().trim().max(64).optional(),
  subscriptionPlanName: z.string().trim().max(120).optional(),
  activeSubscribersDelta: z.coerce.number().int().min(-1_000_000).max(1_000_000).optional(),
  mrrMinorDelta: z.coerce.number().int().min(-1_000_000_000).max(1_000_000_000).optional(),
  currencyCode: z.string().trim().toUpperCase().length(3).default('USD'),
});
export type SdkTelemetryEventInput = z.infer<typeof SdkTelemetryEventSchema>;

export const PlayersQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  loginProvider: z.enum(SOCIAL_LOGIN_PROVIDERS).optional(),
  countryCode: CountryCodeSchema.optional(),
  standing: z.enum(['GOOD', 'MUTED', 'BANNED']).optional(),
  search: z.string().trim().max(120).optional(),
  sortBy: z.enum(['level', 'trophies', 'coins', 'lastSeenAt']).default('lastSeenAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PlayersQuery = z.infer<typeof PlayersQuerySchema>;

export const AdjustPlayerWalletSchema = z.object({
  gameId: z.string().uuid().optional(),
  currencyType: z.enum(CURRENCY_TYPES).default('COINS'),
  txType: z.enum(['ADMIN_GRANT', 'ADMIN_DEDUCT']).default('ADMIN_GRANT'),
  amount: z.coerce.number().int().min(1).max(1_000_000_000),
  reason: z.string().trim().min(3).max(300),
  idempotencyKey: z.string().trim().min(6).max(128).optional(),
});
export type AdjustPlayerWalletInput = z.infer<typeof AdjustPlayerWalletSchema>;

export const WalletLedgerQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  playerId: z.string().uuid().optional(),
  currencyType: z.enum(CURRENCY_TYPES).optional(),
  txType: z.enum(LEDGER_TX_TYPES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type WalletLedgerQuery = z.infer<typeof WalletLedgerQuerySchema>;

export const SdkPlayerSyncSchema = z.object({
  externalPlayerId: z.string().trim().min(2).max(128),
  displayName: z.string().trim().min(1).max(120).optional(),
  loginProvider: z.enum(SOCIAL_LOGIN_PROVIDERS).default('GUEST'),
  countryCode: CountryCodeSchema.optional(),
  level: z.coerce.number().int().min(1).max(100_000).optional(),
  trophies: z.coerce.number().int().min(0).max(10_000_000).optional(),
  ranking: z.coerce.number().int().min(1).max(100_000_000).nullable().optional(),
  appVersion: z.string().trim().max(32).optional(),
  deviceId: z.string().trim().max(256).optional(),
  ipAddress: z.string().trim().max(128).optional(),
});
export type SdkPlayerSyncInput = z.infer<typeof SdkPlayerSyncSchema>;

export const BansQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  scope: z.enum(BAN_SCOPES).optional(),
  status: z.enum(BAN_STATUSES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type BansQuery = z.infer<typeof BansQuerySchema>;

export const CreateBanSchema = z.object({
  gameId: z.string().uuid().nullable().optional(),
  playerId: z.string().uuid().nullable().optional(),
  scope: z.enum(BAN_SCOPES),
  targetValue: z.string().trim().min(2).max(256),
  reason: z.string().trim().min(3).max(400),
  expiresAt: z.string().datetime().nullable().optional(),
});
export type CreateBanInput = z.infer<typeof CreateBanSchema>;

export const RevokeBanSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});
export type RevokeBanInput = z.infer<typeof RevokeBanSchema>;

export const ChatReportsQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  status: z.enum(CHAT_REPORT_STATUSES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ChatReportsQuery = z.infer<typeof ChatReportsQuerySchema>;

export const ResolveChatReportSchema = z.object({
  action: z.enum(['MUTE', 'SHADOW_MUTE', 'BAN', 'DISMISS']),
  muteMinutes: z.coerce.number().int().min(1).max(43_200).optional(),
  resolutionNotes: z.string().trim().max(400).optional(),
});
export type ResolveChatReportInput = z.infer<typeof ResolveChatReportSchema>;

export const SdkBanCheckSchema = z.object({
  externalPlayerId: z.string().trim().min(1).max(128).optional(),
  deviceId: z.string().trim().min(1).max(256).optional(),
  deviceIdHash: z.string().trim().max(128).optional(),
  ipAddress: z.string().trim().max(128).optional(),
});
export type SdkBanCheckInput = z.infer<typeof SdkBanCheckSchema>;

export const SdkChatReportSchema = z.object({
  reporterPlayerId: z.string().trim().min(1).max(128),
  reportedPlayerId: z.string().trim().min(1).max(128),
  reportedPlayerName: z.string().trim().max(120).optional(),
  tableKey: z.string().trim().max(120).optional(),
  messageText: z.string().trim().min(1).max(500),
  reportReason: z.string().trim().min(2).max(240),
  chatContext: z
    .array(
      z.object({
        senderId: z.string().trim().max(128),
        senderName: z.string().trim().max(120).optional(),
        text: z.string().trim().max(500),
        sentAt: z.string().max(64).optional(),
      }),
    )
    .max(25)
    .optional(),
});
export type SdkChatReportInput = z.infer<typeof SdkChatReportSchema>;

export const PreAabGateQuerySchema = z.object({
  gameId: z.string().uuid().optional(),
  status: z.enum(AAB_GATE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PreAabGateQuery = z.infer<typeof PreAabGateQuerySchema>;

export const RunPreAabGateSchema = z.object({
  gameId: z.string().uuid(),
  track: z.enum(PLAY_RELEASE_TRACKS).default('production'),
  versionCode: z.coerce.number().int().min(1),
  versionName: z.string().trim().min(1).max(64),
  aabSizeBytes: z.coerce.number().int().min(1).max(2_000_000_000),
  notes: z.string().trim().max(400).optional(),
  overrideBlock: z.boolean().default(false),
});
export type RunPreAabGateInput = z.infer<typeof RunPreAabGateSchema>;

export const ConnectUnityAdsOrgSchema = z.object({
  organizationId: z
    .string()
    .trim()
    .regex(/^\d{4,32}$/, 'Unity Organization Core ID must be numeric (e.g. 13470006790802)'),
  organizationName: z.string().trim().min(1).max(160).optional(),
  keyId: z.string().trim().min(4).max(160).optional(),
  secretKey: z.string().trim().min(8).max(512).optional(),
  statsApiKey: z.string().trim().min(8).max(512).optional(),
});
export type ConnectUnityAdsOrgInput = z.infer<typeof ConnectUnityAdsOrgSchema>;

export const SyncUnityAdsSchema = z.object({
  connectionId: z.string().uuid().optional(),
  includeStats: z.boolean().default(true),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type SyncUnityAdsInput = z.infer<typeof SyncUnityAdsSchema>;

export const CreateUnityAdsAppSchema = z.object({
  connectionId: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(160),
  platform: z.enum(UNITY_ADS_PLATFORMS),
  store: z.enum(UNITY_ADS_STORES).optional(),
  storeId: z.string().trim().max(255).optional(),
  iconUrl: z.string().trim().url().max(500).optional(),
  projectId: z.string().uuid().optional(),
  projectName: z.string().trim().min(1).max(160).optional(),
  coppa: z.boolean().optional(),
  mixedAudience: z.boolean().optional(),
  gameId: z.string().uuid().optional(),
  dryrun: z.boolean().default(false),
});
export type CreateUnityAdsAppInput = z.infer<typeof CreateUnityAdsAppSchema>;

export const UpdateUnityAdsAppTestModeSchema = z.object({
  testMode: z.enum(UNITY_ADS_TEST_MODES).nullable(),
  dryrun: z.boolean().default(false),
});
export type UpdateUnityAdsAppTestModeInput = z.infer<typeof UpdateUnityAdsAppTestModeSchema>;

export const MapUnityAdsAppToGameSchema = z.object({
  gameId: z.string().uuid().nullable(),
});
export type MapUnityAdsAppToGameInput = z.infer<typeof MapUnityAdsAppToGameSchema>;

export const CreateUnityAdsPlacementSchema = z.object({
  unityAdsAppId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  adFormat: z.enum(UNITY_ADS_CREATABLE_FORMATS),
  bannerRefreshRate: z.coerce.number().int().min(10).max(120).optional(),
  dryrun: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(8).max(160).optional(),
});
export type CreateUnityAdsPlacementInput = z.infer<typeof CreateUnityAdsPlacementSchema>;

export const UnityAdsPlacementDryRunSchema = z.object({
  dryrun: z.boolean().default(false),
});
export type UnityAdsPlacementDryRunInput = z.infer<typeof UnityAdsPlacementDryRunSchema>;

export const UnityAdsStatsQuerySchema = z.object({
  connectionId: z.string().uuid().optional(),
  gameId: z.string().uuid().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  adFormat: z.enum(UNITY_ADS_FORMAT_ENUMS).optional(),
  platform: z.string().trim().max(32).optional(),
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
});
export type UnityAdsStatsQuery = z.infer<typeof UnityAdsStatsQuerySchema>;

export const CreateAlertRuleSchema = z.object({
  name: z.string().trim().min(3).max(160),
  description: z.string().trim().max(500).optional(),
  metricType: z.enum(ALERT_METRIC_TYPES),
  severity: z.enum(ALERT_SEVERITIES).default('HIGH'),
  gameId: z.string().uuid().nullable().optional(),
  thresholdNumeric: z.coerce.number().min(0).max(1_000_000),
  lookbackHours: z.coerce.number().int().min(1).max(720).default(24),
  cooldownMinutes: z.coerce.number().int().min(5).max(43_200).default(180),
  isEnabled: z.boolean().default(true),
});
export type CreateAlertRuleInput = z.infer<typeof CreateAlertRuleSchema>;

export const UpdateAlertRuleSchema = z.object({
  name: z.string().trim().min(3).max(160).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  severity: z.enum(ALERT_SEVERITIES).optional(),
  thresholdNumeric: z.coerce.number().min(0).max(1_000_000).optional(),
  lookbackHours: z.coerce.number().int().min(1).max(720).optional(),
  cooldownMinutes: z.coerce.number().int().min(5).max(43_200).optional(),
  isEnabled: z.boolean().optional(),
});
export type UpdateAlertRuleInput = z.infer<typeof UpdateAlertRuleSchema>;

export const NotificationsQuerySchema = z.object({
  status: z.enum(NOTIFICATION_STATUSES).optional(),
  severity: z.enum(ALERT_SEVERITIES).optional(),
  unreadOnly: z.coerce.boolean().optional(),
  gameId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type NotificationsQuery = z.infer<typeof NotificationsQuerySchema>;

export const UpdateNotificationStatusSchema = z.object({
  status: z.enum(['ACKNOWLEDGED', 'RESOLVED']).optional(),
  isRead: z.boolean().optional(),
});
export type UpdateNotificationStatusInput = z.infer<typeof UpdateNotificationStatusSchema>;

export const PlayPortfolioSyncSchema = z.object({
  gameIds: z.array(z.string().uuid()).max(25).optional(),
});
export type PlayPortfolioSyncInput = z.infer<typeof PlayPortfolioSyncSchema>;

export const ComputeReconciliationSchema = z.object({
  datePreset: z.enum(ANALYTICS_DATE_PRESETS).default('last_30_days'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gameId: z.string().uuid().optional(),
});
export type ComputeReconciliationInput = z.infer<typeof ComputeReconciliationSchema>;

export const CohortAnalyticsQuerySchema = z.object({
  datePreset: z.enum(ANALYTICS_DATE_PRESETS).default('last_30_days'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gameId: z.string().uuid().optional(),
});
export type CohortAnalyticsQuery = z.infer<typeof CohortAnalyticsQuerySchema>;

export const CreateScheduledReportSchema = z.object({
  name: z.string().trim().min(3).max(160),
  scope: z.enum(SCHEDULED_REPORT_SCOPES).default('games'),
  format: z.enum(SCHEDULED_REPORT_FORMATS).default('csv'),
  cadence: z.enum(REPORT_SCHEDULE_CADENCES).default('WEEKLY'),
  datePreset: z.enum(ANALYTICS_DATE_PRESETS).default('last_7_days'),
  gameId: z.string().uuid().nullable().optional(),
  isEnabled: z.boolean().default(true),
  recipientNote: z.string().trim().max(255).optional(),
});
export type CreateScheduledReportInput = z.infer<typeof CreateScheduledReportSchema>;

export const UpdateScheduledReportSchema = z.object({
  name: z.string().trim().min(3).max(160).optional(),
  scope: z.enum(SCHEDULED_REPORT_SCOPES).optional(),
  format: z.enum(SCHEDULED_REPORT_FORMATS).optional(),
  cadence: z.enum(REPORT_SCHEDULE_CADENCES).optional(),
  datePreset: z.enum(ANALYTICS_DATE_PRESETS).optional(),
  gameId: z.string().uuid().nullable().optional(),
  isEnabled: z.boolean().optional(),
  recipientNote: z.string().trim().max(255).nullable().optional(),
});
export type UpdateScheduledReportInput = z.infer<typeof UpdateScheduledReportSchema>;

export const UpdateGovernancePolicySchema = z.object({
  dualOperatorMode: z.enum(DUAL_OPERATOR_MODES),
  requireAdminMfa: z.boolean().default(false),
});
export type UpdateGovernancePolicyInput = z.infer<typeof UpdateGovernancePolicySchema>;
