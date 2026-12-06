import type { Quote, QuoteLine } from "@/lib/data/checkout";
import type { FulfilmentType, Paise } from "@/lib/types/catalog";

/**
 * The shipments a checkout will actually become, from the server's quote.
 *
 * `groupLines` in `src/lib/store/cart.tsx` already splits a cart this
 * way, and the delivery step used it — which is the bug this module
 * exists to fix. That function sums `l.snapshot.pricePaise * l.qty`, and
 * the snapshot is the display copy taken when the item was added to the
 * basket. The cart file says so itself, at the top: *"The snapshot is
 * never the source of truth."* The delivery step was nonetheless printing
 * money from it, so a basket whose prices had moved — or one holding a
 * line the catalogue can no longer price at all — showed one figure
 * beside the shipment and a different, correct one in the order total a
 * few centimetres to its right.
 *
 * The quote has neither problem. It is priced server-side against the
 * live catalogue in the same request that will become the order, it
 * excludes anything unsellable, and its `linePaise` is the figure the
 * gateway will be told. So the shipments are derived from it, and the
 * snapshot keeps the job it is good at: drawing a cart drawer without
 * firing twenty product requests.
 *
 * Falls back to nothing rather than to the cart: a screen with no quote
 * yet should show a skeleton, not a number it cannot stand behind.
 */

/** One shipment, priced from the quote. */
export interface Shipment {
  fulfilment: FulfilmentType;
  lines: QuoteLine[];
  /** Sum of the quote's own `linePaise`. Never a snapshot price. */
  subtotalPaise: Paise;
}

/**
 * A line the catalogue could not price at all, so it is in no shipment
 * and in no total.
 *
 * Distinct from a line that is merely short of stock — see the note on
 * `shortLines` below, which is why that is not folded in here.
 */
export interface DroppedLine {
  variantId: string;
  productSlug: string;
  /** From the cart's own snapshot, since the quote cannot name what it
      could not price. Falls back to the slug. */
  title: string;
}

export interface Shipments {
  groups: Shipment[];
  dropped: DroppedLine[];
}

/**
 * Fastest promise first, which is also the order a customer thinks in.
 * Deliberately the same sequence as `GROUP_ORDER` in the cart store — two
 * screens listing the same basket in two different orders is its own
 * small bug.
 */
const GROUP_ORDER: FulfilmentType[] = [
  "instant",
  "scheduled",
  "made_to_order",
  "bookable",
];

/**
 * The quote speaks Prisma's vocabulary; the cart and `GROUP_PROMISE`
 * speak the storefront's.
 *
 * `QuoteLine.fulfilment` is widened to `string` for the client but
 * carries the `Fulfilment` enum's own values — `estimateFor` matches on
 * `"INSTANT"` and `"MADE_TO_ORDER"` for exactly that reason. The cart's
 * snapshot, `FulfilmentType` and `GROUP_PROMISE` all use the lowercase
 * form. One map, here, rather than a `toLowerCase()` at each call site
 * that would silently produce `"made_to_order"` by luck and nothing at
 * all if either vocabulary ever gained a member.
 */
const FROM_ENUM: Record<string, FulfilmentType> = {
  INSTANT: "instant",
  SCHEDULED: "scheduled",
  BOOKABLE: "bookable",
  MADE_TO_ORDER: "made_to_order",
  /* Tolerated so a caller holding an already-converted value — a cart
     snapshot, a test — is not silently dropped from its own shipment. */
  instant: "instant",
  scheduled: "scheduled",
  bookable: "bookable",
  made_to_order: "made_to_order",
};

export function fulfilmentOf(raw: string): FulfilmentType | null {
  return FROM_ENUM[raw] ?? null;
}

export function shipmentsFromQuote(
  quote: Quote,
  /** variantId → the title the cart knows, for lines the quote could not
      price and so cannot name. */
  titles: ReadonlyMap<string, string> = new Map(),
): Shipments {
  const byFulfilment = new Map<FulfilmentType, QuoteLine[]>();

  for (const line of quote.lines) {
    const fulfilment = fulfilmentOf(line.fulfilment);
    /* An unrecognised fulfilment is dropped from the grouping rather
       than bucketed into a default. Putting a line nobody can classify
       into "arriving in 18 minutes" would be inventing a promise. */
    if (!fulfilment) continue;
    byFulfilment.set(fulfilment, [...(byFulfilment.get(fulfilment) ?? []), line]);
  }

  const groups: Shipment[] = [];
  for (const fulfilment of GROUP_ORDER) {
    const lines = byFulfilment.get(fulfilment);
    if (!lines || lines.length === 0) continue;
    groups.push({
      fulfilment,
      lines,
      subtotalPaise: lines.reduce((sum, l) => sum + l.linePaise, 0),
    });
  }

  const dropped: DroppedLine[] = quote.unavailable.map((u) => ({
    variantId: u.variantId,
    productSlug: u.productSlug,
    title: titles.get(u.variantId) ?? u.productSlug,
  }));

  return { groups, dropped };
}

/**
 * Lines that are short of stock but still being sold.
 *
 * Kept apart from `dropped` on purpose, and the distinction is about
 * money rather than presentation. An `unavailable` line was never priced
 * and is not in `subtotalPaise`, so removing it from the shipments costs
 * nothing and the totals still add up. An `out_of_stock` line **is**
 * priced and **is** in the subtotal — `quoteCart` pushes it with its
 * quantity and flags the issue. Lifting it out of its shipment the way
 * Blinkit does would leave the shipment subtotals no longer summing to
 * the order total, which is a worse bug than the one being fixed.
 *
 * So it is reported where it sits. Making these genuinely leave the
 * basket is a change to `quoteCart` — it would have to stop pricing
 * them — and that changes what gets ordered, not just what is drawn.
 */
export function shortLines(quote: Quote): QuoteLine[] {
  return quote.lines.filter((l) => l.issues.includes("out_of_stock"));
}

/** Total pieces across every shipment — what "N items" should count. */
export function itemCount(group: Shipment): number {
  return group.lines.reduce((n, l) => n + l.qty, 0);
}
