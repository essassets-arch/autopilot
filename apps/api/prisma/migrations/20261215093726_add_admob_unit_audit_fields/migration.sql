-- AlterTable
ALTER TABLE "AdMobAdUnit" ADD COLUMN     "createdByUserId" UUID,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "googleCreationStatus" VARCHAR(32) NOT NULL DEFAULT 'SYNCED';

-- AddForeignKey
ALTER TABLE "AdMobAdUnit" ADD CONSTRAINT "AdMobAdUnit_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
