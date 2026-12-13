-- Stage 3: break policies, overtime rules and timesheets.

-- Overtime exemption: salaried employees start exempt, hourly ones are paid overtime.
ALTER TABLE "employees" ADD COLUMN "overtimeExempt" BOOLEAN NOT NULL DEFAULT false;
UPDATE "employees" SET "overtimeExempt" = true WHERE "payType" = 'SALARY';

CREATE TYPE "BreakKind" AS ENUM ('MEAL', 'REST');
CREATE TYPE "TimesheetStatus" AS ENUM ('OPEN', 'SUBMITTED', 'APPROVED');

CREATE TABLE "break_policies" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "BreakKind" NOT NULL,
    "paid" BOOLEAN NOT NULL,
    "minutes" INTEGER NOT NULL,
    "maxPerDay" INTEGER,
    "minShiftMinutes" INTEGER NOT NULL DEFAULT 0,
    "dueAfterMinutes" INTEGER,
    "employmentTypes" "EmploymentType"[],
    "country" TEXT,
    "region" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "break_policies_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "break_policies_workspaceId_idx" ON "break_policies"("workspaceId");
ALTER TABLE "break_policies" ADD CONSTRAINT "break_policies_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "overtime_rules" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "region" TEXT,
    "dailyMinutes" INTEGER,
    "doubleDailyMinutes" INTEGER,
    "weeklyMinutes" INTEGER,
    "seventhDay" BOOLEAN NOT NULL DEFAULT false,
    "overtimeRate" DECIMAL(4,2) NOT NULL DEFAULT 1.5,
    "doubleRate" DECIMAL(4,2) NOT NULL DEFAULT 2,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "overtime_rules_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "overtime_rules_workspaceId_country_region_key" ON "overtime_rules"("workspaceId", "country", "region");
CREATE INDEX "overtime_rules_workspaceId_idx" ON "overtime_rules"("workspaceId");
ALTER TABLE "overtime_rules" ADD CONSTRAINT "overtime_rules_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "timesheets" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "status" "TimesheetStatus" NOT NULL DEFAULT 'OPEN',
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedByName" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "reopenedByName" TEXT,
    "reopenReason" TEXT,
    "days" JSONB,
    "totals" JSONB,
    "ruleName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "timesheets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "timesheets_employeeId_periodStart_key" ON "timesheets"("employeeId", "periodStart");
CREATE INDEX "timesheets_workspaceId_periodStart_idx" ON "timesheets"("workspaceId", "periodStart");
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
