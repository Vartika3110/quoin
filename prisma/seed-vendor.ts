/**
 * One vendor, as a form to fill in.
 *
 *   npx tsx prisma/seed-vendor.ts
 *
 * `Vendor` has had every column it needs since the Django port — legal
 * and trade name, GSTIN and PAN, two phone numbers, an address, the four
 * bank fields, terms — and `src/app/admin/vendors/new` has had a form
 * over all of it. What has never existed is a single row. `VEN-01` in
 * `docs/QUOIN_LAUNCH_READINESS.md` reads "**0 vendor rows**", which is
 * why `VEN-04` can also say the vendor dispatch path has never carried a
 * real order: there is nobody to dispatch to.
 *
 * So this is the shape of a real vendor with placeholders where the
 * facts go, to be edited and run once. It is not a fixture and nothing
 * in the test suite imports it — a row written here is a live row in a
 * live catalogue, reached by `Product.vendorId`, and eventually paid.
 *
 * ## It refuses to run until it has been edited
 *
 * Every value below is deliberately invalid or obviously fake, and
 * `PLACEHOLDERS_REPLACED` is false. Running it as it stands prints what
 * is still unfilled and writes nothing.
 *
 * That guard is not ceremony. `markVerified` is what makes a vendor
 * payable and it checks for a payment route, so a seeded row carrying
 * `000000000000` / `XXXX0000000` is one careless "verify" away from
 * being a vendor the weekly payout run (VEN-05, unbuilt) would try to
 * pay. The admin form is the right way to add a vendor you have papers
 * for; this exists for the first one, before there is anybody to log in
 * as.
 *
 * ## What it deliberately does not do
 *
 * It creates the vendor `DRAFT`, because `createVendor` always does and
 * there is no override — verification is a person's judgement recorded
 * with a note, never a seed script's. It attaches no products: pointing
 * `Product.vendorId` at this row changes who is paid for 488 live
 * listings, and that is a decision per product, not a side effect of
 * seeding a contact.
 */
import { PrismaClient } from "@prisma/client";
import {
  isAccountNumberShaped,
  isIfscShaped,
  isVpaShaped,
} from "../src/lib/vendors/identifiers";

/** Flip to true in the same edit that replaces the values below. */
const PLACEHOLDERS_REPLACED = false;

/**
 * `gstin` and `pan` are `null` rather than placeholder strings.
 *
 * Both are nullable on purpose — a supplier below the registration
 * threshold has neither — so `null` is a legitimate value a real vendor
 * may keep. A fake one would not be: the GSTIN checksum is verified on
 * write (`src/lib/vendors/identifiers.ts`), an invented fifteen
 * characters would be rejected, and inventing one that *passes* the
 * checksum would be manufacturing a plausible tax identifier, which is
 * the one thing this file must not do. Fill them in from the
 * certificate, or leave them null if there is none.
 */
const VENDOR = {
  legalName: "PLACEHOLDER — the name printed on the PAN",
  tradeName: "PLACEHOLDER — what the shop is called",
  gstin: null as string | null,
  pan: null as string | null,
  /* The number that answers the shop. Often a landline. */
  phone: "+910000000000",
  /* Where the new-order WhatsApp goes, when that is not `phone`. Leave
     null and `vendorWhatsAppNumber` falls back to `phone`. */
  whatsappPhone: null as string | null,
  email: "placeholder@example.invalid",

  addressLine: "PLACEHOLDER — street address",
  city: "PLACEHOLDER — city",
  state: "PLACEHOLDER — state",
  pincode: "000000",

  /* Shape-valid so the admin form and `isPayable` lay out correctly, and
     unmistakably not an account. The name is the one the *bank* holds,
     which routinely differs from the legal name — that difference is the
     whole reason the column exists separately. */
  bankAccountName: "PLACEHOLDER — the name the bank holds",
  bankAccountNumber: "000000000000",
  bankIfsc: "XXXX0000000",
  upiVpa: "placeholder@upi",

  /* Seven is the weekly cycle the schema defaults to. */
  paymentTermsDays: 7,
  notes: "PLACEHOLDER — seeded row; replace before verifying.",
};

/** What still looks like a placeholder rather than a fact. */
function outstanding(): string[] {
  const out: string[] = [];

  for (const [key, value] of Object.entries(VENDOR)) {
    if (typeof value === "string" && value.includes("PLACEHOLDER")) {
      out.push(`${key} is still a placeholder`);
    }
  }
  if (VENDOR.phone.replace(/\D/g, "").replace(/^91/, "") === "0000000000") {
    out.push("phone is still zeroes");
  }
  if (VENDOR.pincode === "000000") out.push("pincode is still zeroes");
  if (VENDOR.email.endsWith(".invalid")) out.push("email is still the .invalid placeholder");

  /* Shape-valid but reserved: these are the exact strings written above,
     so a real value of the right shape passes while the placeholder does
     not. Checked for shape too, so a typo in a replacement is caught
     here rather than by `createVendor` after the edit is forgotten. */
  if (VENDOR.bankAccountNumber === "000000000000") {
    out.push("bankAccountNumber is still zeroes");
  } else if (!isAccountNumberShaped(VENDOR.bankAccountNumber)) {
    out.push("bankAccountNumber is not nine to eighteen digits");
  }

  if (VENDOR.bankIfsc === "XXXX0000000") {
    out.push("bankIfsc is still the XXXX placeholder");
  } else if (!isIfscShaped(VENDOR.bankIfsc)) {
    out.push("bankIfsc is not four letters, a zero and six more");
  }

  if (VENDOR.upiVpa === "placeholder@upi") {
    out.push("upiVpa is still the placeholder (set it to \"\" if there is no UPI)");
  } else if (VENDOR.upiVpa !== "" && !isVpaShaped(VENDOR.upiVpa)) {
    out.push("upiVpa is not name@handle");
  }

  return out;
}

async function main() {
  const left = outstanding();

  if (!PLACEHOLDERS_REPLACED || left.length > 0) {
    console.error("[vendor] Nothing written — this file is still a blank form.\n");
    if (left.length > 0) {
      for (const item of left) console.error(`  · ${item}`);
      console.error("");
    }
    if (!PLACEHOLDERS_REPLACED) {
      console.error("  · PLACEHOLDERS_REPLACED is false\n");
    }
    console.error(
      "        Edit prisma/seed-vendor.ts with the vendor's real details,\n" +
        "        set PLACEHOLDERS_REPLACED to true, and run it again. The row\n" +
        "        is created DRAFT either way — verifying it is a separate,\n" +
        "        deliberate act in the admin console.\n",
    );
    process.exitCode = 1;
    return;
  }

  /* Imported here rather than at the top so that the refusal path above
     never opens a database connection. Running this by accident against
     production should cost nothing at all. */
  const { createVendor } = await import("../src/lib/data/vendors");
  const db = new PrismaClient();

  try {
    const existing = await db.vendor.findFirst({
      where: { legalName: VENDOR.legalName },
      select: { id: true },
    });
    if (existing) {
      console.log(`[vendor] "${VENDOR.legalName}" already exists (${existing.id}). Nothing written.`);
      return;
    }

    const vendor = await createVendor({
      legalName: VENDOR.legalName,
      tradeName: VENDOR.tradeName,
      ...(VENDOR.gstin ? { gstin: VENDOR.gstin } : {}),
      ...(VENDOR.pan ? { pan: VENDOR.pan } : {}),
      phone: VENDOR.phone,
      ...(VENDOR.whatsappPhone ? { whatsappPhone: VENDOR.whatsappPhone } : {}),
      email: VENDOR.email,
      addressLine: VENDOR.addressLine,
      city: VENDOR.city,
      state: VENDOR.state,
      pincode: VENDOR.pincode,
      bankAccountName: VENDOR.bankAccountName,
      bankAccountNumber: VENDOR.bankAccountNumber,
      bankIfsc: VENDOR.bankIfsc,
      upiVpa: VENDOR.upiVpa,
      paymentTermsDays: VENDOR.paymentTermsDays,
      notes: VENDOR.notes,
    });

    console.log(`[vendor] Created ${vendor.id} — "${vendor.legalName}", status DRAFT.`);
    console.log("         Verify it in the admin console once the bank check has passed.");
  } finally {
    await db.$disconnect();
  }
}

void main();
