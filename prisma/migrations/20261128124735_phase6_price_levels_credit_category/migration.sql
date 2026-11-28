-- CreateEnum
CREATE TYPE "PriceLevel" AS ENUM ('RETAIL', 'WHOLESALE');

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "category" TEXT,
ADD COLUMN     "wholesalePrice" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "Party" ADD COLUMN     "creditLimit" DECIMAL(14,2),
ADD COLUMN     "priceLevel" "PriceLevel" NOT NULL DEFAULT 'RETAIL';
