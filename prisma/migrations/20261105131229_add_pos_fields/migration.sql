/*
  Warnings:

  - You are about to drop the column `invoiceId` on the `Payment` table. All the data in the column will be lost.
  - You are about to drop the column `purchaseId` on the `PurchasePayment` table. All the data in the column will be lost.

*/
-- AlterEnum
ALTER TYPE "CreditNoteStatus" ADD VALUE 'PARTIAL';

-- AlterEnum
ALTER TYPE "DebitNoteStatus" ADD VALUE 'PARTIAL';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockReason" ADD VALUE 'SALES_RETURN';
ALTER TYPE "StockReason" ADD VALUE 'PURCHASE_RETURN';

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_partyId_fkey";

-- DropForeignKey
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_invoiceId_fkey";

-- DropForeignKey
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_partyId_fkey";

-- DropForeignKey
ALTER TABLE "PurchasePayment" DROP CONSTRAINT "PurchasePayment_purchaseId_fkey";

-- AlterTable
ALTER TABLE "DebitNote" ADD COLUMN     "amountApplied" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Invoice" ALTER COLUMN "partyId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "barcode" TEXT;

-- AlterTable
ALTER TABLE "Payment" DROP COLUMN "invoiceId",
ADD COLUMN     "notes" TEXT,
ALTER COLUMN "partyId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PurchasePayment" DROP COLUMN "purchaseId",
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "PaymentAllocation" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchasePaymentAllocation" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PurchasePaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditNoteAllocation" (
    "id" TEXT NOT NULL,
    "creditNoteId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "CreditNoteAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DebitNoteAllocation" (
    "id" TEXT NOT NULL,
    "debitNoteId" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "DebitNoteAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentAllocation_invoiceId_idx" ON "PaymentAllocation"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAllocation_paymentId_invoiceId_key" ON "PaymentAllocation"("paymentId", "invoiceId");

-- CreateIndex
CREATE INDEX "PurchasePaymentAllocation_purchaseId_idx" ON "PurchasePaymentAllocation"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchasePaymentAllocation_paymentId_purchaseId_key" ON "PurchasePaymentAllocation"("paymentId", "purchaseId");

-- CreateIndex
CREATE INDEX "CreditNoteAllocation_invoiceId_idx" ON "CreditNoteAllocation"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditNoteAllocation_creditNoteId_invoiceId_key" ON "CreditNoteAllocation"("creditNoteId", "invoiceId");

-- CreateIndex
CREATE INDEX "DebitNoteAllocation_purchaseId_idx" ON "DebitNoteAllocation"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "DebitNoteAllocation_debitNoteId_purchaseId_key" ON "DebitNoteAllocation"("debitNoteId", "purchaseId");

-- CreateIndex
CREATE INDEX "CreditNote_businessId_status_idx" ON "CreditNote"("businessId", "status");

-- CreateIndex
CREATE INDEX "DebitNote_businessId_status_idx" ON "DebitNote"("businessId", "status");

-- CreateIndex
CREATE INDEX "Invoice_businessId_status_idx" ON "Invoice"("businessId", "status");

-- CreateIndex
CREATE INDEX "Item_businessId_barcode_idx" ON "Item"("businessId", "barcode");

-- CreateIndex
CREATE INDEX "Payment_businessId_partyId_idx" ON "Payment"("businessId", "partyId");

-- CreateIndex
CREATE INDEX "Purchase_businessId_status_idx" ON "Purchase"("businessId", "status");

-- CreateIndex
CREATE INDEX "PurchasePayment_businessId_partyId_idx" ON "PurchasePayment"("businessId", "partyId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchasePaymentAllocation" ADD CONSTRAINT "PurchasePaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "PurchasePayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchasePaymentAllocation" ADD CONSTRAINT "PurchasePaymentAllocation_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNoteAllocation" ADD CONSTRAINT "CreditNoteAllocation_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "CreditNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNoteAllocation" ADD CONSTRAINT "CreditNoteAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebitNoteAllocation" ADD CONSTRAINT "DebitNoteAllocation_debitNoteId_fkey" FOREIGN KEY ("debitNoteId") REFERENCES "DebitNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebitNoteAllocation" ADD CONSTRAINT "DebitNoteAllocation_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
