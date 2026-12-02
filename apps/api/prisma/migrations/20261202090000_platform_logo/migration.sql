-- A platform's logo, found on its website: shown instead of the colour dot.
ALTER TABLE "platforms" ADD COLUMN "logoUrl" TEXT;
ALTER TABLE "platforms" ADD COLUMN "logoCheckedAt" TIMESTAMP(3);
