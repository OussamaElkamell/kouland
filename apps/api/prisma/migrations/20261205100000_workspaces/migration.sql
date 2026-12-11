-- Workspaces: each one is a separate business. The existing data becomes the first workspace,
-- "Kouland Technology", and each account's role, permissions and platforms become its membership there.

-- CreateTable
CREATE TABLE "workspaces" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "timeZone" TEXT NOT NULL DEFAULT 'America/Chicago',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "legalName" TEXT,
    "onboarding" JSONB,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_members" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "allPlatforms" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_permissions" (
    "memberId" TEXT NOT NULL,
    "area" "PermissionArea" NOT NULL,
    "level" "AccessLevel" NOT NULL,

    CONSTRAINT "member_permissions_pkey" PRIMARY KEY ("memberId","area")
);

-- CreateTable
CREATE TABLE "member_platforms" (
    "memberId" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,

    CONSTRAINT "member_platforms_pkey" PRIMARY KEY ("memberId","platformId")
);

-- The first workspace
INSERT INTO "workspaces" ("id", "name", "slug", "isPrimary", "legalName", "updatedAt")
VALUES ('ws_kouland', 'Kouland Technology', 'kouland', true, 'Kouland Technology, Inc', CURRENT_TIMESTAMP);

-- Memberships from the accounts' roles, permissions and platforms
INSERT INTO "workspace_members" ("id", "workspaceId", "userId", "role", "isActive", "allPlatforms")
SELECT 'wm_' || "id", 'ws_kouland', "id", "role", true, ("role" = 'ADMIN' OR "allPlatforms") FROM "users";

INSERT INTO "member_permissions" ("memberId", "area", "level")
SELECT 'wm_' || "userId", "area", "level" FROM "user_permissions";

INSERT INTO "member_platforms" ("memberId", "platformId")
SELECT 'wm_' || "userId", "platformId" FROM "user_platforms";

-- Administrators of the existing CRM become account owners
ALTER TABLE "users" ADD COLUMN "isOwner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "lastWorkspaceId" TEXT;

UPDATE "users" SET "isOwner" = ("role" = 'ADMIN'), "lastWorkspaceId" = 'ws_kouland';

ALTER TABLE "users" DROP COLUMN "allPlatforms",
DROP COLUMN "role";

-- DropForeignKey
ALTER TABLE "user_permissions" DROP CONSTRAINT "user_permissions_userId_fkey";

-- DropForeignKey
ALTER TABLE "user_platforms" DROP CONSTRAINT "user_platforms_userId_fkey";

-- DropForeignKey
ALTER TABLE "user_platforms" DROP CONSTRAINT "user_platforms_platformId_fkey";

-- DropTable
DROP TABLE "user_permissions";

-- DropTable
DROP TABLE "user_platforms";

-- DropIndex
DROP INDEX "platforms_name_key";

-- DropIndex
DROP INDEX "departments_name_key";

-- DropIndex
DROP INDEX "employees_userId_key";

-- DropIndex
DROP INDEX "leave_types_name_key";

-- AlterTable
ALTER TABLE "contact_messages" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "platforms" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "opportunities" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "proposals" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "activities" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "departments" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "platform_events" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "email_inboxes" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "sms_messages" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "settings" DROP CONSTRAINT "settings_pkey",
ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland',
ADD CONSTRAINT "settings_pkey" PRIMARY KEY ("workspaceId", "key");

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "pay_runs" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "workspaceId" TEXT NOT NULL DEFAULT 'ws_kouland';

-- CreateIndex
CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces"("slug");

-- CreateIndex
CREATE INDEX "workspace_members_userId_idx" ON "workspace_members"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_members_workspaceId_userId_key" ON "workspace_members"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "member_platforms_platformId_idx" ON "member_platforms"("platformId");

-- CreateIndex
CREATE INDEX "contact_messages_workspaceId_idx" ON "contact_messages"("workspaceId");

-- CreateIndex
CREATE INDEX "job_applications_workspaceId_idx" ON "job_applications"("workspaceId");

-- CreateIndex
CREATE INDEX "platforms_workspaceId_idx" ON "platforms"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "platforms_workspaceId_name_key" ON "platforms"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "customers_workspaceId_idx" ON "customers"("workspaceId");

-- CreateIndex
CREATE INDEX "contacts_workspaceId_idx" ON "contacts"("workspaceId");

-- CreateIndex
CREATE INDEX "opportunities_workspaceId_idx" ON "opportunities"("workspaceId");

-- CreateIndex
CREATE INDEX "proposals_workspaceId_idx" ON "proposals"("workspaceId");

-- CreateIndex
CREATE INDEX "activities_workspaceId_idx" ON "activities"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "departments_workspaceId_name_key" ON "departments"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "tickets_workspaceId_idx" ON "tickets"("workspaceId");

-- CreateIndex
CREATE INDEX "tasks_workspaceId_idx" ON "tasks"("workspaceId");

-- CreateIndex
CREATE INDEX "appointments_workspaceId_idx" ON "appointments"("workspaceId");

-- CreateIndex
CREATE INDEX "notifications_workspaceId_idx" ON "notifications"("workspaceId");

-- CreateIndex
CREATE INDEX "platform_events_workspaceId_idx" ON "platform_events"("workspaceId");

-- CreateIndex
CREATE INDEX "email_inboxes_workspaceId_idx" ON "email_inboxes"("workspaceId");

-- CreateIndex
CREATE INDEX "calls_workspaceId_idx" ON "calls"("workspaceId");

-- CreateIndex
CREATE INDEX "sms_messages_workspaceId_idx" ON "sms_messages"("workspaceId");

-- CreateIndex
CREATE INDEX "employees_workspaceId_idx" ON "employees"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "employees_workspaceId_userId_key" ON "employees"("workspaceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_workspaceId_name_key" ON "leave_types"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "leave_requests_workspaceId_idx" ON "leave_requests"("workspaceId");

-- CreateIndex
CREATE INDEX "pay_runs_workspaceId_idx" ON "pay_runs"("workspaceId");

-- CreateIndex
CREATE INDEX "payslips_workspaceId_idx" ON "payslips"("workspaceId");

-- CreateIndex
CREATE INDEX "payments_workspaceId_idx" ON "payments"("workspaceId");

-- AddForeignKey
ALTER TABLE "contact_messages" ADD CONSTRAINT "contact_messages_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_permissions" ADD CONSTRAINT "member_permissions_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "workspace_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_platforms" ADD CONSTRAINT "member_platforms_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "workspace_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_platforms" ADD CONSTRAINT "member_platforms_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platforms" ADD CONSTRAINT "platforms_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_events" ADD CONSTRAINT "platform_events_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_inboxes" ADD CONSTRAINT "email_inboxes_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settings" ADD CONSTRAINT "settings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An invitation opens the workspace it was sent from
ALTER TABLE "user_tokens" ADD COLUMN "workspaceId" TEXT;

-- Existing rows belong to the first workspace; new rows must name theirs
ALTER TABLE "contact_messages" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "job_applications" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "platforms" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "customers" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "contacts" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "opportunities" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "proposals" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "activities" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "departments" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "tickets" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "tasks" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "appointments" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "notifications" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "platform_events" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "email_inboxes" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "calls" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "sms_messages" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "settings" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "employees" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "leave_types" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "leave_requests" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "pay_runs" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "payslips" ALTER COLUMN "workspaceId" DROP DEFAULT;
ALTER TABLE "payments" ALTER COLUMN "workspaceId" DROP DEFAULT;
