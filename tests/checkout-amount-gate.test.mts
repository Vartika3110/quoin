import assert from "node:assert/strict";
import { describe, it } from "node:test";

/* env.ts validates at import time. `amount-gate.ts` only reaches
   `formatPrice` in `@/lib/types/catalog`, which is env-free — these are
   set for the same reason tests/checkout-confirmation.test.mts sets them:
   so the file stays safe if that import chain ever grows. */
process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";

const { amountGate, priceMoves } = await import(
  "@/components/storefront/checkout/amount-gate"
);
type Quote = import("@/lib/data/checkout").Quote;
type QuoteLine = import("@/lib/data/checkout").QuoteLine;

const REF = "QO12345678";

/** A quote line with everything irrelevant to a price diff defaulted. */
function line(over: Partial<QuoteLine> & { variantId: string }): QuoteLine {
  return {
    productSlug: "angle-valve",
    title: "Angle valve",
    variantLabel: "Per Pc",
    requestedQty: 1,
    qty: 1,
    unitPricePaise: 79_500,
    mrpPaise: null,
    linePaise: 79_500,
    fulfilment: "SCHEDULED",
    issues: [],
    ...over,
  };
}

function quote(lines: QuoteLine[]): Quote {
  return {
    lines,
    unavailable: [],
    subtotalPaise: lines.reduce((s, l) => s + l.linePaise, 0),
    savingsPaise: 0,
    changed: false,
  };
}

describe("amountGate — the figures agree", () => {
  it("proceeds when the gateway will ask for exactly what the button said", () => {
    const verdict = amountGate({
      shownPaise: 980_000,
      chargePaise: 980_000,
      reference: REF,
    });
    assert.equal(verdict.kind, "proceed");
  });

  it("proceeds on a free basket rather than treating zero as missing", () => {
    /* 0 === 0 has to pass. A `!shownPaise` style check would read an
       empty figure as absent and block, which is the opposite verdict. */
    const verdict = amountGate({ shownPaise: 0, chargePaise: 0, reference: REF });
    assert.equal(verdict.kind, "proceed");
  });

  it("compares paise exactly — one paise apart is not agreement", () => {
    const verdict = amountGate({
      shownPaise: 980_000,
      chargePaise: 980_001,
      reference: REF,
    });
    assert.equal(verdict.kind, "reprice");
  });
});

describe("amountGate — the price went up", () => {
  const verdict = amountGate({
    shownPaise: 980_000,
    chargePaise: 1_040_000,
    reference: REF,
  });

  it("refuses to open the gateway", () => {
    assert.equal(verdict.kind, "reprice");
  });

  it("names both figures, so the customer can see what moved", () => {
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.match(verdict.message, /₹10,400/);
    assert.match(verdict.message, /₹9,800/);
  });

  it("says the price went up, not merely that it changed", () => {
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.match(verdict.message, /gone up/);
  });

  it("states plainly that no money has moved", () => {
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.match(verdict.message, /Nothing has been charged/);
  });

  it("names the order, because the order exists and is saved", () => {
    /* The order is written before this gate ever runs. A message that
       implied otherwise would send a customer who has an order looking
       for one that they think they do not. */
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.match(verdict.message, new RegExp(REF));
    assert.match(verdict.message, /saved/);
  });

  it("tells them what pressing Pay again will now cost", () => {
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.match(verdict.message, /press Pay again to pay ₹10,400/);
  });

  it("carries both figures as numbers, for the analytics event", () => {
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.equal(verdict.shownPaise, 980_000);
    assert.equal(verdict.chargePaise, 1_040_000);
  });
});

describe("amountGate — the price came down", () => {
  const verdict = amountGate({
    shownPaise: 1_040_000,
    chargePaise: 980_000,
    reference: REF,
  });

  it("still refuses, because it is still not the basket they reviewed", () => {
    assert.equal(verdict.kind, "reprice");
  });

  it("says it came down rather than claiming a rise", () => {
    assert.equal(verdict.kind, "reprice");
    if (verdict.kind !== "reprice") return;
    assert.match(verdict.message, /come down/);
    assert.doesNotMatch(verdict.message, /gone up/);
  });
});

describe("priceMoves", () => {
  it("reports nothing when there is no previous quote", () => {
    /* The first quote a browser sees has no predecessor. Reporting every
       line as changed on arrival is both wrong and the kind of warning
       people learn to click past. */
    assert.deepEqual(priceMoves(null, quote([line({ variantId: "v1" })])), []);
  });

  it("reports nothing when every price held", () => {
    const before = quote([line({ variantId: "v1" }), line({ variantId: "v2" })]);
    const after = quote([line({ variantId: "v1" }), line({ variantId: "v2" })]);
    assert.deepEqual(priceMoves(before, after), []);
  });

  it("names the line, both prices, and the direction when one moves", () => {
    const before = quote([line({ variantId: "v1", unitPricePaise: 79_500 })]);
    const after = quote([
      line({ variantId: "v1", unitPricePaise: 84_000, title: "Angle valve" }),
    ]);
    const moves = priceMoves(before, after);
    assert.equal(moves.length, 1);
    assert.equal(moves[0].variantId, "v1");
    assert.equal(moves[0].title, "Angle valve");
    assert.equal(moves[0].fromPaise, 79_500);
    assert.equal(moves[0].toPaise, 84_000);
  });

  it("matches on variantId, not on position", () => {
    /* Nothing guarantees line order between two quotes. Comparing by
       index would report two spurious moves for a simple re-ordering. */
    const before = quote([
      line({ variantId: "v1", unitPricePaise: 10_000 }),
      line({ variantId: "v2", unitPricePaise: 20_000 }),
    ]);
    const after = quote([
      line({ variantId: "v2", unitPricePaise: 20_000 }),
      line({ variantId: "v1", unitPricePaise: 10_000 }),
    ]);
    assert.deepEqual(priceMoves(before, after), []);
  });

  it("ignores a line that is new in the second quote", () => {
    const before = quote([line({ variantId: "v1" })]);
    const after = quote([line({ variantId: "v1" }), line({ variantId: "v2" })]);
    assert.deepEqual(priceMoves(before, after), []);
  });

  it("ignores a line that has gone away — that is unavailable, not a move", () => {
    const before = quote([line({ variantId: "v1" }), line({ variantId: "v2" })]);
    const after = quote([line({ variantId: "v1" })]);
    assert.deepEqual(priceMoves(before, after), []);
  });

  it("does not mistake a quantity normalisation for a price change", () => {
    /* Marble snapped from 23 sq.ft. to 25 changes `linePaise` and leaves
       `unitPricePaise` alone. Diffing the line total would call that a
       price move; diffing the unit price correctly does not. */
    const before = quote([
      line({ variantId: "v1", qty: 23, unitPricePaise: 10_000, linePaise: 230_000 }),
    ]);
    const after = quote([
      line({ variantId: "v1", qty: 25, unitPricePaise: 10_000, linePaise: 250_000 }),
    ]);
    assert.deepEqual(priceMoves(before, after), []);
  });

  it("reports every line that moved, not just the first", () => {
    const before = quote([
      line({ variantId: "v1", unitPricePaise: 10_000 }),
      line({ variantId: "v2", unitPricePaise: 20_000 }),
      line({ variantId: "v3", unitPricePaise: 30_000 }),
    ]);
    const after = quote([
      line({ variantId: "v1", unitPricePaise: 11_000 }),
      line({ variantId: "v2", unitPricePaise: 20_000 }),
      line({ variantId: "v3", unitPricePaise: 29_000 }),
    ]);
    const moves = priceMoves(before, after);
    assert.deepEqual(
      moves.map((m) => m.variantId),
      ["v1", "v3"],
    );
  });
});

describe("amountGate — what it is deliberately not", () => {
  it("does not look at Quote.changed, so a permanently adjusted basket is payable", () => {
    /* Marble is sold in 20 sq.ft. minimums stepping by 5, so a request for
       23 is normalised to 25 on *every* quote and `Quote.changed` is true
       for ever. Gating on that flag would make such a basket impossible to
       pay for — press Pay, blocked, press Pay, blocked. The gate's inputs
       are two amounts and a reference; there is no flag it could read. */
    const verdict = amountGate({
      shownPaise: 250_000,
      chargePaise: 250_000,
      reference: REF,
    });
    assert.equal(verdict.kind, "proceed");
  });
});
