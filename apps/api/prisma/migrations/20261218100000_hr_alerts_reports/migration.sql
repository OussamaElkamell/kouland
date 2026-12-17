-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'CLOCK_EVENT';
ALTER TYPE "NotificationType" ADD VALUE 'LATE_ARRIVAL';
ALTER TYPE "NotificationType" ADD VALUE 'MISSED_CLOCK_OUT';
ALTER TYPE "NotificationType" ADD VALUE 'LOCATION_FLAG';
ALTER TYPE "NotificationType" ADD VALUE 'BREAK_OVERDUE';
ALTER TYPE "NotificationType" ADD VALUE 'CORRECTION_REQUEST';
ALTER TYPE "NotificationType" ADD VALUE 'CORRECTION_DECIDED';
ALTER TYPE "NotificationType" ADD VALUE 'TIMESHEET_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE 'TIMESHEET_DECIDED';
ALTER TYPE "NotificationType" ADD VALUE 'PAYROLL_STATUS';

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "privacyAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "privacyVersion" INTEGER,
ADD COLUMN     "smsAlertsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "hr_alerts_sent" (
    "workspaceId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hr_alerts_sent_pkey" PRIMARY KEY ("workspaceId","key")
);

-- AddForeignKey
ALTER TABLE "hr_alerts_sent" ADD CONSTRAINT "hr_alerts_sent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

