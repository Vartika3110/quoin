import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";

const { checkoutReadiness, SECTION_COPY } = await import(
  "@/components/storefront/checkout/sections"
);

/** Everything finished — each test spoils exactly one thing. */
const READY = {
  isSignedIn: true,
  hasAddress: true,
  needsContactPhone: false,
  contactPhone: "",
  hasQuote: true,
  hasSellableLines: true,
};

describe("checkoutReadiness — a finished page", () => {
  it("can place the order", () => {
    assert.equal(checkoutReadiness(READY).canPlace, true);
  });

  it("has nothing outstanding", () => {
    assert.equal(checkoutReadiness(READY).firstOutstanding, null);
  });

  it("marks every section complete", () => {
    assert.ok(checkoutReadiness(READY).sections.every((s) => s.complete));
  });
});

describe("checkoutReadiness — what stops a place", () => {
  it("refuses when signed out, and says to sign in", () => {
    const r = checkoutReadiness({ ...READY, isSignedIn: false });
    assert.equal(r.canPlace, false);
    assert.equal(r.firstOutstanding?.id, "contact");
    assert.match(r.firstOutstanding!.outstanding!, /Sign in/);
  });

  it("refuses without an address", () => {
    const r = checkoutReadiness({ ...READY, hasAddress: false });
    assert.equal(r.canPlace, false);
    assert.equal(r.firstOutstanding?.id, "contact");
    assert.match(r.firstOutstanding!.outstanding!, /where this is going/);
  });

  it("refuses when a contact phone is needed and blank", () => {
    const r = checkoutReadiness({ ...READY, needsContactPhone: true, contactPhone: "  " });
    assert.equal(r.canPlace, false);
    assert.match(r.firstOutstanding!.outstanding!, /mobile number/);
  });

  it("accepts a contact phone once it is typed", () => {
    const r = checkoutReadiness({
      ...READY,
      needsContactPhone: true,
      contactPhone: "98765 43210",
    });
    assert.equal(r.canPlace, true);
  });

  it("ignores the phone entirely when one is not needed", () => {
    /* `needsContactPhone` false means a verified or saved number already
       exists. A blank field must not block an order that has one. */
    const r = checkoutReadiness({ ...READY, needsContactPhone: false, contactPhone: "" });
    assert.equal(r.canPlace, true);
  });

  it("refuses before the first quote has landed", () => {
    /* The figures on screen would be the cart's own stale snapshots —
       the bug `shipments.ts` exists for. Nothing may be ordered against
       a price the server has not confirmed. */
    const r = checkoutReadiness({ ...READY, hasQuote: false });
    assert.equal(r.canPlace, false);
    assert.equal(r.firstOutstanding?.id, "delivery");
  });

  it("refuses when the quote could price nothing", () => {
    const r = checkoutReadiness({ ...READY, hasSellableLines: false });
    assert.equal(r.canPlace, false);
    assert.match(r.firstOutstanding!.outstanding!, /Nothing in this basket/);
  });
});

describe("checkoutReadiness — ordering of complaints", () => {
  it("reports contact before delivery when both are unfinished", () => {
    /* One page means the customer may fill it in any order, but when
       several things are missing the scroll has to go somewhere. Top of
       the page first, so Pay walks them down it rather than around it. */
    const r = checkoutReadiness({
      ...READY,
      isSignedIn: false,
      hasAddress: false,
      hasQuote: false,
    });
    assert.equal(r.firstOutstanding?.id, "contact");
  });
});

describe("checkoutReadiness — the sections themselves", () => {
  it("always returns all four, in page order", () => {
    assert.deepEqual(
      checkoutReadiness(READY).sections.map((s) => s.id),
      ["contact", "delivery", "payment", "summary"],
    );
  });

  it("never reports payment as outstanding — it always has a selection", () => {
    const r = checkoutReadiness({ ...READY, isSignedIn: false, hasQuote: false });
    const payment = r.sections.find((s) => s.id === "payment")!;
    assert.equal(payment.outstanding, null);
    assert.equal(payment.complete, true);
  });

  it("does not read canPlace off firstOutstanding", () => {
    /* The summary section has no question of its own and never reports
       outstanding, so a `firstOutstanding === null` shortcut would call
       an unfinished page placeable. This is the regression guard. */
    const r = checkoutReadiness({ ...READY, hasAddress: false });
    const summary = r.sections.find((s) => s.id === "summary")!;
    assert.equal(summary.outstanding, null);
    assert.equal(r.canPlace, false);
  });

  it("has copy for every section id", () => {
    for (const section of checkoutReadiness(READY).sections) {
      assert.ok(SECTION_COPY[section.id].title.length > 0);
      assert.ok(SECTION_COPY[section.id].detail.length > 0);
    }
  });
});
