-- Phone numbers per workspace, linked to platforms; calls and texts remember their platform.
CREATE TYPE "NumberPlatformMode" AS ENUM ('MENU', 'RECOGNIZE');

CREATE TABLE "phone_numbers" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "label" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "platformMode" "NumberPlatformMode" NOT NULL DEFAULT 'MENU',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_numbers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "phone_number_platforms" (
    "phoneNumberId" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "phone_number_platforms_pkey" PRIMARY KEY ("phoneNumberId","platformId")
);

CREATE UNIQUE INDEX "phone_numbers_number_key" ON "phone_numbers"("number");
CREATE INDEX "phone_numbers_workspaceId_idx" ON "phone_numbers"("workspaceId");
CREATE INDEX "phone_number_platforms_platformId_idx" ON "phone_number_platforms"("platformId");

ALTER TABLE "phone_numbers" ADD CONSTRAINT "phone_numbers_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "phone_number_platforms" ADD CONSTRAINT "phone_number_platforms_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "phone_numbers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "phone_number_platforms" ADD CONSTRAINT "phone_number_platforms_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "calls" ADD COLUMN "platformId" TEXT;
ALTER TABLE "calls" ADD CONSTRAINT "calls_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "platforms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "sms_messages" ADD COLUMN "platformId" TEXT;
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "platforms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
