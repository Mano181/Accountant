-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "invoiceAccent" TEXT NOT NULL DEFAULT '#c8102e',
ADD COLUMN     "invoicePaper" TEXT NOT NULL DEFAULT 'A4',
ADD COLUMN     "invoiceTheme" TEXT NOT NULL DEFAULT 'CLASSIC',
ADD COLUMN     "printShowBank" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "printShowDiscount" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "printShowHsn" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "printShowSignature" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "printShowUnit" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "BusinessAsset" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BusinessAsset_businessId_kind_key" ON "BusinessAsset"("businessId", "kind");

-- AddForeignKey
ALTER TABLE "BusinessAsset" ADD CONSTRAINT "BusinessAsset_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
