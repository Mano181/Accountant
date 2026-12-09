-- CreateEnum
CREATE TYPE "StockValuation" AS ENUM ('WEIGHTED_AVERAGE', 'FIFO');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "stockValuation" "StockValuation" NOT NULL DEFAULT 'WEIGHTED_AVERAGE';

-- AlterTable
ALTER TABLE "StockLedger" ADD COLUMN     "seq" SERIAL NOT NULL;
