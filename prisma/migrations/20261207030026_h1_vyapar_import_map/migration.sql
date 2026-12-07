-- CreateTable
CREATE TABLE "VyaparImportMap" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "vyaparId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VyaparImportMap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VyaparImportMap_businessId_kind_vyaparId_key" ON "VyaparImportMap"("businessId", "kind", "vyaparId");

-- AddForeignKey
ALTER TABLE "VyaparImportMap" ADD CONSTRAINT "VyaparImportMap_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
