/**
 * Builds a Google Tag Manager container you can import, from the event
 * vocabulary in `src/lib/analytics.ts`.
 *
 *     npm run gtm:container        # writes gtm-container.json
 *
 * ## Why this exists
 *
 * Setting `GTM_CONTAINER_ID` gets pageviews. It does not get the funnel.
 * Tag Manager only forwards a `dataLayer` event to GA4 if somebody has
 * built a trigger for that event name and a tag that fires on it — and
 * this site emits fifteen of them. That is thirty-odd pieces of
 * configuration to click through, each an opportunity to typo an event
 * name into something that silently never fires.
 *
 * So the container is generated from the same list the application
 * ships, which means the two cannot disagree about what an event is
 * called.
 *
 * ## What it will not do
 *
 * **It does not invent revenue.** The obvious thing to want is GA4's
 * `purchase` event with a value, so Monetisation reports work. It is
 * not here, because `payment_success` carries `reference` and
 * `verified` and no amount — see `CheckoutFlow`. GA4 would therefore
 * count purchases and report ₹0 against every one of them, which is
 * worse than not reporting revenue at all. Sending money to GA4 is a
 * change at the call site first; this file would follow it.
 *
 * **It does not map to GA4's ecommerce schema.** `checkout_started` is
 * not renamed to `begin_checkout`, and so on. That mapping is a
 * decision about what you want the reports to mean, and guessing it
 * here would bury the guess inside a generated file.
 *
 * ## The one thing to get right on import
 *
 * Every event tag reads the measurement id from a single constant
 * variable, `GA4 Measurement ID`. Pass the id to this script and it is
 * baked in; otherwise set that one variable in Tag Manager after
 * importing, before publishing. Nothing references the Google Tag by
 * name any more — an earlier version did, and Tag Manager refused the
 * whole file for it.
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * When this container was generated — from the sources, not the clock.
 *
 * `new Date()` here meant every run rewrote one line and dirtied the
 * working tree while the fifteen tags stayed byte-identical, which is
 * noise that teaches you to ignore the diff. The export format wants a
 * timestamp, so it gets a true one: the last time either input actually
 * changed. Re-running now produces no diff unless something did.
 *
 * Falls back to a fixed date outside a git checkout — a wrong-but-stable
 * timestamp is better than a right-but-churning one, and nothing reads
 * this field except a human wondering how old the file is.
 */
function sourceTimestamp(): string {
  try {
    const out = execFileSync(
      "git",
      [
        "log", "-1", "--format=%cI", "--",
        "src/lib/analytics.ts", "scripts/build-gtm-container.ts",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (out) return new Date(out).toISOString().replace(/\.\d+Z$/, "Z");
  } catch {
    /* not a checkout, or no git — fall through */
  }
  return "2026-12-03T00:00:00Z";
}

/* ------------------------------------------------------------------ */
/* The event list, read from the application rather than restated      */
/* ------------------------------------------------------------------ */

function declaredEvents(): string[] {
  const source = readFileSync(
    path.join(process.cwd(), "src", "lib", "analytics.ts"),
    "utf8",
  );
  const start = source.indexOf("export type AnalyticsEvent");
  if (start === -1) throw new Error("AnalyticsEvent union not found");
  const end = source.indexOf(";", start);
  const names = [...source.slice(start, end).matchAll(/"([a-z_]+)"/g)].map(
    (m) => m[1],
  );
  if (names.length === 0) throw new Error("no event names parsed");
  return names;
}

/**
 * Which props each event carries, read off the call sites by hand.
 *
 * `AnalyticsProps` is an open record, so the type cannot tell us this —
 * it was collected by grepping every `track(` in `src/`. The guard
 * below is what stops the list going stale: an event declared in
 * `analytics.ts` and missing here fails the build rather than quietly
 * producing a tag that forwards no parameters.
 */
const EVENT_PARAMS: Record<string, string[]> = {
  account_viewed: [],
  order_viewed: [],
  checkout_started: ["itemCount", "subtotalPaise"],
  payment_started: [],
  payment_success: ["reference", "verified"],
  payment_failed: ["reference", "reason"],
  payment_reprice: [],
  project_created: ["kind"],
  order_added_to_project: ["reference"],
  service_viewed: [],
  service_booking_started: ["service"],
  service_booked: ["service", "kind"],
  quote_requested: ["service"],
  document_viewed: ["category", "source"],
  parcha_uploaded: [],
};

/** GA4 parameter names are snake_case by convention; ours are camel. */
const snake = (s: string): string =>
  s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/* ------------------------------------------------------------------ */
/* Container assembly                                                  */
/* ------------------------------------------------------------------ */

const CONFIG_TAG_NAME = "GA4 base";
const MEASUREMENT_VARIABLE = "GA4 Measurement ID";

/**
 * The measurement id, from the command line when it is known.
 *
 *     npm run gtm:container -- G-ABC1234567
 *
 * Without one the container still imports; the constant above carries a
 * placeholder and you set it once in Tag Manager afterwards. The shape
 * is checked either way, because `GTM-…` pasted here instead of `G-…`
 * is the same mix-up the environment variable already guards against,
 * and it would produce fifteen tags quietly reporting to nothing.
 */
const MEASUREMENT_ID = (() => {
  const arg = process.argv[2];
  if (!arg) return "G-XXXXXXXXXX";
  if (!/^G-[A-Z0-9]{6,12}$/.test(arg)) {
    throw new Error(
      `"${arg}" is not a GA4 measurement id. It looks like G-ABC1234567, ` +
        `and it is not the GTM-… container id — that one goes in Vercel.`,
    );
  }
  return arg;
})();

/**
 * Account and container ids, and why they are not zero.
 *
 * The first version of this file used `"0"` on the theory that Tag
 * Manager rewrites these on import, the way it rewrites them when you
 * copy a published recipe between containers. It does rewrite them —
 * but it validates them first, and `"0"` is not a shape any account id
 * takes, so the import was refused as an invalid format before anything
 * was read.
 *
 * These are therefore plausible ids rather than real ones. They belong
 * to no account; they exist so the file parses as a container export,
 * and Tag Manager replaces both with yours while importing. The same
 * goes for `publicId` below.
 *
 * `fingerprint` gets epoch milliseconds for the same reason: every real
 * export carries one and `"0"` stands out as hand-written.
 */
const ACCOUNT_ID = "6000000000";
const CONTAINER_ID = "100000000";
const PUBLIC_ID = "GTM-QUOIN01";
const FINGERPRINT = "1764700000000";

type Param = { type: string; key: string; value?: string; list?: unknown[]; map?: unknown[] };

function dataLayerVariable(prop: string, id: number) {
  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    variableId: String(id),
    path: `accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/workspaces/0/variables/${id}`,
    fingerprint: FINGERPRINT,
    name: `dlv - ${prop}`,
    type: "v",
    parameter: [
      /* Version 2 is the only one worth using: version 1 cannot read a
         nested key and treats dots in a name as literal. */
      { type: "INTEGER", key: "dataLayerVersion", value: "2" },
      { type: "BOOLEAN", key: "setDefaultValue", value: "false" },
      { type: "TEMPLATE", key: "name", value: prop },
    ] satisfies Param[],
  };
}

/**
 * One place for the GA4 measurement id.
 *
 * A constant, so that after importing there is a single field to set
 * rather than fifteen. If the generator was given an id on the command
 * line it is baked in and nothing needs editing at all; otherwise this
 * carries an obvious placeholder, and a tag firing at `G-XXXXXXXXXX`
 * reaches no property — which is why the placeholder is shaped to be
 * unmistakable rather than plausible.
 */
function measurementVariable(id: number) {
  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    variableId: String(id),
    path: `accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/workspaces/0/variables/${id}`,
    fingerprint: FINGERPRINT,
    name: MEASUREMENT_VARIABLE,
    type: "c",
    parameter: [
      { type: "TEMPLATE", key: "value", value: MEASUREMENT_ID },
    ] satisfies Param[],
  };
}

function customEventTrigger(event: string, id: number) {
  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    triggerId: String(id),
    path: `accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/workspaces/0/triggers/${id}`,
    fingerprint: FINGERPRINT,
    name: `ce - ${event}`,
    type: "CUSTOM_EVENT",
    customEventFilter: [
      {
        type: "EQUALS",
        parameter: [
          { type: "TEMPLATE", key: "arg0", value: "{{_event}}" },
          { type: "TEMPLATE", key: "arg1", value: event },
        ] satisfies Param[],
      },
    ],
  };
}

function ga4EventTag(event: string, props: string[], id: number, triggerId: number) {
  const rows = props.map((prop) => ({
    type: "MAP",
    map: [
      { type: "TEMPLATE", key: "parameter", value: snake(prop) },
      { type: "TEMPLATE", key: "parameterValue", value: `{{dlv - ${prop}}}` },
    ] satisfies Param[],
  }));

  const parameter: Param[] = [
    { type: "TEMPLATE", key: "eventName", value: event },
    /* The site never pushes a GA4 ecommerce object, so asking GTM to
       look for one on every event is work that can only find nothing. */
    { type: "BOOLEAN", key: "sendEcommerceData", value: "false" },
    /* `measurementIdOverride`, not a reference to the config tag.
       Referencing the Google Tag by name is what the first version did
       and Tag Manager refused the file outright:
       "containerVersion.tag[0].vendorTemplate.parameter
       .measurementIdOverride: The value must not be empty." A GA4 event
       tag wants the measurement id, and it wants it on that key.

       Pointed at a variable rather than carrying the id literally, so
       the id lives in exactly one place. Fifteen tags with the value
       inlined would be fifteen things to edit after an import, and
       fourteen chances to leave one pointing at the wrong property. */
    { type: "TEMPLATE", key: "measurementIdOverride", value: `{{${MEASUREMENT_VARIABLE}}}` },
  ];
  if (rows.length > 0) {
    parameter.splice(1, 0, { type: "LIST", key: "eventSettingsTable", list: rows });
  }

  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    tagId: String(id),
    path: `accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/workspaces/0/tags/${id}`,
    fingerprint: FINGERPRINT,
    name: `GA4 - ${event}`,
    type: "gaawe",
    parameter,
    firingTriggerId: [String(triggerId)],
    tagFiringOption: "ONCE_PER_EVENT",
  };
}

function build() {
  const events = declaredEvents();

  const missing = events.filter((e) => !(e in EVENT_PARAMS));
  if (missing.length > 0) {
    throw new Error(
      `These events are in analytics.ts but not in EVENT_PARAMS, so they ` +
        `would get a tag that forwards no parameters: ${missing.join(", ")}. ` +
        `Add them here with the props their call sites pass.`,
    );
  }
  const extra = Object.keys(EVENT_PARAMS).filter((e) => !events.includes(e));
  if (extra.length > 0) {
    throw new Error(
      `These are in EVENT_PARAMS but no longer in analytics.ts, so the ` +
        `container would carry triggers that can never fire: ${extra.join(", ")}.`,
    );
  }

  const props = [...new Set(events.flatMap((e) => EVENT_PARAMS[e]))].sort();

  let nextId = 1;
  const variable = [
    measurementVariable(nextId++),
    ...props.map((p) => dataLayerVariable(p, nextId++)),
  ];
  const trigger = events.map((e) => customEventTrigger(e, nextId++));
  const tag = events.map((e, i) =>
    ga4EventTag(e, EVENT_PARAMS[e], nextId++, Number(trigger[i].triggerId)),
  );

  return {
    exportFormatVersion: 2,
    exportTime: sourceTimestamp(),
    containerVersion: {
      path: `accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/versions/0`,
      accountId: ACCOUNT_ID,
      containerId: CONTAINER_ID,
      containerVersionId: "0",
      name: "Quoin storefront events",
      description:
        "Generated by scripts/build-gtm-container.ts from the AnalyticsEvent " +
        "union in src/lib/analytics.ts. Import with Merge; every event tag " +
        `references the Google Tag named "${CONFIG_TAG_NAME}".`,
      container: {
        path: `accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}`,
        accountId: ACCOUNT_ID,
        containerId: CONTAINER_ID,
        name: "quoin.co.in",
        /* Plausible, not real — see ACCOUNT_ID. Tag Manager replaces
           this with your container's own id during the import. */
        publicId: PUBLIC_ID,
        usageContext: ["WEB"],
        fingerprint: FINGERPRINT,
        tagManagerUrl: `https://tagmanager.google.com/#/container/accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/workspaces/0`,
      },
      variable,
      trigger,
      tag,
      fingerprint: FINGERPRINT,
      tagManagerUrl: `https://tagmanager.google.com/#/versions/accounts/${ACCOUNT_ID}/containers/${CONTAINER_ID}/versions/0`,
    },
  };
}

const out = path.join(process.cwd(), "gtm-container.json");
const container = build();
writeFileSync(out, JSON.stringify(container, null, 2) + "\n");

const { variable, trigger, tag } = container.containerVersion;
console.log(`wrote ${path.relative(process.cwd(), out)}`);
console.log(`  ${tag.length} event tags`);
console.log(`  ${trigger.length} custom-event triggers`);
console.log(`  ${variable.length} data layer variables`);
console.log();
console.log(`Import: Tag Manager → Admin → Import Container → this file →`);
console.log(`        Existing workspace → **Merge** → Confirm → then Submit.`);
console.log();
if (MEASUREMENT_ID === "G-XXXXXXXXXX") {
  console.log(`No measurement id was given, so "${MEASUREMENT_VARIABLE}" holds`);
  console.log(`a placeholder. After importing, set that one variable to your`);
  console.log(`G-… id before you publish — all ${tag.length} tags read it.`);
  console.log();
  console.log(`Or rebuild with it baked in:  npm run gtm:container -- G-ABC1234567`);
} else {
  console.log(`Measurement id ${MEASUREMENT_ID} is baked into "${MEASUREMENT_VARIABLE}".`);
  console.log(`Nothing to edit after importing.`);
}
