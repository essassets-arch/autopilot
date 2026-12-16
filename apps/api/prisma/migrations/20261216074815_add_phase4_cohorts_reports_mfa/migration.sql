-- CreateEnum
CREATE TYPE "DualOperatorMode" AS ENUM ('AUTO_WHEN_MULTI_ADMIN', 'ALWAYS_ENFORCE', 'DISABLED');

-- CreateEnum
CREATE TYPE "ReportScheduleCadence" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "ScheduledReportRunStatus" AS ENUM ('SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mfaBackupCodesHashJson" JSONB,
ADD COLUMN     "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mfaEnrolledAt" TIMESTAMP(3),
ADD COLUMN     "mfaKeyVersion" VARCHAR(16),
ADD COLUMN     "mfaSecretEncrypted" TEXT;

-- CreateTable
CREATE TABLE "GovernancePolicy" (
    "id" UUID NOT NULL,
    "singletonKey" VARCHAR(32) NOT NULL DEFAULT 'GOVERNANCE',
    "dualOperatorMode" "DualOperatorMode" NOT NULL DEFAULT 'AUTO_WHEN_MULTI_ADMIN',
    "requireAdminMfa" BOOLEAN NOT NULL DEFAULT false,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GovernancePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledReport" (
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "scope" VARCHAR(32) NOT NULL,
    "format" VARCHAR(16) NOT NULL,
    "cadence" "ReportScheduleCadence" NOT NULL DEFAULT 'WEEKLY',
    "datePreset" VARCHAR(32) NOT NULL,
    "gameId" UUID,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "recipientNote" VARCHAR(255),
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "createdByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledReportRun" (
    "id" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "status" "ScheduledReportRunStatus" NOT NULL DEFAULT 'SUCCEEDED',
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "fileName" VARCHAR(200),
    "contentType" VARCHAR(120),
    "payloadText" TEXT,
    "errorMessage" TEXT,
    "triggeredByEmail" VARCHAR(254),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ScheduledReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GovernancePolicy_singletonKey_key" ON "GovernancePolicy"("singletonKey");

-- CreateIndex
CREATE INDEX "ScheduledReport_isEnabled_nextRunAt_idx" ON "ScheduledReport"("isEnabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "ScheduledReport_gameId_idx" ON "ScheduledReport"("gameId");

-- CreateIndex
CREATE INDEX "ScheduledReportRun_reportId_startedAt_idx" ON "ScheduledReportRun"("reportId", "startedAt");

-- AddForeignKey
ALTER TABLE "GovernancePolicy" ADD CONSTRAINT "GovernancePolicy_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledReport" ADD CONSTRAINT "ScheduledReport_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledReport" ADD CONSTRAINT "ScheduledReport_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledReportRun" ADD CONSTRAINT "ScheduledReportRun_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ScheduledReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
