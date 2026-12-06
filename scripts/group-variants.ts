/**
 * Turn products that are variants of one another into one listing.
 *
 * The catalogue arrived flat: "Elbow CPVC 3/4 inch" and "Elbow CPVC 1
 * inch" are two products with two pages, and a customer who wants an
 * elbow has to find the right page rather than pick a size. The
 * storefront has always been able to show a chooser — `PurchasePanel`
 * draws one the moment a product has two active variants — so this is a
 * data job, not a feature: move each sibling's variant onto one product
 * and retire the pages that are left over.
 *
 * Nothing is deleted. A retired product is deactivated, its slug still
 * its own, and `--undo` puts every one of them back exactly as it was.
 *
 *   npx tsx scripts/group-variants.ts --dry-run
 *   npx tsx scripts/group-variants.ts
 *   npx tsx scripts/group-variants.ts --undo reports/variant-grouping-<stamp>.json
 *
 * The plan is `research/data/variant-groups-<date>.json`, written by
 * `research/group-variants.py`, which reads the names and works out
 * what varies. This script only carries the plan out.
 *
 * `scripts/merge-sibling-variants.ts` does the same job from a table
 * written out by hand, and says there why a regex should not be pointed
 * at a production catalogue. The answer here is the same one: the plan
 * is a file, reviewed before it is run and kept afterwards, and the
 * machine that wrote it never touches the database. Use that script for
 * a family somebody has decided on; use this one for a sweep of the
 * catalogue that has been read through first.
 */
/* Must be first: populates process.env before Prisma is constructed. */
import "../src/lib/load-env-file";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const DEFAULT_PLAN = path.join(
  "research",
  "data",
  "variant-groups-2026-12-06.json",
);

type PlannedChild = {
  sku: string;
  name: string;
  label: string;
  isParent: boolean;
};

type PlannedListing = {
  brand: string;
  category: string;
  varying: string[];
  parentSku: string;
  parentSlug: string;
  parentNameWas: string;
  parentName: string;
  children: PlannedChild[];
};

/** Everything needed to put the catalogue back the way it was. */
type Undo = {
  writtenAt: string;
  plan: string;
  products: { sku: string; name: string; isActive: boolean }[];
  variants: {
    id: string;
    sku: string;
    productId: string;
    label: string;
    isDefault: boolean;
  }[];
};

async function apply(plan: PlannedListing[], dryRun: boolean) {
  const undo: Undo = {
    writtenAt: new Date().toISOString(),
    plan: DEFAULT_PLAN,
    products: [],
    variants: [],
  };

  let listings = 0;
  let moved = 0;
  let retired = 0;
  const problems: string[] = [];

  for (const listing of plan) {
    const parent = await db.product.findUnique({
      where: { sku: listing.parentSku },
      include: { variants: true },
    });
    if (!parent) {
      problems.push(`${listing.parentName}: parent ${listing.parentSku} is gone`);
      continue;
    }

    /* Every child has to be here before anything moves. Half a listing
       is worse than none: the options a customer sees would be a subset
       of what the shop sells, with no sign that anything is missing. */
    const children = [];
    let incomplete = false;
    for (const planned of listing.children) {
      const product = await db.product.findUnique({
        where: { sku: planned.sku },
        include: { variants: true },
      });
      if (!product) {
        problems.push(`${listing.parentName}: ${planned.sku} is gone`);
        incomplete = true;
        break;
      }
      children.push({ planned, product });
    }
    if (incomplete) continue;

    listings++;
    if (dryRun) {
      moved += children.filter((c) => !c.planned.isParent).length;
      retired += children.filter((c) => !c.planned.isParent).length;
      continue;
    }

    undo.products.push({
      sku: parent.sku,
      name: parent.name,
      isActive: parent.isActive,
    });
    if (parent.name !== listing.parentName) {
      await db.product.update({
        where: { id: parent.id },
        data: { name: listing.parentName },
      });
    }

    for (const { planned, product } of children) {
      for (const [index, variant] of product.variants.entries()) {
        undo.variants.push({
          id: variant.id,
          sku: variant.sku,
          productId: variant.productId,
          label: variant.label,
          isDefault: variant.isDefault,
        });
        /* The label is what the customer reads on the chooser and what
           the order line keeps for ever, so it is the option's own
           words — "3/4 inch" — and not "Standard". A product that
           somehow carries two variants keeps them apart by index. */
        const label =
          product.variants.length > 1
            ? `${planned.label} (${index + 1})`
            : planned.label;
        await db.productVariant.update({
          where: { id: variant.id },
          data: {
            productId: parent.id,
            label,
            isDefault: planned.isParent && index === 0,
          },
        });
        if (!planned.isParent) moved++;
      }

      if (!planned.isParent) {
        undo.products.push({
          sku: product.sku,
          name: product.name,
          isActive: product.isActive,
        });
        /* Deactivated, never deleted: the row carries its SKU, its
           provenance and whatever history points at it. */
        await db.product.update({
          where: { id: product.id },
          data: { isActive: false },
        });
        retired++;
      }
    }
  }

  return { listings, moved, retired, problems, undo };
}

async function revert(file: string) {
  const undo: Undo = JSON.parse(readFileSync(file, "utf8"));
  let variants = 0;
  let products = 0;

  for (const variant of undo.variants) {
    await db.productVariant.update({
      where: { id: variant.id },
      data: {
        productId: variant.productId,
        label: variant.label,
        isDefault: variant.isDefault,
      },
    });
    variants++;
  }
  for (const product of undo.products) {
    await db.product.update({
      where: { sku: product.sku },
      data: { name: product.name, isActive: product.isActive },
    });
    products++;
  }
  console.info(`put back ${variants} variants and ${products} products`);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const undoAt = args.indexOf("--undo");
  if (undoAt >= 0) {
    const file = args[undoAt + 1];
    if (!file) throw new Error("--undo needs the file written by the run");
    await revert(file);
    return;
  }

  const planFile = args.find((a) => !a.startsWith("--")) ?? DEFAULT_PLAN;
  const plan: PlannedListing[] = JSON.parse(readFileSync(planFile, "utf8"));
  const products = plan.reduce((n, l) => n + l.children.length, 0);
  console.info(
    `${plan.length} listings, ${products} products, ` +
      `${products - plan.length} pages retired`,
  );

  const { listings, moved, retired, problems, undo } = await apply(plan, dryRun);

  if (problems.length) {
    console.warn(`\n${problems.length} listing(s) skipped:`);
    for (const problem of problems) console.warn(`  ${problem}`);
  }

  if (dryRun) {
    console.warn(
      `\ndry run — nothing written. ${listings} listings would take ` +
        `${moved} variants and retire ${retired} pages.`,
    );
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = path.join("reports", `variant-grouping-${stamp}.json`);
  mkdirSync("reports", { recursive: true });
  writeFileSync(out, JSON.stringify(undo, null, 1));

  console.info(
    `\n${listings} listings built, ${moved} variants moved, ` +
      `${retired} pages retired`,
  );
  console.info(`undo file: ${out}`);
  console.info(`  npx tsx scripts/group-variants.ts --undo ${out}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
