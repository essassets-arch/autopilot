-- CreateEnum
CREATE TYPE "UnityAdsFormat" AS ENUM ('BANNER', 'INTERSTITIAL', 'REWARDED', 'NATIVE', 'REWARDED_OFFERS');

-- CreateEnum
CREATE TYPE "UnityAdsPlacementStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "PublisherGameProfile" ADD COLUMN     "unityAdsReady" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "UnityAdsConnection" (
    "id" UUID NOT NULL,
    "organizationId" VARCHAR(64) NOT NULL,
    "organizationName" VARCHAR(160),
    "serviceAccountKeyId" VARCHAR(160),
    "encryptedCredentials" TEXT NOT NULL,
    "encryptionKeyVersion" VARCHAR(32) NOT NULL DEFAULT 'v1',
    "hasManageCredentials" BOOLEAN NOT NULL DEFAULT false,
    "hasStatsApiKey" BOOLEAN NOT NULL DEFAULT false,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "connectedByUserId" UUID NOT NULL,
    "lastVerifiedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "lastStatsSyncedAt" TIMESTAMP(3),
    "lastErrorCode" VARCHAR(64),
    "lastErrorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UnityAdsConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnityAdsApp" (
    "id" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "gameId" UUID,
    "unityAppId" VARCHAR(64) NOT NULL,
    "unityProjectId" VARCHAR(64),
    "unityGameId" VARCHAR(32),
    "displayName" VARCHAR(160) NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "store" VARCHAR(40),
    "storeId" VARCHAR(255),
    "testMode" VARCHAR(24),
    "kidsSettings" BOOLEAN NOT NULL DEFAULT false,
    "coppa" BOOLEAN,
    "mixedAudience" BOOLEAN,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UnityAdsApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnityAdsPlacement" (
    "id" UUID NOT NULL,
    "unityAdsAppId" UUID NOT NULL,
    "unityPlacementUuid" VARCHAR(64) NOT NULL,
    "placementKey" VARCHAR(120) NOT NULL,
    "displayName" VARCHAR(160) NOT NULL,
    "adFormat" "UnityAdsFormat" NOT NULL,
    "status" "UnityAdsPlacementStatus" NOT NULL DEFAULT 'ACTIVE',
    "bannerRefreshRateSec" INTEGER,
    "rawConfig" JSONB,
    "archivedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UnityAdsPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnityAdsDailyMetric" (
    "id" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "gameId" UUID,
    "unityAdsAppId" UUID,
    "reportDate" DATE NOT NULL,
    "unityGameId" VARCHAR(32) NOT NULL DEFAULT '',
    "countryCode" VARCHAR(8) NOT NULL DEFAULT '',
    "platform" VARCHAR(32) NOT NULL DEFAULT '',
    "placementKey" VARCHAR(120) NOT NULL DEFAULT '',
    "dimensionHash" VARCHAR(64) NOT NULL,
    "estimatedRevenueMicros" BIGINT NOT NULL DEFAULT 0,
    "adRequests" BIGINT NOT NULL DEFAULT 0,
    "availableCount" BIGINT NOT NULL DEFAULT 0,
    "starts" BIGINT NOT NULL DEFAULT 0,
    "views" BIGINT NOT NULL DEFAULT 0,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnityAdsDailyMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnityAdsSyncRun" (
    "id" UUID NOT NULL,
    "unityAdsConnectionId" UUID,
    "jobType" VARCHAR(80) NOT NULL,
    "status" "SyncJobStatus" NOT NULL DEFAULT 'RUNNING',
    "rowsProcessed" INTEGER NOT NULL DEFAULT 0,
    "errorCode" VARCHAR(64),
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "UnityAdsSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UnityAdsConnection_organizationId_key" ON "UnityAdsConnection"("organizationId");

-- CreateIndex
CREATE INDEX "UnityAdsConnection_status_idx" ON "UnityAdsConnection"("status");

-- CreateIndex
CREATE UNIQUE INDEX "UnityAdsApp_unityAppId_key" ON "UnityAdsApp"("unityAppId");

-- CreateIndex
CREATE INDEX "UnityAdsApp_gameId_idx" ON "UnityAdsApp"("gameId");

-- CreateIndex
CREATE INDEX "UnityAdsApp_connectionId_unityGameId_idx" ON "UnityAdsApp"("connectionId", "unityGameId");

-- CreateIndex
CREATE INDEX "UnityAdsApp_storeId_idx" ON "UnityAdsApp"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "UnityAdsPlacement_unityPlacementUuid_key" ON "UnityAdsPlacement"("unityPlacementUuid");

-- CreateIndex
CREATE INDEX "UnityAdsPlacement_unityAdsAppId_adFormat_status_idx" ON "UnityAdsPlacement"("unityAdsAppId", "adFormat", "status");

-- CreateIndex
CREATE UNIQUE INDEX "UnityAdsPlacement_unityAdsAppId_placementKey_key" ON "UnityAdsPlacement"("unityAdsAppId", "placementKey");

-- CreateIndex
CREATE INDEX "UnityAdsDailyMetric_gameId_reportDate_idx" ON "UnityAdsDailyMetric"("gameId", "reportDate");

-- CreateIndex
CREATE INDEX "UnityAdsDailyMetric_reportDate_idx" ON "UnityAdsDailyMetric"("reportDate");

-- CreateIndex
CREATE UNIQUE INDEX "UnityAdsDailyMetric_connectionId_reportDate_dimensionHash_key" ON "UnityAdsDailyMetric"("connectionId", "reportDate", "dimensionHash");

-- CreateIndex
CREATE INDEX "UnityAdsSyncRun_status_startedAt_idx" ON "UnityAdsSyncRun"("status", "startedAt");

-- AddForeignKey
ALTER TABLE "UnityAdsConnection" ADD CONSTRAINT "UnityAdsConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsApp" ADD CONSTRAINT "UnityAdsApp_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "UnityAdsConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsApp" ADD CONSTRAINT "UnityAdsApp_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsPlacement" ADD CONSTRAINT "UnityAdsPlacement_unityAdsAppId_fkey" FOREIGN KEY ("unityAdsAppId") REFERENCES "UnityAdsApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsDailyMetric" ADD CONSTRAINT "UnityAdsDailyMetric_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "UnityAdsConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsDailyMetric" ADD CONSTRAINT "UnityAdsDailyMetric_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsDailyMetric" ADD CONSTRAINT "UnityAdsDailyMetric_unityAdsAppId_fkey" FOREIGN KEY ("unityAdsAppId") REFERENCES "UnityAdsApp"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnityAdsSyncRun" ADD CONSTRAINT "UnityAdsSyncRun_unityAdsConnectionId_fkey" FOREIGN KEY ("unityAdsConnectionId") REFERENCES "UnityAdsConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
