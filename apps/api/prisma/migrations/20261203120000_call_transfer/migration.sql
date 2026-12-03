-- Transfers: who the call rings while the caller waits on hold, who transferred it, and when.
ALTER TABLE "calls" ADD COLUMN "transferRoute" TEXT,
ADD COLUMN "transferById" TEXT,
ADD COLUMN "transferStartedAt" TIMESTAMP(3),
ADD COLUMN "transferTakenAt" TIMESTAMP(3);
