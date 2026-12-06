/**
 * What is still outstanding on a one-page checkout.
 *
 * The four-step wizard this replaces could rely on order: you could not
 * see the payment tiles until you had passed the address step, so
 * "address missing" was unreachable by the time it mattered. One page
 * has no order to rely on. Everything is visible at once, the customer
 * may fill it in whatever sequence they like, and the only moment that
 * matters is the press of Pay.
 *
 * So readiness is computed, not sequenced. `canPlace` answers the one
 * question the button needs, and `firstOutstanding` answers the one the
 * customer needs — *which* section to go and look at — so pressing Pay
 * with something missing scrolls there and says why, rather than doing
 * nothing.
 *
 * ## Why this is not a disabled button
 *
 * Carried over deliberately from the wizard, where the reasoning is
 * recorded on `blocker`: a disabled button tells somebody nothing. They
 * press the only control on the screen, nothing moves, and no text
 * anywhere says why — and on a phone the missing field is off-screen
 * above the sticky bar, so there is not even a greyed-out box to infer
 * from. The button stays live and pressing it *answers the question*.
 *
 * ## Derived, never stored
 *
 * Every field here is computed from current state on each render. An
 * "address is missing" message that outlives the address being chosen
 * reads as a second, new failure, and the cheapest way to never have
 * that bug is to have nothing to clear.
 */

/** The sections of the page, in the order they appear. */
export type SectionId = "contact" | "delivery" | "payment" | "summary";

export interface SectionState {
  id: SectionId;
  /** Nothing further is needed here. Drives the tick in the heading. */
  complete: boolean;
  /**
   * What is missing, in the customer's words — null when complete.
   * Phrased as an instruction rather than a diagnosis: "Choose where
   * this is going", not "No address selected".
   */
  outstanding: string | null;
}

export interface Readiness {
  sections: SectionState[];
  /** The first section with something missing, for scroll-and-explain. */
  firstOutstanding: SectionState | null;
  /** Whether Pay may actually create an order. */
  canPlace: boolean;
}

export function checkoutReadiness(input: {
  isSignedIn: boolean;
  hasAddress: boolean;
  /** No verified phone and none saved — see `needsContactPhone`. */
  needsContactPhone: boolean;
  contactPhone: string;
  /** A server quote has landed, so the figures on screen are real. */
  hasQuote: boolean;
  /** The quote priced at least one line. */
  hasSellableLines: boolean;
}): Readiness {
  /* Sign-in and the delivery contact share a section: they are one
     question from the customer's side — "who is this for and where does
     it go" — and splitting them put a sign-in panel and a phone field on
     two different screens of the old wizard. */
  const contactOutstanding = !input.isSignedIn
    ? "Sign in to continue — your delivery addresses live on your account."
    : !input.hasAddress
      ? "Choose where this is going."
      : input.needsContactPhone && input.contactPhone.trim().length === 0
        ? "Add a mobile number so the driver or store can reach you."
        : null;

  /* Delivery is never something the customer fills in — it is the
     consequence of what is in the basket. It reports rather than asks,
     and is "incomplete" only while there is nothing real to report:
     before the first quote lands, or when the quote could price nothing
     at all. */
  const deliveryOutstanding = !input.hasQuote
    ? "Working out how this reaches you…"
    : !input.hasSellableLines
      ? "Nothing in this basket can be delivered right now."
      : null;

  /* Payment always has a selection — the component defaults to one — so
     this section cannot be outstanding. It is in the list anyway so the
     page can draw all four headings uniformly, and so that adding a
     method that *does* need input later has an obvious home. */
  const sections: SectionState[] = [
    { id: "contact", complete: contactOutstanding === null, outstanding: contactOutstanding },
    { id: "delivery", complete: deliveryOutstanding === null, outstanding: deliveryOutstanding },
    { id: "payment", complete: true, outstanding: null },
    {
      id: "summary",
      complete: contactOutstanding === null && deliveryOutstanding === null,
      outstanding: null,
    },
  ];

  const firstOutstanding = sections.find((s) => s.outstanding !== null) ?? null;

  return {
    sections,
    firstOutstanding,
    /* Deliberately not `firstOutstanding === null`. The summary section
       has no question of its own and never reports outstanding, so
       reading placeability off that would be reading it off nothing.
       These are the conditions `POST /api/v1/checkout/order` itself
       requires, stated once here. */
    canPlace:
      input.isSignedIn &&
      input.hasAddress &&
      (!input.needsContactPhone || input.contactPhone.trim().length > 0) &&
      input.hasQuote &&
      input.hasSellableLines,
  };
}

/** The heading each section carries, and what it is for. */
export const SECTION_COPY: Record<SectionId, { title: string; detail: string }> = {
  contact: {
    title: "Where it goes",
    detail: "Serviceability and delivery time are decided on the exact spot, not the PIN code.",
  },
  delivery: {
    title: "How it reaches you",
    detail: "Your basket travels in separate shipments. Each keeps its own real promise.",
  },
  payment: {
    title: "How you pay",
    detail: "Quoin never holds card details.",
  },
  summary: {
    title: "Your order",
    detail: "Prices confirmed against the catalogue moments ago.",
  },
};
