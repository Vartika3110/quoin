/**
 * Fold sibling SKUs into one product with real variants.
 *
 * The catalogue was imported as a flat list of SKUs, so a product sold in
 * two pack sizes or two tints arrived as two products: `MYK Laticrete 307
 * Ceramic Tile Adhesive, Grey, 20 Kg Bag` and `… White, 20 Kg Bag` sit
 * beside each other in the grid as if they were unrelated goods. The
 * schema always expected better — `ProductVariant` carries its own label,
 * SKU, MRP, price, cost and min/step quantity, and the comment on
 * `costPaise` says in as many words that "a 20kg bag and a 50kg bag are
 * one product with two costs".
 *
 * This moves the variant rows rather than recreating them. That is the
 * whole safety argument: `PriceTier`, `InventoryItem` and `StockAlert`
 * hang off `variantId`, so a moved variant takes its stock, its volume
 * breaks and its back-in-stock subscribers with it, and no id that
 * anything else recorded ever changes. Orders are untouched by
 * construction — `OrderLine` deliberately holds no foreign key and
 * snapshots title, label and price as they read on the day.
 *
 * The absorbed product is deactivated, not deleted. Deleting would
 * cascade, and keeping the row means its SKU is still there for anyone
 * reconciling against a supplier's list.
 *
 *   npx tsx scripts/merge-sibling-variants.ts            # dry run
 *   npx tsx scripts/merge-sibling-variants.ts --apply    # write
 */
/* Must be first: populates process.env before Prisma is constructed. A
   standalone `tsx` script gets none of Next's env loading, and without
   this the first query fails on a missing DATABASE_URL. */
import "../src/lib/load-env-file";

import { PrismaClient } from "@prisma/client";

import { FAMILIES } from "./sibling-families";

const db = new PrismaClient();

const apply = process.argv.includes("--apply");

async function main() {
  console.log(apply ? "APPLYING\n" : "DRY RUN — nothing is written\n");

  let merged = 0;
  let moved = 0;
  let retired = 0;

  for (const family of FAMILIES) {
    const rows = await Promise.all(
      family.members.map((m) =>
        db.product.findUnique({
          where: { sku: m.sku },
          select: {
            id: true, sku: true, name: true, slug: true, isActive: true,
            pricingUnit: true,
            variants: { select: { id: true, sku: true, isActive: true, pricePaise: true } },
          },
        }),
      ),
    );

    /* Loudly, not silently. A family whose SKU has been retired or
       renamed since this table was written is a question for a person,
       not a row to skip past. */
    const missing = family.members.filter((m, i) => !rows[i]).map((m) => m.sku);
    if (missing.length > 0) {
      console.log(`SKIP  ${family.name}\n      missing SKU(s): ${missing.join(", ")}\n`);
      continue;
    }

    const [parent, ...absorbed] = rows.map((r) => r!);
    console.log(`${family.name}`);
    console.log(`   parent  ${parent.sku}  "${parent.name}"  /p/${parent.slug}`);

    for (const [i, source] of absorbed.entries()) {
      const label = family.members[i + 1].label;
      const live = source.variants.filter((v) => v.isActive);
      console.log(
        `   absorb  ${source.sku}  "${source.name}"` +
          `\n             ${live.length} variant(s) → "${label}" on the parent; product deactivated`,
      );
      moved += live.length;
      retired += 1;
    }
    console.log(
      `   result  "${family.name}"` +
        ` with ${rows.reduce((n, r) => n + r!.variants.filter((v) => v.isActive).length, 0)} variants` +
        (family.unit && family.unit !== parent.pricingUnit
          ? `, priced ${family.unit} (was ${parent.pricingUnit})`
          : ""),
    );
    console.log("");
    merged += 1;

    if (!apply) continue;

    /* One transaction per family: a half-merged product — variants moved
       but the source still live, or renamed but nothing moved — is worse
       than either end state, and a family is small enough that there is
       no reason to risk it. */
    await db.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: parent.id },
        data: {
          name: family.name,
          ...(family.unit ? { pricingUnit: family.unit } : {}),
        },
      });

      /* The parent's own variant gets its label too — it was "Standard",
         which is the right word for a product with one option and the
         wrong one for a product with two. */
      for (const variant of parent.variants) {
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { label: family.members[0].label, isDefault: true },
        });
      }

      for (const [i, source] of absorbed.entries()) {
        const label = family.members[i + 1].label;
        await tx.productVariant.updateMany({
          where: { productId: source.id },
          data: { productId: parent.id, label, isDefault: false },
        });
        await tx.product.update({
          where: { id: source.id },
          data: { isActive: false },
        });
      }
    });
  }

  console.log(
    `${apply ? "Merged" : "Would merge"} ${merged} families: ` +
      `${moved} variant(s) moved, ${retired} product(s) deactivated.`,
  );
  if (!apply) console.log("\nRe-run with --apply to write.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
