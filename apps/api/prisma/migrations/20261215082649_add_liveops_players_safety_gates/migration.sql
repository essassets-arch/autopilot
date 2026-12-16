-- CreateEnum
CREATE TYPE "CurrencyType" AS ENUM ('COINS', 'GEMS', 'GOLDEN_KEYS');

-- CreateEnum
CREATE TYPE "LedgerTxType" AS ENUM ('ADMIN_GRANT', 'ADMIN_DEDUCT', 'MATCH_REWARD', 'MATCH_ENTRY', 'AD_REWARD', 'IAP_PURCHASE', 'REFUND', 'DAILY_STREAK', 'CHEST_OPEN', 'REVERSAL');

-- CreateEnum
CREATE TYPE "BanScope" AS ENUM ('PLAYER', 'DEVICE_HASH', 'IP_HASH');

-- CreateEnum
CREATE TYPE "BanStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ChatReportStatus" AS ENUM ('PENDING', 'MUTED', 'SHADOW_MUTED', 'BANNED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "ModerationAction" AS ENUM ('NONE', 'WARN', 'MUTE', 'SHADOW_MUTE', 'BAN', 'DISMISS');

-- CreateEnum
CREATE TYPE "ServerPodStatus" AS ENUM ('HEALTHY', 'DEGRADED', 'UNRESPONSIVE', 'DRAINING', 'OFFLINE');

-- CreateEnum
CREATE TYPE "LiveTableStatus" AS ENUM ('WAITING', 'ACTIVE', 'FINISHED', 'ABORTED');

-- CreateEnum
CREATE TYPE "AabGateStatus" AS ENUM ('PASSED', 'FAILED', 'BLOCKED', 'WARNING');

-- CreateEnum
CREATE TYPE "SocialLoginProvider" AS ENUM ('GOOGLE', 'APPLE', 'FACEBOOK', 'PHONE', 'GUEST', 'CUSTOM');

-- AlterTable
ALTER TABLE "GameAdPolicy" ADD COLUMN     "liveOpsConfig" JSONB;

-- CreateTable
CREATE TABLE "GameServerPod" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "podKey" VARCHAR(120) NOT NULL,
    "region" VARCHAR(64) NOT NULL DEFAULT 'ap-south-1',
    "status" "ServerPodStatus" NOT NULL DEFAULT 'HEALTHY',
    "activePlayers" INTEGER NOT NULL DEFAULT 0,
    "activeTables" INTEGER NOT NULL DEFAULT 0,
    "cpuPercent" DECIMAL(5,2),
    "memoryPercent" DECIMAL(5,2),
    "latencyMs" INTEGER,
    "appVersion" VARCHAR(32),
    "lastHeartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameServerPod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveTableSession" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "podId" UUID,
    "tableKey" VARCHAR(120) NOT NULL,
    "modeKey" VARCHAR(64) NOT NULL DEFAULT 'classic',
    "status" "LiveTableStatus" NOT NULL DEFAULT 'ACTIVE',
    "playerCount" INTEGER NOT NULL DEFAULT 0,
    "maxPlayers" INTEGER NOT NULL DEFAULT 4,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LiveTableSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameMatchStatDaily" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "matchesPlayed" INTEGER NOT NULL DEFAULT 0,
    "adsWatched" INTEGER NOT NULL DEFAULT 0,
    "activePlayers" INTEGER NOT NULL DEFAULT 0,
    "socialLoginsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameMatchStatDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionPlanMetric" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "planKey" VARCHAR(64) NOT NULL,
    "planName" VARCHAR(120) NOT NULL,
    "currencyCode" VARCHAR(8) NOT NULL DEFAULT 'USD',
    "activeSubscribers" INTEGER NOT NULL DEFAULT 0,
    "mrrMinorUnits" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionPlanMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerProfile" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "externalPlayerId" VARCHAR(128) NOT NULL,
    "displayName" VARCHAR(120) NOT NULL,
    "loginProvider" "SocialLoginProvider" NOT NULL DEFAULT 'GUEST',
    "countryCode" VARCHAR(8),
    "level" INTEGER NOT NULL DEFAULT 1,
    "trophies" INTEGER NOT NULL DEFAULT 0,
    "ranking" INTEGER,
    "appVersion" VARCHAR(32),
    "lastDeviceHash" VARCHAR(128),
    "lastIpHash" VARCHAR(128),
    "isMutedUntil" TIMESTAMP(3),
    "isShadowMuted" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerWallet" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "coinsBalance" BIGINT NOT NULL DEFAULT 0,
    "gemsBalance" BIGINT NOT NULL DEFAULT 0,
    "goldenKeysBalance" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WalletLedgerEntry" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "currencyType" "CurrencyType" NOT NULL,
    "txType" "LedgerTxType" NOT NULL,
    "amountDelta" BIGINT NOT NULL,
    "balanceAfter" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(160) NOT NULL,
    "actorUserId" UUID,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BanRecord" (
    "id" UUID NOT NULL,
    "gameId" UUID,
    "playerId" UUID,
    "scope" "BanScope" NOT NULL,
    "status" "BanStatus" NOT NULL DEFAULT 'ACTIVE',
    "targetValueHash" VARCHAR(128) NOT NULL,
    "targetDisplayMasked" VARCHAR(120) NOT NULL,
    "reason" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "issuedByUserId" UUID,
    "revokedByUserId" UUID,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BanRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatModerationReport" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "playerId" UUID,
    "reporterPlayerId" VARCHAR(128) NOT NULL,
    "reportedPlayerId" VARCHAR(128) NOT NULL,
    "reportedPlayerName" VARCHAR(120),
    "tableKey" VARCHAR(120),
    "messageText" TEXT NOT NULL,
    "reportReason" VARCHAR(240) NOT NULL,
    "chatContextJson" JSONB,
    "status" "ChatReportStatus" NOT NULL DEFAULT 'PENDING',
    "actionTaken" "ModerationAction" NOT NULL DEFAULT 'NONE',
    "resolutionNotes" TEXT,
    "resolvedByUserId" UUID,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatModerationReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreAabReleaseGate" (
    "id" UUID NOT NULL,
    "gameId" UUID NOT NULL,
    "track" VARCHAR(32) NOT NULL,
    "versionCode" INTEGER NOT NULL,
    "versionName" VARCHAR(64) NOT NULL,
    "aabSizeBytes" BIGINT NOT NULL,
    "status" "AabGateStatus" NOT NULL,
    "checksJson" JSONB NOT NULL,
    "blockingReasons" TEXT[],
    "releaseBlocked" BOOLEAN NOT NULL DEFAULT false,
    "checkedByUserId" UUID,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreAabReleaseGate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GameServerPod_status_lastHeartbeatAt_idx" ON "GameServerPod"("status", "lastHeartbeatAt");

-- CreateIndex
CREATE UNIQUE INDEX "GameServerPod_gameId_podKey_key" ON "GameServerPod"("gameId", "podKey");

-- CreateIndex
CREATE INDEX "LiveTableSession_gameId_status_updatedAt_idx" ON "LiveTableSession"("gameId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LiveTableSession_gameId_tableKey_key" ON "LiveTableSession"("gameId", "tableKey");

-- CreateIndex
CREATE INDEX "GameMatchStatDaily_date_idx" ON "GameMatchStatDaily"("date");

-- CreateIndex
CREATE UNIQUE INDEX "GameMatchStatDaily_gameId_date_key" ON "GameMatchStatDaily"("gameId", "date");

-- CreateIndex
CREATE INDEX "SubscriptionPlanMetric_gameId_idx" ON "SubscriptionPlanMetric"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPlanMetric_gameId_planKey_key" ON "SubscriptionPlanMetric"("gameId", "planKey");

-- CreateIndex
CREATE INDEX "PlayerProfile_gameId_level_trophies_idx" ON "PlayerProfile"("gameId", "level", "trophies");

-- CreateIndex
CREATE INDEX "PlayerProfile_lastSeenAt_idx" ON "PlayerProfile"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerProfile_gameId_externalPlayerId_key" ON "PlayerProfile"("gameId", "externalPlayerId");

-- CreateIndex
CREATE INDEX "PlayerWallet_gameId_idx" ON "PlayerWallet"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerWallet_playerId_gameId_key" ON "PlayerWallet"("playerId", "gameId");

-- CreateIndex
CREATE UNIQUE INDEX "WalletLedgerEntry_idempotencyKey_key" ON "WalletLedgerEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "WalletLedgerEntry_gameId_createdAt_idx" ON "WalletLedgerEntry"("gameId", "createdAt");

-- CreateIndex
CREATE INDEX "WalletLedgerEntry_playerId_createdAt_idx" ON "WalletLedgerEntry"("playerId", "createdAt");

-- CreateIndex
CREATE INDEX "WalletLedgerEntry_currencyType_txType_createdAt_idx" ON "WalletLedgerEntry"("currencyType", "txType", "createdAt");

-- CreateIndex
CREATE INDEX "BanRecord_scope_targetValueHash_status_idx" ON "BanRecord"("scope", "targetValueHash", "status");

-- CreateIndex
CREATE INDEX "BanRecord_gameId_status_createdAt_idx" ON "BanRecord"("gameId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatModerationReport_status_createdAt_idx" ON "ChatModerationReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatModerationReport_gameId_status_createdAt_idx" ON "ChatModerationReport"("gameId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PreAabReleaseGate_gameId_createdAt_idx" ON "PreAabReleaseGate"("gameId", "createdAt");

-- CreateIndex
CREATE INDEX "PreAabReleaseGate_status_createdAt_idx" ON "PreAabReleaseGate"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "GameServerPod" ADD CONSTRAINT "GameServerPod_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveTableSession" ADD CONSTRAINT "LiveTableSession_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveTableSession" ADD CONSTRAINT "LiveTableSession_podId_fkey" FOREIGN KEY ("podId") REFERENCES "GameServerPod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatchStatDaily" ADD CONSTRAINT "GameMatchStatDaily_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionPlanMetric" ADD CONSTRAINT "SubscriptionPlanMetric_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerProfile" ADD CONSTRAINT "PlayerProfile_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerWallet" ADD CONSTRAINT "PlayerWallet_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "PlayerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerWallet" ADD CONSTRAINT "PlayerWallet_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletLedgerEntry" ADD CONSTRAINT "WalletLedgerEntry_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "PlayerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletLedgerEntry" ADD CONSTRAINT "WalletLedgerEntry_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletLedgerEntry" ADD CONSTRAINT "WalletLedgerEntry_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BanRecord" ADD CONSTRAINT "BanRecord_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BanRecord" ADD CONSTRAINT "BanRecord_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "PlayerProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BanRecord" ADD CONSTRAINT "BanRecord_issuedByUserId_fkey" FOREIGN KEY ("issuedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BanRecord" ADD CONSTRAINT "BanRecord_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatModerationReport" ADD CONSTRAINT "ChatModerationReport_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatModerationReport" ADD CONSTRAINT "ChatModerationReport_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "PlayerProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatModerationReport" ADD CONSTRAINT "ChatModerationReport_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreAabReleaseGate" ADD CONSTRAINT "PreAabReleaseGate_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreAabReleaseGate" ADD CONSTRAINT "PreAabReleaseGate_checkedByUserId_fkey" FOREIGN KEY ("checkedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CheckConstraints (Non-negative virtual currency balances enforced at DB layer)
ALTER TABLE "PlayerWallet"
  ADD CONSTRAINT "PlayerWallet_non_negative_balances_chk"
  CHECK ("coinsBalance" >= 0 AND "gemsBalance" >= 0 AND "goldenKeysBalance" >= 0);
