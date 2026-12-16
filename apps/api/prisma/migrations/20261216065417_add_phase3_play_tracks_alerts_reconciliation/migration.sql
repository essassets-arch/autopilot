-- CreateEnum
CREATE TYPE "AlertMetricType" AS ENUM ('REVENUE_DROP_PCT', 'ZERO_IMPRESSIONS_HOURS', 'ADMOB_DISCONNECTED', 'UNITY_ADS_SYNC_ERROR', 'PLAY_SYNC_ERROR', 'SYNC_DELAYED_HOURS', 'GAME_HEARTBEAT_STALE_HOURS', 'CONFIG_ACK_REJECTION_COUNT', 'CRASH_RATE_PPM', 'ANR_RATE_PPM');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'INFO');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateTable
CREATE TABLE "PlayTrackSnapshot" (
    "id" UUID NOT NULL,
    "playAppLinkId" UUID NOT NULL,
    "track" VARCHAR(64) NOT NULL,
    "releaseName" VARCHAR(160),
    "status" VARCHAR(48),
    "versionCodesJson" JSONB NOT NULL,
    "latestVersionCode" BIGINT,
    "userFraction" DOUBLE PRECISION,
    "releaseNotesJson" JSONB,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayTrackSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertRule" (
    "id" UUID NOT NULL,
    "ruleKey" VARCHAR(80) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "metricType" "AlertMetricType" NOT NULL,
    "severity" "AlertSeverity" NOT NULL DEFAULT 'HIGH',
    "gameId" UUID,
    "thresholdNumeric" DOUBLE PRECISION NOT NULL,
    "lookbackHours" INTEGER NOT NULL DEFAULT 24,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 180,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" UUID,
    "lastEvaluatedAt" TIMESTAMP(3),
    "lastTriggeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationEvent" (
    "id" UUID NOT NULL,
    "ruleId" UUID,
    "gameId" UUID,
    "provider" VARCHAR(32),
    "severity" "AlertSeverity" NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'ACTIVE',
    "dedupKey" VARCHAR(160) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "message" TEXT NOT NULL,
    "actionHref" VARCHAR(255),
    "evidenceJson" JSONB,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMP(3),
    "acknowledgedByUserId" UUID,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "triggeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RevenueReconciliation" (
    "id" UUID NOT NULL,
    "gameId" UUID,
    "reportDate" DATE NOT NULL,
    "scopeKey" VARCHAR(80) NOT NULL,
    "adMobNetworkUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "unityDirectUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "adMobMediationUnityUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "reconciledUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "nonUsdTotalsJson" JSONB,
    "status" VARCHAR(48) NOT NULL,
    "notes" TEXT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevenueReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayTrackSnapshot_track_status_idx" ON "PlayTrackSnapshot"("track", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PlayTrackSnapshot_playAppLinkId_track_key" ON "PlayTrackSnapshot"("playAppLinkId", "track");

-- CreateIndex
CREATE UNIQUE INDEX "AlertRule_ruleKey_key" ON "AlertRule"("ruleKey");

-- CreateIndex
CREATE INDEX "AlertRule_isEnabled_metricType_idx" ON "AlertRule"("isEnabled", "metricType");

-- CreateIndex
CREATE INDEX "AlertRule_gameId_idx" ON "AlertRule"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationEvent_dedupKey_key" ON "NotificationEvent"("dedupKey");

-- CreateIndex
CREATE INDEX "NotificationEvent_status_isRead_triggeredAt_idx" ON "NotificationEvent"("status", "isRead", "triggeredAt");

-- CreateIndex
CREATE INDEX "NotificationEvent_severity_status_idx" ON "NotificationEvent"("severity", "status");

-- CreateIndex
CREATE INDEX "NotificationEvent_gameId_status_idx" ON "NotificationEvent"("gameId", "status");

-- CreateIndex
CREATE INDEX "RevenueReconciliation_gameId_reportDate_idx" ON "RevenueReconciliation"("gameId", "reportDate");

-- CreateIndex
CREATE UNIQUE INDEX "RevenueReconciliation_scopeKey_reportDate_key" ON "RevenueReconciliation"("scopeKey", "reportDate");

-- AddForeignKey
ALTER TABLE "PlayTrackSnapshot" ADD CONSTRAINT "PlayTrackSnapshot_playAppLinkId_fkey" FOREIGN KEY ("playAppLinkId") REFERENCES "PlayAppLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertRule" ADD CONSTRAINT "AlertRule_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertRule" ADD CONSTRAINT "AlertRule_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationEvent" ADD CONSTRAINT "NotificationEvent_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "AlertRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationEvent" ADD CONSTRAINT "NotificationEvent_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationEvent" ADD CONSTRAINT "NotificationEvent_acknowledgedByUserId_fkey" FOREIGN KEY ("acknowledgedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevenueReconciliation" ADD CONSTRAINT "RevenueReconciliation_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;
