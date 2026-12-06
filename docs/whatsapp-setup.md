# WhatsApp setup — the running order

Two integrations share one Meta account, one business number and one
pair of credentials: **phone sign-in** (a code to a customer's handset)
and **order notifications** (to customers and vendors). They are
described separately — [`whatsapp-otp.md`](whatsapp-otp.md) and
[`whatsapp-orders.md`](whatsapp-orders.md) — because they fail
differently and are read by people solving different problems.

This file is neither of those. It is the **order to do things in**, once,
with the waits in the right places. It restates nothing: where a detail
matters, it points at the file that owns it, so there is one copy to
keep correct.

Nothing here is code. Every step is in a dashboard, and the only thing
this repository contributes is `npm run check:whatsapp`, which reports
what is configured and what each gate will therefore do.

**Decided:** the number currently published as `COMPANY.supportPhone`
becomes the WhatsApp sender, and **support moves to a new number**. So
the sender ends up dedicated to notifications, which is the safer of the
two arrangements — the human support line keeps the WhatsApp Business
app, which the API and the app cannot share.

Two things follow, and neither is a defect:

- The number customers are *told* to contact is not the number their
  order notifications arrive from. Some will reply to the notification
  anyway, and `/api/v1/webhooks/whatsapp` ignores inbound messages by
  design — WhatsApp is never the source of truth. Those replies reach
  only the Meta Business Suite inbox, so set a greeting or away message
  on the sender pointing at the published number.
- `COMPANY.supportPhone` must be updated in the same change that
  publishes the new number. It is read by `/contact` and `/grievance`
  and nowhere else, so the two cannot drift.

---

## A. Free the number

- [ ] **Export any chat history worth keeping.** Per chat: ⋮ → More →
      Export chat. Deleting the WhatsApp account deletes its history and
      Meta keeps no copy. This is the only irreversible step in this file.
- [ ] Delete the WhatsApp account from the handset.

Skip both if the number has never been on WhatsApp.

## B. Account, WABA, sender

- [ ] `business.facebook.com` — use the existing Meta Business Account if
      there is one. Two business accounts over one brand is painful to
      untangle.
- [ ] `developers.facebook.com` → Create App → **Business** → add the
      **WhatsApp** product. This creates the WhatsApp Business Account.
- [ ] WhatsApp → API Setup → add the number as a sender, verify by SMS or
      voice.
- [ ] Copy the **Phone number ID** — not the phone number.

## C. Business verification — start it now, let it run

- [ ] Business Settings → Security Centre → start verification.

The longest queue here, and templates will not finish approving without
it. Everything below can proceed while it runs, so starting it late is
the single easiest way to lose a week.

## D. The token that does not expire

- [ ] Business Settings → Users → **System Users** → Add.
- [ ] Give it the WhatsApp Business Account with
      `whatsapp_business_messaging`.
- [ ] Generate a token with **no expiry**. Copy it.

**Not** the token on the API Setup page. That one lasts 24 hours, so
sign-in and notifications work for a day and then stop with errors that
read like a credentials problem. See Trap 1 in
[`whatsapp-otp.md`](whatsapp-otp.md).

## E. First half of the configuration

- [ ] Vercel → Production → set `WHATSAPP_PHONE_NUMBER_ID` and
      `WHATSAPP_ACCESS_TOKEN`.
- [ ] **Redeploy.** `env` is frozen at module import and Vercel bakes
      variables into a deployment, so changing them alone changes nothing.
- [ ] `npm run check:whatsapp` → `order messages: SENDING`.

These two variables are shared, which is why one step moves both
integrations. Order notifications can now send as free-form text —
`WHATSAPP_MESSAGE_MODE=text` — which proves the credentials and the code
before any template exists. It does **not** prove delivery: WhatsApp only
accepts free-form inside a 24-hour window after the customer messaged
you, and every message this app sends is unsolicited by that definition.
Do not leave it on.

## F. Templates

Seven: six order templates and one for sign-in. Bodies, parameter
positions and the per-template rules are in
[`whatsapp-orders.md`](whatsapp-orders.md) — that file owns the copy, and
changing it means re-submitting.

- [ ] **Submit the six Utility templates first.** The Authentication one
      is gated — see below — and the Utility six are not.
- [ ] The **Authentication** template, when the account is eligible. It
      must carry a **copy-code button** (Trap 2,
      [`whatsapp-otp.md`](whatsapp-otp.md)).

> **Authentication templates are not available to a new account.**
> WhatsApp Manager answers *"This WhatsApp Business account does not have
> permission to create message template"* — an eligibility restriction on
> the WABA, not a role on your user, so granting yourself full control
> changes nothing. Business verification is required, and vendors also
> report a business-initiated message volume threshold (around 2,000
> conversations) before the category unlocks; the sources disagree on how
> it is counted, so treat the number as indicative.
>
> **This blocks phone sign-in, and nothing else.** Order notifications
> are Utility and unaffected. Until the category opens, `/signin` offers
> Google only — which is what it does today — so nothing regresses.
> Confirm the restriction is category-specific by creating one Utility
> template: if that succeeds, the account is fine and only Authentication
> is locked.
- [ ] Submit `order_placed_customer`, `order_dispatched_customer`,
      `order_out_for_delivery_customer`, `order_delivered_customer` and
      `order_cancelled_customer`. Category **Utility**, never Marketing.
- [ ] Submit `new_order_vendor` too — see the button note below.
- [ ] Fill in a realistic **sample** for every variable. A rejection
      cannot be appealed on a template with variables and no samples.

Names are a contract: this app looks templates up by name and does not
discover them. Language is a contract too — a template registered
`en_US` with `WHATSAPP_TEMPLATE_LANGUAGE` left at `en` fails every send.

> **`new_order_vendor` is ready now.** Register its URL button as
> `https://<domain>/{{1}}` — a *prefix*, which Meta appends the parameter
> to. `buttonUrlSuffix` passes the path only. It passed the whole
> absolute URL until 24 November, which would have doubled the origin
> into a dead link; nobody had noticed because `Product.vendorId` is null
> on every active product, so no vendor message has ever been sent.

## G. Second half of the configuration

- [ ] Set `WHATSAPP_OTP_TEMPLATE` (the template's **name**),
      `WHATSAPP_TEMPLATE_LANGUAGE`, and `WHATSAPP_OTP_LANGUAGE` only if
      that template is not plain `en`.
- [ ] Set `WHATSAPP_WEBHOOK_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET`, and
      point Meta's webhook at `/api/v1/webhooks/whatsapp`. This is the
      delivery-receipt channel: without it, a message the Graph API
      accepted and then dropped reads as successful on the admin page
      forever.
- [ ] Supabase → enable phone sign-in → Authentication → Hooks → Send SMS
      → `https://quoin.co.in/api/v1/auth/supabase/send-otp`, and copy the
      signing secret into `SUPABASE_SMS_HOOK_SECRET`.
- [ ] **Redeploy**, then `npm run check:whatsapp` → both gates open.

## H. Prove it

- [ ] Sign in on the storefront with a real number. The code should
      arrive as a tappable copy-code button.
- [ ] Settle one test-mode order and confirm `order_placed_customer`
      arrives.
- [ ] `npm run check:whatsapp` → the `[sends]` section names each
      message, its status, and any Meta error verbatim.

A failure here is visible in three places and they say different things:
`[sends]` for what this app tried, the Meta dashboard for what it
accepted, and the Vercel log for a masked number and a 502. The code
itself is never logged — a login code in a log anyone with dashboard
access can read is account takeover.
