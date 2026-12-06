/**
 * Write the map from a retired product's URL to the listing that holds
 * it now.
 *
 * Folding siblings into one listing — `scripts/merge-sibling-variants.ts`
 * by hand, `scripts/group-variants.ts` from a reviewed plan — leaves the
 * absorbed products behind, deactivated, and leaves their URLs behind
 * with them. `/p/…-elbow-pvc-2-inch` is a page somebody may have saved,
 * sent to a site engineer, or pasted into a quote, and today it 404s.
 *
 * The product row cannot answer where it went: it is inactive and its
 * variant has moved away, and nothing in the schema records the move.
 * So the answer is written down here, as a file in the repository —
 * read at request time by `src/app/p/[slug]/page.tsx`, reviewable in a
 * diff, and carrying no risk to the live catalogue, which this script
 * only reads.
 *
 *   npx tsx scripts/write-retired-slugs.ts            # dry run
 *   npx tsx scripts/write-retired-slugs.ts --write
 *
 * Run it again after any merge; it rebuilds the whole map from the undo
 * files and the hand-written families, so an entry is never orphaned.
 */
/* Must be first: populates process.env before Prisma is constructed. */
import "../src/lib/load-env-file";

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

import { FAMILIES } from "./sibling-families";

const db = new PrismaClient();

const OUT = path.join("src", "lib", "data", "retired-slugs.ts");
const REPORTS = "reports";

type Move = { from: string; to: string; option: string | null };

/**
 * Every variant `scripts/group-variants.ts` moved, from the undo files
 * it leaves behind. Those files are the only record of which product a
 * variant came from, which is exactly what a redirect needs.
 */
function movesFromUndoFiles(): { variantSku: string; fromProductId: string }[] {
  let files: string[] = [];
  try {
    files = readdirSync(REPORTS).filter(
      (f) => f.startsWith("variant-grouping-") && f.endsWith(".json"),
    );
  } catch {
    return [];
  }
  const moves: { variantSku: string; fromProductId: string }[] = [];
  for (const file of files.sort()) {
    const undo = JSON.parse(readFileSync(path.join(REPORTS, file), "utf8"));
    for (const variant of undo.variants ?? []) {
      moves.push({ variantSku: variant.sku, fromProductId: variant.productId });
    }
  }
  return moves;
}

async function main() {
  const write = process.argv.includes("--write");

  const products = await db.product.findMany({
    select: { id: true, sku: true, slug: true, isActive: true },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const bySku = new Map(products.map((p) => [p.sku, p]));

  const variants = await db.productVariant.findMany({
    select: { sku: true, productId: true, isActive: true },
  });
  const variantBySku = new Map(variants.map((v) => [v.sku, v]));

  const moves = new Map<string, Move>();
  const problems: string[] = [];

  /* The sweep: a variant that no longer sits on the product it came
     from is a product whose page has gone. */
  for (const { variantSku, fromProductId } of movesFromUndoFiles()) {
    const variant = variantBySku.get(variantSku);
    const from = byId.get(fromProductId);
    if (!variant || !from) continue;
    if (variant.productId === fromProductId) continue; // put back since
    const to = byId.get(variant.productId);
    if (!to?.isActive) continue;
    if (from.isActive) continue; // still a page of its own
    moves.set(from.slug, { from: from.slug, to: to.slug, option: variantSku });
  }

  /* The hand-written families, which predate the undo files. Their
     variants kept their own SKUs, so the absorbed product's SKU is the
     way back to them. */
  for (const family of FAMILIES) {
    const [parent, ...absorbed] = family.members;
    const to = bySku.get(parent.sku);
    if (!to) {
      problems.push(`family "${family.name}": parent ${parent.sku} is gone`);
      continue;
    }
    for (const member of absorbed) {
      const from = bySku.get(member.sku);
      if (!from) {
        problems.push(`family "${family.name}": ${member.sku} is gone`);
        continue;
      }
      if (from.isActive) continue;
      const option = variants.find(
        (v) => v.sku === member.sku || v.sku.startsWith(`${member.sku}-`),
      );
      if (option && option.productId !== to.id) {
        problems.push(
          `family "${family.name}": ${member.sku}'s variant is on another product`,
        );
        continue;
      }
      moves.set(from.slug, {
        from: from.slug,
        to: to.slug,
        option: option?.sku ?? null,
      });
    }
  }

  const rows = [...moves.values()].sort((a, b) => a.from.localeCompare(b.from));

  const body = `/**
 * Retired product URLs and where they go now. **Generated** by
 * \`scripts/write-retired-slugs.ts\` — do not edit by hand.
 *
 * A product folded into another listing keeps its row and loses its
 * page. Rather than answer those URLs with a 404, the product page
 * sends them on to the listing that now sells the thing, with the right
 * option chosen. \`option\` is the variant's SKU, read by
 * \`PurchasePanel\` from the \`option\` query parameter.
 *
 * Written ${new Date().toISOString().slice(0, 10)}: ${rows.length} redirects.
 */
export type RetiredSlug = { to: string; option: string | null };

export const RETIRED_SLUGS: Record<string, RetiredSlug> = {
${rows
  .map(
    (r) =>
      `  ${JSON.stringify(r.from)}: { to: ${JSON.stringify(r.to)}, option: ${
        r.option === null ? "null" : JSON.stringify(r.option)
      } },`,
  )
  .join("\n")}
};

/** Where a URL that no longer has a page should send the reader. */
export function retiredSlug(slug: string): RetiredSlug | null {
  return RETIRED_SLUGS[slug] ?? null;
}
`;

  if (problems.length) {
    console.warn(`${problems.length} thing(s) to look at:`);
    for (const problem of problems) console.warn(`  ${problem}`);
  }

  if (!write) {
    console.warn(`\ndry run — ${rows.length} redirects, nothing written`);
    for (const row of rows.slice(0, 8)) {
      console.info(`  /p/${row.from}  ->  /p/${row.to}?option=${row.option}`);
    }
    return;
  }

  writeFileSync(OUT, body);
  console.info(`\n${rows.length} redirects -> ${OUT}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
