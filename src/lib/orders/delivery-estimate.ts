/**
 * What to tell a customer about when their order arrives.
 *
 * Until now the answer was the same sentence for every order — "Date
 * confirmed on call" — written on the confirmation screen as a literal.
 * That was honest while nothing in the system knew anything, but it is
 * the first thing a customer looks for after paying, and "we will ring
 * you" is a poor answer when the business already knows the shape of its
 * own promise.
 *
 * The owner's instruction, 15 October, was that a scheduled order lands
 * **the same day, usually within 45 minutes**; the minute figure came
 * back off on 11 December, and the note further down says why. That
 * superseded the earlier three-hour figure for bulk goods, and the
 * reason same-day holds at all is
 * that Quoin holds no stock: an order is picked up from the vendor who
 * has it rather than waiting on a warehouse run. The constants below
 * are the only place the promise is written down, and every surface
 * that quotes it — the product card's chip, the product page's promise
 * block, the cart's group heading and the order confirmation — reads
 * them, so changing the promise is an edit to this one file.
 *
 * ## Why fulfilment, and not a weight or a line count
 *
 * "Bulk" is already modelled. `Fulfilment.SCHEDULED` is defined in the
 * schema as "real stock, delivered on a chosen date — heavy or bulk
 * goods", and it is what every sellable product in the catalogue
 * currently is: 2,512 of them, against one `BOOKABLE` service and no
 * `INSTANT` lines at all. So the bulk estimate is in practice the
 * estimate, and deriving it from the enum means it stays correct on the
 * day a dark store does carry `INSTANT` stock, rather than becoming a
 * flat three hours that quietly over-promises on quick goods and
 * under-promises on made-to-order ones.
 *
 * The order's own lines carry it — `OrderLine.fulfilment` is copied from
 * the product at checkout precisely so an order can still be read this
 * way after the catalogue has moved on.
 *
 * ## Slowest wins
 *
 * A basket is not required to be one kind. When it mixes, the estimate
 * is the least certain of its lines, never an average and never the
 * best one — a customer told "three hours" who then waits a week for the
 * cut-to-order worktop in the same order has been misled, and the fact
 * that the other four lines did arrive in three hours does not fix it.
 *
 * ## What this never does
 *
 * It does not invent a *date*. `Order.expectedDeliveryOn` is a real day
 * a person in operations commits to, and wherever it is set it wins over
 * everything here — see `deliverySummaryLabel` on the order page. This
 * is the estimate shown before anybody has looked at the order, which is
 * exactly the window the customer is standing in when they finish
 * paying.
 */

/**
 * ## The 45 minutes is gone
 *
 * Taken off at the owner's instruction, 11 December, after a walk
 * through the storefront showed what "usually within 45 minutes" looked
 * like once it was applied to the whole catalogue: a figure stamped on
 * every one of 2,500 tiles, on a tonne of cement and on a ₹1,97,400
 * shower column alike. A promise that does not vary is not a promise,
 * it is wallpaper, and the first customer it fails is the one who
 * believed it.
 *
 * What is left is the part that is structurally true and was always the
 * reason the figure could be quoted at all: Quoin holds no stock, so an
 * order is collected from the vendor who has the line rather than
 * waiting on a warehouse run, and it goes out the same day. "Today" is
 * a promise operations can keep without knowing what is in the basket.
 * A minute count is not.
 *
 * The card chip is gone with it — `ProductCard` and `ProductRow` now
 * draw nothing for the ordinary catalogue line, so the two `_SHORT`
 * constants that fed them have been deleted rather than reworded.
 * Timing is told where there is room to qualify it: the product page,
 * the cart and checkout.
 */

/** The product page's promise, where there is room for the whole of it. */
export const SCHEDULED_DELIVERY_TITLE = "Delivered today";
export const SCHEDULED_DELIVERY_BODY =
  "Collected from the vendor who stocks it and delivered the same day.";

/**
 * The `instant` promise, which is deliberately the scheduled one.
 *
 * "Quoin in 18 minutes" was **taken out at the owner's instruction** in
 * `ba4661d` (23 October), for the reason its commit message gives:
 * nothing in the catalogue is stocked for it, and every card already
 * said 45 minutes. The headline went; the literal `"18 min"` survived in
 * four render paths that nobody could see, because `guessFulfilment`
 * (`prisma/import-catalogue.ts`) never returns `INSTANT` — so one
 * product set to `instant` by merchandising would have put an unbacked
 * promise back on a card, and on the product page a claim that it is
 * "in stock at your nearest Quoin store".
 *
 * These alias the scheduled constants rather than carrying a number of
 * their own, and that is the honest answer rather than a placeholder.
 * There is no instant promise to make: the business has retired the only
 * one it had and has not replaced it. Meanwhile the promise it *does*
 * make — today — is one an in-stock item can only beat, so an `instant`
 * product shown this is never over-promised.
 *
 * When there is a real instant promise again, it is these four lines
 * that change, and the storefront follows. That is the point of them
 * existing at all: the previous arrangement needed four files edited and
 * had already been missed once.
 */
export const INSTANT_DELIVERY_TITLE = SCHEDULED_DELIVERY_TITLE;
export const INSTANT_DELIVERY_BODY = SCHEDULED_DELIVERY_BODY;

/** The browse facet. Was "In 45 minutes"; see the note above. */
export const INSTANT_FILTER_LABEL = SCHEDULED_DELIVERY_TITLE;

/**
 * Least certain first. The order is the whole rule: `estimateFor` walks
 * this list and answers on the first kind the basket contains, so adding
 * a fulfilment type means deciding where its promise sits among these
 * rather than editing a chain of conditionals.
 */
const BY_CONFIDENCE = [
  /* Cut or manufactured after the order is placed, so the clock does not
     start until somebody schedules the work. No hour figure can be true
     here and the call is a real one. */
  { fulfilment: "MADE_TO_ORDER", label: "Confirmed on call" },
  /* A professional's time slot, not a delivery at all. */
  { fulfilment: "BOOKABLE", label: "Scheduled with the professional" },
  /* Everything in the catalogue. Same day, because nothing is held in
     a warehouse waiting for a run — see the note at the top. */
  { fulfilment: "SCHEDULED", label: "Today" },
  /* Dark-store stock. The per-store figure lives on `Store.baseEtaMinutes`
     and is quoted against an address, so a real one can be shown there
     when a store exists; this is the catalogue-wide answer, and no
     product is INSTANT today. It cannot be *slower* than scheduled, so
     saying the same thing over-promises nothing. */
  { fulfilment: "INSTANT", label: "Today" },
] as const;

/** What an order with no lines we can read says. Also the answer for a
    fulfilment value this file has never heard of — a new enum member
    reaching production before this list is updated should fall back to
    the sentence that is always true, not to a guess. */
const UNKNOWN = "Date confirmed on call";

/**
 * The estimate for a basket, from the fulfilment of each of its lines.
 *
 * Takes strings rather than the Prisma enum so the checkout's quote
 * (`QuoteLine.fulfilment`, already a string on the wire) and an order's
 * stored lines can both call it without either side importing the
 * other's types.
 */
export function estimateFor(fulfilments: readonly string[]): string {
  if (fulfilments.length === 0) return UNKNOWN;

  const present = new Set(fulfilments);
  for (const { fulfilment, label } of BY_CONFIDENCE) {
    if (present.has(fulfilment)) return label;
  }

  return UNKNOWN;
}
