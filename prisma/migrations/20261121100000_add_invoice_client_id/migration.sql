-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN "clientId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_businessId_clientId_key" ON "Invoice"("businessId", "clientId");
