import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";
process.env.SITE_URL ??= "https://www.quoin.co.in";

const { organizationSchema } = await import("@/lib/seo");
const { COMPANY, COMPANY_DETAILS_ARE_SAMPLE } = await import("@/lib/company");

/**
 * The block as a bag of fields.
 *
 * `organizationSchema()` returns a precisely-typed literal, which is
 * right for the application and awkward for a test that wants to assert
 * a key is *absent*. Reading it through an index signature keeps the
 * "deliberately absent" assertions honest without `any`.
 */
type Json = Record<string, unknown>;
const schema = (): Json => organizationSchema() as unknown as Json;

/**
 * The business block, and the one way it can quietly become a lie.
 *
 * This markup exists to tell a search engine that the Quoin selling
 * cement in Multan Nagar is not the Quoin pouring drinks at Novotel
 * Aerocity — the one with 648 reviews and a knowledge panel. An address
 * and a telephone are the strongest signals available for that without
 * a Google Business Profile.
 *
 * Which means the failure that matters is not a missing field. It is a
 * field that still says something true of last year. `company.ts` holds
 * the address as one string because that is what a legal page prints;
 * `seo.ts` holds it split because that is what schema.org parses. Two
 * representations of one fact drift, and the drift is invisible — the
 * page still renders, the markup still validates, and it describes a
 * company that has moved.
 *
 * So every structured part is asserted to appear in the string it was
 * split from. Correcting the address in one file fails the suite until
 * it is corrected in both.
 */

describe("the LocalBusiness block", () => {
  const s = schema();

  it("is a LocalBusiness, which is what carries an address at all", () => {
    assert.equal(s["@type"], "LocalBusiness");
    assert.equal(s["@context"], "https://schema.org");
  });

  it("carries a stable @id, so other markup can point at this entity", () => {
    const id = String(s["@id"]);
    assert.match(id, /#business$/);
    assert.ok(id.startsWith("https://"), "must be absolute");
  });

  it("publishes the real legal name and trading name", () => {
    /* Both, and they differ: a search engine matching a GST filing or a
       directory entry looks for the legal one; a human reads the other. */
    assert.equal(s.legalName, COMPANY.legalName);
    assert.equal(s.name, COMPANY.tradingName);
    assert.notEqual(COMPANY.legalName, COMPANY.tradingName);
  });

  it("publishes the same phone and email the footer already shows", () => {
    /* Withholding from a crawler what the footer states is not caution. */
    assert.equal(s.telephone, COMPANY.supportPhone);
    assert.equal(s.email, COMPANY.supportEmail);
  });
});

describe("the address, against the one company.ts holds", () => {
  const s = schema();
  const address = s.address as Record<string, string>;
  /* Compared with punctuation and case removed: the legal string uses
     commas and the structured parts do not, and neither difference is
     a disagreement about where the company is. */
  const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const registered = normalise(COMPANY.registeredAddress);

  it("is a PostalAddress with the parts schema.org expects", () => {
    assert.equal(address["@type"], "PostalAddress");
    for (const key of [
      "streetAddress",
      "addressLocality",
      "addressRegion",
      "postalCode",
      "addressCountry",
    ]) {
      assert.ok(address[key], `${key} must be set`);
    }
  });

  it("agrees with COMPANY.registeredAddress on every part of it", () => {
    /* The regression this file exists for. */
    for (const key of ["streetAddress", "addressLocality", "postalCode"]) {
      assert.ok(
        registered.includes(normalise(address[key])),
        `${key} is "${address[key]}", which does not appear in ` +
          `COMPANY.registeredAddress ("${COMPANY.registeredAddress}"). ` +
          `One of the two has been changed without the other.`,
      );
    }
  });

  it("uses the country code, not the country name", () => {
    /* `addressCountry` takes ISO 3166-1 alpha-2. "India" is accepted by
       some consumers and ignored by others. */
    assert.equal(address.addressCountry, "IN");
  });

  it("says where Quoin actually delivers", () => {
    assert.equal((s.areaServed as Record<string, string>)["@type"], "City");
    assert.match((s.areaServed as Record<string, string>).name, /Delhi/);
  });
});

describe("opening hours", () => {
  const s = schema();

  it("is in schema.org's notation, not the prose the footer shows", () => {
    assert.match(
      String(s.openingHours),
      /^(Mo|Tu|We|Th|Fr|Sa|Su)(-(Mo|Tu|We|Th|Fr|Sa|Su))? \d{2}:\d{2}-\d{2}:\d{2}$/,
    );
  });

  it("says the same thing as COMPANY.supportHours", () => {
    /* "Mon–Sun, 9am–9pm" and "Mo-Su 09:00-21:00" are one fact in two
       notations, and the prose one is what a customer reads in three
       places. If somebody shortens the hours, this fails rather than
       leaving a crawler told the old ones. */
    const hours = COMPANY.supportHours.toLowerCase();
    assert.match(hours, /mon.*sun/, "expected a Mon–Sun range");
    assert.ok(hours.includes("9am"), "expected a 9am open");
    assert.ok(hours.includes("9pm"), "expected a 9pm close");
    assert.equal(s.openingHours, "Mo-Su 09:00-21:00");
  });
});

describe("what is deliberately absent", () => {
  const s = schema();

  it("invents no social profiles, coordinates or price range", () => {
    /* The rule the old thin block was written under, kept: an
       incomplete entry is honest, an invented one is a false statement
       about a real company. Each of these belongs here the day the fact
       exists — and not a day earlier. */
    for (const key of ["sameAs", "geo", "priceRange", "aggregateRating"]) {
      assert.equal(s[key], undefined, `${key} must not be guessed at`);
    }
  });

  it("only publishes any of this because the details are real", () => {
    /* If the sample flag is ever turned back on, this block would be
       publishing placeholder company details as structured data — which
       is worse than publishing none, because a crawler keeps them. */
    assert.equal(COMPANY_DETAILS_ARE_SAMPLE, false);
  });
});
