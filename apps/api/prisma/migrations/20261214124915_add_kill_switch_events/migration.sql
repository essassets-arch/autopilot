-- CreateEnum
CREATE TYPE "KillSwitchScope" AS ENUM ('GLOBAL', 'GAME', 'FORMAT', 'PLACEMENT', 'COUNTRY');

-- CreateEnum
CREATE TYPE "KillSwitchAction" AS ENUM ('ACTIVATE', 'DEACTIVATE');

-- AlterTable
ALTER TABLE "GameAdPolicy" ADD COLUMN     "killedFormats" "AdFormat"[] DEFAULT ARRAY[]::"AdFormat"[];

-- AlterTable
ALTER TABLE "GlobalAdPolicy" ADD COLUMN     "killedFormats" "AdFormat"[] DEFAULT ARRAY[]::"AdFormat"[];

-- CreateTable
CREATE TABLE "KillSwitchEvent" (
    "id" UUID NOT NULL,
    "scope" "KillSwitchScope" NOT NULL,
    "action" "KillSwitchAction" NOT NULL,
    "targetGameId" UUID,
    "targetFormat" "AdFormat",
    "targetPlacementId" UUID,
    "targetCountryCode" VARCHAR(8),
    "actorUserId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "previousState" JSONB NOT NULL,
    "newState" JSONB NOT NULL,
    "affectedGameIds" TEXT[],
    "affectedGamesCount" INTEGER NOT NULL,
    "publicationStatus" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KillSwitchEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KillSwitchEvent_createdAt_idx" ON "KillSwitchEvent"("createdAt");

-- CreateIndex
CREATE INDEX "KillSwitchEvent_scope_createdAt_idx" ON "KillSwitchEvent"("scope", "createdAt");

-- CreateIndex
CREATE INDEX "KillSwitchEvent_targetGameId_createdAt_idx" ON "KillSwitchEvent"("targetGameId", "createdAt");

-- AddForeignKey
ALTER TABLE "KillSwitchEvent" ADD CONSTRAINT "KillSwitchEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KillSwitchEvent" ADD CONSTRAINT "KillSwitchEvent_targetGameId_fkey" FOREIGN KEY ("targetGameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KillSwitchEvent" ADD CONSTRAINT "KillSwitchEvent_targetPlacementId_fkey" FOREIGN KEY ("targetPlacementId") REFERENCES "AdPlacement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
