-- CreateEnum
CREATE TYPE "VoucherKind" AS ENUM ('CAPITAL_IN', 'DRAWINGS', 'OTHER_INCOME', 'JOURNAL', 'DEPRECIATION');

-- CreateEnum
CREATE TYPE "DepreciationMethod" AS ENUM ('WDV', 'SLM');

-- AlterEnum
ALTER TYPE "ChequeStatus" ADD VALUE 'ISSUED';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "isInterState" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "writeOff" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PurchasePayment" ADD COLUMN     "chequeNo" TEXT,
ADD COLUMN     "chequeStatus" "ChequeStatus",
ADD COLUMN     "discount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Voucher" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "kind" "VoucherKind" NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(14,2),
    "accountId" TEXT,
    "category" TEXT,
    "period" TEXT,
    "narration" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Voucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoucherLine" (
    "id" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "ledgerKey" TEXT NOT NULL,
    "partyId" TEXT,
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "VoucherLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "cost" DECIMAL(14,2) NOT NULL,
    "ratePct" DECIMAL(5,2) NOT NULL,
    "method" "DepreciationMethod" NOT NULL DEFAULT 'WDV',
    "accountId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Voucher_businessId_date_idx" ON "Voucher"("businessId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_businessId_kind_period_key" ON "Voucher"("businessId", "kind", "period");

-- CreateIndex
CREATE INDEX "VoucherLine_voucherId_idx" ON "VoucherLine"("voucherId");

-- CreateIndex
CREATE INDEX "FixedAsset_businessId_idx" ON "FixedAsset"("businessId");

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoucherLine" ADD CONSTRAINT "VoucherLine_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
