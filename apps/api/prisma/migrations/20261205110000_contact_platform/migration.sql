-- Website contact messages remember the platform the visitor chose (null for "Other").
ALTER TABLE "contact_messages" ADD COLUMN "platformId" TEXT;

ALTER TABLE "contact_messages" ADD CONSTRAINT "contact_messages_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "platforms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
