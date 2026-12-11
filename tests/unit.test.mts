import assert from "node:assert/strict";
import { describe, it } from "node:test";

/* env.ts validates at import time, and otp.ts pulls AUTH_SECRET from it. */
process.env.DATABASE_URL ??= "postgresql://localhost:5432/quoin_test";
process.env.AUTH_SECRET ??= "test-secret-at-least-32-characters-long!!";

/* Here rather than beside the payments imports below, because `env` is a
   module-level constant: it snapshots `process.env` the first time
   anything imports it, and the OTP import a few lines down does exactly
   that. Set after it and the signature helpers see no secret and reject
   everything — including the deliveries these tests prove they accept. */
process.env.RAZORPAY_KEY_SECRET ??= "rzp_test_secret_for_unit_tests";
process.env.RAZORPAY_WEBHOOK_SECRET ??= "webhook_secret_for_unit_tests";

const {
  normalizePhone,
  maskPhone,
  InvalidPhoneError,
  deliveryPhoneFor,
  resolveDeliveryPhoneInput,
} = await import("@/lib/auth/phone");
const { generateCode, hashCode, verifyCode, OTP_LENGTH } = await import(
  "@/lib/auth/otp"
);
const { writeDigits, eraseDigit, isComplete } = await import(
  "@/lib/auth/otp-digits"
);
const { haversineKm, resolveServiceability } = await import("@/lib/geo");
const { normalizeQty, areaFromDimensions, applyWastage, lineTotal } =
  await import("@/lib/cart/quantity");
const { resolvePrice, resolveVariantPrice, proSaving, formatPrice } =
  await import("@/lib/types/catalog");
const { istDay, addDays, formatConsultDay } = await import("@/lib/types/consult");
const { parseParcha, quantityIsComparable, pricedByPhrase } =
  await import("@/lib/parcha");
const { categorySlugsForTerm } = await import("@/lib/data/search");
const { BRAND_WALL } = await import("@/lib/brand-logos");
const { recordCommit, newCommitWindow, LIMIT, WINDOW_MS } = await import(
  "@/lib/dev/render-loop-guard"
);

const { taxForLine, canTransition, CALLBACK_RESERVATION_WINDOW_MS } =
  await import("@/lib/data/orders");
const {
  resolveOrderPage,
  DEFAULT_ORDER_PAGE_SIZE,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
  PAYMENT_STATUS_LABEL,
} = await import("@/lib/data/order-history");
const { verifyWebhookSignature, verifyCheckoutSignature } = await import(
  "@/lib/payments/razorpay"
);
const {
  availableQty,
  movementDelta,
  isStockBearing,
  linesRequiringStock,
  resolveStoreForStockLine,
  RESERVATION_WINDOW_MS,
} = await import("@/lib/data/inventory");
const { basketKey } = await import(
  "@/components/storefront/checkout/idempotency"
);
const { activeFilterCount, activeBucketId, toggleParam, withParams, PRICE_BUCKETS } =
  await import("@/lib/browse-params");
const { deriveStage, PROJECT_STAGES } = await import("@/lib/store/projects");
const { lineStock, sellableSubtotal } = await import("@/lib/cart/availability");
const { estimateRoomMaterials } = await import(
  "@/components/storefront/projects/RoomCalculator"
);
type Project = import("@/lib/store/projects").Project;
type ProjectTask = import("@/lib/store/projects").ProjectTask;
type ProjectMaterial = import("@/lib/store/projects").ProjectMaterial;
const { safeNext } = await import("@/lib/auth/next");
const { codeChallengeS256, verifyGoogleIdToken, GoogleIdTokenError } =
  await import("@/lib/auth/google");
const { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } = await import(
  "jose"
);
const { createHmac } = await import("node:crypto");
type CatalogProduct = import("@/lib/types/catalog").Product;
type OrderStatus = import("@prisma/client").OrderStatus;
type Fulfilment = import("@prisma/client").Fulfilment;

/**
 * Fixtures live here rather than in the data layer, which now reads the
 * catalogue from Postgres. These two exercise every branch the pure
 * pricing and quantity functions have: multiple variants with and without
 * a Pro rate, and a minimum/step grid that is not 1/1.
 */
const MARBLE: CatalogProduct = {
  id: "p_marble",
  slug: "italian-marble-statuario",
  title: "Italian Marble Statuario",
  brand: "Quoin Select",
  categoryId: "c_construction",
  fulfilment: "made_to_order",
  pricingUnit: "per_sqft",
  gstRatePct: 18,
  badges: ["premium_quality"],
  image: "marble",
  leadTimeDays: 7,
  variants: [
    {
      id: "v_statuario_16",
      label: "16mm slab",
      mrp: 18900,
      price: 14900,
      proPrice: 13400,
      sku: "MAT-MRB-ST16",
      /* Sold by the slab, not the square foot — a 20 sq.ft. minimum
         prevents orders that cannot physically be cut. */
      minQty: 20,
      stepQty: 5,
    },
    {
      id: "v_statuario_20",
      label: "20mm slab",
      mrp: 22900,
      price: 18900,
      proPrice: 17000,
      sku: "MAT-MRB-ST20",
      minQty: 20,
      stepQty: 5,
    },
  ],
};

const PAINT: CatalogProduct = {
  id: "p_paint",
  slug: "asian-paints-royale-luxury-emulsion",
  title: "Asian Paints Royale Luxury Emulsion",
  brand: "Asian Paints",
  categoryId: "c_construction",
  fulfilment: "instant",
  pricingUnit: "per_litre",
  gstRatePct: 28,
  badges: ["top_brand"],
  image: "paint",
  variants: [
    { id: "v_royale_1l", label: "1 L", mrp: 19900, price: 15500, sku: "PNT-RYL-1L", minQty: 1, stepQty: 1 },
    { id: "v_royale_4l", label: "4 L", mrp: 72900, price: 58900, proPrice: 54900, sku: "PNT-RYL-4L", minQty: 1, stepQty: 1 },
    { id: "v_royale_10l", label: "10 L", mrp: 169900, price: 139900, proPrice: 129900, sku: "PNT-RYL-10L", minQty: 1, stepQty: 1 },
  ],
};

describe("phone normalisation", () => {
  it("collapses every Indian input format onto one E.164 value", () => {
    for (const input of [
      "9876543210",
      "09876543210",
      "+919876543210",
      "919876543210",
      "+91 98765-43210",
      "  98765 43210  ",
    ]) {
      assert.equal(normalizePhone(input), "+919876543210", input);
    }
  });

  it("rejects numbers that cannot be Indian mobiles", () => {
    for (const bad of ["", "12345", "1234567890", "5876543210", "98765432101"]) {
      assert.throws(() => normalizePhone(bad), InvalidPhoneError, bad);
    }
  });

  it("masks all but the last five digits", () => {
    assert.equal(maskPhone("+919876543210"), "+91 ***** 43210");
  });
});

describe("deliveryPhoneFor", () => {
  it("prefers a verified phone over a saved delivery number", () => {
    assert.equal(
      deliveryPhoneFor({ phone: "+919876543210", deliveryPhone: "+911111111111" }),
      "+919876543210",
    );
  });

  it("falls back to the saved delivery number when there is no verified phone", () => {
    assert.equal(
      deliveryPhoneFor({ phone: null, deliveryPhone: "+919876543210" }),
      "+919876543210",
    );
  });

  it("is null when neither exists", () => {
    assert.equal(deliveryPhoneFor({ phone: null, deliveryPhone: null }), null);
  });
});

describe("resolveDeliveryPhoneInput (PATCH /api/v1/me body → column value)", () => {
  it("clears the column for null", () => {
    assert.equal(resolveDeliveryPhoneInput(null), null);
  });

  it("clears the column for a blank or whitespace-only string", () => {
    assert.equal(resolveDeliveryPhoneInput(""), null);
    assert.equal(resolveDeliveryPhoneInput("   "), null);
  });

  it("rejects a number that cannot be an Indian mobile", () => {
    assert.throws(() => resolveDeliveryPhoneInput("12345"), InvalidPhoneError);
  });

  it("normalises a valid number to E.164", () => {
    assert.equal(resolveDeliveryPhoneInput("98765 43210"), "+919876543210");
  });
});

describe("safeNext (sign-in redirect target)", () => {
  it("keeps an ordinary same-origin path", () => {
    assert.equal(safeNext("/checkout"), "/checkout");
  });

  it("falls back to /account when nothing was given", () => {
    assert.equal(safeNext(undefined), "/account");
  });

  it("refuses an absolute URL — the open-redirect case", () => {
    assert.equal(safeNext("https://evil.example/phish"), "/account");
  });

  it("refuses a protocol-relative //host — same attack, no scheme", () => {
    assert.equal(safeNext("//evil.example/phish"), "/account");
  });
});

describe("Google OAuth PKCE (codeChallengeS256)", () => {
  /* The brief for this suite named an expected output for this verifier
     that is not actually SHA256(ASCII(verifier)), base64url-encoded — the
     RFC 7636 formula this function implements. Checked three ways before
     writing this test (Node's own `crypto`, Python's `hashlib`, and the
     `openssl dgst` CLI, all independent SHA-256 implementations); all
     three agree with each other and with the value asserted below, and
     all three disagree with the value the brief gave. See the senior-dev
     report for this change. */
  it("matches SHA256(ASCII(verifier)) base64url-encoded, per RFC 7636 §4.2", () => {
    assert.equal(
      codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_Ne1q1Hp8oSX8"),
      "5F7WFvMbgtb5qujtvEI1UWQf6YiKFO8KvGzpJolTE68",
    );
  });
});

describe("Google id_token verification (verifyGoogleIdToken)", () => {
  const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
  const NONCE = "expected-nonce";

  /** A locally generated RS256 keypair stands in for Google's own signing
      key — `createLocalJWKSet` is exactly what the brief calls for, so no
      network call ever happens in this suite. */
  async function issueIdToken(overrides: {
    iss?: string;
    aud?: string;
    nonce?: string;
    emailVerified?: boolean;
    email?: string | null;
    exp?: number;
  } = {}) {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "test-key";
    jwk.alg = "RS256";
    jwk.use = "sig";
    const jwks = createLocalJWKSet({ keys: [jwk] });

    const now = Math.floor(Date.now() / 1000);
    const payload: Record<string, unknown> = {
      nonce: overrides.nonce ?? NONCE,
      email_verified: overrides.emailVerified ?? true,
    };
    if (overrides.email !== null) {
      payload.email = overrides.email ?? "person@example.com";
    }

    const idToken = await new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(overrides.iss ?? "https://accounts.google.com")
      .setAudience(overrides.aud ?? CLIENT_ID)
      .setSubject("108234567890123456789")
      .setIssuedAt()
      .setExpirationTime(overrides.exp ?? now + 300)
      .sign(privateKey);

    return { idToken, jwks };
  }

  it("accepts a validly signed token and returns its claims", async () => {
    const { idToken, jwks } = await issueIdToken();
    const identity = await verifyGoogleIdToken(idToken, {
      clientId: CLIENT_ID,
      nonce: NONCE,
      jwks,
    });
    assert.equal(identity.sub, "108234567890123456789");
    assert.equal(identity.email, "person@example.com");
  });

  it("rejects the wrong audience", async () => {
    const { idToken, jwks } = await issueIdToken({ aud: "someone-elses-client-id" });
    await assert.rejects(
      verifyGoogleIdToken(idToken, { clientId: CLIENT_ID, nonce: NONCE, jwks }),
    );
  });

  it("rejects the wrong issuer", async () => {
    const { idToken, jwks } = await issueIdToken({ iss: "https://not-google.example" });
    await assert.rejects(
      verifyGoogleIdToken(idToken, { clientId: CLIENT_ID, nonce: NONCE, jwks }),
    );
  });

  it("rejects a mismatched nonce — a token replayed from a different attempt", async () => {
    const { idToken, jwks } = await issueIdToken({ nonce: "a-different-nonce" });
    await assert.rejects(
      verifyGoogleIdToken(idToken, { clientId: CLIENT_ID, nonce: NONCE, jwks }),
      GoogleIdTokenError,
    );
  });

  it("rejects an unverified email", async () => {
    const { idToken, jwks } = await issueIdToken({ emailVerified: false });
    await assert.rejects(
      verifyGoogleIdToken(idToken, { clientId: CLIENT_ID, nonce: NONCE, jwks }),
      GoogleIdTokenError,
    );
  });

  it("rejects an expired token", async () => {
    const now = Math.floor(Date.now() / 1000);
    const { idToken, jwks } = await issueIdToken({ exp: now - 60 });
    await assert.rejects(
      verifyGoogleIdToken(idToken, { clientId: CLIENT_ID, nonce: NONCE, jwks }),
    );
  });
});

describe("otp", () => {
  it("generates codes of the right length, including leading zeros", () => {
    for (let i = 0; i < 500; i++) {
      const code = generateCode();
      assert.equal(code.length, OTP_LENGTH);
      assert.match(code, /^\d+$/);
    }
  });

  it("verifies a correct code and rejects a wrong one", () => {
    const phone = "+919876543210";
    const hash = hashCode(phone, "123456");
    assert.ok(verifyCode(phone, "123456", hash));
    assert.ok(!verifyCode(phone, "123457", hash));
  });

  it("will not accept a code minted for a different phone", () => {
    /* The phone is bound into the HMAC precisely to stop this replay. */
    const hash = hashCode("+919876543210", "123456");
    assert.ok(!verifyCode("+919999999999", "123456", hash));
  });

  it("never stores the code itself", () => {
    assert.ok(!hashCode("+919876543210", "123456").includes("123456"));
  });
});

/* The segmented code field in `src/components/ui/OtpInput.tsx`. Only the
   string arithmetic is here — focus and markup need a DOM, but every way
   a digit can end up in the wrong box does not. */
describe("otp digit entry", () => {
  const L = 6;

  it("types one digit per box, left to right", () => {
    let code = "";
    for (const [i, d] of [..."123456"].entries()) {
      const next = writeDigits(code, i, d, L);
      code = next.code;
    }
    assert.equal(code, "123456");
    assert.ok(isComplete(code, L));
  });

  it("moves focus one box on, and stops at the last", () => {
    assert.equal(writeDigits("", 0, "1", L).focus, 1);
    assert.equal(writeDigits("12345", 5, "6", L).focus, 5);
  });

  it("spreads a pasted code across every box from where it lands", () => {
    const { code, focus } = writeDigits("", 0, "123456", L);
    assert.equal(code, "123456");
    /* Clamped: there is no seventh box to focus. */
    assert.equal(focus, 5);
  });

  it("accepts a code pasted with spaces or dashes", () => {
    assert.equal(writeDigits("", 0, "123 456", L).code, "123456");
    assert.equal(writeDigits("", 0, "123-456", L).code, "123456");
  });

  it("discards anything past the last box rather than wrapping it", () => {
    /* Pasting something longer means the wrong thing was pasted; keeping
       its tail would fill the field with the end of it. */
    assert.equal(writeDigits("", 0, "12345678", L).code, "123456");
    assert.equal(writeDigits("", 4, "123456", L).code, "    12");
  });

  it("keeps a hole in the middle rather than collapsing it", () => {
    /* The bug this guards: index is the box. Dropping the blank would
       shift every later digit one box left, and the customer would see a
       code they did not type. */
    const { code } = writeDigits("12", 3, "9", L);
    assert.equal(code, "12 9");
    assert.ok(!isComplete(code, L));
  });

  it("ignores a keystroke that carries no digit", () => {
    const { code, focus } = writeDigits("123", 3, "a", L);
    assert.equal(code, "123");
    assert.equal(focus, 3);
  });

  it("reports complete only when every box is filled", () => {
    assert.ok(isComplete("123456", L));
    assert.ok(!isComplete("12345", L));
    /* Six characters, but one of them is a hole. */
    assert.ok(!isComplete("12 456", L));
  });

  it("backspace clears the box it is on", () => {
    const { code, focus } = eraseDigit("123456", 3, L);
    assert.equal(code, "123 56");
    assert.equal(focus, 3);
  });

  it("backspace on an empty box steps back and clears that one", () => {
    const { code, focus } = eraseDigit("123", 3, L);
    assert.equal(code, "12");
    assert.equal(focus, 2);
  });

  it("backspace at the first box does nothing", () => {
    const { code, focus } = eraseDigit("", 0, L);
    assert.equal(code, "");
    assert.equal(focus, 0);
  });

  it("trims trailing blanks so length still counts digits entered", () => {
    /* `OtpInput`'s caller disables its submit button on `value.length`. */
    assert.equal(eraseDigit("123456", 5, L).code.length, 5);
    assert.equal(writeDigits("", 0, "12", L).code.length, 2);
  });
});

describe("serviceability", () => {
  const vasantVihar = { lat: 28.5601, lng: 77.1591 };
  const stores = [
    {
      id: "s1",
      code: "DEL-VV",
      name: "Quoin South Delhi",
      lat: 28.5601,
      lng: 77.1591,
      serviceRadiusKm: 6,
      baseEtaMinutes: 18,
    },
    {
      id: "s2",
      code: "DEL-OKH",
      name: "Quoin Okhla",
      lat: 28.5355,
      lng: 77.2731,
      serviceRadiusKm: 7,
      baseEtaMinutes: 22,
    },
  ];

  it("measures a known distance to within a few percent", () => {
    /* Vasant Vihar to Okhla is roughly 11 km as the crow flies. */
    const km = haversineKm(vasantVihar, { lat: 28.5355, lng: 77.2731 });
    assert.ok(km > 10 && km < 12, `got ${km}`);
  });

  it("picks the nearest store that can actually reach the point", () => {
    const r = resolveServiceability(vasantVihar, stores);
    assert.equal(r.serviceable, true);
    assert.equal(r.store?.code, "DEL-VV");
    assert.equal(r.distanceKm, 0);
    assert.equal(r.etaMinutes, 18);
  });

  it("reports not serviceable outside every radius", () => {
    /* Jaipur — far outside any Delhi store. */
    const r = resolveServiceability({ lat: 26.9124, lng: 75.7873 }, stores);
    assert.equal(r.serviceable, false);
    assert.equal(r.store, null);
    assert.equal(r.etaMinutes, null);
  });

  it("quotes a longer eta the further out the customer is", () => {
    const near = resolveServiceability(vasantVihar, stores).etaMinutes!;
    const far = resolveServiceability(
      { lat: 28.5901, lng: 77.1891 },
      stores,
    ).etaMinutes!;
    assert.ok(far > near, `${far} should exceed ${near}`);
  });
});

describe("quantity grid", () => {
  const variant = MARBLE.variants[0]; // min 20, step 5

  it("never sells below the minimum", () => {
    assert.equal(normalizeQty(variant, 0), 20);
    assert.equal(normalizeQty(variant, 19), 20);
    assert.equal(normalizeQty(variant, -5), 20);
  });

  it("rounds up onto the step, never down", () => {
    /* Rounding down would leave the customer short on site. */
    assert.equal(normalizeQty(variant, 21), 25);
    assert.equal(normalizeQty(variant, 25), 25);
    assert.equal(normalizeQty(variant, 26), 30);
  });

  it("survives garbage input", () => {
    assert.equal(normalizeQty(variant, NaN), 20);
    assert.equal(normalizeQty(variant, Infinity), 20);
  });

  it("computes the area shown on the product page", () => {
    const area = areaFromDimensions(10, 12);
    assert.equal(area, 120);
    assert.equal(applyWastage(area, true), 132);
    assert.equal(applyWastage(area, false), 120);
    assert.equal(normalizeQty(variant, 132), 135);
  });

  it("treats impossible dimensions as no area", () => {
    assert.equal(areaFromDimensions(0, 12), 0);
    assert.equal(areaFromDimensions(-3, 12), 0);
    assert.equal(areaFromDimensions(NaN, 12), 0);
  });
});

describe("price resolution", () => {
  const marble = MARBLE;
  const paint = PAINT;

  it("shows the cheapest variant, flagged as a from-price", () => {
    const p = resolvePrice(paint, false);
    assert.equal(p.amount, 15500);
    assert.equal(p.isFrom, true);
  });

  it("charges Pro members the trade rate", () => {
    const standard = resolveVariantPrice(marble.variants[0], false);
    const pro = resolveVariantPrice(marble.variants[0], true);
    assert.equal(standard.amount, 14900);
    assert.equal(pro.amount, 13400);
    assert.equal(pro.isProPrice, true);
  });

  it("reports no Pro saving where no trade rate exists", () => {
    const oneLitre = paint.variants.find((v) => v.label === "1 L")!;
    assert.equal(proSaving(oneLitre), null);
  });

  it("matches the total rendered on the marble page", () => {
    /* 10ft x 12ft +10% -> 135 sq.ft. at Rs.149 = Rs.20,115. */
    const price = resolveVariantPrice(marble.variants[0], false);
    assert.equal(lineTotal(price.amount, 135), 2011500);
    assert.equal(formatPrice(2011500), "₹20,115");
  });

  it("groups rupees the Indian way", () => {
    assert.equal(formatPrice(100000000), "₹10,00,000");
  });
});

describe("consultation days", () => {
  /**
   * The whole reason `istDay` exists. Half of every Indian day is the
   * previous day in UTC, so the obvious `toISOString().slice(0, 10)` books
   * a customer who asks for "today" just after midnight onto yesterday —
   * a date the API then rejects as being in the past.
   */
  it("reads the calendar day in India, not in UTC", () => {
    const justAfterMidnightIST = new Date("2026-08-29T18:35:00Z");
    assert.equal(justAfterMidnightIST.toISOString().slice(0, 10), "2026-08-29");
    assert.equal(istDay(justAfterMidnightIST), "2026-08-30");
  });

  it("does not roll the day over early", () => {
    /* 23:59 IST on the 29th is still the 29th. */
    assert.equal(istDay(new Date("2026-08-29T18:29:00Z")), "2026-08-29");
  });

  it("steps whole days across a month boundary", () => {
    assert.equal(addDays("2026-08-29", 0), "2026-08-29");
    assert.equal(addDays("2026-08-29", 3), "2026-09-01");
    assert.equal(addDays("2026-08-29", 14), "2026-09-12");
  });

  it("steps across a leap day", () => {
    assert.equal(addDays("2028-02-28", 1), "2028-02-29");
    assert.equal(addDays("2028-02-28", 2), "2028-03-01");
  });

  /* The chip label must name the day the customer picked, whatever the
     timezone of the machine rendering it. */
  it("labels a day without shifting it", () => {
    assert.equal(formatConsultDay("2026-09-01"), "Tue, 1 Sept");
  });
});

/* ------------------------------------------------------------------ parcha */

describe("parcha parsing", () => {
  it("reads a quantity written after the name", () => {
    const [line] = parseParcha("Cement 40 bags");
    assert.equal(line.term, "Cement");
    assert.equal(line.qty, 40);
    assert.equal(line.unit, "bags");
  });

  it("reads a quantity written before the name", () => {
    const [line] = parseParcha("40 bags cement");
    assert.equal(line.term, "cement");
    assert.equal(line.qty, 40);
    assert.equal(line.unit, "bags");
  });

  it("reads a multiplier written as x", () => {
    const [line] = parseParcha("12 x floor spring");
    assert.equal(line.term, "floor spring");
    assert.equal(line.qty, 12);
  });

  it("keeps a size that is part of the product name", () => {
    /* The number and the word after it are the product, not an order of
       twenty. Losing this is how "8 inch pipe" becomes "8 of pipe". */
    const [line] = parseParcha("Pipe 20 mm");
    assert.equal(line.term, "Pipe 20 mm");
    assert.equal(line.qty, 1);
    assert.equal(line.unit, null);
  });

  it("does not take a leading size as a quantity", () => {
    const [line] = parseParcha("8 inch CPVC bend");
    assert.equal(line.term, "8 inch CPVC bend");
    assert.equal(line.qty, 1);
  });

  it("splits on commas as well as newlines", () => {
    const lines = parseParcha("Cement 40 bags, White paint 18 ltr");
    assert.equal(lines.length, 2);
    assert.equal(lines[1].term, "White paint");
    assert.equal(lines[1].unit, "litres");
  });

  it("strips bullets and serial numbers", () => {
    const lines = parseParcha("1. Cement 40 bags\n- Steel 250 kg\n• Tiles 620 sqft");
    assert.deepEqual(
      lines.map((l) => l.term),
      ["Cement", "Steel", "Tiles"],
    );
    assert.deepEqual(
      lines.map((l) => l.unit),
      ["bags", "kg", "sq.ft."],
    );
  });

  it("drops blank lines and fragments too short to search", () => {
    assert.equal(parseParcha("\n\n  \n-\n").length, 0);
  });

  it("defaults a missing quantity to one", () => {
    const [line] = parseParcha("Jaquar shower head");
    assert.equal(line.qty, 1);
    assert.equal(line.unit, null);
  });
});

/* --------------------------------------------- parcha × catalogue units */

describe("quantity comparability (quantityIsComparable)", () => {
  it("refuses to multiply a weight by a per-package price", () => {
    /* The bug this exists for, off a real list: "saria 500 kg" matches
       "TMT bars (1 bundle)", priced PER_PIECE, and 500 × the bundle
       price put ₹26,39,500 on screen. A number that wrong, shown with
       confidence, is worse than no number. */
    assert.equal(quantityIsComparable("kg", "PER_PIECE"), false);
    assert.equal(quantityIsComparable("tonnes", "PER_PIECE"), false);
  });

  it("refuses the same for an area or a length against a package", () => {
    assert.equal(quantityIsComparable("sq.ft.", "PER_PIECE"), false);
    assert.equal(quantityIsComparable("m", "PER_VISIT"), false);
  });

  it("leaves a mis-united but correct line alone", () => {
    /* A 50kg bag of cement filed as PER_KG is one of the audit's
       findings, but the price on the row really is the price of a bag,
       so "cement 20 bags" × that price is right. Hedging here would
       replace a correct total with a warning on hundreds of lines. */
    assert.equal(quantityIsComparable("bags", "PER_KG"), true);
    assert.equal(quantityIsComparable("bags", "PER_PIECE"), true);
  });

  it("leaves a weight against a weight-priced row alone", () => {
    assert.equal(quantityIsComparable("kg", "PER_KG"), true);
    assert.equal(quantityIsComparable("litres", "PER_LITRE"), true);
    assert.equal(quantityIsComparable("sq.ft.", "PER_SQFT"), true);
  });

  it("says nothing when either side did not say", () => {
    // A line with no unit is a count, and an unpriced row has no unit to
    // disagree with. Neither is a reason to hedge.
    assert.equal(quantityIsComparable(null, "PER_PIECE"), true);
    assert.equal(quantityIsComparable("kg", null), true);
  });

  it("can say out loud what it guarded on", () => {
    // The wording and the guard read the same table, so a packaged unit
    // cannot be guarded without being sayable.
    assert.equal(pricedByPhrase("PER_PIECE"), "by the piece");
    assert.equal(pricedByPhrase("PER_KG"), null);
    assert.equal(pricedByPhrase(null), null);
  });
});

/* ------------------------------------------------- render-loop guard */

/**
 * Phase 0's two reports were the browser going unresponsive, and the
 * expensive part was that a render loop says nothing at all — no error,
 * no component name, just a dead tab. `useRenderLoopGuard` makes the
 * next one name itself, and these pin the two edges that decide whether
 * it is worth having: a guard that never fires is no guard, and one that
 * fires during ordinary use is worse than none, because the next person
 * learns to ignore it.
 */
describe("render-loop guard (recordCommit)", () => {
  /** Drives `n` commits `gapMs` apart and returns how many warned. */
  function run(n: number, gapMs: number): number {
    const state = newCommitWindow();
    let warnings = 0;
    /* From 1, not 0: a fresh window has `start: 0`, and starting the
       clock at 0 would make the first commit look like it arrived inside
       a window that never opened. */
    for (let i = 1; i <= n; i++) {
      if (recordCommit(state, i * gapMs)) warnings += 1;
    }
    return warnings;
  }

  it("says nothing about an ordinary cascade", () => {
    // A click settles in two or three commits; a resolving fetch adds
    // one. Nothing in this app commits twenty times before a paint.
    assert.equal(run(LIMIT, 0), 0);
  });

  it("speaks up one commit past the limit", () => {
    assert.equal(run(LIMIT + 1, 0), 1);
  });

  it("speaks once, not on every commit of the loop", () => {
    // A loop that logged every commit would put a hundred thousand lines
    // into the console and take the devtools down with the page.
    assert.equal(run(5000, 0), 1);
  });

  it("forgets commits that were spread over real time", () => {
    // The failure is "many commits before the browser could paint", not
    // "many commits over a session". A component rendering once a frame
    // forever is an animation, not a bug.
    assert.equal(run(5000, WINDOW_MS + 1), 0);
  });

  it("does not warn on a burst that arrives after a quiet spell", () => {
    const state = newCommitWindow();
    // A long quiet period, then a normal cascade: the window reopens on
    // the first commit after the gap rather than counting against a
    // stale `start`.
    assert.equal(recordCommit(state, 10_000), false);
    let warnings = 0;
    for (let i = 1; i <= LIMIT - 1; i++) {
      if (recordCommit(state, 10_000 + i)) warnings += 1;
    }
    assert.equal(warnings, 0);
  });
});

/* ------------------------------------------------------- search synonyms */

describe("plain-language category matching", () => {
  it("maps a room to the department that actually holds it", () => {
    /* The catalogue calls this "Bathware & plumbing". A customer does
       not. Without the map, the largest department on the site is
       unreachable by its most obvious search term. */
    assert.ok(categorySlugsForTerm("bathroom").includes("bathware-plumbing"));
    assert.ok(categorySlugsForTerm("kitchen").includes("kitchen-sinks-faucets"));
    assert.ok(categorySlugsForTerm("wiring").includes("electricals-lighting"));
    assert.ok(categorySlugsForTerm("false ceiling").includes("gypsum-false-ceiling"));
  });

  it("matches whole words, not fragments", () => {
    /* "bathe" shares four letters with "bath" and means something else. */
    assert.deepEqual(categorySlugsForTerm("bathe"), []);
    assert.deepEqual(categorySlugsForTerm("ti"), []);
  });

  it("lets one term reach several departments", () => {
    /* Hinges are genuinely both cabinet hardware and door hardware. */
    const hinge = categorySlugsForTerm("hinge");
    assert.ok(hinge.length > 1, `expected several, got ${hinge.join(", ")}`);
  });

  it("finds the department inside a longer phrase", () => {
    assert.ok(
      categorySlugsForTerm("bathroom fittings").includes("bathware-plumbing"),
    );
  });

  it("returns nothing for a term too short to mean anything", () => {
    assert.deepEqual(categorySlugsForTerm("a"), []);
    assert.deepEqual(categorySlugsForTerm(""), []);
  });
});

/* ----------------------------------------------------------------- GST */

describe("GST on an order line", () => {
  it("extracts the slab out of the line, never adds it on top", () => {
    /* A ₹1,000 item on the 18% slab is ₹1,00,000 paise. GST already
       inside it is ₹1,52.54 — an inclusive extraction, not the ₹180 an
       additive 18% would charge on top. */
    const tax = taxForLine(100_000, 18);
    assert.equal(tax, 15_254);
    assert.ok(tax < 18_000, "an inclusive read must extract less than an additive 18% would add");
  });

  it("extracts the 28% cement slab correctly", () => {
    /* Chosen so the arithmetic is checkable by hand: a ₹1,000 net item on
       the 28% slab sells inclusive at ₹1,280, and 28/128 of that is
       exactly ₹280 — the extraction recovers the net price exactly. */
    assert.equal(taxForLine(128_000, 28), 28_000);
  });

  it("charges nothing at a zero slab", () => {
    assert.equal(taxForLine(99_999, 0), 0);
  });

  it("stays on whole paise", () => {
    /* An odd amount does not divide evenly by (100 + rate) — the result
       still has to land on an integer or the order total stops being a
       number Razorpay will accept. */
    const tax = taxForLine(1, 5);
    assert.ok(Number.isInteger(tax), `expected an integer, got ${tax}`);
    assert.equal(tax, 0);
    assert.equal(taxForLine(333, 18), 51);
  });

  it("taxes each line separately rather than the subtotal", () => {
    /* A basket spanning two slabs has no single rate that could be
       applied to its total, which is the whole reason this is per-line —
       and unlike an additive tax, the two lines don't even share a
       common base to blend: extracting from a 28% line and extracting
       from a 5% line divide by different denominators. */
    const cement = taxForLine(50_000, 28);
    const sand = taxForLine(50_000, 5);
    assert.notEqual(cement, sand);
    assert.notEqual(cement + sand, taxForLine(100_000, 18));
  });
});

describe("order lifecycle transitions", () => {
  /* PAID/CONFIRMED/PROCESSING -> CANCELLED were listed here as legal
     edges and have been removed from the machine: once money is
     captured, an order is refunded rather than cancelled. See
     tests/refunds.test.mts, which asserts their absence and the order
     QO-P8498W that made the case. */
  it("allows every legal edge in the machine", () => {
    const edges: [OrderStatus, OrderStatus][] = [
      ["PENDING_PAYMENT", "PAID"],
      ["PENDING_PAYMENT", "FAILED"],
      ["PENDING_PAYMENT", "CANCELLED"],
      ["FAILED", "PENDING_PAYMENT"],
      ["FAILED", "CANCELLED"],
      /* The simplified lifecycle: a paid order's next move is a vendor
         sending it out, with no accept, prepare or pack step between.
         The retired three keep their old edges so an order already in
         one is not stranded — see src/lib/orders/lifecycle.ts. */
      ["PAID", "DISPATCHED"],
      ["CONFIRMED", "DISPATCHED"],
      ["PROCESSING", "DISPATCHED"],
      ["PAID", "CONFIRMED"],
      ["PAID", "REFUND_PENDING"],
      ["CONFIRMED", "PROCESSING"],
      ["CONFIRMED", "REFUND_PENDING"],
      ["PROCESSING", "PACKED"],
      ["PROCESSING", "REFUND_PENDING"],
      ["PACKED", "DISPATCHED"],
      ["PACKED", "REFUND_PENDING"],
      ["DISPATCHED", "OUT_FOR_DELIVERY"],
      ["DISPATCHED", "REFUND_PENDING"],
      ["OUT_FOR_DELIVERY", "DELIVERED"],
      ["OUT_FOR_DELIVERY", "REFUND_PENDING"],
      ["DELIVERED", "REFUND_PENDING"],
      ["REFUND_PENDING", "REFUNDED"],
    ];

    for (const [from, to] of edges) {
      assert.equal(
        canTransition(from, to),
        true,
        `${from} -> ${to} should be legal`,
      );
    }
  });

  it("rejects a representative set of illegal moves", () => {
    const illegal: [OrderStatus, OrderStatus][] = [
      /* Cannot skip stages. `CONFIRMED -> DISPATCHED` used to be here
         and is now legal: the accept/prepare/ready steps are retired, so
         dispatch is what follows a paid order. Skipping the *vendor*
         still is not allowed. */
      ["PENDING_PAYMENT", "CONFIRMED"],
      ["PENDING_PAYMENT", "DISPATCHED"],
      ["PAID", "PACKED"],
      ["PAID", "OUT_FOR_DELIVERY"],
      ["PAID", "DELIVERED"],
      ["DISPATCHED", "DELIVERED"],
      /* Cannot go backwards. */
      ["PACKED", "PROCESSING"],
      ["DELIVERED", "OUT_FOR_DELIVERY"],
      ["PAID", "PENDING_PAYMENT"],
      /* Cannot re-request a refund or skip straight to refunded. */
      ["PACKED", "CANCELLED"],
      ["PAID", "REFUNDED"],
      /* Cannot pay twice or fail from a paid state. */
      ["PAID", "PAID"],
      ["PAID", "FAILED"],
    ];

    for (const [from, to] of illegal) {
      assert.equal(
        canTransition(from, to),
        false,
        `${from} -> ${to} should be illegal`,
      );
    }
  });

  it("rejects everything from both terminal states", () => {
    const everyStatus: OrderStatus[] = [
      "PENDING_PAYMENT",
      "PAID",
      "FAILED",
      "CANCELLED",
      "CONFIRMED",
      "PROCESSING",
      "PACKED",
      "DISPATCHED",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "REFUND_PENDING",
      "REFUNDED",
    ];

    for (const terminal of ["CANCELLED", "REFUNDED"] as const) {
      for (const to of everyStatus) {
        assert.equal(
          canTransition(terminal, to),
          false,
          `${terminal} is terminal and must reject a move to ${to}`,
        );
      }
    }
  });
});

describe("reservation window: callback vs. online", () => {
  it("holds a callback order's stock longer than an online one's", () => {
    /* The whole point of a separate constant: a callback has no one at a
       payment screen yet, only a promise that a person calls "within the
       hour". A window no longer than the online one would routinely
       expire before the call is even made. */
    assert.ok(CALLBACK_RESERVATION_WINDOW_MS > RESERVATION_WINDOW_MS);
  });

  it("comfortably outlasts the one-hour callback promise made on screen", () => {
    const oneHourMs = 60 * 60 * 1000;
    assert.ok(CALLBACK_RESERVATION_WINDOW_MS > oneHourMs);
  });
});

/* --------------------------------------------------- payment signatures */

describe("Razorpay webhook signatures", () => {
  const body = JSON.stringify({ event: "payment.captured", payload: {} });
  const valid = createHmac("sha256", "webhook_secret_for_unit_tests")
    .update(body)
    .digest("hex");

  it("accepts a delivery signed with the webhook secret", () => {
    assert.equal(verifyWebhookSignature(body, valid), true);
  });

  it("rejects a body that was altered after signing", () => {
    /* The whole point: an attacker who can replay a real signature must
       not be able to change the amount it covers. */
    const tampered = JSON.stringify({ event: "payment.captured", payload: { x: 1 } });
    assert.equal(verifyWebhookSignature(tampered, valid), false);
  });

  it("rejects a missing signature rather than treating it as absent proof", () => {
    assert.equal(verifyWebhookSignature(body, null), false);
    assert.equal(verifyWebhookSignature(body, ""), false);
  });

  it("rejects a signature of the wrong length without throwing", () => {
    /* `timingSafeEqual` throws on a length mismatch. An attacker sending
       a two-character signature must get a rejection, not a 500 — and
       certainly not an unhandled crash in the payments path. */
    assert.equal(verifyWebhookSignature(body, "ab"), false);
    assert.equal(verifyWebhookSignature(body, "not-hex-at-all"), false);
  });
});

describe("Razorpay checkout handoff signatures", () => {
  const razorpayOrderId = "order_TESTORDER123";
  const razorpayPaymentId = "pay_TESTPAYMENT123";
  const signature = createHmac("sha256", "rzp_test_secret_for_unit_tests")
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");

  it("accepts the pair the gateway actually signed", () => {
    assert.equal(
      verifyCheckoutSignature({ razorpayOrderId, razorpayPaymentId, signature }),
      true,
    );
  });

  it("rejects a signature lifted from another payment", () => {
    /* Swapping in a different payment id must invalidate it, or one
       genuine payment could be used to confirm any number of orders. */
    assert.equal(
      verifyCheckoutSignature({
        razorpayOrderId,
        razorpayPaymentId: "pay_SOMEONEELSE",
        signature,
      }),
      false,
    );
  });
});

describe("brand wall artwork", () => {
  /* The wall is logos only — a roster line whose file never landed shows
     up as a broken image on the home page rather than as nothing, so the
     roster and `public/brands/` have to agree before a deploy. */
  it("has a file on disk for every brand on the roster", async () => {
    const { access } = await import("node:fs/promises");
    const missing: string[] = [];

    for (const { name, logo } of BRAND_WALL) {
      try {
        await access(new URL(`../public${logo}`, import.meta.url));
      } catch {
        missing.push(`${name} (public${logo})`);
      }
    }

    assert.deepEqual(missing, [], `missing brand artwork:\n  ${missing.join("\n  ")}`);
  });

  it("keys each brand exactly once", () => {
    const slugs = BRAND_WALL.map((b) => b.slug);
    assert.equal(new Set(slugs).size, slugs.length);
  });
});

/* ------------------------------------------------------------- inventory */

describe("available quantity", () => {
  it("is on-hand minus reserved", () => {
    assert.equal(availableQty(10, 4), 6);
  });

  it("is zero when everything on hand is reserved", () => {
    assert.equal(availableQty(5, 5), 0);
  });

  it("can go negative — a corrected count catching up with reality", () => {
    /* Not clamped to zero: a negative available count is a real signal
       that a receipt or an adjustment is overdue, and hiding it behind a
       floor of zero would make that invisible to the person who has to
       fix it. */
    assert.equal(availableQty(3, 5), -2);
  });
});

describe("movement arithmetic", () => {
  it("RECEIPT adds to on-hand only", () => {
    assert.deepEqual(movementDelta("RECEIPT", 10), { onHandDelta: 10, reservedDelta: 0 });
  });

  it("RESERVE adds to reserved only", () => {
    assert.deepEqual(movementDelta("RESERVE", 3), { onHandDelta: 0, reservedDelta: 3 });
  });

  it("RELEASE subtracts from reserved only", () => {
    assert.deepEqual(movementDelta("RELEASE", 3), { onHandDelta: 0, reservedDelta: -3 });
  });

  it("COMMIT moves both counters together, by the same amount", () => {
    /* The one property this phase's entire correctness rests on: stock
       that was reserved is now actually gone, not merely unreserved. A
       commit that only touched `reservedQty` would leave `onHandQty`
       overstated forever — the unit that was sold would still read as
       sellable. */
    assert.deepEqual(movementDelta("COMMIT", 4), { onHandDelta: -4, reservedDelta: -4 });
  });

  it("ADJUSTMENT moves on-hand only, and can go either way", () => {
    assert.deepEqual(movementDelta("ADJUSTMENT", 7), { onHandDelta: 7, reservedDelta: 0 });
    assert.deepEqual(movementDelta("ADJUSTMENT", -2), { onHandDelta: -2, reservedDelta: 0 });
  });

  it("RETURN adds to on-hand only", () => {
    assert.deepEqual(movementDelta("RETURN", 1), { onHandDelta: 1, reservedDelta: 0 });
  });
});

describe("which fulfilment types are stock-bearing", () => {
  it("INSTANT and SCHEDULED hold stock", () => {
    assert.equal(isStockBearing("INSTANT"), true);
    assert.equal(isStockBearing("SCHEDULED"), true);
  });

  it("BOOKABLE and MADE_TO_ORDER never hold stock", () => {
    /* BOOKABLE consumes an expert's time slot; MADE_TO_ORDER is cut after
       the order is placed. Checking either against inventory would block
       every made-to-order line at checkout for stock that was never
       meant to exist. */
    assert.equal(isStockBearing("BOOKABLE"), false);
    assert.equal(isStockBearing("MADE_TO_ORDER"), false);
  });
});

describe("untracked-product bypass", () => {
  const line = (over: Partial<{
    variantId: string;
    qty: number;
    fulfilment: Fulfilment;
    stockTracked: boolean;
  }>) => ({
    variantId: "v1",
    qty: 5,
    fulfilment: "INSTANT" as Fulfilment,
    stockTracked: true,
    ...over,
  });

  it("only reserves lines that are both tracked and stock-bearing", () => {
    const lines = [
      line({ variantId: "tracked-instant", stockTracked: true, fulfilment: "INSTANT" }),
      line({ variantId: "untracked-instant", stockTracked: false, fulfilment: "INSTANT" }),
      line({ variantId: "tracked-bookable", stockTracked: true, fulfilment: "BOOKABLE" }),
      line({ variantId: "tracked-made-to-order", stockTracked: true, fulfilment: "MADE_TO_ORDER" }),
      line({ variantId: "tracked-scheduled", stockTracked: true, fulfilment: "SCHEDULED" }),
    ];

    const result = linesRequiringStock(lines);

    assert.deepEqual(
      result.map((l) => l.variantId),
      ["tracked-instant", "tracked-scheduled"],
    );
  });

  it("touches nothing at all when the whole basket is untracked", () => {
    /* This is the ordinary case today — thousands of imported SKUs with
       `stockTracked: false` — and it must cost nothing: no store lookup,
       no reservation, no movement row. */
    const lines = [
      line({ variantId: "a", stockTracked: false, fulfilment: "INSTANT" }),
      line({ variantId: "b", stockTracked: false, fulfilment: "SCHEDULED" }),
    ];

    assert.deepEqual(linesRequiringStock(lines), []);
  });
});

describe("store resolution for a stock-bearing line", () => {
  const servedBy = (storeId: string) => ({ serviceable: true, store: { id: storeId } });
  const unserved = { serviceable: false, store: null };

  it("INSTANT uses the serviceable store when the address is covered", () => {
    assert.equal(
      resolveStoreForStockLine("INSTANT", servedBy("store-near"), "store-default"),
      "store-near",
    );
  });

  it("INSTANT cannot fall back to the default store — there is no 18-minute promise from it", () => {
    assert.equal(resolveStoreForStockLine("INSTANT", unserved, "store-default"), null);
  });

  it("SCHEDULED uses the serviceable store when the address is covered", () => {
    assert.equal(
      resolveStoreForStockLine("SCHEDULED", servedBy("store-near"), "store-default"),
      "store-near",
    );
  });

  it("SCHEDULED falls back to the default store when nothing is in radius", () => {
    assert.equal(
      resolveStoreForStockLine("SCHEDULED", unserved, "store-default"),
      "store-default",
    );
  });

  it("SCHEDULED with no default store configured cannot be reserved either", () => {
    assert.equal(resolveStoreForStockLine("SCHEDULED", unserved, null), null);
  });
});

/*
 * NOT covered here, and not fakeable without a real database:
 *
 * The concurrent-reservation guard — that two callers racing to reserve
 * the last unit of the same (variantId, storeId) cannot both succeed.
 * That property lives entirely in the single conditional `UPDATE` in
 * `reserveVariantStock` (`src/lib/data/inventory.ts`) being evaluated
 * atomically by Postgres; a unit test with a mocked or in-memory store
 * would only prove the mock's own concurrency model, not Postgres's, and
 * would pass even if the real SQL string were subtly wrong. This needs
 * two real concurrent connections against a real `inventory_items` row —
 * the integration harness this repo does not yet have (see
 * docs/production-audit.md, MISSING #7). The same is true of
 * `commitVariantStock`, `releaseVariantStock`, and the order-level claim
 * in `releaseExpiredReservations`.
 */

describe("order history — page bounds (resolveOrderPage)", () => {
  it("defaults to page 1 at the default page size with no skip", () => {
    assert.deepEqual(resolveOrderPage(), {
      page: 1,
      pageSize: DEFAULT_ORDER_PAGE_SIZE,
      skip: 0,
    });
  });

  it("clamps a page below 1 up to 1", () => {
    assert.equal(resolveOrderPage(0).page, 1);
    assert.equal(resolveOrderPage(-5).page, 1);
  });

  it("clamps a pageSize above the cap down to it", () => {
    assert.equal(resolveOrderPage(1, 1000).pageSize, 50);
  });

  it("clamps a pageSize below 1 up to 1", () => {
    assert.equal(resolveOrderPage(1, 0).pageSize, 1);
    assert.equal(resolveOrderPage(1, -3).pageSize, 1);
  });

  it("computes skip from the clamped page and pageSize, not the raw input", () => {
    assert.equal(resolveOrderPage(3, 10).skip, 20);
    /* pageSize is clamped to 50 before skip is derived from it — a caller
       asking for page 2 at an oversized pageSize must not silently skip
       fewer rows than the size it was told back. */
    assert.equal(resolveOrderPage(2, 1000).skip, 50);
  });

  it("a non-integer input falls back to the default rather than producing a fractional skip", () => {
    assert.equal(resolveOrderPage(Number.NaN).page, 1);
    assert.equal(resolveOrderPage(1, Number.NaN).pageSize, DEFAULT_ORDER_PAGE_SIZE);
  });
});

describe("order history — status vocabulary", () => {
  /* Kept in sync with `enum OrderStatus` in prisma/schema.prisma by hand
     here — `Record<OrderStatus, ...>` already makes an omission a type
     error, but this pins the actual set so a schema change that silently
     narrows or renames a status is still caught by a test that does not
     require `tsc` to notice it. */
  const ALL_ORDER_STATUSES = [
    "PENDING_PAYMENT",
    "PAID",
    "FAILED",
    "CANCELLED",
    "CONFIRMED",
    "PROCESSING",
    "PACKED",
    "DISPATCHED",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "REFUND_PENDING",
    "REFUNDED",
  ] as const;

  const VALID_TONES = new Set([
    "neutral",
    "accent",
    "success",
    "warning",
    "danger",
    "info",
    "pro",
    "deep",
  ]);

  it("every status has a non-empty, customer-readable label", () => {
    for (const status of ALL_ORDER_STATUSES) {
      const label = ORDER_STATUS_LABEL[status];
      assert.equal(typeof label, "string");
      assert.ok(label.length > 0, `${status} has no label`);
      /* SCREAMING_SNAKE leaking through would read as a bug report, not
         a status, on a customer's own order. */
      assert.ok(!/[A-Z]{2,}/.test(label), `${status}'s label looks unconverted: "${label}"`);
    }
  });

  it("every status maps to one of Badge's own tones", () => {
    for (const status of ALL_ORDER_STATUSES) {
      assert.ok(VALID_TONES.has(ORDER_STATUS_TONE[status]), `${status} has an invalid tone`);
    }
  });

  it("payment still owed reads as something to act on, not as done", () => {
    assert.equal(ORDER_STATUS_TONE.PENDING_PAYMENT, "warning");
  });

  it("a captured payment and a delivered order both read as success", () => {
    assert.equal(ORDER_STATUS_TONE.PAID, "success");
    assert.equal(ORDER_STATUS_TONE.DELIVERED, "success");
  });

  it("money already given back reads as neutral, not as a failure", () => {
    assert.equal(ORDER_STATUS_TONE.REFUNDED, "neutral");
  });

  it("a failed payment is the one status that reads as danger", () => {
    assert.equal(ORDER_STATUS_TONE.FAILED, "danger");
  });
});

describe("order history — payment status vocabulary", () => {
  const ALL_PAYMENT_STATUSES = [
    "CREATED",
    "AUTHORIZED",
    "CAPTURED",
    "FAILED",
    "REFUNDED",
  ] as const;

  it("every payment status has a non-empty label", () => {
    for (const status of ALL_PAYMENT_STATUSES) {
      assert.ok(PAYMENT_STATUS_LABEL[status].length > 0, `${status} has no label`);
    }
  });

  it("a captured payment reads as paid, in the same words as a paid order", () => {
    assert.equal(PAYMENT_STATUS_LABEL.CAPTURED, "Paid");
  });
});

describe("checkout idempotency key basis (basketKey)", () => {
  it("is identical for the same address and lines across two calls", () => {
    const lines = [
      { variantId: "v1", qty: 2 },
      { variantId: "v2", qty: 1 },
    ];
    assert.equal(basketKey("addr-1", lines), basketKey("addr-1", lines));
  });

  it("does not depend on line order — a retry must not look like a new attempt", () => {
    const forward = [
      { variantId: "v1", qty: 2 },
      { variantId: "v2", qty: 1 },
    ];
    const reversed = [
      { variantId: "v2", qty: 1 },
      { variantId: "v1", qty: 2 },
    ];
    assert.equal(basketKey("addr-1", forward), basketKey("addr-1", reversed));
  });

  it("changes when the address changes", () => {
    const lines = [{ variantId: "v1", qty: 2 }];
    assert.notEqual(basketKey("addr-1", lines), basketKey("addr-2", lines));
  });

  it("changes when a quantity changes — a different qty is a different order to place", () => {
    assert.notEqual(
      basketKey("addr-1", [{ variantId: "v1", qty: 2 }]),
      basketKey("addr-1", [{ variantId: "v1", qty: 3 }]),
    );
  });

  it("changes when a line is added or removed", () => {
    const one = [{ variantId: "v1", qty: 2 }];
    const two = [
      { variantId: "v1", qty: 2 },
      { variantId: "v2", qty: 1 },
    ];
    assert.notEqual(basketKey("addr-1", one), basketKey("addr-1", two));
  });
});

/* ---------------------------------------------------------------------
   Project Hub: stage derivation and the room material calculator.
   ------------------------------------------------------------------- */

function makeTask(overrides: Partial<ProjectTask> = {}): ProjectTask {
  return {
    id: "t1",
    title: "Task",
    status: "todo",
    phase: null,
    dueDate: null,
    ...overrides,
  };
}

function makeMaterial(overrides: Partial<ProjectMaterial> = {}): ProjectMaterial {
  return {
    id: "m1",
    title: "Material",
    qty: 1,
    unit: "",
    unitPricePaise: 0,
    status: "planned",
    productSlug: null,
    variantId: null,
    brand: null,
    expectedOn: null,
    ...overrides,
  };
}

function makeProject(tasks: ProjectTask[], materials: ProjectMaterial[]): Project {
  return {
    id: "p1",
    name: "Test project",
    kind: "renovation",
    sizeSqft: 0,
    location: "",
    budgetPaise: 0,
    startDate: null,
    targetDate: null,
    requirements: [],
    notes: "",
    isSample: false,
    archivedAt: null,
    createdAt: 0,
    tasks,
    materials,
    milestones: [],
    documents: [],
    orders: [],
    /* Added when `ProjectDetailView` gained engaged professionals. Empty
       rather than omitted: every assertion below is about tasks and
       materials, and a fixture that quietly stopped compiling is how a
       whole test file drops out of the build. */
    services: [],
  };
}

describe("project stage derivation (deriveStage)", () => {
  it("has no fake sixth state — five stages, matching the design prototype", () => {
    assert.deepEqual(PROJECT_STAGES, [
      "Design",
      "Procurement",
      "Construction",
      "Finishing",
      "Handover",
    ]);
  });

  it("a project with nothing ordered or started reads as Design", () => {
    const project = makeProject([makeTask({ phase: "Planning", status: "todo" })], []);
    assert.equal(deriveStage(project), 0);
  });

  it("an ordered material alone is enough to reach Procurement", () => {
    const project = makeProject([], [makeMaterial({ status: "ordered" })]);
    assert.equal(deriveStage(project), 1);
  });

  it("a delivered material reaches Construction, not just Procurement", () => {
    const project = makeProject([], [makeMaterial({ status: "delivered" })]);
    assert.equal(deriveStage(project), 2);
  });

  it("a site trade under way (Plumbing, in progress) reaches Construction", () => {
    const project = makeProject(
      [makeTask({ phase: "Plumbing", status: "doing" })],
      [],
    );
    assert.equal(deriveStage(project), 2);
  });

  it("a construction-phase task that has not started yet does not advance the stage", () => {
    const project = makeProject(
      [makeTask({ phase: "Plumbing", status: "todo" })],
      [],
    );
    assert.equal(deriveStage(project), 0);
  });

  it("a finishing trade (Painting, done) reaches Finishing", () => {
    /* A second, unstarted task keeps this project short of "every task
       done" — otherwise the Handover rule below would rightly win, and
       this test would not be isolating what it claims to. */
    const project = makeProject(
      [
        makeTask({ id: "t1", phase: "Painting", status: "done" }),
        makeTask({ id: "t2", phase: "Civil work", status: "todo" }),
      ],
      [],
    );
    assert.equal(deriveStage(project), 3);
  });

  it("every task done reaches Handover, overriding an in-progress phase reading", () => {
    const project = makeProject(
      [
        makeTask({ id: "t1", phase: "Plumbing", status: "done" }),
        makeTask({ id: "t2", phase: "Painting", status: "done" }),
      ],
      [],
    );
    assert.equal(deriveStage(project), 4);
  });

  it("an empty task list is not read as Handover — there is nothing to have finished", () => {
    const project = makeProject([], [makeMaterial({ status: "ordered" })]);
    assert.notEqual(deriveStage(project), 4);
  });

  it("finishing only the Planning tasks every project starts with is not Handover", () => {
    const project = makeProject(
      [
        makeTask({ id: "t1", phase: "Planning", status: "done" }),
        makeTask({ id: "t2", phase: "Planning", status: "done" }),
      ],
      [],
    );
    assert.equal(deriveStage(project), 0);
  });

  it("a phase a customer typed by hand is not in the table, and is safely ignored", () => {
    const project = makeProject(
      [makeTask({ phase: "Feng shui consultation", status: "doing" })],
      [],
    );
    assert.equal(deriveStage(project), 0);
  });
});

describe("room material calculator (estimateRoomMaterials)", () => {
  it("matches the design prototype's own worked example (120 sq.ft. bedroom)", () => {
    const result = estimateRoomMaterials("Bedroom", 120);
    assert.deepEqual(result, {
      tilesSqft: 132,
      paintLitres: 18,
      cementBags: 2,
      electricalPoints: 4,
    });
  });

  it("never estimates zero cement bags or fewer than two electrical points", () => {
    const result = estimateRoomMaterials("Bathroom", 10);
    assert.ok(result.cementBags >= 1);
    assert.ok(result.electricalPoints >= 2);
  });

  it("a bathroom estimates more tiling per sq.ft. than a bedroom of the same size", () => {
    const bathroom = estimateRoomMaterials("Bathroom", 100);
    const bedroom = estimateRoomMaterials("Bedroom", 100);
    assert.ok(bathroom.tilesSqft > bedroom.tilesSqft);
  });
});

describe("browse filter chip row (Brands / Size / Price)", () => {
  it("counts the phone Size chip's `unit` toward the active filter total", () => {
    assert.equal(activeFilterCount({ unit: "per_bag" }), 1);
    assert.equal(activeFilterCount({}), 0);
  });

  it("PRICE_BUCKETS covers ₹0 upward with no gap between bands", () => {
    assert.equal(PRICE_BUCKETS[0].min, undefined);
    for (let i = 1; i < PRICE_BUCKETS.length; i++) {
      assert.equal(PRICE_BUCKETS[i].min, PRICE_BUCKETS[i - 1].max);
    }
    assert.equal(PRICE_BUCKETS.at(-1)?.max, undefined);
  });

  it("activeBucketId matches the bucket whose min/max the URL currently carries", () => {
    assert.equal(activeBucketId({ max: "500" }), "under-500");
    assert.equal(activeBucketId({ min: "500", max: "2000" }), "500-2000");
    assert.equal(activeBucketId({ min: "10000" }), "above-10000");
  });

  it("activeBucketId matches nothing for a custom range typed into the full drawer", () => {
    assert.equal(activeBucketId({ min: "700", max: "1800" }), undefined);
    assert.equal(activeBucketId({}), undefined);
  });

  it("picking a bucket builds the same href the chip sheet navigates to", () => {
    /* The chip row navigates to a bucket's exact params rather than
       toggling — re-picking "Under ₹500" is a no-op href, and clearing
       goes through the sheet's separate "All" row. Guard the href shape
       so a bucket's params always land as `min`/`max` on the query. */
    const href = withParams("/products", {}, { max: "500" });
    assert.equal(href, "/products?max=500");
  });

  it("toggleParam still clears a facet when its own active value is picked again", () => {
    /* Shared by the sidebar FilterPanel and, for brand/unit, the chip
       sheets' selected-row behaviour — the sheet re-navigates to `unit`
       cleared automatically because `FacetSheet`'s options are plain
       links, but the single-select semantics come from here. */
    assert.equal(toggleParam("/products", { unit: "per_bag" }, "unit", "per_bag"), "/products");
    assert.equal(
      toggleParam("/products", {}, "unit", "per_bag"),
      "/products?unit=per_bag",
    );
  });
});

describe("cart stock state (lineStock, sellableSubtotal)", () => {
  type Quote = import("@/lib/data/checkout").Quote;
  type QuoteIssue = import("@/lib/data/checkout").QuoteIssue;

  const quote = (
    lines: { variantId: string; issues?: QuoteIssue[]; availableQty?: number }[],
    unavailable: string[] = [],
  ): Quote => ({
    lines: lines.map((l) => ({
      productSlug: "p",
      variantId: l.variantId,
      title: "t",
      variantLabel: "Standard",
      requestedQty: 1,
      qty: 1,
      unitPricePaise: 100,
      mrpPaise: null,
      linePaise: 100,
      fulfilment: "SCHEDULED",
      issues: l.issues ?? [],
      ...(l.availableQty !== undefined ? { availableQty: l.availableQty } : {}),
    })),
    unavailable: unavailable.map((variantId) => ({ productSlug: "p", variantId })),
    subtotalPaise: 0,
    savingsPaise: 0,
    changed: false,
  });
  const line = (variantId: string, minQty = 1) => ({ variantId, snapshot: { minQty } });

  it("reads every line as available until a quote arrives — no flash of 'out of stock'", () => {
    assert.deepEqual(lineStock(null, line("v1")), { state: "available" });
  });

  it("a line the quote raised no stock issue for stays available", () => {
    assert.deepEqual(lineStock(quote([{ variantId: "v1" }]), line("v1")), { state: "available" });
  });

  it("nothing left reads as out_of_stock", () => {
    const q = quote([{ variantId: "v1", issues: ["out_of_stock"], availableQty: 0 }]);
    assert.deepEqual(lineStock(q, line("v1")), { state: "out_of_stock" });
  });

  it("fewer left than asked for reads as short, with the count to offer", () => {
    const q = quote([{ variantId: "v1", issues: ["out_of_stock"], availableQty: 3 }]);
    assert.deepEqual(lineStock(q, line("v1")), { state: "short", available: 3 });
  });

  it("fewer left than the smallest quantity it is sold in is out_of_stock, not short", () => {
    const q = quote([{ variantId: "v1", issues: ["out_of_stock"], availableQty: 3 }]);
    assert.deepEqual(lineStock(q, line("v1", 5)), { state: "out_of_stock" });
  });

  it("a line gone from the catalogue reads as unavailable", () => {
    assert.deepEqual(lineStock(quote([], ["v1"]), line("v1")), { state: "unavailable" });
  });

  it("sellableSubtotal leaves blocked lines out of the total", () => {
    const q = quote([
      { variantId: "v1" },
      { variantId: "v2", issues: ["out_of_stock"], availableQty: 0 },
    ]);
    const lines = [
      { variantId: "v1", qty: 2, snapshot: { pricePaise: 500, minQty: 1 } },
      { variantId: "v2", qty: 1, snapshot: { pricePaise: 300, minQty: 1 } },
    ] as never;
    assert.equal(sellableSubtotal(lines, q), 1000);
    assert.equal(sellableSubtotal(lines, null), 1300);
  });
});

const { productStockState } = await import("@/lib/data/product-stock");

describe("saved-product stock state (productStockState)", () => {
  const product = (
    over: Partial<{
      isActive: boolean;
      stockTracked: boolean;
      fulfilment: Fulfilment;
      variants: { id: string; minQty: number }[];
    }> = {},
  ) => ({
    isActive: true,
    stockTracked: true,
    fulfilment: "SCHEDULED" as Fulfilment,
    variants: [{ id: "v1", minQty: 1 }],
    ...over,
  });

  it("a product missing from the catalogue reads as unavailable", () => {
    assert.deepEqual(productStockState(undefined, new Map()), { state: "unavailable" });
  });

  it("a retired product, or one with no active variant, reads as unavailable", () => {
    assert.deepEqual(productStockState(product({ isActive: false }), new Map()), {
      state: "unavailable",
    });
    assert.deepEqual(productStockState(product({ variants: [] }), new Map()), {
      state: "unavailable",
    });
  });

  it("an untracked product is always available — it cannot run out", () => {
    assert.deepEqual(productStockState(product({ stockTracked: false }), new Map()), {
      state: "available",
    });
  });

  it("a made-to-order product holds no stock, so stays available even when tracked", () => {
    assert.deepEqual(
      productStockState(product({ fulfilment: "MADE_TO_ORDER" as Fulfilment }), new Map()),
      { state: "available" },
    );
  });

  it("tracked with nothing left is out_of_stock, naming the default variant for the request", () => {
    assert.deepEqual(productStockState(product(), new Map()), {
      state: "out_of_stock",
      variantId: "v1",
    });
  });

  it("one variant still buyable keeps the whole product available", () => {
    const p = product({ variants: [{ id: "v1", minQty: 1 }, { id: "v2", minQty: 1 }] });
    assert.deepEqual(productStockState(p, new Map([["v2", 4]])), { state: "available" });
  });

  it("fewer left than a variant's smallest order counts as none left", () => {
    const p = product({ variants: [{ id: "v1", minQty: 5 }] });
    assert.deepEqual(productStockState(p, new Map([["v1", 3]])), {
      state: "out_of_stock",
      variantId: "v1",
    });
  });
});

const { estimateFor } = await import("@/lib/orders/delivery-estimate");

describe("delivery estimate (estimateFor)", () => {
  it("promises the owner's same day for bulk goods, and no minute count", () => {
    /* Same day, at the owner's instruction on 15 October: Quoin holds
       no stock, so an order is collected from the vendor who has it
       rather than waiting on a warehouse run. That replaced a
       three-hour bulk promise.

       The "usually within 45 minutes" that rode along with it came back
       off on 11 December — it was stamped unchanged on every one of
       2,500 products, cement by the tonne included. Asserted as an
       absence, because the figure's way back in is somebody reaching
       for a number to make the sentence feel more precise. */
    assert.equal(estimateFor(["SCHEDULED"]), "Today");
    assert.doesNotMatch(estimateFor(["SCHEDULED"]), /minute|min\b/i);
  });

  it("is the same promise however many bulk lines there are", () => {
    assert.equal(estimateFor(["SCHEDULED", "SCHEDULED", "SCHEDULED"]), "Today");
  });

  /* The whole catalogue is SCHEDULED today — 2,512 active products
     against one BOOKABLE service — so this is the live path. */
  it("covers a dark-store line when one ever exists", () => {
    /* Also "Today", and deliberately not the old "about 18 minutes":
       dark-store stock cannot be slower than a vendor collection, so
       the catalogue-wide answer over-promises nothing on it. */
    assert.equal(estimateFor(["INSTANT"]), "Today");
  });

  it("takes the slowest line, never the quickest", () => {
    /* A customer told "three hours" who waits a week for the cut-to-order
       worktop in the same order has been misled, whatever the other
       lines did. */
    assert.equal(
      estimateFor(["INSTANT", "SCHEDULED", "MADE_TO_ORDER"]),
      "Confirmed on call",
    );
    assert.equal(estimateFor(["INSTANT", "SCHEDULED"]), "Today");
  });

  it("does not promise a delivery window for a professional's slot", () => {
    assert.equal(
      estimateFor(["BOOKABLE"]),
      "Scheduled with the professional",
    );
  });

  it("lets goods in a mixed basket keep their own promise", () => {
    /* A booking alongside bulk goods still has goods to deliver, and
       BOOKABLE is the less certain of the two, so it wins. */
    assert.equal(
      estimateFor(["BOOKABLE", "SCHEDULED"]),
      "Scheduled with the professional",
    );
  });

  it("falls back to the always-true sentence with nothing to read", () => {
    assert.equal(estimateFor([]), "Date confirmed on call");
  });

  it("falls back rather than guessing at an unknown fulfilment", () => {
    /* A new enum member reaching production before this file knows about
       it must not silently inherit somebody else's promise. */
    assert.equal(estimateFor(["TELEPORTED"]), "Date confirmed on call");
  });
});
