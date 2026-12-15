import { z } from 'zod';
import {
  AD_INTENSITY_PRESETS,
  AD_MEDIA_TYPES,
  ADMOB_SCOPE_TIERS,
  ALLOWED_AD_TYPES_BY_FORMAT,
  ANALYTICS_COMPARE_MODES,
  ANALYTICS_DATE_PRESETS,
  ANALYTICS_GROUP_BY,
  APPROVAL_STATUSES,
  CREATABLE_AD_FORMATS,
  DEVICE_ACK_STATUSES,
  GAME_ENVIRONMENTS,
  GAME_PLATFORMS,
  GAME_STATUSES,
  KILL_SWITCH_ACTIONS,
  KILL_SWITCH_SCOPES,
  PLAY_RELEASE_TRACKS,
} from './enums.js';

export const LoginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
});
export type LoginInput = z.infer<typeof LoginSchema>;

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
    .regex(/^[a-z0-9][a-z0-9_-]*$/),
  placementDisplayName: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(300).optional(),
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
