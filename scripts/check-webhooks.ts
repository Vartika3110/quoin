/* Must be first: populates process.env before Prisma is constructed. */
import "../src/lib/load-env-file";

import { PrismaClient } from "@prisma/client";

/**
 * What Razorpay has actually delivered, and whether it was believed.
 *
 *   npm run check:webhooks            # the last 20 deliveries
 *   npm run check:webhooks -- 50      # the last 50
 *
 * Read-only. It writes nothing and is safe to point at production.
 *
 * `payment_webhooks` is the only record anywhere of whether the gateway
 * is reaching this application, and until now the only ways to read it
 * were the admin dashboard — which needs the admin hostname, the staff
 * flag *and* an `ADMIN_ALLOWLIST` entry — or SQL. That is too much
 * friction for the question you ask most often while fixing a webhook,
 * which is "did that one arrive?".
 *
 * The three outcomes worth telling apart, because they have different
 * causes and different fixes:
 *
 *   - **Nothing new.** The delivery never arrived. The subscription is
 *     missing, disabled, pointed at a URL that redirects or 404s, or
 *     sitting behind Vercel's deployment protection. Nothing in this
 *     application can be wrong, because nothing in it ran.
 *   - **Arrived, signature rejected.** It reached the route and the HMAC
 *     did not match, so `RAZORPAY_WEBHOOK_SECRET` in Vercel and the
 *     secret on the subscription are different strings. Copy it again
 *     and redeploy — the value is frozen at import, so changing it in
 *     Vercel alone changes nothing.
 *   - **Arrived and recorded.** The gateway and this application agree.
 *
 * Note it reports deliveries, not payments: a `payment.failed` that
 * verified is a healthy webhook and an unhappy customer, and those are
 * two different problems.
 */

const DEFAULT_LIMIT = 20;

function parseLimit(argv: string[]): number {
  const raw = argv.find((a) => /^\d+$/.test(a));
  if (!raw) return DEFAULT_LIMIT;
  /* Capped rather than rejected: a fat-fingered 100000 should print a
     long report, not an error about how to ask for one. */
  return Math.min(Number(raw), 500);
}

function ago(then: Date): string {
  const days = Math.floor((Date.now() - then.getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/**
 * How far the last few checkouts actually got.
 *
 * A webhook history on its own cannot tell "nobody has tried to pay"
 * from "somebody paid and the delivery never arrived", and those need
 * opposite responses — go and place an order, versus go and look at the
 * subscription. One `Payment` row is written the moment a gateway order
 * is created and the customer is handed to Razorpay, so it is the
 * evidence that an attempt happened at all.
 *
 * The pairing to read for:
 *
 *   - **No payments, no webhooks** — nothing has been attempted. There
 *     is nothing wrong with the integration; there is nothing in it.
 *   - **A `RAZORPAY` row at `CREATED`, no webhook** — the customer
 *     reached the gateway and nothing came back. Either they abandoned
 *     the modal, or the payment succeeded and the delivery is lost,
 *     which is the one case worth alarm.
 *   - **A `CAPTURED` row** — settled, and the webhook that did it is in
 *     the list below.
 */
async function reportAttempts(db: PrismaClient): Promise<void> {
  const [orderCount, payments] = await Promise.all([
    db.order.count(),
    db.payment.findMany({
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        provider: true,
        status: true,
        providerOrderId: true,
        amountPaise: true,
        createdAt: true,
      },
    }),
  ]);

  console.log(`[attempts] ${orderCount} orders, ${payments.length === 0 ? "no" : "recent"} payment rows.`);

  if (payments.length === 0) {
    console.log(
      "           Nothing has been handed to the gateway. Until somebody places\n" +
        "           an order and pays it, no webhook can fire and the history below\n" +
        "           cannot change.\n",
    );
    return;
  }

  for (const p of payments) {
    console.log(
      `  ${p.createdAt.toISOString()}  ${p.provider.padEnd(8)}  ${p.status.padEnd(10)}  ${p.amountPaise}p` +
        (p.providerOrderId ? `  ${p.providerOrderId}` : ""),
    );
  }
  console.log("");
}

async function main() {
  const limit = parseLimit(process.argv.slice(2));
  const db = new PrismaClient();

  try {
    await reportAttempts(db);

    const [total, rejected, rows] = await Promise.all([
      db.paymentWebhook.count(),
      db.paymentWebhook.count({ where: { signatureValid: false } }),
      db.paymentWebhook.findMany({
        orderBy: { receivedAt: "desc" },
        take: limit,
        select: {
          event: true,
          signatureValid: true,
          outcome: true,
          error: true,
          providerOrderId: true,
          receivedAt: true,
        },
      }),
    ]);

    if (total === 0) {
      console.log("[webhooks] No deliveries, ever.");
      console.log("           Razorpay has never reached this application. Check that a");
      console.log("           subscription exists, is enabled, and points at a URL that");
      console.log("           answers a POST without redirecting.");
      return;
    }

    const accepted = total - rejected;
    const newest = rows[0];

    console.log(
      `[webhooks] ${total} deliveries ever — ${accepted} verified, ${rejected} rejected.`,
    );
    console.log(
      `           Newest: ${newest.receivedAt.toISOString()} (${ago(newest.receivedAt)}).\n`,
    );

    for (const row of rows) {
      const verdict = row.signatureValid ? "ok " : "REJECTED";
      const detail = row.signatureValid
        ? (row.outcome ?? "—")
        : "signature did not match";
      console.log(
        `  ${row.receivedAt.toISOString()}  ${verdict}  ${(row.event ?? "unknown").padEnd(18)}  ${detail}` +
          (row.providerOrderId ? `  ${row.providerOrderId}` : "") +
          (row.error ? `  (${row.error})` : ""),
      );
    }

    /* The one piece of advice worth printing unprompted. A run of
       rejections is a secret mismatch and nothing else, and it is the
       failure people most often misread as "the webhook is broken". */
    if (rows.every((r) => !r.signatureValid)) {
      console.log(
        "\n           Every delivery shown was rejected. That is a secret mismatch,\n" +
          "           not a connectivity problem: the deliveries are arriving. Re-copy\n" +
          "           the subscription's secret into RAZORPAY_WEBHOOK_SECRET and redeploy.",
      );
    }
  } finally {
    await db.$disconnect();
  }
}

void main();
