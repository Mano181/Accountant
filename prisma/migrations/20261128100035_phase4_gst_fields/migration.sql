-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "bankAccountNo" TEXT,
ADD COLUMN     "bankIfsc" TEXT,
ADD COLUMN     "bankName" TEXT,
ADD COLUMN     "termsAndConditions" TEXT,
ADD COLUMN     "upiId" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "ewayBillNo" TEXT;

-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN     "reverseCharge" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DocumentCounter" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "next" INTEGER NOT NULL,

    CONSTRAINT "DocumentCounter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentCounter_businessId_series_fy_key" ON "DocumentCounter"("businessId", "series", "fy");

-- AddForeignKey
ALTER TABLE "DocumentCounter" ADD CONSTRAINT "DocumentCounter_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
