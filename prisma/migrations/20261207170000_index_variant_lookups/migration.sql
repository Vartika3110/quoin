-- The two lookups every catalogue page makes, indexed.
--
-- "Has this product an active variant" (the sellable test) and "active
-- variants under this price" (the filter) both planned as sequential
-- scans of product_variants. The table is small, so each scan is quick
-- and the cost hid in plain sight: 5.3 million scans and 15.9 billion
-- rows read between August and December, on a shop with no customers.
--
-- CONCURRENTLY is deliberately not used: these run inside Prisma's
-- migration transaction, the table is 1 MB, and the lock is measured in
-- milliseconds.
CREATE INDEX "product_variants_productId_isActive_idx"
  ON "product_variants"("productId", "isActive");

CREATE INDEX "product_variants_isActive_pricePaise_idx"
  ON "product_variants"("isActive", "pricePaise");
