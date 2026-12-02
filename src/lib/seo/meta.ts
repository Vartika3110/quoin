import {
  INSTANT_DELIVERY_TITLE,
  SCHEDULED_DELIVERY_TITLE,
} from "@/lib/orders/delivery-estimate";
import {
  PRICING_UNIT_LABEL,
  formatPrice,
  resolvePrice,
  type PricingUnit,
  type Product,
} from "@/lib/types/catalog";

/**
 * The parts of a page's `<head>` that a machine reads, and nobody sees.
 *
 * Deliberately free of `db` and of `@/lib/env`, so `tests/seo.test.mts`
 * can assert the rules below without a database and without a configured
 * environment — the same discipline `src/lib/seo/sitemap-pages.ts`
 * records. Anything here that needs an absolute URL takes the origin or
 * leaves the path relative for `metadataBase` to resolve; see
 * `src/app/layout.tsx`.
 */

/**
 * The site-wide link-preview card.
 *
 * Built by `scripts/build-og-image.ts`, which carries the argument for
 * the picture and for the format. The dimensions are repeated here
 * because Open Graph wants them declared: a crawler that is told the
 * size can reserve the box before it has fetched the bytes, and WhatsApp
 * in particular will show a small square thumbnail rather than the wide
 * card when it cannot work the ratio out.
 */
export const SITE_OG_IMAGE = {
  url: "/og/quoin.jpg",
  width: 1200,
  height: 630,
  alt: "A building under construction, with cement, blocks, brick and steel stacked in front of it",
} as const;

/** Said on every card that does not say something more specific. */
export const SITE_NAME = "Quoin";

/**
 * Names the catalogue carries but no manufacturer answers for.
 *
 * The source export always writes *something* in the brand column, so
 * unbranded rows arrive as `Generic`, `Local` or `India`. Three of
 * twenty sampled product pages were describing themselves to Google as
 * "… by Generic", which is worse than saying nothing: it reads as a
 * brand nobody has heard of rather than as an unbranded line.
 *
 * `homerun` is on the list although no product carries it any more —
 * `scripts/rebrand-scraped.ts` moved that stock onto the house brand and
 * onto the manufacturers that actually made it. The entry stays because
 * a re-run of the original import would put the merchant's name back,
 * and a competitor's name in Quoin's own meta description is not a thing
 * to rediscover in production.
 *
 * One list, read in two places: the brand wall in
 * `src/lib/data/catalog.ts` imports it rather than keeping its own copy,
 * because a name that is not a brand on the wall is not a brand in a
 * description either.
 */
export const NON_BRANDS: ReadonlySet<string> = new Set([
  "generic",
  "local",
  "india",
  "homerun",
]);

/** The brand to print, or null when the column holds a placeholder. */
export function realBrand(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const trimmed = brand.trim();
  if (!trimmed) return null;
  return NON_BRANDS.has(trimmed.toLowerCase()) ? null : trimmed;
}

/**
 * The pricing unit as prose.
 *
 * `PRICING_UNIT_LABEL` is written for a 60px chip beside a figure — "Per
 * Pc", "/sq.ft." — and reads as an abbreviation in a sentence. This is
 * the same fact spelled out, and it is a second map rather than a
 * transform because "/r.ft." does not become "per running foot" by rule.
 */
const PRICING_UNIT_PHRASE: Record<PricingUnit, string> = {
  per_piece: "per piece",
  per_sqft: "per sq ft",
  per_running_ft: "per running ft",
  per_visit: "per visit",
  per_bag: "per bag",
  per_litre: "per litre",
  per_kg: "per kg",
};

/**
 * What each kind of fulfilment promises, in four words.
 *
 * Read from the same vocabulary the product page's promise block uses
 * (`src/lib/orders/delivery-estimate.ts`) rather than restated, because
 * a delivery promise in a search snippet is a promise — the retired "18
 * minutes" headline survived in four render paths precisely because it
 * had been written out by hand in each of them.
 */
function promiseFor(product: Product): string {
  switch (product.fulfilment) {
    case "instant":
      return INSTANT_DELIVERY_TITLE;
    case "scheduled":
      return product.leadTimeDays && product.leadTimeDays > 0
        ? `Delivered in about ${product.leadTimeDays} days`
        : SCHEDULED_DELIVERY_TITLE;
    case "made_to_order":
      return `Cut to order in about ${product.leadTimeDays ?? 7} days`;
    case "bookable":
      return "Book a slot";
  }
}

/**
 * How long a description may be before Google stops rendering it.
 *
 * Not a rule Google publishes, and not a penalty — an over-long
 * description is truncated with an ellipsis, not ignored. 155 is the
 * width the desktop snippet has been cut at for years, and it is used
 * here as a budget to spend rather than a limit to fear: the template
 * this replaced produced 17 of 20 sampled pages under *seventy*
 * characters, which is half the available space left empty.
 */
export const META_DESCRIPTION_MAX = 155;

/**
 * A product's meta description, from the row the page already renders.
 *
 * The template was `"{name} by {brand} on Quoin."` — a sentence that
 * tells a searcher nothing the title had not already told them, and that
 * came out at 46 characters on a product called "Ashirvad CPVC Union".
 * Everything added below is a fact the page itself displays:
 *
 *   - the **department**, which is the one word of context the title
 *     never carries ("TruStar Sanding Paper" does not say "paints and
 *     finishes");
 *   - the **price with its unit**, because a shopper comparing two
 *     results is comparing prices, and ours are on the page;
 *   - **"GST included"**, which is the single most useful thing an
 *     Indian catalogue can say in a snippet. Quoin's prices contain the
 *     tax (see `taxForLine`), so a quoted figure is what is actually
 *     paid. This must never be phrased as tax added on top;
 *   - the **fulfilment promise**, in the words `delivery-estimate.ts`
 *     already uses.
 *
 * Assembled as whole alternative sentences, richest first, rather than
 * as a list trimmed from the back — a snippet that ends "… GST" because
 * the budget ran out mid-clause is worse than the short one it replaced.
 * Nothing here is invented: a product with no priced variant simply has
 * no price clause.
 */
export function productMetaDescription(input: {
  product: Product;
  categoryTitle?: string | null;
}): string {
  const { product, categoryTitle } = input;
  const brand = realBrand(product.brand);

  const lead = brand ? `${product.title} by ${brand}` : product.title;

  /* Standard rates, never Pro. A snippet is read by someone who is not
     signed in, and quoting a members' price to them would be quoting a
     price they cannot have. */
  const price =
    product.variants.length > 0 ? resolvePrice(product, false) : null;
  const priceClause = price
    ? `${price.isFrom ? "From " : ""}${formatPrice(price.amount)} ` +
      `${PRICING_UNIT_PHRASE[product.pricingUnit] ?? PRICING_UNIT_LABEL[product.pricingUnit]}, ` +
      `GST included`
    : null;

  const sited = categoryTitle
    ? `${lead} — ${categoryTitle} on ${SITE_NAME}`
    : `${lead} on ${SITE_NAME}`;
  const plain = `${lead} on ${SITE_NAME}`;
  const promise = promiseFor(product);

  /**
   * Richest first, and each one a sentence that reads properly rather
   * than a list with its tail cut off.
   *
   * What gets dropped, in order, is the order of how little it is worth
   * to someone scanning a results page: the delivery promise is the
   * least specific thing here, the price is what they are actually
   * comparing, and the department is the last thing to go because it is
   * attached to the name rather than standing as its own clause.
   */
  const candidates = [
    [sited, priceClause, promise],
    [sited, priceClause],
    [sited, promise],
    [sited],
    [plain, priceClause],
    [plain],
  ];

  for (const parts of candidates) {
    const sentence =
      parts.filter((p): p is string => Boolean(p)).join(". ") + ".";
    if (sentence.length <= META_DESCRIPTION_MAX) return sentence;
  }

  /* Only reachable when the product's own name is longer than the whole
     budget — 201 of 3,214 rows run past 200 characters, which is the
     reason `PRODUCT_SLUG_MAX` exists. Cut on a word boundary so the
     snippet ends in a word rather than half of one. */
  const room = META_DESCRIPTION_MAX - 1;
  const cut = lead.slice(0, room);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > room * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
