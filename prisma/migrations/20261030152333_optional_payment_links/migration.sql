-- AlterTable
ALTER TABLE "Payment" ALTER COLUMN "invoiceId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PurchasePayment" ALTER COLUMN "purchaseId" DROP NOT NULL;
