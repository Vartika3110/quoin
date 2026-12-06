import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";

const { shipmentsFromQuote, shortLines, itemCount, fulfilmentOf } =
  await import("@/components/storefront/checkout/shipments");

type Quote = import("@/lib/data/checkout").Quote;
type QuoteLine = import("@/lib/data/checkout").QuoteLine;

function line(over: Partial<QuoteLine> & { variantId: string }): QuoteLine {
  return {
    productSlug: "angle-valve",
    title: "Angle valve",
    variantLabel: "Per Pc",
    requestedQty: 1,
    qty: 1,
    unitPricePaise: 2_900,
    mrpPaise: null,
    linePaise: 2_900,
    fulfilment: "SCHEDULED",
    issues: [],
    ...over,
  };
}

function quote(over: Partial<Quote> & { lines: QuoteLine[] }): Quote {
  return {
    unavailable: [],
    subtotalPaise: over.lines.reduce((s, l) => s + l.linePaise, 0),
    savingsPaise: 0,
    changed: false,
    ...over,
  };
}

describe("fulfilmentOf", () => {
  it("maps the quote's Prisma vocabulary to the storefront's", () => {
    assert.equal(fulfilmentOf("INSTANT"), "instant");
    assert.equal(fulfilmentOf("SCHEDULED"), "scheduled");
    assert.equal(fulfilmentOf("BOOKABLE"), "bookable");
    assert.equal(fulfilmentOf("MADE_TO_ORDER"), "made_to_order");
  });

  it("passes an already-converted value through", () => {
    assert.equal(fulfilmentOf("made_to_order"), "made_to_order");
  });

  it("returns null for anything it does not know", () => {
    /* Not a default. Bucketing an unclassifiable line into "instant"
       would invent an 18-minute promise for it. */
    assert.equal(fulfilmentOf("TELEPORTED"), null);
    assert.equal(fulfilmentOf(""), null);
  });
});

describe("shipmentsFromQuote — the money", () => {
  it("sums the quote's linePaise, never a snapshot price", () => {
    /* The bug this module exists for: a shipment showing ₹19,829 from
       stale cart snapshots beside an order total of ₹29. */
    const q = quote({
      lines: [
        line({ variantId: "v1", linePaise: 2_900 }),
        line({ variantId: "v2", linePaise: 1_980_000 }),
      ],
    });
    const { groups } = shipmentsFromQuote(q);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].subtotalPaise, 1_982_900);
  });

  it("makes the shipments add up to the quote's own subtotal", () => {
    /* The invariant that makes the screen trustworthy: what the
       shipments say and what the order total says cannot disagree. */
    const q = quote({
      lines: [
        line({ variantId: "v1", fulfilment: "INSTANT", linePaise: 10_000 }),
        line({ variantId: "v2", fulfilment: "SCHEDULED", linePaise: 2_900 }),
        line({ variantId: "v3", fulfilment: "MADE_TO_ORDER", linePaise: 50_000 }),
      ],
    });
    const { groups } = shipmentsFromQuote(q);
    const summed = groups.reduce((s, g) => s + g.subtotalPaise, 0);
    assert.equal(summed, q.subtotalPaise);
  });
});

describe("shipmentsFromQuote — the grouping", () => {
  it("orders shipments fastest-promise first", () => {
    const q = quote({
      lines: [
        line({ variantId: "v1", fulfilment: "BOOKABLE" }),
        line({ variantId: "v2", fulfilment: "MADE_TO_ORDER" }),
        line({ variantId: "v3", fulfilment: "INSTANT" }),
        line({ variantId: "v4", fulfilment: "SCHEDULED" }),
      ],
    });
    assert.deepEqual(
      shipmentsFromQuote(q).groups.map((g) => g.fulfilment),
      ["instant", "scheduled", "made_to_order", "bookable"],
    );
  });

  it("emits no group for a fulfilment nothing in the basket uses", () => {
    const q = quote({ lines: [line({ variantId: "v1", fulfilment: "SCHEDULED" })] });
    assert.deepEqual(
      shipmentsFromQuote(q).groups.map((g) => g.fulfilment),
      ["scheduled"],
    );
  });

  it("drops a line whose fulfilment it cannot classify", () => {
    const q = quote({
      lines: [
        line({ variantId: "v1", fulfilment: "SCHEDULED", linePaise: 2_900 }),
        line({ variantId: "v2", fulfilment: "TELEPORTED", linePaise: 999 }),
      ],
    });
    const { groups } = shipmentsFromQuote(q);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].subtotalPaise, 2_900);
  });
});

describe("shipmentsFromQuote — what was dropped", () => {
  it("reports lines the catalogue could not price", () => {
    const q = quote({
      lines: [line({ variantId: "v1" })],
      unavailable: [{ productSlug: "retired-tap", variantId: "v9" }],
    });
    const { dropped } = shipmentsFromQuote(q);
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0].variantId, "v9");
  });

  it("names a dropped line from the cart, since the quote cannot name it", () => {
    const q = quote({
      lines: [],
      unavailable: [{ productSlug: "retired-tap", variantId: "v9" }],
    });
    const titles = new Map([["v9", "Jaquar angle valve"]]);
    assert.equal(shipmentsFromQuote(q, titles).dropped[0].title, "Jaquar angle valve");
  });

  it("falls back to the slug rather than rendering nothing", () => {
    const q = quote({
      lines: [],
      unavailable: [{ productSlug: "retired-tap", variantId: "v9" }],
    });
    assert.equal(shipmentsFromQuote(q).dropped[0].title, "retired-tap");
  });

  it("keeps dropped lines out of every shipment and every subtotal", () => {
    const q = quote({
      lines: [line({ variantId: "v1", linePaise: 2_900 })],
      unavailable: [{ productSlug: "retired-tap", variantId: "v9" }],
    });
    const { groups } = shipmentsFromQuote(q);
    assert.equal(groups.reduce((s, g) => s + g.subtotalPaise, 0), 2_900);
    assert.ok(groups.every((g) => g.lines.every((l) => l.variantId !== "v9")));
  });
});

describe("shortLines — kept in, deliberately", () => {
  it("reports an out-of-stock line without removing it", () => {
    /* An out_of_stock line IS priced and IS in subtotalPaise. Lifting it
       out the way Blinkit does would leave the shipments no longer
       summing to the order total — a worse bug than the one being
       fixed. So it is reported where it sits. */
    const q = quote({
      lines: [
        line({ variantId: "v1", linePaise: 2_900 }),
        line({ variantId: "v2", linePaise: 5_000, issues: ["out_of_stock"] }),
      ],
    });
    assert.deepEqual(shortLines(q).map((l) => l.variantId), ["v2"]);

    const { groups } = shipmentsFromQuote(q);
    assert.equal(groups.reduce((s, g) => s + g.subtotalPaise, 0), q.subtotalPaise);
  });

  it("reports nothing when every line is in stock", () => {
    const q = quote({ lines: [line({ variantId: "v1" })] });
    assert.deepEqual(shortLines(q), []);
  });
});

describe("itemCount", () => {
  it("counts pieces, not lines", () => {
    /* "2 items" beside a shipment holding 1 line of qty 2 was counting
       lines. Pieces is what a customer means. */
    const q = quote({
      lines: [
        line({ variantId: "v1", qty: 2, linePaise: 5_800 }),
        line({ variantId: "v2", qty: 3, linePaise: 8_700 }),
      ],
    });
    assert.equal(itemCount(shipmentsFromQuote(q).groups[0]), 5);
  });
});
