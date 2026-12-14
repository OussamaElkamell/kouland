-- CreateEnum
CREATE TYPE "PayRunKind" AS ENUM ('REGULAR', 'CORRECTION');

-- AlterEnum
ALTER TYPE "PayRunStatus" ADD VALUE 'APPROVED';

-- AlterTable
ALTER TABLE "employee_pay_details" ADD COLUMN     "regionDeductionAllowances" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "regionFilingStatus" "TaxFilingStatus";

-- AlterTable
ALTER TABLE "pay_runs" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "approvedByName" TEXT,
ADD COLUMN     "correctsId" TEXT,
ADD COLUMN     "kind" "PayRunKind" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "preparedById" TEXT,
ADD COLUMN     "preparedByName" TEXT,
ADD COLUMN     "returnedReason" TEXT;

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "bases" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "employerTaxes" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxTablesOutdated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxYear" INTEGER,
ADD COLUMN     "taxes" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "pay_item_types" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "name" TEXT,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "pretax" TEXT NOT NULL DEFAULT 'NONE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pay_item_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_pay_items" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "amount" DECIMAL(12,2),
    "percent" DECIMAL(5,2),
    "startDate" TEXT,
    "endDate" TEXT,
    "totalLimit" DECIMAL(12,2),
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_pay_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rules" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "region" TEXT,
    "kind" TEXT NOT NULL,
    "year" INTEGER,
    "rate" DECIMAL(6,3),
    "wageCap" DECIMAL(12,2),
    "brackets" JSONB NOT NULL DEFAULT '[]',
    "standardDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "allowanceCredit" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pay_item_types_workspaceId_idx" ON "pay_item_types"("workspaceId");

-- CreateIndex
CREATE INDEX "employee_pay_items_employeeId_idx" ON "employee_pay_items"("employeeId");

-- CreateIndex
CREATE INDEX "employee_pay_items_workspaceId_idx" ON "employee_pay_items"("workspaceId");

-- CreateIndex
CREATE INDEX "tax_rules_workspaceId_idx" ON "tax_rules"("workspaceId");

-- CreateIndex
CREATE INDEX "pay_runs_correctsId_idx" ON "pay_runs"("correctsId");

-- AddForeignKey
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "pay_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_item_types" ADD CONSTRAINT "pay_item_types_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_pay_items" ADD CONSTRAINT "employee_pay_items_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_pay_items" ADD CONSTRAINT "employee_pay_items_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "pay_item_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_pay_items" ADD CONSTRAINT "employee_pay_items_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_rules" ADD CONSTRAINT "tax_rules_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

