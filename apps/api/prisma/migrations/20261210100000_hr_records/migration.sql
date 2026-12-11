-- CreateEnum
CREATE TYPE "WorkArrangement" AS ENUM ('OFFICE', 'REMOTE', 'HYBRID');

-- CreateEnum
CREATE TYPE "PaymentMethodHr" AS ENUM ('DIRECT_DEPOSIT', 'CHECK', 'CASH', 'OTHER');

-- CreateEnum
CREATE TYPE "TaxFilingStatus" AS ENUM ('SINGLE', 'MARRIED_JOINTLY', 'HEAD_OF_HOUSEHOLD');

-- CreateEnum
CREATE TYPE "EmploymentEventKind" AS ENUM ('HIRED', 'JOB', 'PAY', 'STATUS');

-- AlterEnum
ALTER TYPE "EmployeeStatus" ADD VALUE 'SUSPENDED';

-- AlterEnum
ALTER TYPE "EmploymentType" ADD VALUE 'TEMPORARY';

-- AlterEnum
ALTER TYPE "PermissionArea" ADD VALUE 'PAYROLL';

-- AlterTable
ALTER TABLE "departments" ADD COLUMN     "headId" TEXT;

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "employeeNumber" TEXT,
ADD COLUMN     "employeeSeq" INTEGER,
ADD COLUMN     "middleName" TEXT,
ADD COLUMN     "preferredName" TEXT,
ADD COLUMN     "scheduleId" TEXT,
ADD COLUMN     "taxCountry" TEXT NOT NULL DEFAULT 'US',
ADD COLUMN     "taxRegion" TEXT,
ADD COLUMN     "workArrangement" "WorkArrangement" NOT NULL DEFAULT 'OFFICE';

-- Existing employees are numbered in the order they were added, per workspace: EMP-0001, EMP-0002…
UPDATE "employees" e SET "employeeSeq" = n.seq, "employeeNumber" = 'EMP-' || lpad(n.seq::text, 4, '0')
FROM (SELECT "id", row_number() OVER (PARTITION BY "workspaceId" ORDER BY "createdAt", "id") AS seq FROM "employees") n
WHERE e."id" = n."id";
ALTER TABLE "employees" ALTER COLUMN "employeeNumber" SET NOT NULL, ALTER COLUMN "employeeSeq" SET NOT NULL;

-- CreateTable
CREATE TABLE "employee_photos" (
    "employeeId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_photos_pkey" PRIMARY KEY ("employeeId")
);

-- CreateTable
CREATE TABLE "employee_pay_details" (
    "employeeId" TEXT NOT NULL,
    "paymentMethod" "PaymentMethodHr" NOT NULL DEFAULT 'DIRECT_DEPOSIT',
    "bankName" TEXT,
    "bankAccountType" TEXT,
    "bankEnc" TEXT,
    "bankLast4" TEXT,
    "filingStatus" "TaxFilingStatus" NOT NULL DEFAULT 'SINGLE',
    "multipleJobs" BOOLEAN NOT NULL DEFAULT false,
    "dependentsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "otherIncome" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "deductionsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "extraWithholding" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "exempt" BOOLEAN NOT NULL DEFAULT false,
    "regionAllowances" INTEGER NOT NULL DEFAULT 0,
    "regionExtra" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "employee_pay_details_pkey" PRIMARY KEY ("employeeId")
);

-- CreateTable
CREATE TABLE "work_schedules" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timeZone" TEXT,
    "days" JSONB NOT NULL,
    "graceMinutes" INTEGER NOT NULL DEFAULT 5,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_events" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "EmploymentEventKind" NOT NULL,
    "effectiveDate" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "reason" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_audit_logs" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT,
    "actorId" TEXT,
    "actorName" TEXT,
    "action" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hr_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "work_schedules_workspaceId_name_key" ON "work_schedules"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "employment_events_employeeId_createdAt_idx" ON "employment_events"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "employment_events_workspaceId_idx" ON "employment_events"("workspaceId");

-- CreateIndex
CREATE INDEX "hr_audit_logs_workspaceId_createdAt_idx" ON "hr_audit_logs"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "hr_audit_logs_employeeId_idx" ON "hr_audit_logs"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "employees_workspaceId_employeeSeq_key" ON "employees"("workspaceId", "employeeSeq");

-- CreateIndex
CREATE UNIQUE INDEX "employees_workspaceId_employeeNumber_key" ON "employees"("workspaceId", "employeeNumber");

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_headId_fkey" FOREIGN KEY ("headId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "work_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_photos" ADD CONSTRAINT "employee_photos_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_pay_details" ADD CONSTRAINT "employee_pay_details_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_events" ADD CONSTRAINT "employment_events_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_events" ADD CONSTRAINT "employment_events_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_audit_logs" ADD CONSTRAINT "hr_audit_logs_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- History starts with the current job and pay of every existing employee.
INSERT INTO "employment_events" ("id", "workspaceId", "employeeId", "kind", "effectiveDate", "changes", "reason", "createdAt")
SELECT 'hire_' || e."id", e."workspaceId", e."id", 'HIRED', e."startDate",
  jsonb_build_array(
    jsonb_build_object('field', 'jobTitle', 'from', NULL, 'to', e."jobTitle"),
    jsonb_build_object('field', 'department', 'from', NULL, 'to', d."name"),
    jsonb_build_object('field', 'employmentType', 'from', NULL, 'to', e."employmentType"::text),
    jsonb_build_object('field', 'status', 'from', NULL, 'to', e."status"::text)
  ),
  'Recorded when the history started', CURRENT_TIMESTAMP
FROM "employees" e LEFT JOIN "departments" d ON d."id" = e."departmentId";

INSERT INTO "employment_events" ("id", "workspaceId", "employeeId", "kind", "effectiveDate", "changes", "reason", "createdAt")
SELECT 'pay_' || e."id", e."workspaceId", e."id", 'PAY', e."startDate",
  jsonb_build_array(
    jsonb_build_object('field', 'payType', 'from', NULL, 'to', e."payType"::text),
    jsonb_build_object('field', 'payRate', 'from', NULL, 'to', e."payRate"::text),
    jsonb_build_object('field', 'payFrequency', 'from', NULL, 'to', e."payFrequency"::text)
  ),
  'Recorded when the history started', CURRENT_TIMESTAMP
FROM "employees" e;
