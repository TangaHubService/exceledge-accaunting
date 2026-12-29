-- CreateEnum
CREATE TYPE "StockOwner" AS ENUM ('ERP', 'ACCOUNTING');

-- AlterEnum
ALTER TYPE "ItemReceiptStatus" ADD VALUE 'VOID';

-- AlterEnum
ALTER TYPE "ItemType" ADD VALUE 'BUNDLE';

-- AlterTable
ALTER TABLE "ap_bill_lines" ADD COLUMN     "itemId" TEXT;

-- AlterTable
ALTER TABLE "inventory_accounting_settings" ADD COLUMN     "stockOwner" "StockOwner" NOT NULL DEFAULT 'ERP';

-- AlterTable
ALTER TABLE "inventory_movements" ADD COLUMN     "costCentre" TEXT,
ADD COLUMN     "project" TEXT,
ADD COLUMN     "sourceDocumentId" TEXT,
ADD COLUMN     "sourceDocumentType" TEXT,
ADD COLUMN     "sourceLine" INTEGER,
ADD COLUMN     "undoesId" TEXT;

-- AlterTable
ALTER TABLE "item_receipts" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "item_bundle_components" (
    "id" TEXT NOT NULL,
    "bundleId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "item_bundle_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_layer_draws" (
    "id" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "layerId" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "inventory_layer_draws_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "item_bundle_components_itemId_idx" ON "item_bundle_components"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "item_bundle_components_bundleId_itemId_key" ON "item_bundle_components"("bundleId", "itemId");

-- CreateIndex
CREATE INDEX "inventory_layer_draws_movementId_idx" ON "inventory_layer_draws"("movementId");

-- CreateIndex
CREATE INDEX "inventory_layer_draws_layerId_idx" ON "inventory_layer_draws"("layerId");

-- CreateIndex
CREATE INDEX "inventory_movements_companyId_sourceDocumentType_sourceDocu_idx" ON "inventory_movements"("companyId", "sourceDocumentType", "sourceDocumentId");

-- CreateIndex
CREATE INDEX "inventory_movements_undoesId_idx" ON "inventory_movements"("undoesId");

-- AddForeignKey
ALTER TABLE "item_bundle_components" ADD CONSTRAINT "item_bundle_components_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_bundle_components" ADD CONSTRAINT "item_bundle_components_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_undoesId_fkey" FOREIGN KEY ("undoesId") REFERENCES "inventory_movements"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "inventory_layer_draws" ADD CONSTRAINT "inventory_layer_draws_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "inventory_movements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_layer_draws" ADD CONSTRAINT "inventory_layer_draws_layerId_fkey" FOREIGN KEY ("layerId") REFERENCES "inventory_cost_layers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

