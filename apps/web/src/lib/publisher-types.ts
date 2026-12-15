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
  };
  revenueReadiness: {
    adMobConnected: boolean;
    playConnected: boolean;
    ga4Connected: boolean;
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
  } | null;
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
