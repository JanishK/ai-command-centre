-- CreateEnum
CREATE TYPE "StoreProductStatus" AS ENUM ('IDEA', 'TESTING', 'LIVE', 'DROPPED');

-- CreateTable
CREATE TABLE "StoreProduct" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "supplier" TEXT,
    "supplierRef" TEXT,
    "supplierUrl" TEXT,
    "shipsFrom" TEXT NOT NULL DEFAULT 'CN',
    "costMinor" INTEGER NOT NULL,
    "shippingMinor" INTEGER NOT NULL DEFAULT 0,
    "priceMinor" INTEGER NOT NULL,
    "compareAtMinor" INTEGER,
    "evidence" TEXT,
    "status" "StoreProductStatus" NOT NULL DEFAULT 'IDEA',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreProduct_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoreProduct_businessId_sortOrder_idx" ON "StoreProduct"("businessId", "sortOrder");

-- AddForeignKey
ALTER TABLE "StoreProduct" ADD CONSTRAINT "StoreProduct_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

