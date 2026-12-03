-- The conversation, when call recording is on (Twilio recording).
ALTER TABLE "calls" ADD COLUMN "recordingSid" TEXT,
ADD COLUMN "recordingUrl" TEXT,
ADD COLUMN "recordingSec" INTEGER;
