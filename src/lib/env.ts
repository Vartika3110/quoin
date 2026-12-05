import { z } from "zod";

/**
 * Environment validation.
 *
 * Fails at boot with a readable message rather than at 2am with
 * `undefined is not a string` inside a JWT signer. Only server code may
 * import this module — it will throw if bundled into the client.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  /**
   * Signs session JWTs and peppers OTP hashes. Rotating it invalidates
   * every session and every pending OTP, which is the desired behaviour
   * if it ever leaks.
   */
  AUTH_SECRET: z
    .string()
    .min(32, "AUTH_SECRET must be at least 32 characters"),

  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  /* There were three `MSG91_*` values here, for SMS delivery. Codes go
     over WhatsApp now — `SUPABASE_SMS_HOOK_SECRET` and the three
     `WHATSAPP_*` below — because an Indian transactional SMS needs a
     DLT-registered header and template and WhatsApp needs neither. The
     MSG91 sender is gone with them; git history has it if an SMS
     fallback is ever wanted. */

  /**
   * Razorpay. All three optional, and there is deliberately no
   * production guard demanding them.
   *
   * There used to be one for MSG91, because its fallback did something
   * unsafe: printing login codes to the server log. It was removed, for
   * the reasons recorded at the bottom of this file. Payments never had
   * such a fallback. With these unset the checkout simply reports that payment
   * is unavailable and takes no money, which is a correct state, not a
   * dangerous one — and it is the state a deploy sits in for the days or
   * weeks that gateway KYC takes. Refusing to boot over it would take a
   * working storefront down to protect against nothing.
   *
   * `RAZORPAY_KEY_ID` is not secret: it is handed to the browser to open
   * the checkout. It is read here rather than as `NEXT_PUBLIC_` so that
   * rotating it is an environment change and not a rebuild, and so there
   * is one source of truth for whether payments are configured at all.
   */
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  /**
   * Google sign-in. Both optional, and — like Razorpay and Supabase above,
   * and unlike MSG91 — there is deliberately no production guard demanding
   * them: the unconfigured fallback is simply that the Google button is
   * not shown, which is a safe state rather than a dangerous one. SMS
   * stays the only sign-in method until these are set.
   */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /**
   * Signs the webhook. Set separately in the Razorpay dashboard and
   * unrelated to the API secret above — a deploy can have valid API
   * credentials and still be unable to trust a single webhook, so the
   * handler checks for this one specifically rather than assuming that
   * having keys means having this.
   */
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  /**
   * Renders the competitor product photography captured in
   * `Product.sourceImageUrl`.
   *
   * Off unless explicitly set. Those images belong to the sites they were
   * scraped from and to the manufacturers, and serving them also hotlinks
   * someone else's CDN — fine behind a private demo link, not something to
   * leave on for a public storefront. Turning it on is a deliberate act,
   * which is why it is an environment variable rather than a default.
   */
  /* Anything that is not an explicit yes means no. A strict enum here
     took the whole site down when the variable was present but empty:
     `.default()` fills in an absent value, not an invalid one, so an
     empty string failed validation and every route 500ed at boot. An
     optional display toggle must not be able to do that. */
  SHOW_SOURCE_IMAGES: z
    .string()
    .optional()
    .transform((v) => v === "1" || v?.toLowerCase() === "true"),

  /**
   * Object storage, for Parcha uploads and (later) project documents and
   * product images. All four optional, and unlike MSG91 there is no
   * production guard demanding them — same reasoning as Razorpay just
   * above: with these unset the workbench simply reports that uploads are
   * unavailable, which is correct for the days a bucket is not yet
   * provisioned, not a reason to refuse to boot.
   *
   * A free-form string rather than `z.enum(...)`, deliberately: an enum
   * that rejects an unrecognised value fails validation on an empty
   * string exactly the way `SHOW_SOURCE_IMAGES` explains above, and this
   * one is read by `src/lib/storage/index.ts`, which already falls back
   * safely for anything it does not recognise. Supabase is the only
   * provider implemented today, and is the default when unset.
   */
  /**
   * Reading a Parcha.
   *
   * `OPENAI_API_KEY` is what turns `getParchaReader()` (src/lib/parcha-openai.ts)
   * from the not-configured reader into one that actually reads a
   * photograph or a PDF. Optional, and — like Razorpay and Supabase above,
   * and unlike MSG91 — with it unset the app boots normally and the Parcha
   * workbench simply reports that automatic reading is unavailable, which
   * is a correct state rather than a dangerous one: typing a list still
   * works end to end, and an attached file still goes to a person.
   *
   * Server-only, always. It authenticates spend against a third-party
   * account, so it is treated exactly like `RAZORPAY_KEY_SECRET`: never
   * `NEXT_PUBLIC_`, never in a response body, never in a log line. The
   * browser posts the file to `/api/v1/parcha/extract` and this server
   * makes the OpenAI call — see the security note in that route.
   *
   * The same variable already backed `npm run images:generate`, which runs
   * on a laptop rather than at request time. It is read here now because a
   * request-time feature needs it validated on boot rather than discovered
   * missing mid-request.
   */
  OPENAI_API_KEY: z.string().optional(),
  /**
   * Which model reads the file. Optional; `DEFAULT_PARCHA_MODEL` in
   * `src/lib/parcha-openai.ts` is used when unset.
   *
   * An environment variable rather than a constant because model names
   * age faster than deploys do: a model being retired, or an account not
   * being granted one, must be a dashboard change and not a code change.
   * A free-form string rather than an enum for the reason
   * `SHOW_SOURCE_IMAGES` records above — an enum rejects an empty string,
   * and validation that can fail on a *present but blank* optional
   * variable takes the whole site down for a setting that should only
   * ever degrade one feature.
   */
  OPENAI_MODEL: z.string().optional(),

  /**
   * Which model draws a product into a photograph of a customer's room.
   *
   * Separate from `OPENAI_MODEL` because it names a different class of
   * model with a different bill: an image edit costs cents where a read
   * costs fractions of one. `DEFAULT_IMAGE_MODEL` in
   * `src/lib/ai/client.ts` is used when unset.
   *
   * A free-form string, not an enum, for the reason `OPENAI_MODEL`
   * records above: validation that can fail on a present-but-blank
   * optional variable takes the whole site down for a setting that should
   * only ever degrade one feature.
   */
  OPENAI_IMAGE_MODEL: z.string().optional(),

  /**
   * Where consultation video calls happen.
   *
   * A hostname, not a URL — `src/lib/consult/video.ts` builds the link.
   * Unset, calls use the public `meet.jit.si`, which needs no account and
   * works on the day this ships; set it to a self-hosted Jitsi or a Jitsi
   * as a Service domain to move off the public instance without a code
   * change. Optional, and with no production guard, for the reason
   * Razorpay and Supabase have none: the unconfigured state is a working
   * feature on a public server, not a dangerous one.
   */
  JITSI_DOMAIN: z.string().optional(),

  /**
   * The site's own origin, for the absolute URLs metadata needs.
   *
   * Open Graph images and canonical links have to be absolute — a
   * `metadataBase` of `http://localhost:3000`, which is what Next falls
   * back to, means every shared Studio link previews a picture nobody
   * else can load. Optional because there is a sensible fallback chain
   * (see `siteOrigin`); set it explicitly on a custom domain, where
   * `VERCEL_URL` names the deployment rather than the site.
   */
  SITE_URL: z.string().optional(),
  /** Set by Vercel. The stable production domain, unlike `VERCEL_URL`,
      which changes with every deployment. */
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  VERCEL_URL: z.string().optional(),

  /**
   * The Search Console HTML-tag token, if the property is claimed that way.
   *
   * Just the token — the long opaque string out of the `content`
   * attribute Google shows, not the whole `<meta>` tag. `src/app/layout.tsx`
   * writes the tag; pasting markup here produces an escaped tag inside a
   * tag and a verification that silently never passes.
   *
   * Optional, and unset — because it is no longer needed. `quoin.co.in`
   * was claimed on 2 December 2026 as a **Domain property**, verified by
   * a `google-site-verification` TXT record at the DNS root alongside
   * Zoho's, which covers the apex, `www` and every subdomain at once and
   * depends on no deploy. The sitemap was submitted the same day and
   * reports 523 discovered URLs.
   *
   * This stays because the HTML-tag method is the fallback the DNS one
   * cannot cover: claiming a single URL-prefix property (a staging host,
   * say) where there is no access to the registrar. Setting it adds the
   * tag; leaving it unset changes nothing. Nothing in this repository can
   * issue a token either way.
   */
  GOOGLE_SITE_VERIFICATION: z.string().optional(),

  /**
   * The Google Tag Manager container, e.g. `GTM-ABC1234`.
   *
   * `src/lib/analytics.ts` has always pushed `{ event, ...props }` onto
   * `window.dataLayer` and sent it nowhere, which is Tag Manager's own
   * queue format — so this is the provider that module was written
   * against, and wiring it needed no change at any of its call sites.
   *
   * Not `NEXT_PUBLIC_`, although the id ends up in the HTML and is in no
   * way secret. The layout is a server component, so it can read this
   * module directly and hand the id to the tag; adding a second,
   * client-side copy of the same value would only create two places for
   * it to disagree.
   *
   * **Unset means no tag, no cookies and no third-party request** — not
   * a broken page. That is the state every deployment is in until
   * somebody sets this, and it is the right default: the moment it is
   * set the site begins sending customer behaviour to Google, which is a
   * decision with a privacy notice attached (see `/privacy`), not a
   * configuration detail.
   *
   * The shape is checked because a wrong one fails silently. A GA4
   * measurement id (`G-XXXXXXX`) pasted here looks close enough to be
   * plausible and loads a container that does not exist.
   */
  GTM_CONTAINER_ID: z
    .string()
    .regex(/^GTM-[A-Z0-9]{4,10}$/, "must look like GTM-ABC1234")
    .optional(),

  /**
   * Whether this deployment may appear in search results.
   *
   * `public` — and only that exact value — permits indexing. Anything
   * else, **unset included**, serves `noindex` site-wide from
   * `src/proxy.ts` and from the root layout's metadata.
   *
   * The default is the unusual direction on purpose, and
   * `@/lib/seo/search-visibility` carries the reasoning: an
   * accidentally-missing variable hiding the site costs an afternoon,
   * where an accidentally-indexed half-built storefront costs weeks of
   * waiting for Google to drop pages it has already taken. The site was
   * claimed in Search Console and had a 523-URL sitemap submitted while
   * the terms page was still a placeholder, which is the state this
   * exists to undo.
   *
   * Not validated as an enum: the whole point is that an unrecognised
   * value is hidden rather than an error. A typo must fail closed, not
   * take the deployment down.
   */
  SEARCH_VISIBILITY: z.string().optional(),

  STORAGE_PROVIDER: z.string().optional(),
  SUPABASE_URL: z.string().optional(),
  /**
   * Bypasses row-level security entirely — every bucket, every row, no
   * policy consulted. Treat exactly like `RAZORPAY_KEY_SECRET`: it must
   * never reach the client, a log line, or a response body. It is what
   * lets the server mint a signed URL for a private bucket on the
   * uploading customer's behalf without that customer ever holding a
   * Supabase credential of their own.
   */
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().optional(),

  /**
   * The *public* bucket, and the deliberate exception to the rule above.
   *
   * `SUPABASE_STORAGE_BUCKET` is private because it holds what customers
   * upload — a photograph of a parcha, a project document — and every
   * read of those is a signed URL minted for one person. Catalogue
   * imagery is the opposite kind of object: the same picture served to
   * everyone, on a grid of forty tiles, cached at the edge. Signed URLs
   * cannot do that — they expire, they defeat the CDN, and they would
   * put a server round-trip in front of every thumbnail.
   *
   * So it is a second bucket rather than a public corner of the first.
   * Nothing a customer uploads can ever be written to it by accident,
   * which is the whole point of keeping them apart.
   */
  SUPABASE_PUBLIC_BUCKET: z.string().optional(),

  /**
   * Supabase Auth — the anon key, paired with `SUPABASE_URL` above.
   *
   * Deliberately **not** `NEXT_PUBLIC_`, and that is worth stating
   * because every Supabase tutorial says otherwise. Those assume a
   * browser that calls `signInWithOtp` itself. This app's browser never
   * talks to Supabase at all: it posts a phone number to
   * `/api/v1/auth/otp/request` and a code to `.../verify`, and the
   * Supabase calls happen on the server. Nothing client-side imports
   * `@/lib/auth/supabase`.
   *
   * So the prefix would buy nothing and cost something — it would inline
   * the key into every page bundle, and it would force a second copy of
   * the project URL (`NEXT_PUBLIC_SUPABASE_URL`) alongside the
   * `SUPABASE_URL` the storage module already uses. Two variables holding
   * one value is a variable that goes stale: somebody repoints storage,
   * forgets auth, and sign-in starts verifying against a different
   * project. Reusing `SUPABASE_URL` makes that unrepresentable.
   *
   * Reach for `NEXT_PUBLIC_` only if the browser ever needs a Supabase
   * client of its own — realtime, or direct-to-bucket uploads. Then add
   * it as a *new* variable for that purpose; do not re-prefix this one.
   *
   * Not a secret in the way `SUPABASE_SERVICE_ROLE_KEY` is: the anon key
   * grants exactly what row-level security grants the `anon` role. It is
   * kept server-side here for tidiness, not because exposure is fatal.
   *
   * Optional, like every other integration here: unset,
   * `isSupabaseAuthConfigured()` is false and the sign-in panel says SMS
   * is unavailable rather than offering a box that cannot work.
   */
  SUPABASE_ANON_KEY: z.string().optional(),

  /**
   * Cloudflare Stream — where Studio's clips are played from.
   *
   * All optional, and there is deliberately no production guard: with
   * these unset, `src/lib/video/index.ts` reports itself unconfigured and
   * a pin whose clip is a Stream id renders as its poster with no player,
   * which is the same honest degradation an unphotographed pin already
   * has. A clip shipped under `public/studio/` needs none of this.
   *
   * `CF_STREAM_CUSTOMER_CODE` is the subdomain in
   * `customer-<code>.cloudflarestream.com`, taken from any embed URL in
   * the dashboard. It is *not* a secret — it appears in every manifest
   * URL the browser fetches — and it is the only one of the three the
   * player needs.
   *
   * `CF_ACCOUNT_ID` and `CF_STREAM_API_TOKEN` are for the upload side
   * only: minting a direct-upload URL so an architect's clip goes from
   * their browser to Stream without passing through Vercel, the same
   * reasoning `StorageProvider.createUploadUrl` records. The token is a
   * write credential for the whole Stream account — treat it like
   * `SUPABASE_SERVICE_ROLE_KEY` and never let it reach a response body.
   */
  CF_STREAM_CUSTOMER_CODE: z.string().optional(),
  CF_ACCOUNT_ID: z.string().optional(),
  CF_STREAM_API_TOKEN: z.string().optional(),

  /**
   * Authenticates the scheduled jobs under `/api/v1/cron/*`.
   *
   * Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` on every
   * invocation when this variable is set on the project. The routes
   * compare against it in constant time and **refuse outright when it is
   * unset** — fail closed, exactly like `verifyWebhookSignature`. One of
   * those jobs settles payments; an unauthenticated caller must never be
   * able to make this server go asking Razorpay about arbitrary orders,
   * and "no secret configured" cannot be allowed to mean "let everyone
   * in". Optional here only so that a deploy without it boots and serves
   * the storefront, with the jobs reporting themselves unavailable —
   * the same shape as Razorpay and Supabase above.
   */
  /**
   * Supabase's Send SMS Hook, and the WhatsApp credentials behind it.
   *
   * `SUPABASE_SMS_HOOK_SECRET` signs the hook (Standard Webhooks). It
   * was removed once, when delivery moved to Supabase's own provider,
   * and is back because delivery has moved again — to WhatsApp, which
   * Supabase cannot send itself. Unset means the hook refuses every
   * caller rather than relaying: that endpoint messages an arbitrary
   * number on request, and "send anyway" would be an open relay billed
   * to the WhatsApp account.
   *
   * The three `WHATSAPP_*` values are Meta Cloud API credentials, and
   * all three are needed before a code can leave — see
   * `isWhatsAppOtpConfigured`. `WHATSAPP_OTP_TEMPLATE` is the name of
   * the Authentication template approved in Meta's Business Manager;
   * there is deliberately no default, because a template nobody
   * registered fails at Meta with an error that reads like a
   * credentials problem.
   *
   * All optional, and no production guard demanding them — the same
   * reasoning as Razorpay and Supabase above. Unset, phone sign-in
   * reports itself unavailable and Google remains, which is a correct
   * state rather than a dangerous one.
   */
  SUPABASE_SMS_HOOK_SECRET: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_OTP_TEMPLATE: z.string().optional(),
  /** BCP-47 code of the approved template. Meta matches on this exactly. */
  WHATSAPP_OTP_LANGUAGE: z.string().optional(),

  /**
   * Order notifications over WhatsApp — the six order templates, not the
   * sign-in code above. See `src/lib/whatsapp/` and
   * `docs/whatsapp-orders.md`.
   *
   * They share `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_ACCESS_TOKEN`
   * with the OTP sender, deliberately: it is one business number, one
   * Meta app and one token, and a second pair of variables holding the
   * same values is a variable that goes stale. Only what genuinely
   * differs is added here.
   *
   * All optional, and no production guard — the same reasoning as
   * Razorpay and Supabase. Unset, orders are placed, paid, dispatched
   * and delivered exactly as before, and every notification that could
   * not be sent is written to `whatsapp_notifications` as FAILED with
   * "WhatsApp is not configured" on it, visible on the admin order page
   * and retryable with one click once the credentials land. Refusing to
   * boot over it would take a working storefront down to protect
   * against nothing — WhatsApp is explicitly secondary to order
   * creation.
   */
  /** BCP-47 code the six *order* templates were approved under. Its own
      variable rather than reusing `WHATSAPP_OTP_LANGUAGE`, because the
      two sets are submitted separately and Meta matches each exactly.
      Defaults to `en`. */
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().optional(),
  /**
   * `template` (the default, and the only production answer) or `text`.
   *
   * `text` sends the rendered body as a free-form message, which
   * WhatsApp delivers only inside a 24-hour window the recipient opened
   * by messaging the business first — useless for customers, and
   * exactly right for the days between wiring this up and six templates
   * clearing review. A free-form string rather than `z.enum`, for the
   * reason `SHOW_SOURCE_IMAGES` records: an enum rejects a *present but
   * empty* value and would 500 every route at boot over a messaging
   * setting. Anything that is not exactly `text` means `template`.
   */
  WHATSAPP_MESSAGE_MODE: z.string().optional(),
  /**
   * Answers Meta's `GET` verification challenge when the
   * delivery-status webhook is first subscribed. Chosen by you, typed
   * into both the dashboard and here. Unset, that route refuses to
   * verify — fail closed, exactly like `CRON_SECRET`.
   */
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  /**
   * The Meta **app secret**, which signs every webhook delivery
   * (`X-Hub-Signature-256`). Unset, the delivery-status webhook rejects
   * every request rather than trusting whatever a public URL is posted:
   * the same fail-closed rule `verifyWebhookSignature` applies to
   * Razorpay. Not the access token — a deploy can hold a valid sending
   * token and still be unable to trust a single incoming delivery.
   */
  WHATSAPP_APP_SECRET: z.string().optional(),

  CRON_SECRET: z.string().optional(),

  /**
   * Where an operational alert is posted. Optional, and the whole of
   * alerting's configuration — see `src/lib/alerts.ts`.
   *
   * Unset, alerts still happen; they go to the server log and nowhere
   * else, which is where they already were. Set to an incoming-webhook
   * URL (Slack, Discord, or anything that accepts a JSON POST) and the
   * same events reach somebody who is not reading logs. That difference
   * is the whole point: the webhook signature failure that cost this
   * application three weeks of unsettled orders was in the logs the
   * entire time.
   *
   * A URL rather than a vendor SDK, because the thing being bought here
   * is "a human finds out", and the cheapest version of that does not
   * need a dependency. A real error-tracking service is a second sink
   * behind the same `AlertSink` interface when one is wanted.
   */
  ALERT_WEBHOOK_URL: z.string().url().optional(),

  /**
   * Who may administer — the whole of it, with nobody exempt. See
   * `src/lib/auth/admin-access.ts`.
   *
   * Phone numbers and email addresses, separated by commas (spaces,
   * semicolons and newlines work too, because this gets pasted into a
   * Vercel text box by a human). An entry grants nothing on its own:
   * the account also needs `isStaff`, set by `npm run admin:grant`.
   * What this does is make that flag *mean* something — and it means
   * nothing without an entry here, for anyone at all.
   *
   * The point of it being an environment variable rather than a column
   * is the one thing worth not forgetting: approving an administrator
   * must require something a database connection cannot give you. A
   * leaked `DATABASE_URL`, a restored backup, a careless script or a
   * sign-in that claims a pre-existing row by phone match can all set a
   * boolean; none of them can edit this.
   *
   * **Unset means nobody.** There is deliberately no owner constant and
   * no last-resort account anywhere in the source, so an empty list is
   * `/admin` answering 404 to everyone, including whoever deployed it.
   * It is still `.optional()` here, and the reason is the one
   * `SHOW_SOURCE_IMAGES` records: a required value that can be absent
   * or blank takes the whole storefront down at boot, and losing the
   * console must never cost a customer the catalogue. The warning in
   * `approvedAdminIdentities`, and `npm run admin:grant --list`, are
   * what make the empty state obvious instead of mysterious. A
   * malformed entry is ignored the same way, with a count logged.
   */
  ADMIN_ALLOWLIST: z.string().optional(),

  /**
   * The hostname the internal tools answer on — `admin.quoin.co.in`.
   *
   * Set it and `/admin` is served only there and 404s on the storefront;
   * unset and both live on one origin, as they always have. The whole
   * behaviour is `src/lib/auth/admin-host.ts`, which reads
   * `process.env.ADMIN_HOST` **directly rather than this object**,
   * because `src/proxy.ts` is its main caller and runs on the edge
   * runtime, where importing this module throws. It is declared here
   * anyway so that there is one list of everything this application
   * reads from its environment, and so the build-phase fallback below
   * carries it.
   *
   * Two things have to be true in the dashboard before setting it: the
   * domain is attached to the same Vercel project (the same deployment
   * serves both names — this is not a second app), and, if Google
   * sign-in is to work there, `https://<ADMIN_HOST>/api/v1/auth/google/callback`
   * is added to the authorised redirect URIs. The session cookie is
   * host-only, so signing in on the storefront does not sign you in on
   * the console; `/signin` is served on the admin host for exactly that
   * reason.
   *
   * Optional, and with no production guard, for the strongest version of
   * the reason Razorpay and Supabase have none: unset is the state this
   * application has been in since it shipped.
   */
  ADMIN_HOST: z.string().optional(),
});

type Env = z.infer<typeof schema>;

/**
 * `next build` imports every route module to collect them, which reaches
 * this file. Hosts like Vercel inject environment variables at runtime,
 * not at build time, so failing the build here would be wrong — the
 * module is re-imported on server boot, where validation does run and
 * does throw. Only the build phase is exempt.
 */
const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

function load(): Env {
  const parsed = schema.safeParse(process.env);

  if (!parsed.success) {
    if (isBuildPhase) {
      return {
        DATABASE_URL: process.env.DATABASE_URL ?? "",
        AUTH_SECRET: process.env.AUTH_SECRET ?? "",
        NODE_ENV: "production",
        RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
        RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
        RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
        GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
        SHOW_SOURCE_IMAGES: process.env.SHOW_SOURCE_IMAGES === "1",
        OPENAI_API_KEY: process.env.OPENAI_API_KEY,
        OPENAI_MODEL: process.env.OPENAI_MODEL,
        OPENAI_IMAGE_MODEL: process.env.OPENAI_IMAGE_MODEL,
        JITSI_DOMAIN: process.env.JITSI_DOMAIN,
        SITE_URL: process.env.SITE_URL,
        VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
        VERCEL_URL: process.env.VERCEL_URL,
        STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
        SUPABASE_URL: process.env.SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
        SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET,
        SUPABASE_PUBLIC_BUCKET: process.env.SUPABASE_PUBLIC_BUCKET,
        SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
        CF_STREAM_CUSTOMER_CODE: process.env.CF_STREAM_CUSTOMER_CODE,
        CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID,
        CF_STREAM_API_TOKEN: process.env.CF_STREAM_API_TOKEN,
        SUPABASE_SMS_HOOK_SECRET: process.env.SUPABASE_SMS_HOOK_SECRET,
        WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
        WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
        WHATSAPP_OTP_TEMPLATE: process.env.WHATSAPP_OTP_TEMPLATE,
        WHATSAPP_OTP_LANGUAGE: process.env.WHATSAPP_OTP_LANGUAGE,
        WHATSAPP_TEMPLATE_LANGUAGE: process.env.WHATSAPP_TEMPLATE_LANGUAGE,
        WHATSAPP_MESSAGE_MODE: process.env.WHATSAPP_MESSAGE_MODE,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
        WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
        CRON_SECRET: process.env.CRON_SECRET,
        ALERT_WEBHOOK_URL: process.env.ALERT_WEBHOOK_URL,
        ADMIN_ALLOWLIST: process.env.ADMIN_ALLOWLIST,
        ADMIN_HOST: process.env.ADMIN_HOST,
      };
    }

    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const env = parsed.data;

  /* A production deploy that silently logs OTPs to stdout instead of
     sending them would let anyone with log access take over an account.
     Skipped during the build for the same reason the parse above is:
     `next build` runs with NODE_ENV=production and imports every route to
     collect page data, so enforcing this here would fail the build of any
     deploy whose SMS credentials are supplied at runtime. The check still
     runs on server boot, which is where it does its job. */
  /* No boot guard on MSG91, deliberately, and this is a reversal worth
     recording.

     There used to be one: production refused to start without
     `MSG91_AUTH_KEY`, on the reasoning that booting with the console
     sender would print login codes to the server log. The reasoning was
     right and the guard was still wrong, twice over.

     It checked one variable when the sender needs two, so a deploy with a
     key and no DLT template sailed past it and did exactly the thing it
     existed to prevent — silently, for as long as nobody read the logs.
     And its failure mode was to take the entire storefront down: a
     browsable catalogue, a working cart and a working admin, all 500ing
     because SMS was misconfigured.

     Payments already had the better answer. Razorpay unset does not stop
     the app; checkout reports that payment is unavailable and takes no
     money, which is a correct state rather than a dangerous one. SMS is
     the same shape, so it gets the same treatment: the app boots, the
     catalogue serves, and `isPhoneSignInAvailable()`
     (`src/lib/auth/supabase.ts`) makes sign-in report itself unavailable
     at the point of use. `getWhatsAppSender()` refuses outright to
     return the console sender in production, so nothing can leak a code
     either way. The same shape now applies to WhatsApp, which replaced
     MSG91 and is checked the same way: `isWhatsAppOtpConfigured()` wants
     all three of its variables, not one. */

  return env;
}

export const env = load();

/**
 * Where this deployment lives, as an absolute origin.
 *
 * `metadataBase` needs one: Open Graph images and canonical links must be
 * absolute, and Next's own fallback is `http://localhost:3000`, which
 * would make every shared Studio link preview a picture only the author's
 * machine can load.
 *
 * The chain, most specific first:
 *
 *  1. `SITE_URL`, set by hand. The only one that is right on a custom
 *     domain, which is why it wins.
 *  2. `VERCEL_PROJECT_PRODUCTION_URL` — Vercel's stable production
 *     hostname. Correct for a project served on its `.vercel.app` domain.
 *  3. `VERCEL_URL` — this *deployment's* hostname. Changes every deploy,
 *     so it is a preview-only answer, and that is exactly what it is for:
 *     a preview's OG images should point at the preview.
 *  4. localhost, in development.
 *
 * Returns a `URL`, so a malformed value fails here rather than producing
 * a subtly wrong tag on every page.
 */
export function siteOrigin(): URL {
  const explicit = env.SITE_URL?.trim();
  if (explicit) return new URL(explicit);

  const vercel =
    env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim();
  /* Vercel supplies a bare hostname, never a scheme. */
  if (vercel) return new URL(`https://${vercel.replace(/^https?:\/\//, "")}`);

  return new URL("http://localhost:3000");
}
