export interface GameSummaryDto {
  id: string;
  gameKey: string;
  displayName: string;
  packageName: string | null;
  bundleId: string | null;
  platform: string;
  environment: string;
  status: string;
  unityVersion: string | null;
  iconUrl: string | null;
  lastHeartbeatAt: string | null;
  lastConfigAckVersion: string | null;
  lastConfigAckAt: string | null;
  createdAt: string;
  updatedAt: string;
  publisherProfile: {
    monetizationEnabled: boolean;
    integrationHealth: string;
    adMobReady: boolean;
    playReady: boolean;
    analyticsReady: boolean;
    unityAdsReady?: boolean;
    ga4PropertyId: string | null;
    lastSyncedAt: string | null;
  } | null;
  adPolicy: {
    adsEnabled: boolean;
    killSwitchActive: boolean;
    intensityPreset: string;
  } | null;
  counts: {
    adMobApps: number;
    adPlacements: number;
    remoteConfigVersions: number;
  } | null;
}

export interface OverviewResponseDto {
  summary: {
    totalGames: number;
    activeGames: number;
    connectedGoogleProviders: number;
    totalAdMobApps?: number;
    linkedAdMobApps: number;
    totalAdUnits: number;
    pendingApprovals: number;
    globalKillSwitchActive: boolean;
    adsEnabledGlobally: boolean;
    lastSyncAt: string | null;
    onlinePlayersCount?: number;
    healthyPodsCount?: number;
    activeTablesCount?: number;
    walletTransactionsCount?: number;
    pendingChatReportsCount?: number;
    activeBansCount?: number;
    blockedAabGatesCount?: number;
    unityAdsAppsCount?: number;
    unityAdsPlacementsCount?: number;
  };
  revenueReadiness: {
    adMobConnected: boolean;
    playConnected: boolean;
    ga4Connected: boolean;
    unityAdsConnected?: boolean;
    todayEstimatedRevenue: string | null;
    note: string;
  };
  connections: Array<{
    id: string;
    provider: string;
    googleAccountEmail: string;
    status: string;
    lastVerifiedAt: string | null;
    lastErrorCode: string | null;
  }>;
  games: GameSummaryDto[];
  recentActivity: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    resourceType: string;
    resourceId: string | null;
    gameId: string | null;
    status: string;
    createdAt: string;
  }>;
}

export interface PaginatedResponse<T> {
  items: T[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface GlobalAdPolicyDto {
  id: string;
  adsEnabled: boolean;
  killSwitchActive: boolean;
  killSwitchReason: string | null;
  killSwitchByEmail: string | null;
  killSwitchAt: string | null;
  enabledFormats: string[];
  killedFormats: string[];
  maxAdsPerSession: number;
  minCooldownSeconds: number;
  minGameplayIntervalRounds: number;
  blockedCountries: string[];
  requireUmpConsent: boolean;
  childDirectedDefault: boolean;
  excludePremiumUsers: boolean;
  updatedByEmail: string | null;
  updatedAt: string;
}

export interface EffectiveAdPolicyDto {
  adsEnabled: boolean;
  stopReasons: string[];
  enabledFormats: string[];
  killedFormats: string[];
  sessionCap: number;
  cooldownSeconds: number;
  interstitialIntervalRounds: number;
  blockedCountries: string[];
  allowedCountries: string[];
  requireConsent: boolean;
  excludePremiumUsers: boolean;
  childDirectedDefault: boolean;
  clampedFields: string[];
  customRules: {
    rewardedDailyCap?: number;
    rewardedCooldownSeconds?: number;
    requireServerSideVerification: boolean;
    allowRewardedWhenInterstitialsDisabled: boolean;
    notes?: string;
  };
}

export interface AdControlPlacementDto {
  id: string;
  placementKey: string;
  displayName: string;
  adFormat: string;
  enabled: boolean;
  cooldownSeconds: number | null;
  maxPerSession: number | null;
  description: string | null;
  mappedUnits: Array<{
    id: string;
    googleAdUnitId: string;
    displayName: string;
    isPrimary: boolean;
  }>;
}

export interface GameAdControlDto {
  gameId: string;
  gameKey: string;
  displayName: string;
  iconUrl?: string | null;
  platform: string;
  environment: string;
  status: string;
  lastHeartbeatAt: string | null;
  lastConfigAckVersion: string | null;
  lastConfigAckAt: string | null;
  latestConfig: {
    id: string;
    versionNumber: string;
    status: string;
    notes: string | null;
    createdAt: string;
  } | null;
  adPolicy: {
    adsEnabled: boolean;
    killSwitchActive: boolean;
    killSwitchReason: string | null;
    killSwitchAt: string | null;
    intensityPreset: 'LOW' | 'MEDIUM' | 'HIGH' | 'CUSTOM' | string;
    enabledFormats: string[];
    killedFormats: string[];
    interstitialIntervalRounds: number;
    cooldownSeconds: number;
    sessionCap: number;
    blockedCountries: string[];
    allowedCountries: string[];
    excludePremiumUsers: boolean;
    requireConsent: boolean;
    customRules: {
      rewardedDailyCap?: number;
      rewardedCooldownSeconds?: number;
      requireServerSideVerification: boolean;
      allowRewardedWhenInterstitialsDisabled: boolean;
      notes?: string;
    };
    liveOpsConfig?: {
      maintenanceMode: boolean;
      maintenanceMessage: string | null;
      coinMultiplier: number;
      botWaitSeconds: number;
      minSupportedVersion: string | null;
      forceUpdateUrl: string | null;
      inGameAnnouncement: string | null;
    };
    updatedAt: string;
  };
  effectivePolicy: EffectiveAdPolicyDto;
  placements: AdControlPlacementDto[];
}

export interface KillSwitchEventDto {
  id: string;
  scope: 'GLOBAL' | 'GAME' | 'FORMAT' | 'PLACEMENT' | 'COUNTRY';
  action: 'ACTIVATE' | 'DEACTIVATE';
  targetGameId: string | null;
  targetGameName: string | null;
  targetGameKey: string | null;
  targetFormat: string | null;
  targetPlacementId: string | null;
  targetPlacementKey: string | null;
  targetCountryCode: string | null;
  actorEmail: string;
  reason: string;
  previousState: unknown;
  newState: unknown;
  affectedGameIds: string[];
  affectedGamesCount: number;
  publicationStatus: string;
  ackedGamesCount: number;
  createdAt: string;
}

export interface AdControlsOverviewDto {
  globalPolicy: GlobalAdPolicyDto;
  intensityPresets: Record<
    'LOW' | 'MEDIUM' | 'HIGH',
    { interstitialIntervalRounds: number; cooldownSeconds: number; sessionCap: number }
  >;
  games: GameAdControlDto[];
  recentKillSwitchEvents: KillSwitchEventDto[];
  offlineNotice: string;
}

export interface SigningKeyInfoDto {
  configured: boolean;
  keyId: string;
  algorithm: string;
  publicKeyPem: string | null;
  publicKeyRawBase64: string | null;
}

export interface RemoteConfigVersionDto {
  id: string;
  gameId: string;
  versionNumber: string;
  status: string;
  payloadJson: Record<string, unknown>;
  payloadSha256: string;
  signatureEd25519: string | null;
  signingKeyId: string | null;
  expiresAt: string | null;
  publishedAt: string | null;
  rollbackFromVersionId: string | null;
  notes: string | null;
  createdByEmail: string | null;
  approvedByEmail: string | null;
  publishedByEmail: string | null;
  latestApproval: {
    id: string;
    status: string;
    reason: string | null;
    reviewNotes: string | null;
    requestedByEmail: string;
    reviewedByEmail: string | null;
    createdAt: string;
    reviewedAt: string | null;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceConfigAckDto {
  id: string;
  gameId: string;
  deviceIdHash: string;
  playerId: string | null;
  appVersion: string;
  platform: string;
  configVersion: string;
  status: string;
  acknowledgedAt: string;
}

export interface GameConfigsResponseDto {
  game: {
    id: string;
    gameKey: string;
    displayName: string;
    lastConfigAckVersion: string | null;
    lastConfigAckAt: string | null;
  };
  signingKey: SigningKeyInfoDto;
  latestPublished: {
    id: string;
    versionNumber: string;
    signingKeyId: string | null;
    publishedAt: string | null;
    expiresAt: string | null;
    payloadSha256: string;
    payloadJson?: Record<string, unknown>;
  } | null;
  rolloutSummary?: {
    rolloutStage:
      | 'NO_CONFIG'
      | 'DRAFT_ONLY'
      | 'PENDING_APPROVAL'
      | 'APPROVED_READY_TO_PUBLISH'
      | 'PUBLISHED_AWAITING_DEVICES'
      | 'ADOPTED';
    latestVersionNumber: string | null;
    latestPublishedVersion: string | null;
    totalAckReports: number;
    distinctDevicesAcked: number;
    latestPublishedAdoptedDevices: number;
    adoptionRatePct: string | null;
    byVersion: Array<{
      configVersion: string;
      totalAcks: number;
      applied: number;
      rejectedSignature: number;
      rejectedSchema: number;
      offlineCache: number;
      platforms: string[];
      lastAckAt: string;
    }>;
  };
  items: RemoteConfigVersionDto[];
  deviceAcks: DeviceConfigAckDto[];
  ackSummary: Record<string, number>;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface ApprovalRequestDto {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  status: string;
  reason: string | null;
  reviewNotes: string | null;
  requestedByUserId?: string;
  requestedByEmail: string;
  reviewedByEmail: string | null;
  createdAt: string;
  reviewedAt: string | null;
  payloadSnapshot: Record<string, unknown>;
  targetConfig: {
    gameId: string;
    gameKey: string;
    displayName: string;
    versionNumber: string;
    configStatus: string;
  } | null;
  targetPlayRelease?: {
    gameId: string;
    displayName: string;
    packageName: string;
    track: string;
    versionName: string | null;
    versionCode: string | null;
  } | null;
}


export interface GameFixActionDto {
  key: 'admob' | 'unity' | 'ga4' | 'play' | 'config' | 'sdk';
  label: string;
  description: string;
  href: string;
  priority: 'action_required' | 'recommended';
}

export interface GameReadinessChecklistDto {
  gameRegistered: boolean;
  playLinked: boolean;
  adMobMapped: boolean;
  adMobWriteStatus: string;
  unityAdsLinked: boolean;
  ga4Linked: boolean;
  sdkKeyProvisioned: boolean;
  remoteConfigPublished: boolean;
  completedCount: number;
  totalCount: number;
  scorePct: number;
}

export interface GameMonetizationSnapshotDto {
  links: {
    playLinked: boolean;
    playPackageName: string | null;
    adMobAppsCount: number;
    adMobUnitsCount: number;
    unityAdsLinked: boolean;
    unityAppsCount: number;
    unityGameIds: string[];
    ga4PropertyId: string | null;
    publishedConfigCount: number;
    draftConfigCount: number;
  };
  performance: {
    todayAdMobRevenueLabel: string | null;
    period30dAdMobRevenueLabel: string | null;
    period30dAdMobUsdMicros: string;
    period30dAdMobImpressions: string;
    period30dAdMobEcpm: string | null;
    todayUnityRevenueUsd: string | null;
    period30dUnityRevenueUsd: string | null;
    period30dUnityRevenueMicros: string;
    period30dUnityStarts: string;
    period30dUnityEcpmUsd: string | null;
    combined30dUsd: string | null;
    previous30dUsdDeltaPct: string | null;
    ga4ActiveUsers30d: number | null;
    ga4NewUsers30d: number | null;
    downloads30d: number | null;
    lastAdMobSyncAt: string | null;
    lastUnitySyncAt: string | null;
  };
  readinessChecklist: GameReadinessChecklistDto;
  fixActions: GameFixActionDto[];
  primaryFixAction: GameFixActionDto | null;
  comparisonTags: string[];
}

export interface PortfolioComparisonSummaryDto {
  totalEvaluatedGames: number;
  adMobWriteAccessStatus: string;
  highestEarning: { gameId: string; displayName: string; valueLabel: string } | null;
  highestEcpm: { gameId: string; displayName: string; valueLabel: string } | null;
  mostDownloaded: { gameId: string; displayName: string; downloads: number } | null;
  highImpressionsLowRevenue: Array<{
    gameId: string;
    displayName: string;
    impressions: string;
    eCpm: string;
  }>;
  decliningRevenue: Array<{ gameId: string; displayName: string; deltaPct: string }>;
  disconnectedAnalytics: Array<{
    gameId: string;
    displayName: string;
    missingProviders: string[];
  }>;
  unpublishedConfigs: Array<{ gameId: string; displayName: string }>;
}

export interface EnrichedGameSummaryDto extends GameSummaryDto {
  monetizationSnapshot?: GameMonetizationSnapshotDto | null;
}

export interface PaginatedGamesPerformanceResponseDto
  extends PaginatedResponse<EnrichedGameSummaryDto> {
  portfolioComparison?: PortfolioComparisonSummaryDto;
}

export interface SerializedUnityWindowDto {
  revenueMicros: string;
  revenueUsd: string | null;
  adRequests: string;
  availableCount: string;
  starts: string;
  views: string;
  fillRatePct: string | null;
  completionRatePct: string | null;
  eCpmUsd: string | null;
  hasData: boolean;
}

export interface BusinessOverviewDto {
  reportDateUtc: string;
  adMob: {
    todayByCurrency: Array<{
      currencyCode: string;
      estimatedEarningsMicros: string;
      estimatedEarnings: string;
      impressions: string;
      adRequests: string;
      matchedRequests: string;
      matchRatePct: string | null;
      showRatePct: string | null;
      eCpm: string | null;
      clicks: string;
    }>;
    last7DaysUsd: string | null;
    lastSyncedAt: string | null;
    writeAccessStatus: string;
  };
  unityAds: {
    connected: boolean;
    organizationId: string | null;
    today: SerializedUnityWindowDto;
    last7Days: SerializedUnityWindowDto;
    lastSyncedAt: string | null;
  };
  ga4: {
    connected: boolean;
    todayActiveUsers: number | null;
    todayNewUsers: number | null;
    last30dActiveUsers: number | null;
    last30dNewUsers: number | null;
    uniqueAdReach: null;
    lastSyncedAt: string | null;
  };
  playAndTelemetry: {
    linkedPlayGamesCount: number;
    todayDownloads: number | null;
    last30dDownloads: number | null;
    source: string;
  };
  reconciledRevenue: {
    todayCombinedUsd: string | null;
    todayAdMobUsd: string | null;
    todayUnityAdsUsd: string | null;
    nonUsdTodayCurrencies: Array<{ currencyCode: string; estimatedEarnings: string }>;
    isEstimated: boolean;
    unityInAdMobMediationDetected: boolean;
    mediationUnityUsd: string | null;
    mediationDedupNote: string;
  };
}

export interface IntegrationCoverageDto {
  totalGames: number;
  playLinkedGames: number;
  adMobMappedGames: number;
  adMobGamesWithMetrics: number;
  adMobWriteAccessStatus: string;
  unityAdsLinkedGames: number;
  unityAdsGamesWithMetrics: number;
  ga4LinkedGames: number;
  ga4GamesWithMetrics: number;
  publishedConfigsCount: number;
  heartbeatsCount: number;
  coverageWarnings: string[];
}

export interface ConsolidatedOverviewResponseDto extends OverviewResponseDto {
  businessOverview?: BusinessOverviewDto;
  integrationCoverage?: IntegrationCoverageDto;
}
