-- Payments: customers paying (a Square payment link, or recorded by hand) and payments to employees outside payroll.
-- Its own access area, given to nobody yet (administrators have every area).
-- CreateEnum
CREATE TYPE "PaymentParty" AS ENUM ('CUSTOMER', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('MANUAL', 'SQUARE');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CHECK', 'BANK_TRANSFER', 'CARD', 'SQUARE', 'OTHER');

-- AlterEnum
ALTER TYPE "PermissionArea" ADD VALUE 'PAYMENTS';

-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'PAYMENT';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'PAYMENT_RECEIVED';

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "party" "PaymentParty" NOT NULL,
    "customerId" TEXT,
    "employeeId" TEXT,
    "partyName" TEXT NOT NULL,
    "provider" "PaymentProvider" NOT NULL DEFAULT 'MANUAL',
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "method" "PaymentMethod",
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "paidOn" TEXT,
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "squareLinkId" TEXT,
    "squareOrderId" TEXT,
    "squareUrl" TEXT,
    "squarePaymentId" TEXT,
    "receiptUrl" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_number_key" ON "payments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "payments_squareLinkId_key" ON "payments"("squareLinkId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_squareOrderId_key" ON "payments"("squareOrderId");

-- CreateIndex
CREATE INDEX "payments_party_createdAt_idx" ON "payments"("party", "createdAt");

-- CreateIndex
CREATE INDEX "payments_customerId_idx" ON "payments"("customerId");

-- CreateIndex
CREATE INDEX "payments_employeeId_idx" ON "payments"("employeeId");

-- CreateIndex
CREATE INDEX "payments_status_idx" ON "payments"("status");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Payment numbers start at P-1001.
ALTER SEQUENCE "payments_number_seq" RESTART WITH 1001;
