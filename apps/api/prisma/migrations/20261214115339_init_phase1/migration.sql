-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DISABLED');

-- CreateEnum
CREATE TYPE "GamePlatform" AS ENUM ('ANDROID', 'IOS', 'WEBGL', 'WINDOWS', 'CROSS_PLATFORM');

-- CreateEnum
CREATE TYPE "GameEnvironment" AS ENUM ('PRODUCTION', 'STAGING', 'DEVELOPMENT');

-- CreateEnum
CREATE TYPE "GameStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED', 'DISABLED');

-- CreateEnum
CREATE TYPE "IntegrationHealthStatus" AS ENUM ('HEALTHY', 'DEGRADED', 'DISCONNECTED', 'LIMITED_ACCESS', 'NOT_CONFIGURED');

-- CreateEnum
CREATE TYPE "GoogleProvider" AS ENUM ('ADMOB', 'PLAY', 'GA4');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('CONNECTED', 'EXPIRED', 'REVOKED', 'ERROR');

-- CreateEnum
CREATE TYPE "AdMobWriteAccessStatus" AS ENUM ('UNKNOWN', 'AUTHORIZED', 'LIMITED_403');

-- CreateEnum
CREATE TYPE "AdFormat" AS ENUM ('BANNER', 'INTERSTITIAL', 'REWARDED', 'REWARDED_INTERSTITIAL', 'NATIVE', 'APP_OPEN');

-- CreateEnum
CREATE TYPE "AdIntensityPreset" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CUSTOM');

-- CreateEnum
CREATE TYPE "RemoteConfigStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PUBLISHED', 'ROLLED_BACK', 'REJECTED');

-- CreateEnum
CREATE TYPE "DeviceAckStatus" AS ENUM ('APPLIED', 'REJECTED_SIGNATURE', 'REJECTED_SCHEMA', 'OFFLINE_CACHE');

-- CreateEnum
CREATE TYPE "AdMobReportType" AS ENUM ('NETWORK', 'MEDIATION');

-- CreateEnum
CREATE TYPE "PlayReleaseStatus" AS ENUM ('DRAFT', 'VALIDATED', 'PENDING_APPROVAL', 'COMMITTED', 'DISCARDED', 'FAILED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SyncJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'PARTIAL');

-- CreateEnum
CREATE TYPE "AuditStatus" AS ENUM ('SUCCESS', 'DENIED', 'FAILED');

-- CreateEnum
CREATE TYPE "RewardSource" AS ENUM ('ADMOB_SSV', 'PLAY_PURCHASE', 'ADMIN_ADJUST');

-- CreateEnum
CREATE TYPE "RewardTxStatus" AS ENUM ('PENDING', 'VERIFIED', 'CREDITED', 'REVERSED', 'REJECTED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "module" VARCHAR(40) NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "UserRole" (
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("userId","roleId")
);

-- CreateTable
CREATE TABLE "UserSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" VARCHAR(128) NOT NULL,
    "csrfTokenHash" VARCHAR(128) NOT NULL,
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Game" (
    "id" UUID NOT NULL,
    "gameKey" VARCHAR(64) NOT NULL,
    "displayName" VARCHAR(120) NOT NULL,
    "packageName" VARCHAR(255),
    "bundleId" VARCHAR(255),
    "platform" "GamePlatform" NOT NULL DEFAULT 'ANDROID',
    "environment" "GameEnvironment" NOT NULL DEFAULT 'PRODUCTION',
    "status" "GameStatus" NOT NULL DEFAULT 'ACTIVE',
    "unityVersion" VARCHAR(40),
    "sdkClientKeyHash" VARCHAR(128),
    "lastHeartbeatAt" TIMESTAMP(3),
    "lastConfigAckVersion" BIGINT,
    "lastConfigAckAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Game_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublisherGameProfile" (
    "gameId" UUID NOT NULL,
    "monetizationEnabled" BOOLEAN NOT NULL DEFAULT false,
    "integrationHealth" "IntegrationHealthStatus" NOT NULL DEFAULT 'NOT_CONFIGURED',
    "adMobReady" BOOLEAN NOT NULL DEFAULT false,
    "playReady" BOOLEAN NOT NULL DEFAULT false,
    "analyticsReady" BOOLEAN NOT NULL DEFAULT false,
    "ga4PropertyId" VARCHAR(64),
    "lastSyncedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublisherGameProfile_pkey" PRIMARY KEY ("gameId")
);

-- CreateTable
CREATE TABLE "GoogleConnection" (
    "id" UUID NOT NULL,
    "provider" "GoogleProvider" NOT NULL,
    "googleAccountEmail" VARCHAR(254) NOT NULL,
    "googleSubjectId" VARCHAR(128) NOT NULL,
    "grantedScopes" TEXT[],
    "status" "ConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "encryptedTokens" TEXT NOT NULL,
    "encryptionKeyVersion" VARCHAR(32) NOT NULL,
    "tokenExpiresAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "lastErrorCode" VARCHAR(64),
    "lastErrorMessage" TEXT,
    "connectedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdMobAccount" (
    "id" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "publisherId" VARCHAR(64) NOT NULL,
    "resourceName" VARCHAR(128) NOT NULL,
    "currencyCode" VARCHAR(3) NOT NULL,
    "reportingTimeZone" VARCHAR(64) NOT NULL,
    "accountStatus" VARCHAR(64),
    "writeAccessStatus" "AdMobWriteAccessStatus" NOT NULL DEFAULT 'UNKNOWN',
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdMobAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdMobApp" (
    "id" UUID NOT NULL,
    "adMobAccountId" UUID NOT NULL,
    "gameId" UUID,
    "googleAppId" VARCHAR(128) NOT NULL,
    "resourceName" VARCHAR(255) NOT NULL,
    "displayName" VARCHAR(160) NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "storeAppId" VARCHAR(255),
    "approvalState" VARCHAR(64),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdMobApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdMobAdUnit" (
    "id" UUID NOT NULL,
    "adMobAccountId" UUID NOT NULL,
    "adMobAppId" UUID NOT NULL,
    "googleAdUnitId" VARCHAR(128) NOT NULL,
    "resourceName" VARCHAR(255) NOT NULL,
    "displayName" VARCHAR(160) NOT NULL,
    "adFormat" "AdFormat" NOT NULL,
    "adTypes" TEXT[],
    "rewardItem" VARCHAR(120),
    "rewardAmount" INTEGER,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdMobAdUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPlacement" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "placementKey" VARCHAR(80) NOT NULL,
    "displayName" VARCHAR(120) NOT NULL,
    "adFormat" "AdFormat" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cooldownSeconds" INTEGER,
    "maxPerSession" INTEGER,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPlacementMapping" (
    "id" UUID NOT NULL,
    "placementId" UUID NOT NULL,
    "adMobAdUnitId" UUID NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPlacementMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediationGroup" (
    "id" UUID NOT NULL,
    "adMobAccountId" UUID NOT NULL,
    "googleGroupId" VARCHAR(128) NOT NULL,
    "resourceName" VARCHAR(255) NOT NULL,
    "displayName" VARCHAR(160) NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "format" VARCHAR(64) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "rawConfig" JSONB NOT NULL,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediationGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GlobalAdPolicy" (
    "id" UUID NOT NULL,
    "singletonKey" VARCHAR(16) NOT NULL DEFAULT 'GLOBAL',
    "adsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "killSwitchActive" BOOLEAN NOT NULL DEFAULT false,
    "killSwitchReason" TEXT,
    "killSwitchByUserId" UUID,
    "killSwitchAt" TIMESTAMP(3),
    "enabledFormats" "AdFormat"[],
    "maxAdsPerSession" INTEGER NOT NULL DEFAULT 6,
    "minCooldownSeconds" INTEGER NOT NULL DEFAULT 60,
    "minGameplayIntervalRounds" INTEGER NOT NULL DEFAULT 2,
    "blockedCountries" TEXT[],
    "requireUmpConsent" BOOLEAN NOT NULL DEFAULT true,
    "childDirectedDefault" BOOLEAN NOT NULL DEFAULT false,
    "excludePremiumUsers" BOOLEAN NOT NULL DEFAULT true,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GlobalAdPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameAdPolicy" (
    "gameId" UUID NOT NULL,
    "adsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "killSwitchActive" BOOLEAN NOT NULL DEFAULT false,
    "killSwitchReason" TEXT,
    "killSwitchByUserId" UUID,
    "killSwitchAt" TIMESTAMP(3),
    "intensityPreset" "AdIntensityPreset" NOT NULL DEFAULT 'MEDIUM',
    "enabledFormats" "AdFormat"[],
    "interstitialIntervalRounds" INTEGER NOT NULL DEFAULT 3,
    "cooldownSeconds" INTEGER NOT NULL DEFAULT 120,
    "sessionCap" INTEGER NOT NULL DEFAULT 5,
    "blockedCountries" TEXT[],
    "allowedCountries" TEXT[],
    "excludePremiumUsers" BOOLEAN NOT NULL DEFAULT true,
    "requireConsent" BOOLEAN NOT NULL DEFAULT true,
    "customRules" JSONB,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameAdPolicy_pkey" PRIMARY KEY ("gameId")
);

-- CreateTable
CREATE TABLE "RemoteConfigVersion" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "versionNumber" BIGINT NOT NULL,
    "status" "RemoteConfigStatus" NOT NULL DEFAULT 'DRAFT',
    "payloadJson" JSONB NOT NULL,
    "payloadSha256" VARCHAR(64) NOT NULL,
    "signatureEd25519" TEXT,
    "signingKeyId" VARCHAR(64),
    "expiresAt" TIMESTAMP(3),
    "createdByUserId" UUID,
    "approvedByUserId" UUID,
    "publishedByUserId" UUID,
    "publishedAt" TIMESTAMP(3),
    "rollbackFromVersionId" UUID,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RemoteConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceConfigAck" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "deviceIdHash" VARCHAR(64) NOT NULL,
    "playerId" VARCHAR(128),
    "appVersion" VARCHAR(40) NOT NULL,
    "platform" "GamePlatform" NOT NULL,
    "configVersion" BIGINT NOT NULL,
    "status" "DeviceAckStatus" NOT NULL,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipHash" VARCHAR(64),

    CONSTRAINT "DeviceConfigAck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdMobDailyMetric" (
    "id" UUID NOT NULL,
    "adMobAccountId" UUID NOT NULL,
    "gameId" UUID,
    "adMobAppId" UUID,
    "adMobAdUnitId" UUID,
    "reportType" "AdMobReportType" NOT NULL,
    "reportDate" DATE NOT NULL,
    "countryCode" VARCHAR(8) NOT NULL DEFAULT '',
    "platform" VARCHAR(32) NOT NULL DEFAULT '',
    "adFormat" VARCHAR(64) NOT NULL DEFAULT '',
    "adSourceId" VARCHAR(64) NOT NULL DEFAULT '',
    "adSourceName" VARCHAR(160) NOT NULL DEFAULT '',
    "currencyCode" VARCHAR(3) NOT NULL,
    "dimensionHash" VARCHAR(64) NOT NULL,
    "estimatedEarningsMicros" BIGINT NOT NULL,
    "impressions" BIGINT NOT NULL,
    "adRequests" BIGINT NOT NULL,
    "matchedRequests" BIGINT NOT NULL,
    "clicks" BIGINT NOT NULL,
    "matchRateBps" INTEGER,
    "showRateBps" INTEGER,
    "isEstimated" BOOLEAN NOT NULL DEFAULT true,
    "reportingTimeZone" VARCHAR(64) NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdMobDailyMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceDailyMetric" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "source" VARCHAR(32) NOT NULL DEFAULT 'GA4',
    "propertyId" VARCHAR(64) NOT NULL,
    "reportDate" DATE NOT NULL,
    "countryCode" VARCHAR(8) NOT NULL DEFAULT '',
    "platform" VARCHAR(32) NOT NULL DEFAULT '',
    "dimensionHash" VARCHAR(64) NOT NULL,
    "activeUsers" INTEGER NOT NULL,
    "newUsers" INTEGER NOT NULL,
    "retentionDay1Bps" INTEGER,
    "retentionDay7Bps" INTEGER,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AudienceDailyMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayAppLink" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "packageName" VARCHAR(255) NOT NULL,
    "developerAccountLabel" VARCHAR(120),
    "appTitle" VARCHAR(160),
    "defaultLanguage" VARCHAR(16),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayAppLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayReleaseEdit" (
    "id" UUID NOT NULL,
    "playAppLinkId" UUID NOT NULL,
    "googleEditId" VARCHAR(128),
    "track" VARCHAR(64) NOT NULL,
    "versionCode" BIGINT,
    "versionName" VARCHAR(64),
    "status" "PlayReleaseStatus" NOT NULL DEFAULT 'DRAFT',
    "releaseNotes" JSONB,
    "createdByUserId" UUID NOT NULL,
    "approvedByUserId" UUID,
    "committedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayReleaseEdit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayReview" (
    "id" UUID NOT NULL,
    "playAppLinkId" UUID NOT NULL,
    "googleReviewId" VARCHAR(160) NOT NULL,
    "authorName" VARCHAR(120),
    "starRating" INTEGER NOT NULL,
    "commentText" TEXT NOT NULL,
    "appVersionName" VARCHAR(64),
    "device" VARCHAR(120),
    "reviewUpdatedAt" TIMESTAMP(3) NOT NULL,
    "developerReplyText" TEXT,
    "repliedByUserId" UUID,
    "repliedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayVitalsDaily" (
    "id" UUID NOT NULL,
    "playAppLinkId" UUID NOT NULL,
    "metricDate" DATE NOT NULL,
    "crashRatePpm" INTEGER,
    "userPerceivedCrashRatePpm" INTEGER,
    "anrRatePpm" INTEGER,
    "userPerceivedAnrRatePpm" INTEGER,
    "deviceModel" VARCHAR(120) NOT NULL DEFAULT '',
    "androidApiLevel" VARCHAR(32) NOT NULL DEFAULT '',
    "countryCode" VARCHAR(8) NOT NULL DEFAULT '',
    "dimensionHash" VARCHAR(64) NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayVitalsDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RewardTransaction" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "playerId" VARCHAR(128) NOT NULL,
    "idempotencyKey" VARCHAR(160) NOT NULL,
    "externalTxId" VARCHAR(160),
    "source" "RewardSource" NOT NULL,
    "currencyType" VARCHAR(48) NOT NULL,
    "amountUnits" BIGINT NOT NULL,
    "status" "RewardTxStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RewardTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRequest" (
    "id" UUID NOT NULL,
    "entityType" VARCHAR(64) NOT NULL,
    "entityId" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requestedByUserId" UUID NOT NULL,
    "reviewedByUserId" UUID,
    "reason" TEXT,
    "reviewNotes" TEXT,
    "payloadSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncJobRun" (
    "id" UUID NOT NULL,
    "jobType" VARCHAR(80) NOT NULL,
    "provider" "GoogleProvider" NOT NULL,
    "gameId" UUID,
    "adMobAccountId" UUID,
    "status" "SyncJobStatus" NOT NULL DEFAULT 'QUEUED',
    "rowsProcessed" INTEGER NOT NULL DEFAULT 0,
    "errorCode" VARCHAR(64),
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SyncJobRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorUserId" UUID,
    "actorEmail" VARCHAR(254),
    "action" VARCHAR(120) NOT NULL,
    "resourceType" VARCHAR(80) NOT NULL,
    "resourceId" VARCHAR(128),
    "gameId" UUID,
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "status" "AuditStatus" NOT NULL DEFAULT 'SUCCESS',
    "previousState" JSONB,
    "newState" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Role_key_key" ON "Role"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_key_key" ON "Permission"("key");

-- CreateIndex
CREATE INDEX "Permission_module_idx" ON "Permission"("module");

-- CreateIndex
CREATE UNIQUE INDEX "UserSession_tokenHash_key" ON "UserSession"("tokenHash");

-- CreateIndex
CREATE INDEX "UserSession_userId_expiresAt_idx" ON "UserSession"("userId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Game_gameKey_key" ON "Game"("gameKey");

-- CreateIndex
CREATE INDEX "Game_status_environment_idx" ON "Game"("status", "environment");

-- CreateIndex
CREATE INDEX "Game_packageName_idx" ON "Game"("packageName");

-- CreateIndex
CREATE INDEX "GoogleConnection_provider_status_idx" ON "GoogleConnection"("provider", "status");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleConnection_provider_googleSubjectId_key" ON "GoogleConnection"("provider", "googleSubjectId");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobAccount_publisherId_key" ON "AdMobAccount"("publisherId");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobAccount_resourceName_key" ON "AdMobAccount"("resourceName");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobApp_googleAppId_key" ON "AdMobApp"("googleAppId");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobApp_resourceName_key" ON "AdMobApp"("resourceName");

-- CreateIndex
CREATE INDEX "AdMobApp_gameId_idx" ON "AdMobApp"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobAdUnit_googleAdUnitId_key" ON "AdMobAdUnit"("googleAdUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobAdUnit_resourceName_key" ON "AdMobAdUnit"("resourceName");

-- CreateIndex
CREATE INDEX "AdMobAdUnit_adMobAppId_adFormat_idx" ON "AdMobAdUnit"("adMobAppId", "adFormat");

-- CreateIndex
CREATE UNIQUE INDEX "AdPlacement_gameId_placementKey_key" ON "AdPlacement"("gameId", "placementKey");

-- CreateIndex
CREATE UNIQUE INDEX "AdPlacementMapping_placementId_adMobAdUnitId_key" ON "AdPlacementMapping"("placementId", "adMobAdUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "MediationGroup_googleGroupId_key" ON "MediationGroup"("googleGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "MediationGroup_resourceName_key" ON "MediationGroup"("resourceName");

-- CreateIndex
CREATE UNIQUE INDEX "GlobalAdPolicy_singletonKey_key" ON "GlobalAdPolicy"("singletonKey");

-- CreateIndex
CREATE INDEX "RemoteConfigVersion_gameId_status_idx" ON "RemoteConfigVersion"("gameId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RemoteConfigVersion_gameId_versionNumber_key" ON "RemoteConfigVersion"("gameId", "versionNumber");

-- CreateIndex
CREATE INDEX "DeviceConfigAck_gameId_acknowledgedAt_idx" ON "DeviceConfigAck"("gameId", "acknowledgedAt");

-- CreateIndex
CREATE INDEX "AdMobDailyMetric_gameId_reportDate_idx" ON "AdMobDailyMetric"("gameId", "reportDate");

-- CreateIndex
CREATE INDEX "AdMobDailyMetric_reportDate_countryCode_adFormat_idx" ON "AdMobDailyMetric"("reportDate", "countryCode", "adFormat");

-- CreateIndex
CREATE UNIQUE INDEX "AdMobDailyMetric_adMobAccountId_reportType_reportDate_dimen_key" ON "AdMobDailyMetric"("adMobAccountId", "reportType", "reportDate", "dimensionHash");

-- CreateIndex
CREATE INDEX "AudienceDailyMetric_gameId_reportDate_idx" ON "AudienceDailyMetric"("gameId", "reportDate");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceDailyMetric_gameId_source_reportDate_dimensionHash_key" ON "AudienceDailyMetric"("gameId", "source", "reportDate", "dimensionHash");

-- CreateIndex
CREATE UNIQUE INDEX "PlayAppLink_gameId_key" ON "PlayAppLink"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayAppLink_packageName_key" ON "PlayAppLink"("packageName");

-- CreateIndex
CREATE INDEX "PlayReleaseEdit_playAppLinkId_status_idx" ON "PlayReleaseEdit"("playAppLinkId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PlayReview_googleReviewId_key" ON "PlayReview"("googleReviewId");

-- CreateIndex
CREATE INDEX "PlayReview_playAppLinkId_starRating_reviewUpdatedAt_idx" ON "PlayReview"("playAppLinkId", "starRating", "reviewUpdatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlayVitalsDaily_playAppLinkId_metricDate_dimensionHash_key" ON "PlayVitalsDaily"("playAppLinkId", "metricDate", "dimensionHash");

-- CreateIndex
CREATE UNIQUE INDEX "RewardTransaction_idempotencyKey_key" ON "RewardTransaction"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "RewardTransaction_externalTxId_key" ON "RewardTransaction"("externalTxId");

-- CreateIndex
CREATE INDEX "RewardTransaction_gameId_playerId_createdAt_idx" ON "RewardTransaction"("gameId", "playerId", "createdAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_status_createdAt_idx" ON "ApprovalRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_entityType_entityId_idx" ON "ApprovalRequest"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "SyncJobRun_provider_status_startedAt_idx" ON "SyncJobRun"("provider", "status", "startedAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_gameId_createdAt_idx" ON "AuditLog"("gameId", "createdAt");

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublisherGameProfile" ADD CONSTRAINT "PublisherGameProfile_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleConnection" ADD CONSTRAINT "GoogleConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobAccount" ADD CONSTRAINT "AdMobAccount_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "GoogleConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobApp" ADD CONSTRAINT "AdMobApp_adMobAccountId_fkey" FOREIGN KEY ("adMobAccountId") REFERENCES "AdMobAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobApp" ADD CONSTRAINT "AdMobApp_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobAdUnit" ADD CONSTRAINT "AdMobAdUnit_adMobAccountId_fkey" FOREIGN KEY ("adMobAccountId") REFERENCES "AdMobAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobAdUnit" ADD CONSTRAINT "AdMobAdUnit_adMobAppId_fkey" FOREIGN KEY ("adMobAppId") REFERENCES "AdMobApp"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPlacement" ADD CONSTRAINT "AdPlacement_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPlacementMapping" ADD CONSTRAINT "AdPlacementMapping_placementId_fkey" FOREIGN KEY ("placementId") REFERENCES "AdPlacement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPlacementMapping" ADD CONSTRAINT "AdPlacementMapping_adMobAdUnitId_fkey" FOREIGN KEY ("adMobAdUnitId") REFERENCES "AdMobAdUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediationGroup" ADD CONSTRAINT "MediationGroup_adMobAccountId_fkey" FOREIGN KEY ("adMobAccountId") REFERENCES "AdMobAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GlobalAdPolicy" ADD CONSTRAINT "GlobalAdPolicy_killSwitchByUserId_fkey" FOREIGN KEY ("killSwitchByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GlobalAdPolicy" ADD CONSTRAINT "GlobalAdPolicy_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameAdPolicy" ADD CONSTRAINT "GameAdPolicy_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameAdPolicy" ADD CONSTRAINT "GameAdPolicy_killSwitchByUserId_fkey" FOREIGN KEY ("killSwitchByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameAdPolicy" ADD CONSTRAINT "GameAdPolicy_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemoteConfigVersion" ADD CONSTRAINT "RemoteConfigVersion_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemoteConfigVersion" ADD CONSTRAINT "RemoteConfigVersion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemoteConfigVersion" ADD CONSTRAINT "RemoteConfigVersion_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemoteConfigVersion" ADD CONSTRAINT "RemoteConfigVersion_publishedByUserId_fkey" FOREIGN KEY ("publishedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceConfigAck" ADD CONSTRAINT "DeviceConfigAck_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobDailyMetric" ADD CONSTRAINT "AdMobDailyMetric_adMobAccountId_fkey" FOREIGN KEY ("adMobAccountId") REFERENCES "AdMobAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobDailyMetric" ADD CONSTRAINT "AdMobDailyMetric_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobDailyMetric" ADD CONSTRAINT "AdMobDailyMetric_adMobAppId_fkey" FOREIGN KEY ("adMobAppId") REFERENCES "AdMobApp"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdMobDailyMetric" ADD CONSTRAINT "AdMobDailyMetric_adMobAdUnitId_fkey" FOREIGN KEY ("adMobAdUnitId") REFERENCES "AdMobAdUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceDailyMetric" ADD CONSTRAINT "AudienceDailyMetric_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayAppLink" ADD CONSTRAINT "PlayAppLink_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayAppLink" ADD CONSTRAINT "PlayAppLink_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "GoogleConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayReleaseEdit" ADD CONSTRAINT "PlayReleaseEdit_playAppLinkId_fkey" FOREIGN KEY ("playAppLinkId") REFERENCES "PlayAppLink"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayReleaseEdit" ADD CONSTRAINT "PlayReleaseEdit_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayReleaseEdit" ADD CONSTRAINT "PlayReleaseEdit_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayReview" ADD CONSTRAINT "PlayReview_playAppLinkId_fkey" FOREIGN KEY ("playAppLinkId") REFERENCES "PlayAppLink"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayReview" ADD CONSTRAINT "PlayReview_repliedByUserId_fkey" FOREIGN KEY ("repliedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayVitalsDaily" ADD CONSTRAINT "PlayVitalsDaily_playAppLinkId_fkey" FOREIGN KEY ("playAppLinkId") REFERENCES "PlayAppLink"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardTransaction" ADD CONSTRAINT "RewardTransaction_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncJobRun" ADD CONSTRAINT "SyncJobRun_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncJobRun" ADD CONSTRAINT "SyncJobRun_adMobAccountId_fkey" FOREIGN KEY ("adMobAccountId") REFERENCES "AdMobAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;
