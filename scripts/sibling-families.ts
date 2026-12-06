/**
 * The sibling families, as data.
 *
 * Its own module because two scripts need the table and only one should
 * run: `merge-sibling-variants.ts` carries the merge out, and
 * `write-retired-slugs.ts` reads the table to send the absorbed
 * products' URLs on to the listing that took them over. Importing the
 * merge script to reach the table would run the merge.
 */
import type { PricingUnit } from "@prisma/client";

/**
 * Every family, written out rather than matched at runtime.
 *
 * A regex over product names found these, but a regex is not what should
 * be pointed at a production catalogue: this table is reviewable, it
 * fails loudly when a SKU it names has moved, and it cannot surprise
 * anybody by matching a twenty-seventh row next month.
 *
 * The first member is the parent — it keeps its id, slug, images and
 * description, and the others fold into it. Cheapest first, so the
 * surviving product quotes the lower "from" price.
 */
export type Family = {
  /** What the merged product is called, with the qualifier removed. */
  name: string;
  /** Set where the members disagree and one of them is simply wrong. */
  unit?: PricingUnit;
  /** `[parentSku, …absorbedSkus]`, each with the label its variant takes. */
  members: { sku: string; label: string }[];
};

export const FAMILIES: Family[] = [
  /* Asian Paints sells each line as a tintable base and a ready colour.
     Same tin, same litre, different starting point. */
  { name: "Asian Paints Ace", members: [
    { sku: "47YBJ", label: "Base White" }, { sku: "ZNB7D", label: "Colour" }] },
  { name: "Asian Paints Apex", members: [
    { sku: "ET9RL", label: "Base White" }, { sku: "Z49HF", label: "Colour" }] },
  { name: "Asian Paints Apex Ultima", members: [
    { sku: "2MEPU", label: "Base White" }, { sku: "LWCHF", label: "Colour" }] },
  { name: "Asian Paints Apex Ultima Protek", members: [
    { sku: "2K88T", label: "Base White" }, { sku: "7DNGM", label: "Colour" }] },
  { name: "Asian Paints Premium Emulsion Paints", members: [
    { sku: "Q87VE", label: "Base White" }, { sku: "9KXFQ", label: "Colour" }] },
  { name: "Asian Paints Royale Luxury Emulsion", members: [
    { sku: "6EVN5", label: "Base White" }, { sku: "DLKPD", label: "Colour" }] },
  { name: "Asian Paints Tractor Emulsion", members: [
    { sku: "3VV8F", label: "Base White" }, { sku: "77HVD", label: "Colour" }] },

  /* A 1kg tub and a 50kg bag of the same cement. */
  { name: "Birla White Portland Cement", members: [
    { sku: "ADHBIRWHI8T2QR", label: "1 kg" }, { sku: "UVJQ9", label: "50 kg" }] },

  /* Two pack sizes. The 20kg row is filed `PER_PIECE` and the 30kg one
     `PER_BAG`; they are both bags, and the merged product says so. */
  { name: "MYK Laticrete 305 Tile Adhesive, Grey", unit: "PER_BAG", members: [
    { sku: "TILMYKLAT89N3B", label: "20 kg" }, { sku: "64LE6", label: "30 kg" }] },

  /* Grey and white of the same adhesive, same bag. */
  { name: "MYK Laticrete 307 Ceramic Tile Adhesive, 20 Kg Bag", members: [
    { sku: "2R8CG", label: "Grey" }, { sku: "QYJ97", label: "White" }] },
  { name: "MYK Laticrete 315 Plus Tile Adhesive, 20 Kg Bag", members: [
    { sku: "XQLUC", label: "Grey" }, { sku: "GBACW", label: "White" }] },
  { name: "MYK Laticrete 325 High Flex Tile & Stone Adhesive, 20 Kg Bag", members: [
    { sku: "DD3G8", label: "Grey" }, { sku: "Z257Y", label: "White" }] },
  { name: "MYK Laticrete 335 Super Flex Tile & Stone Adhesive, 20 Kg Bag", members: [
    { sku: "H9N6S", label: "Grey" }, { sku: "T8DP9", label: "White" }] },
];
