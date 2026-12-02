-- Voicemails left when nobody answered (phone menu).
ALTER TABLE "calls" ADD COLUMN "voicemailSid" TEXT, ADD COLUMN "voicemailUrl" TEXT, ADD COLUMN "voicemailSec" INTEGER;
-- Notification once a voicemail is saved.
ALTER TYPE "NotificationType" ADD VALUE 'VOICEMAIL';
