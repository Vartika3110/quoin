/**
 * Put Astral's own catalogue photographs on the Astral products.
 *
 * The pictures came out of `CPVC-Pro_PC_MAY-2024.pdf`, which Astral
 * publishes at astralpipes.com/catalogue: 92 fittings shot on white.
 * Fourteen of these products had no picture at all and the rest had a
 * competitor's.
 *
 * **The pairing is by eye and could not be otherwise.** The catalogue's
 * text layer is a price table with the notes set sideways, so a picture
 * sits among column headings and rotated fragments rather than a
 * caption — "ELBOW SOC" appears for one fitting and nothing at all for
 * the next. Matching on that text produced a bend for the clamp and a
 * tee for the step-over bend. So each line below is a fitting somebody
 * looked at, and the numbers are the ones printed on the contact sheet
 * the extraction wrote.
 *
 *   npx tsx scripts/apply-astral-images.ts --dry-run
 *   npx tsx scripts/apply-astral-images.ts
 *   npx tsx scripts/apply-astral-images.ts --undo reports/<file>.json
 */
/* Must be first: populates process.env before Prisma is constructed. */
import "../src/lib/load-env-file";

import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const MANIFEST = path.join(
  "research", "data", "sheets", "2026-12-07-astral-cpvc", "astral-cpvc.json",
);
const SOURCE_DIR = path.join("research", "data", "sheets", "2026-12-07-astral-cpvc", "images");
/* The same pictures, trimmed, lifted to white and enlarged by
   `research/polish-extracted-photos.py`. Preferred when it is there:
   the raw extraction is 194x145 on studio grey, which on a product
   tile reads as a thumbnail someone forgot to replace. */
const CLEAN_DIR = path.join("research", "data", "astral-catalogues", "photos-clean");
const PUBLIC_DIR = path.join("public", "catalogue", "astral");

/** Our SKU -> which of the catalogue's 92 pictures it is. */
const PAIRS: { sku: string; picture: number; what: string }[] = [
  { sku: "PIPASTPIP0SQUV", picture: 1, what: "CPVC pipe, printed" },
  { sku: "PIPASTELBN8UB2", picture: 7, what: "elbow 90°" },
  { sku: "PIPASTBENYX18J", picture: 61, what: "elbow 45°" },
  { sku: "PIPASTSOCWUT74", picture: 4, what: "socket coupler" },
  { sku: "PIPASTTEEC6TNT", picture: 6, what: "tee" },
  { sku: "PIPASTENDM83BN", picture: 8, what: "end cap" },
  { sku: "PIPASTREDCBHB9", picture: 9, what: "reducing bush" },
  { sku: "PIPASTREDZ69Q3", picture: 67, what: "reducing tee" },
  { sku: "PIPASTUNIE01IM", picture: 62, what: "union with nut" },
  { sku: "TANASTBALXM2AZ", picture: 40, what: "ball valve, long blue handle" },
  { sku: "PIPASTCLAJ526V", picture: 46, what: "saddle clamp" },
  { sku: "PIPASTSOBBAVFH", picture: 43, what: "step-over bend" },
  { sku: "PIPASTTANR8PI0", picture: 49, what: "brass tank nipple" },
  { sku: "PIPASTMTAO5FB4", picture: 59, what: "male adaptor, brass sleeve" },
  { sku: "PIPASTFTA54E49", picture: 66, what: "female adaptor, brass insert" },
  { sku: "PIPASTSOL5H7AH", picture: 88, what: "Weld-On solvent cement tin" },
  { sku: "GLAASTBON7XNVP", picture: 87, what: "Pipefix solvent cement tin" },
];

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

  const manifest = JSON.parse(await readFile(MANIFEST, "utf8")) as {
    rows: { code: string; image: string; page: number }[];
  };
  /* The contact sheet numbered the *distinct* pictures, in the order the
     extraction found them; this rebuilds exactly that list. */
  const seen = new Set<string>();
  const pictures: { code: string; image: string; page: number }[] = [];
  for (const row of manifest.rows) {
    if (seen.has(row.image)) continue;
    seen.add(row.image);
    pictures.push(row);
  }

  const before: { sku: string; image: string }[] = [];
  let written = 0;

  for (const pair of PAIRS) {
    const picture = pictures[pair.picture - 1];
    if (!picture) {
      console.warn(`SKIPPED ${pair.sku}: there is no picture ${pair.picture}`);
      continue;
    }
    const cleaned = path.join(
      CLEAN_DIR, `${path.parse(picture.image).name}.png`,
    );
    const source = existsSync(cleaned)
      ? cleaned
      : path.join(SOURCE_DIR, picture.image);
    if (!existsSync(source)) {
      console.warn(`SKIPPED ${pair.sku}: ${picture.image} is not on disk`);
      continue;
    }
    const product = await db.product.findUnique({
      where: { sku: pair.sku },
      select: { id: true, name: true, image: true },
    });
    if (!product) {
      console.warn(`SKIPPED ${pair.sku}: no such product`);
      continue;
    }

    const served = `/catalogue/astral/${pair.sku}${path.extname(source)}`;
    if (dryRun) {
      console.info(
        `  ${product.name.padEnd(32)} ${(product.image || "(none)").padEnd(40)}` +
          ` -> ${pair.what}`,
      );
      written++;
      continue;
    }

    await mkdir(PUBLIC_DIR, { recursive: true });
    await copyFile(source, path.join("public", served.replace(/^\//, "")));
    before.push({ sku: pair.sku, image: product.image });
    await db.product.update({
      where: { id: product.id },
      data: { image: served, imageIsGenerated: false },
    });
    written++;
  }

  if (dryRun) {
    console.warn(`\ndry run — ${written} would change, nothing written`);
    return;
  }

  mkdirSync("reports", { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = path.join("reports", `astral-images-${stamp}.json`);
  await writeFile(out, JSON.stringify({ products: before }, null, 1));
  console.info(`\n${written} Astral product(s) now carry a catalogue photograph`);
  console.info(`undo file: ${out}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
