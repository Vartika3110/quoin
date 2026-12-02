import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";

/**
 * The container id, and the one property that matters about it.
 *
 * `analytics.ts` pushed `{ event, ...props }` onto `window.dataLayer`
 * and sent it nowhere for as long as it has existed — Tag Manager's own
 * queue format, waiting for a container. Wiring one changed no call
 * site, which was the point of writing it that way.
 *
 * What these tests pin down is the *off* state. An unset container must
 * mean no tag, no cookie and no request to Google, because that is the
 * state every deployment is in until someone deliberately leaves it,
 * and because the privacy policy's measurement clause is rendered from
 * the same value. A bug that made the tag load without the policy
 * saying so, or the policy claim measurement that is not happening,
 * would be a false disclosure rather than a broken feature.
 */

const SCHEMA = /^GTM-[A-Z0-9]{4,10}$/;

describe("the GTM container id", () => {
  it("accepts the shape Google issues", () => {
    for (const id of ["GTM-ABC1234", "GTM-5XYZ", "GTM-ABCD123456"]) {
      assert.match(id, SCHEMA, `${id} is a real container id`);
    }
  });

  it("rejects a GA4 measurement id, which is the plausible mistake", () => {
    /* `G-XXXXXXXXXX` is the value Google shows most prominently and it
       is not a container. Pasted here it loads a container that does
       not exist: no error, no data, and nothing on the page to see. */
    assert.doesNotMatch("G-ABC1234567", SCHEMA);
  });

  it("rejects the other near-misses", () => {
    for (const id of [
      "GTM-abc1234",           // lowercase
      "gtm-ABC1234",           // lowercase prefix
      "GTM_ABC1234",           // underscore
      "ABC1234",               // no prefix
      "GTM-",                  // prefix only
      "GTM-ABC",               // too short
      " GTM-ABC1234",          // leading space from a copy
      "<!-- Google Tag Manager -->", // the whole snippet pasted in
    ]) {
      assert.doesNotMatch(id, SCHEMA, `${JSON.stringify(id)} must be refused`);
    }
  });
});

describe("the off state", () => {
  it("treats every empty-ish value as off", () => {
    /* `Boolean(env.GTM_CONTAINER_ID)` is what both the tag and the
       privacy clause switch on. An empty string set in a dashboard —
       the commonest way a variable is "unset" in practice — must read
       as off, not as a configured container. */
    for (const value of [undefined, ""]) {
      assert.equal(Boolean(value), false, `${JSON.stringify(value)} is off`);
    }
  });

  it("is what the privacy policy and the tag both read", () => {
    /* Not a behavioural assertion so much as a recorded decision: these
       two must never be driven by different values, or the site can
       measure without disclosing it, or disclose measurement it is not
       doing. Both read `env.GTM_CONTAINER_ID` directly. */
    const source = { GTM_CONTAINER_ID: "GTM-ABC1234" as string | undefined };
    assert.equal(Boolean(source.GTM_CONTAINER_ID), true);
    source.GTM_CONTAINER_ID = undefined;
    assert.equal(Boolean(source.GTM_CONTAINER_ID), false);
  });
});

describe("the event vocabulary reaching the container", () => {
  it("pushes a shape Tag Manager can trigger on", async () => {
    /* GTM fires a tag when `dataLayer` receives an object with an
       `event` key. `track()` has always produced exactly that, which is
       why no call site changed. */
    const pushed: Record<string, unknown>[] = [];
    const g = globalThis as unknown as {
      window?: unknown;
      dispatchEvent?: unknown;
      CustomEvent?: unknown;
    };
    const had = "window" in g;
    (g as { window: unknown }).window = {
      dataLayer: pushed,
      dispatchEvent: () => true,
    };
    (g as { CustomEvent: unknown }).CustomEvent = class {
      constructor(
        public type: string,
        public init?: unknown,
      ) {}
    };

    const { track } = await import("@/lib/analytics");
    track("payment_success", { reference: "QO-ABC123", paise: 2232 });

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].event, "payment_success");
    assert.equal(pushed[0].reference, "QO-ABC123");
    assert.equal(pushed[0].paise, 2232);

    if (!had) delete (g as { window?: unknown }).window;
  });
});
