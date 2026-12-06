import { formatPrice } from "@/lib/types/catalog";
import type { Quote } from "@/lib/data/checkout";

/** One line whose unit price is not what it was the last time this
    browser priced the basket. */
export interface PriceMove {
  variantId: string;
  title: string;
  variantLabel: string;
  fromPaise: number;
  toPaise: number;
}

/**
 * Which lines changed price between two quotes.
 *
 * `QuoteIssue` has declared `"price_changed"` since the type was written
 * and `quoteCart` has never once emitted it — not an oversight so much as
 * an impossibility. Every other issue is a fact about the line on its own
 * (`quantity_adjusted` compares the request to the variant's grid,
 * `out_of_stock` compares it to inventory), and the server can decide
 * those from one request. A price *move* is not a fact about a line, it
 * is a fact about two points in time, and the server has no idea what
 * this browser was last shown. Only the client holds both quotes, so this
 * is the only place the comparison can be made.
 *
 * Matched on `variantId` rather than position: lines are re-ordered by
 * nothing in particular, and a line that has gone away entirely is not a
 * price move — it is `unavailable`, which `QuoteChanges` already reports
 * from the quote's own list. Comparing `unitPricePaise` and not
 * `linePaise` keeps a quantity normalisation (23 sq.ft. snapped to 25)
 * from being reported as a price change: the price per unit is what moved
 * or did not.
 *
 * A null `previous` yields nothing. The first quote a browser sees has no
 * predecessor, and reporting every line as "changed" on arrival would be
 * both wrong and the kind of warning people learn to click past.
 */
export function priceMoves(previous: Quote | null, next: Quote): PriceMove[] {
  if (!previous) return [];

  const before = new Map(previous.lines.map((l) => [l.variantId, l.unitPricePaise]));

  const moves: PriceMove[] = [];
  for (const line of next.lines) {
    const was = before.get(line.variantId);
    if (was === undefined || was === line.unitPricePaise) continue;
    moves.push({
      variantId: line.variantId,
      title: line.title,
      variantLabel: line.variantLabel,
      fromPaise: was,
      toPaise: line.unitPricePaise,
    });
  }
  return moves;
}

/**
 * Whether Razorpay's modal may be opened, given what the button said.
 *
 * `/api/v1/checkout/order` re-prices the basket against the catalogue at
 * the moment it becomes an order — that is the whole point of it, and the
 * figure it hands the gateway is the one computed there and never one the
 * browser sent. So the amount in the modal is always right. What is not
 * guaranteed is that it is the amount the customer *agreed to*: the Pay
 * button is labelled from the previous quote, and between that quote and
 * the press, a price in the catalogue may have moved.
 *
 * `Quote.changed` does not catch this. It is
 * `unavailable.length > 0 || lines.some(l => l.issues.length > 0)`, and
 * the only issues a line can carry are `quantity_adjusted` and
 * `out_of_stock`. A pure price move produces neither, so it raises no
 * flag, renders no `QuoteChanges` banner, and — before this module — went
 * straight into a modal asking for a different number than the button
 * had promised. The customer pressed "Pay ₹9,800" and Razorpay asked for
 * ₹10,400 with nothing anywhere saying why.
 *
 * Hence a comparison of the two figures rather than a read of `changed`:
 * the question is not "did anything about this basket move" but "is the
 * gateway about to ask for something other than what this person said yes
 * to". Comparing amounts also keeps a basket that has *always* been
 * adjusted — marble normalised from 23 sq.ft. to 25, every time it is
 * priced — from being blocked for ever by a flag that is permanently true
 * for a reason the customer already accepted.
 *
 * The verdict is advisory and the caller stops on it; nothing here can
 * change an amount. The order has already been written at the new figure
 * by the time this runs, which is why the message says the order is saved
 * rather than implying it was discarded: the idempotency key is
 * address-and-lines (see `basketKey`) and carries no price, so pressing
 * Pay a second time reuses that same order and that same gateway order
 * instead of writing a second pair.
 */
export type AmountVerdict =
  /** The figures agree. Open the modal. */
  | { kind: "proceed" }
  /**
   * They do not. Do not open the modal; show `message` and let the
   * customer press Pay again now that the screen shows the new figure.
   */
  | {
      kind: "reprice";
      shownPaise: number;
      chargePaise: number;
      message: string;
    };

export function amountGate(input: {
  /** What the Pay button said, in paise, when it was pressed. */
  shownPaise: number;
  /** What the gateway order was created for — `razorpay.amountPaise`. */
  chargePaise: number;
  /** The order reference, so the message names something checkable. */
  reference: string;
}): AmountVerdict {
  if (input.chargePaise === input.shownPaise) return { kind: "proceed" };

  /* Named rather than left to the customer to work out from two numbers.
     A price that fell is still a surprise and still needs confirming —
     the basket they are paying for is not the one they reviewed — but it
     is not the same kind of surprise, and saying which it is costs one
     word. */
  const direction = input.chargePaise > input.shownPaise ? "gone up" : "come down";

  return {
    kind: "reprice",
    shownPaise: input.shownPaise,
    chargePaise: input.chargePaise,
    message:
      `The price has ${direction} since this basket was last priced: it now ` +
      `comes to ${formatPrice(input.chargePaise)}, not ` +
      `${formatPrice(input.shownPaise)}. Nothing has been charged. Order ` +
      `${input.reference} is saved at the new figure — press Pay again to pay ` +
      `${formatPrice(input.chargePaise)}, or go back and change the basket.`,
  };
}
