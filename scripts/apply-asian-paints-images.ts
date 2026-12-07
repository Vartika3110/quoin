/**
 * Put Asian Paints' own packshots on the Asian Paints products.
 *
 * `research/fetch-asian-paints-images.py` matches by name and scores
 * every match, and the scores are a filter, not a verdict: "TruCare
 * Exterior Wall Primer" scored 0.83 on the page and came back with the
 * *interior* primer's tin, and the roller came back as a bag of putty.
 * A tin is a label, and the wrong label on a product page is a wrong
 * product, so the list below was checked by eye, one row at a time.
 *
 * What is not here is as deliberate as what is. Apcolite All Protek
 * Matt matched All Protek *Shyne*; the Melamyne and PU sealers matched
 * the paint rather than the sealer; the 30kg tile adhesive matched a
 * different grade; the thinner matched a filler. Those keep the picture
 * they have until somebody photographs the real tin.
 *
 *   npx tsx scripts/apply-asian-paints-images.ts --dry-run
 *   npx tsx scripts/apply-asian-paints-images.ts
 *   npx tsx scripts/apply-asian-paints-images.ts --undo reports/<file>.json
 *
 * The pictures these replace were downloaded from a competitor and are
 * left on disk, so the undo file is enough to put them back.
 */
/* Must be first: populates process.env before Prisma is constructed. */
import "../src/lib/load-env-file";

import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const MANIFEST = path.join(
  "research", "data", "asian-paints-images", "asian-paints-images.json",
);
const SOURCE_DIR = path.join("research", "data", "asian-paints-images", "images");
const PUBLIC_DIR = path.join("public", "catalogue", "asian-paints");

/** The matches a person looked at and agreed with, by SKU. */
const APPROVED = new Set([
  "INTASIAPC07MV8", // Apcolite Premium Emulsion
  "2MEPU",          // Apex Ultima
  "2K88T",          // Apex Ultima Protek
  "6EVN5",          // Royale Luxury Emulsion
  "INTASIROYGZCI8", // Royale Luxury Emulsion (the other row)
  "INTASIROYUWEWK", // Royale Matt
  "INTASIROYBYAPD", // Royale Shyne Luxury Emulsion
  "INTASIROYMFTTU", // Royale Glitz
  "3VV8F",          // Tractor Emulsion
  "PAIASITRAX87UZ", // Tractor Emulsion (the other row)
  "9Y5E4",          // Tractor Uno distemper
  "SJY9N",          // TruCare Acrylic Wall Putty
  "6WZ8M",          // TruCare Wall Putty, 40kg
  "N9EKD",          // TruCare Interior Wall Primer
  "FFNV6",          // TruCare White Wood Primer
  "RGB6G",          // TruCare Brush
  "ZVXMR",          // TruCare putty mixer
  "7253J",          // TruStar sanding paper
  "3CDSX",          // Trugrip masking tape
  "ADHASIMAS70QH0", // Masking tape
  "M2GQK",          // WoodTech Melamyne
  "X7P3F",          // WoodTech PU Exterior
  "5NWJ2",          // WoodTech PU Interior
  "5VCH5",          // SmartCare Damp Proof Advanced
  "XR8PZ",          // SmartCare Damp Sheath Exterior Advanced
  "SQW2A",          // SmartCare Damp Sheath Interior Advanced
]);

type Match = { name: string; image: string; source: string; page: string };

async function undo(file: string) {
  const saved = JSON.parse(await readFile(file, "utf8")) as {
    products: { sku: string; image: string }[];
  };
  for (const row of saved.products) {
    await db.product.update({ where: { sku: row.sku }, data: { image: row.image } });
  }
  console.info(`put back ${saved.products.length} picture(s)`);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const undoAt = args.indexOf("--undo");
  if (undoAt >= 0) {
    const file = args[undoAt + 1];
    if (!file) throw new Error("--undo needs the file the run wrote");
    await undo(file);
    return;
  }

  const manifest = JSON.parse(await readFile(MANIFEST, "utf8")) as Record<string, Match>;
  const before: { sku: string; image: string }[] = [];
  let written = 0;
  const missing: string[] = [];

  for (const sku of APPROVED) {
    const match = manifest[sku];
    if (!match) {
      missing.push(`${sku}: not in the manifest`);
      continue;
    }
    const source = path.join(SOURCE_DIR, match.image);
    if (!existsSync(source)) {
      missing.push(`${sku}: ${match.image} is not on disk`);
      continue;
    }
    const product = await db.product.findUnique({
      where: { sku },
      select: { id: true, image: true, name: true },
    });
    if (!product) {
      missing.push(`${sku}: no such product`);
      continue;
    }

    const served = `/catalogue/asian-paints/${sku}${path.extname(match.image)}`;
    if (dryRun) {
      console.info(`  ${sku}  ${product.image} -> ${served}  ${match.name}`);
      written++;
      continue;
    }

    await mkdir(PUBLIC_DIR, { recursive: true });
    await copyFile(source, path.join("public", served.replace(/^\//, "")));
    before.push({ sku, image: product.image });
    await db.product.update({
      where: { id: product.id },
      /* Not a generated image: it is a photograph Asian Paints took and
         published, so the storefront must not label it an illustration. */
      data: { image: served, imageIsGenerated: false },
    });
    written++;
  }

  for (const problem of missing) console.warn(`SKIPPED ${problem}`);

  if (dryRun) {
    console.warn(`\ndry run — ${written} would change, nothing written`);
    return;
  }

  mkdirSync("reports", { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = path.join("reports", `asian-paints-images-${stamp}.json`);
  await writeFile(out, JSON.stringify({ products: before }, null, 1));

  console.info(`\n${written} product(s) now carry Asian Paints' own packshot`);
  console.info(`undo file: ${out}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
