-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'EMAIL_RECEIVED';

-- DropForeignKey
ALTER TABLE "email_connections" DROP CONSTRAINT "email_connections_userId_fkey";

-- DropTable
DROP TABLE "email_connections";

-- CreateTable
CREATE TABLE "user_departments" (
    "userId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,

    CONSTRAINT "user_departments_pkey" PRIMARY KEY ("userId","departmentId")
);

-- CreateTable
CREATE TABLE "email_inboxes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "provider" "EmailProvider" NOT NULL,
    "signedInAs" TEXT NOT NULL,
    "accessTokenEnc" TEXT NOT NULL,
    "refreshTokenEnc" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "needsReconnect" BOOLEAN NOT NULL DEFAULT false,
    "syncedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_inboxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_inbox_users" (
    "inboxId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "email_inbox_users_pkey" PRIMARY KEY ("inboxId","userId")
);

-- CreateTable
CREATE TABLE "email_inbox_departments" (
    "inboxId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,

    CONSTRAINT "email_inbox_departments_pkey" PRIMARY KEY ("inboxId","departmentId")
);

-- CreateTable
CREATE TABLE "email_references" (
    "id" TEXT NOT NULL,
    "inboxId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "customerId" TEXT,
    "activityId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_departments_departmentId_idx" ON "user_departments"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "email_inboxes_address_key" ON "email_inboxes"("address");

-- CreateIndex
CREATE INDEX "email_inbox_users_userId_idx" ON "email_inbox_users"("userId");

-- CreateIndex
CREATE INDEX "email_inbox_departments_departmentId_idx" ON "email_inbox_departments"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "email_references_inboxId_messageId_key" ON "email_references"("inboxId", "messageId");

-- AddForeignKey
ALTER TABLE "user_departments" ADD CONSTRAINT "user_departments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_departments" ADD CONSTRAINT "user_departments_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_inbox_users" ADD CONSTRAINT "email_inbox_users_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "email_inboxes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_inbox_users" ADD CONSTRAINT "email_inbox_users_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_inbox_departments" ADD CONSTRAINT "email_inbox_departments_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "email_inboxes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_inbox_departments" ADD CONSTRAINT "email_inbox_departments_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_references" ADD CONSTRAINT "email_references_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "email_inboxes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

