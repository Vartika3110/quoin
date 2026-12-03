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
 * Every event tag references the Google Tag by **name**, and the name
 * it expects is `GA4 base`. If the tag you made in step 4 is called
 * something else, rename it before importing — one rename, against
 * fixing fifteen references afterwards.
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
const ACCOUNT_ID = "0";
const CONTAINER_ID = "0";

type Param = { type: string; key: string; value?: string; list?: unknown[]; map?: unknown[] };

function dataLayerVariable(prop: string, id: number) {
  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    variableId: String(id),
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

function customEventTrigger(event: string, id: number) {
  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    triggerId: String(id),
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
    /* By name, not by id: the id differs in every container, the name
       is whatever step 4 told you to call it. */
    { type: "TAG_REFERENCE", key: "measurementId", value: CONFIG_TAG_NAME },
  ];
  if (rows.length > 0) {
    parameter.splice(1, 0, { type: "LIST", key: "eventSettingsTable", list: rows });
  }

  return {
    accountId: ACCOUNT_ID,
    containerId: CONTAINER_ID,
    tagId: String(id),
    name: `GA4 - ${event}`,
    type: "gaawe",
    parameter,
    fingerprint: "0",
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
  const variable = props.map((p) => dataLayerVariable(p, nextId++));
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
        /* Placeholder. GTM rewrites account, container and public ids to
           the container you import into; they are here because the
           format requires them, not because they mean anything. */
        publicId: "GTM-XXXXXXX",
        usageContext: ["WEB"],
        fingerprint: "0",
      },
      variable,
      trigger,
      tag,
      fingerprint: "0",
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
console.log(`Before importing, make sure your Google Tag is named exactly`);
console.log(`"${CONFIG_TAG_NAME}" — every tag here points at it by name.`);
