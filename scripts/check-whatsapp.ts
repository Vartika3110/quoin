/* Must be first: populates process.env before Prisma is constructed. */
import "../src/lib/load-env-file";

import { PrismaClient } from "@prisma/client";
import { TEMPLATE_NAME } from "../src/lib/whatsapp/templates";

/**
 * Whether WhatsApp is configured, and what it has actually sent.
 *
 * `npm run check:whatsapp` — read-only, safe against production.
 *
 * The same shape as `check-webhooks.ts`, for the same reason it was
 * written: during the Razorpay investigation the question that mattered
 * was never "is the code right" but "did anything happen, and how far
 * did it get". WhatsApp has exactly that problem and one more — it is
 * **seven** templates across **two** integrations sharing **one** pair
 * of credentials, which is the easiest thing in this deploy to
 * half-configure. A missing `WHATSAPP_OTP_TEMPLATE` hides phone sign-in
 * on the storefront; a missing `WHATSAPP_TEMPLATE_LANGUAGE` fails every
 * order message at Meta with an error that reads like bad credentials.
 * Neither announces itself.
 *
 * Reports presence, never values. The access token is a bearer
 * credential for the business's whole WhatsApp account.
 */

function present(name: string): boolean {
  return Boolean(process.env[name]?.trim());
}

function line(name: string, note: string): string {
  return `  ${present(name) ? "set    " : "MISSING"}  ${name.padEnd(30)}  ${note}`;
}

function reportConfig(): void {
  /* Said out loud, because the obvious reading is wrong and costs an
     afternoon: this reports the **local** `.env.local`, not Vercel.
     Variables set in Vercel Production will still read MISSING here, and
     that is correct rather than a fault — nothing on this machine can
     see them. Production configuration is reported by
     `/api/v1/health`, which names the same variables and is gated behind
     `CRON_SECRET`:

       curl -H "Authorization: Bearer $CRON_SECRET" \
            https://www.quoin.co.in/api/v1/health

     The `[sends]` section below is different again — it reads the
     production database, so it is true wherever this is run from. */
  console.log("[scope]  config below is .env.local, NOT Vercel.");
  console.log("         For production: /api/v1/health with CRON_SECRET.\n");

  /* Shared by both integrations — one business number. This is why
     finishing the Meta setup once closes sign-in *and* order messages. */
  const shared = [
    line("WHATSAPP_PHONE_NUMBER_ID", "Meta → WhatsApp → API Setup"),
    line("WHATSAPP_ACCESS_TOKEN", "System User token, not the 24-hour setup one"),
  ];

  const otp = [
    line("WHATSAPP_OTP_TEMPLATE", "template NAME, category Authentication"),
    line("WHATSAPP_OTP_LANGUAGE", "only if the template is not plain 'en'"),
    line("SUPABASE_URL", "also needed at build time for the image optimiser"),
    line("SUPABASE_ANON_KEY", ""),
    line("SUPABASE_SMS_HOOK_SECRET", "from Supabase → Hooks → Send SMS"),
  ];

  const orders = [
    line("WHATSAPP_TEMPLATE_LANGUAGE", "must match how the templates are registered"),
    line("WHATSAPP_MESSAGE_MODE", "'text' only until templates are approved"),
    line("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "for delivery receipts"),
    line("WHATSAPP_APP_SECRET", "signature check on inbound webhooks"),
  ];

  console.log("[config] shared by both integrations");
  for (const l of shared) console.log(l);

  console.log("\n[config] phone sign-in");
  for (const l of otp) console.log(l);

  console.log("\n[config] order notifications");
  for (const l of orders) console.log(l);

  /* The two gates, stated the way the code states them, so this says
     what the storefront will actually do rather than leaving it to be
     inferred from a list of ticks. */
  const otpReady =
    present("WHATSAPP_PHONE_NUMBER_ID") &&
    present("WHATSAPP_ACCESS_TOKEN") &&
    present("WHATSAPP_OTP_TEMPLATE") &&
    present("SUPABASE_URL") &&
    present("SUPABASE_ANON_KEY");

  const ordersReady =
    present("WHATSAPP_PHONE_NUMBER_ID") && present("WHATSAPP_ACCESS_TOKEN");

  console.log(
    `\n[gates]  phone sign-in: ${otpReady ? "OFFERED" : "HIDDEN — /signin shows Google only"}`,
  );
  console.log(
    `         order messages: ${ordersReady ? "SENDING" : "every send recorded FAILED, 'WhatsApp is not configured'"}`,
  );

  if (!ordersReady && process.env.WHATSAPP_MESSAGE_MODE?.trim() === "text") {
    console.log(
      "\n         MESSAGE_MODE is 'text' but there are no credentials to send with.",
    );
  }
}

function reportTemplates(): void {
  console.log("\n[templates] the seven to register in the WhatsApp Manager");
  console.log("  order_* names come from src/lib/whatsapp/templates.ts — the");
  console.log("  names there are the contract, so register them exactly.\n");
  for (const [type, name] of Object.entries(TEMPLATE_NAME)) {
    console.log(`  ${name.padEnd(32)}  ${type}`);
  }
  console.log(
    `  ${(process.env.WHATSAPP_OTP_TEMPLATE?.trim() || "<WHATSAPP_OTP_TEMPLATE unset>").padEnd(32)}  sign-in code (Authentication + copy-code button)`,
  );
}

async function reportSends(db: PrismaClient): Promise<void> {
  const [total, byStatus, recent] = await Promise.all([
    db.whatsAppNotification.count(),
    db.whatsAppNotification.groupBy({ by: ["status"], _count: { _all: true } }),
    db.whatsAppNotification.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        messageType: true,
        recipientType: true,
        status: true,
        errorMessage: true,
        attempts: true,
        createdAt: true,
      },
    }),
  ]);

  if (total === 0) {
    console.log("\n[sends] Nothing has ever been queued.");
    console.log("        No order has reached a status that notifies — which with");
    console.log("        0 settled orders is expected, not a fault.");
    return;
  }

  const counts = byStatus.map((s) => `${s._count._all} ${s.status}`).join(", ");
  console.log(`\n[sends] ${total} queued — ${counts}.\n`);

  for (const row of recent) {
    console.log(
      `  ${row.createdAt.toISOString()}  ${row.status.padEnd(8)}  ${row.messageType.padEnd(18)}  →${row.recipientType}` +
        (row.attempts > 1 ? `  ${row.attempts} attempts` : "") +
        (row.errorMessage ? `  (${row.errorMessage})` : ""),
    );
  }
}

async function main() {
  reportConfig();
  reportTemplates();

  const db = new PrismaClient();
  try {
    await reportSends(db);
  } finally {
    await db.$disconnect();
  }
}

void main();
