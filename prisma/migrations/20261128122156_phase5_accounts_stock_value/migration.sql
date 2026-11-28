-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('CASH', 'BANK');

-- CreateEnum
CREATE TYPE "ChequeStatus" AS ENUM ('RECEIVED', 'DEPOSITED', 'CLEARED');

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "gstAmt" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "avgCost" DECIMAL(14,4),
ADD COLUMN     "stockValue" DECIMAL(16,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Loan" ADD COLUMN     "accountId" TEXT;

-- AlterTable
ALTER TABLE "LoanPayment" ADD COLUMN     "accountId" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "chequeNo" TEXT,
ADD COLUMN     "chequeStatus" "ChequeStatus";

-- AlterTable
ALTER TABLE "PurchasePayment" ADD COLUMN     "accountId" TEXT;

-- AlterTable
ALTER TABLE "StockLedger" ADD COLUMN     "valueDelta" DECIMAL(16,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "MoneyAccount" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MoneyAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MoneyAccount_businessId_name_key" ON "MoneyAccount"("businessId", "name");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchasePayment" ADD CONSTRAINT "PurchasePayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Loan" ADD CONSTRAINT "Loan_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanPayment" ADD CONSTRAINT "LoanPayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyAccount" ADD CONSTRAINT "MoneyAccount_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Backfill existing data ─────────────────────────────────────────────────────

-- Every business gets a Cash account
INSERT INTO "MoneyAccount" ("id", "businessId", "name", "type", "openingBalance", "createdAt")
SELECT gen_random_uuid()::text, b."id", 'Cash', 'CASH', 0, now() FROM "Business" b;

-- ...and a Bank account where any non-cash money has moved, or a loan exists
INSERT INTO "MoneyAccount" ("id", "businessId", "name", "type", "openingBalance", "createdAt")
SELECT gen_random_uuid()::text, x."businessId", 'Bank', 'BANK', 0, now()
FROM (
  SELECT "businessId" FROM "Payment" WHERE "mode" <> 'CASH'
  UNION SELECT "businessId" FROM "PurchasePayment" WHERE "mode" <> 'CASH'
  UNION SELECT "businessId" FROM "Expense" WHERE "mode" <> 'CASH'
  UNION SELECT l."businessId" FROM "LoanPayment" lp JOIN "Loan" l ON l."id" = lp."loanId" WHERE lp."mode" <> 'CASH'
  UNION SELECT "businessId" FROM "Loan"
) x
GROUP BY x."businessId";

-- Existing money rows go to Cash (cash mode) or Bank (everything else)
UPDATE "Payment" p SET "accountId" = (
  SELECT a."id" FROM "MoneyAccount" a
  WHERE a."businessId" = p."businessId"
    AND a."type" = CASE WHEN p."mode" = 'CASH' THEN 'CASH'::"AccountType" ELSE 'BANK'::"AccountType" END
  ORDER BY a."createdAt" LIMIT 1);

UPDATE "PurchasePayment" p SET "accountId" = (
  SELECT a."id" FROM "MoneyAccount" a
  WHERE a."businessId" = p."businessId"
    AND a."type" = CASE WHEN p."mode" = 'CASH' THEN 'CASH'::"AccountType" ELSE 'BANK'::"AccountType" END
  ORDER BY a."createdAt" LIMIT 1);

UPDATE "Expense" e SET "accountId" = (
  SELECT a."id" FROM "MoneyAccount" a
  WHERE a."businessId" = e."businessId"
    AND a."type" = CASE WHEN e."mode" = 'CASH' THEN 'CASH'::"AccountType" ELSE 'BANK'::"AccountType" END
  ORDER BY a."createdAt" LIMIT 1);

UPDATE "LoanPayment" lp SET "accountId" = (
  SELECT a."id" FROM "MoneyAccount" a JOIN "Loan" l ON l."businessId" = a."businessId"
  WHERE l."id" = lp."loanId"
    AND a."type" = CASE WHEN lp."mode" = 'CASH' THEN 'CASH'::"AccountType" ELSE 'BANK'::"AccountType" END
  ORDER BY a."createdAt" LIMIT 1);

-- Loan money is assumed to have been received into the bank
UPDATE "Loan" l SET "accountId" = (
  SELECT a."id" FROM "MoneyAccount" a
  WHERE a."businessId" = l."businessId" AND a."type" = 'BANK'
  ORDER BY a."createdAt" LIMIT 1);

-- Cheques already recorded are treated as cleared
UPDATE "Payment" SET "chequeStatus" = 'CLEARED' WHERE "mode" = 'CHEQUE';

-- Stock valuation: value every existing movement at the item's current cost, so the
-- item's value cache equals its ledger total
UPDATE "Item" SET "avgCost" = "purchasePrice";
UPDATE "StockLedger" sl SET "valueDelta" = sl."qtyDelta" * COALESCE(
  (SELECT i."purchasePrice" FROM "Item" i WHERE i."id" = sl."itemId"), 0);
UPDATE "Item" i SET "stockValue" = COALESCE(
  (SELECT SUM(sl."valueDelta") FROM "StockLedger" sl WHERE sl."itemId" = i."id"), 0);
