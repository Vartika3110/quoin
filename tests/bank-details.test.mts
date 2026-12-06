import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";

const { BANK_DETAILS, BANK_DETAILS_ARE_SAMPLE, publishedBankDetails } =
  await import("@/lib/company");
const { isAccountNumberShaped, isIfscShaped, isVpaShaped } = await import(
  "@/lib/vendors/identifiers"
);

describe("publishedBankDetails — the guard", () => {
  it("withholds the details entirely while they are samples", () => {
    /* The whole point. A flag beside the object can be ignored by the
       next person writing a template, and the cost of ignoring it is a
       customer transferring real money into an account that is not
       Quoin's. A null cannot be rendered by accident. */
    if (BANK_DETAILS_ARE_SAMPLE) {
      assert.equal(publishedBankDetails(), null);
    } else {
      assert.notEqual(publishedBankDetails(), null);
    }
  });

  it("returns the details once the flag is cleared", () => {
    /* The flag is a module constant, so this asserts the rule rather
       than toggling it: whatever `publishedBankDetails` returns must be
       `BANK_DETAILS` itself when not sample, never a copy or a subset —
       a surface printing a partial account number is its own hazard. */
    const expected = BANK_DETAILS_ARE_SAMPLE ? null : BANK_DETAILS;
    assert.equal(publishedBankDetails(), expected);
  });
});

describe("BANK_DETAILS — the placeholders", () => {
  it("are shape-valid, so every surface lays out before the real values land", () => {
    assert.ok(isAccountNumberShaped(BANK_DETAILS.accountNumber));
    assert.ok(isIfscShaped(BANK_DETAILS.ifsc));
    if (BANK_DETAILS.upiVpa !== null) {
      assert.ok(isVpaShaped(BANK_DETAILS.upiVpa));
    }
  });

  it("are unmistakably not a real account while the flag is set", () => {
    /* Shape-valid and fake are both required, and they pull in opposite
       directions — this is the half that keeps the placeholders from
       looking plausible. */
    if (!BANK_DETAILS_ARE_SAMPLE) return;
    assert.match(BANK_DETAILS.accountNumber, /^0+$/);
    assert.match(BANK_DETAILS.ifsc, /^XXXX/);
    assert.match(BANK_DETAILS.accountName, /SAMPLE/);
    assert.match(BANK_DETAILS.bankName, /SAMPLE/);
    assert.match(BANK_DETAILS.branch, /SAMPLE/);
  });

  it("never carries a plausible account number while flagged", () => {
    /* An IFSC's first four characters are an allotted bank code. "XXXX"
       is not one, so this cannot collide with a real branch — which is
       the failure that would send money to a stranger rather than
       nowhere. */
    if (!BANK_DETAILS_ARE_SAMPLE) return;
    assert.notEqual(BANK_DETAILS.accountNumber.replace(/0/g, ""), BANK_DETAILS.accountNumber);
    assert.equal(BANK_DETAILS.ifsc.slice(0, 4), "XXXX");
  });
});
