-- A second, bigger unit on items, and how many loose units each document line's unit held.
ALTER TABLE "Item" ADD COLUMN "packUnit" TEXT, ADD COLUMN "packSize" DECIMAL(12,3), ADD COLUMN "packPrice" DECIMAL(14,2);
ALTER TABLE "InvoiceLine" ADD COLUMN "unitFactor" DECIMAL(12,3) NOT NULL DEFAULT 1;
ALTER TABLE "PurchaseLine" ADD COLUMN "unitFactor" DECIMAL(12,3) NOT NULL DEFAULT 1;
ALTER TABLE "CreditNoteLine" ADD COLUMN "unitFactor" DECIMAL(12,3) NOT NULL DEFAULT 1;
ALTER TABLE "DebitNoteLine" ADD COLUMN "unitFactor" DECIMAL(12,3) NOT NULL DEFAULT 1;
ALTER TABLE "SaleOrderLine" ADD COLUMN "unitFactor" DECIMAL(12,3) NOT NULL DEFAULT 1;
ALTER TABLE "PurchaseOrderLine" ADD COLUMN "unitFactor" DECIMAL(12,3) NOT NULL DEFAULT 1;
