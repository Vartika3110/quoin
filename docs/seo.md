# What a crawler is told about Quoin

Three documents describe this ground and they do different jobs.
`src/lib/seo/sitemap-pages.ts` is the list of hand-written pages submitted
for indexing. `src/lib/seo/meta.ts` is what each page's `<head>` says.
This file is for the two questions that are **not** settled in code,
because both are decisions the owner has to take rather than defects
anybody can fix.

Everything below was measured against the deployed site or a local
production build on **27 November 2026**, not inferred from source.

---

## The audit this came from, and the two places it was wrong

A live audit of `www.quoin.co.in` on 27 November found eight things. Five
are fixed in this change and recorded in `docs/QUOIN_LAUNCH_READINESS.md`
(CX-19, CX-21 to CX-25). Two are below. One is context.

Two of its findings do not survive checking, and both are worth writing
down so nobody re-fixes something that was never broken:

- **"No Open Graph or Twitter tags anywhere."** True of `/`, `/products`,
  `/faq` and `/trending`. **Not true of product pages**: `/p/*` has
  carried `og:title`, `og:description`, `og:image`, `og:url` and the
  four `twitter:*` tags since `ff53d95`, and a `curl` of
  `/p/asian-paints-asian-paints-trustar-sanding-paper-7253j` on the live
  site returns all of them. `/c/*` had the tags too, though with no
  image. What was genuinely missing was the *site-wide* card — which is
  the one that matters, because the home page is what gets pasted into
  WhatsApp.
- **"215 of 487 product slugs repeat the brand (44%)."** The number is
  larger. Matching each product's slug against its own brand row gives
  **282 of 487 (58%)**; see below.

The context item — the brand-name collision — was checked properly on
**29 November** against Google with an India geo (`&gl=in`), and the
audit's framing of it was wrong in a way that matters. See section 5.

**And the check answered the bigger question.** `site:quoin.co.in`
returns **"did not match any documents"**, run twice. A quoted
`"quoin.co.in"` does return the home page, with its real title and a
snippet built from the meta description — so Google has *fetched* the
site — but a 523-URL sitemap that answers nothing to `site:` is not
indexed in any useful sense. Search Console is the only authority on
which of those two readings is right, and claiming the property
(`GOOGLE_SITE_VERIFICATION`) is the only way to ask.

---

## 1. The whole site is uncacheable, and it is not an accident

### What is true today

Every page on `www.quoin.co.in` answers with

```
cache-control: private, no-cache, no-store, max-age=0, must-revalidate
x-vercel-cache: MISS
```

Measured on 27 November:

| Page | Bytes | TTFB |
| --- | ---: | ---: |
| `/` | 1,376,084 | 0.79s |
| `/faq` | 136,086 | 0.29s |
| `/terms` | 82,686 | 0.30s |

The home page is 1.34MB of HTML — 278 images and 412 product links —
re-rendered from Postgres on every request. 22% of those bytes are the
inline RSC flight payload, which is the same tree a second time for
hydration; that part is a framework cost, not a caching one.

### Why it is uncacheable — the part worth knowing

The obvious answer is wrong. There are 64 `export const dynamic =
"force-dynamic"` declarations in `src/app`, and the ones on the catalogue
pages have a real reason written beside them: prices come out of
Postgres, a build-time prerender would need a database the build step
deliberately cannot reach, and a stale price is the one thing this
catalogue must not serve.

But **the legal pages and `/faq` never had `force-dynamic` at all**, and
they are dynamic anyway. A production build on this branch marks *every*
route `ƒ (Dynamic)` except `/robots.txt`.

Two server-side cookie reads sit above every page and are the actual
cause:

1. **`src/app/layout.tsx`** calls `getSession()`, so the shell knows
   whether to render a signed-in header.
2. **`src/components/storefront/AppShell.tsx`** calls `cookies()` to read
   the chosen delivery area, so the first paint already shows the right
   one rather than correcting itself after hydration.

Removing the first and rebuilding changes nothing — tested, 27 November:
`/terms`, `/privacy`, `/faq`, `/contact`, `/grievance` all stay `ƒ`. The
second is the binding one, and it applies to every storefront page
because `AppShell` wraps all of them, legal pages included. `AppShell`
also runs `getCategories()` on every page, so a page of static prose
costs a database round trip for a menu.

So the site is uncacheable because **every page renders a header
personalised from a cookie**, which is a product decision, not an
oversight. The `force-dynamic` lines are downstream of it.

### What could safely be cached, in order of what it costs to get there

**Nothing can be cached without changing where the area and session are
read.** That is the finding. With that said:

| Candidate | Safe to cache? | What it would take |
| --- | --- | --- |
| `/privacy`, `/terms`, `/refunds`, `/contact`, `/grievance` | **Yes** — no database, no customer data, content changes a few times a year | The chrome's cookie reads must move out of the server render for these routes |
| `/faq` | **Yes**, same shape | Same |
| `/`, `/c/*`, `/p/*`, `/products`, `/trending`, `/deals`, `/premium`, `/lighting`, `/rooted` | **Only with revalidation**, never statically | Prices and stock are live. `use cache` with a short `cacheLife` plus a tag invalidated by the importer — which is what the comment in `src/app/page.tsx` already proposes |
| `/cart`, `/checkout`, `/account/*`, `/admin/*`, `/vendor/*` | **No, ever** | They are per-customer by definition and are already `disallow`ed in `robots.ts` |

The move that unlocks the first two rows is to render the area picker and
the signed-in state on the client, or behind a `<Suspense>` boundary, so
the cookie is read inside a dynamic hole in an otherwise static page.
That is a change to the app shell every page depends on, and it would
need the "first paint already shows the right area" behaviour re-proven
afterwards — the comment in `AppShell` says plainly why that behaviour is
there.

### The recommendation

**Do not do it yet, and do not do the legal pages alone.** The pages that
can be cached cheaply are the ones nobody loads: `/terms` is 83KB and
answers in 0.30s, which is already fine. The page that would benefit is
the home page at 1.34MB and 0.79s, and that one needs the revalidation
design, not a cache header.

If one thing is done here, make it the home page's payload rather than
its cache policy: 412 product links and 278 images in one document is
the reason it is 1.34MB, and that is a merchandising decision somebody
can take in an afternoon without touching the rendering model.

---

## 2. 282 product URLs repeat the brand name

### The measurement

Of the **487** sellable products, **282 (58%)** have a slug beginning
with the brand's own slug twice over:

```
/p/ashirvad-ashirvad-flowguard-plus-cpvc-union-zwvl8
/p/jaquar-jaquar-continental-single-towel-rail-600mm-long-acn-chr-1111sm-9354q
/p/asian-paints-asian-paints-trustar-sanding-paper-7253j
```

Counted by matching each product's slug against its own `Brand` row
rather than by pattern, on 27 November. The live audit reported 215
(44%); the stricter number is the larger one.

The cause is upstream and not a mystery: the importer builds a slug from
`brand` plus `name`, and the source export writes the brand into the name
column as well. `scripts/clean-product-names.ts` already strips a leading
brand from the *displayed* name — which is why the pages read correctly —
but the slug was minted before that and is frozen, because a slug is a
URL.

### Why this is not a cleanup

Changing a slug changes a live URL. 282 of them would need:

- **A 301 from every old slug to its new one**, kept for years. Not a
  `redirects()` array of 282 entries in `next.config.ts` — that is read
  on every request through the proxy — but a `ProductSlugAlias` table and
  a lookup in `getProductBySlug`'s miss path, so a retired slug answers
  308 instead of 404. That is a migration, a model and a code path that
  does not exist today.
- **A re-crawl.** Google re-indexes on its own schedule; the old URLs
  keep their position while it does, and the new ones start from nothing.
- **Anything already shared.** A WhatsApp message with a product link in
  it is the most common way a Quoin URL exists in the world, and those
  messages are not editable.

### What it would buy

Less than it looks like. Keyword repetition in a URL has not been a
meaningful ranking signal for years, and the pages already carry the
brand in the title, the `h1`, the `Product` JSON-LD and now the meta
description. The real cost of `ashirvad-ashirvad-` is that it looks
careless to a person reading the address bar or a pasted link — which is
a brand problem, and a real one, but not a traffic problem.

### The recommendation, for the owner to take

**Three options, in increasing cost:**

1. **Leave them.** Nothing breaks. New imports keep producing them.
2. **Fix the importer only** (cheap, ~an afternoon): stop doubling the
   brand for *new* products, leave the 282 existing URLs alone. The
   catalogue stops getting worse, and the ugly URLs age out as stock is
   replaced. **This is the recommendation.**
3. **Fix the importer and migrate the 282** (expensive): the alias table,
   the 308 path, a fresh sitemap, and a month of watching Search Console
   — which is not possible at all until the property is verified, which
   is the point of `GOOGLE_SITE_VERIFICATION`.

Option 3 should not be attempted before the site is in Search Console,
because without it there is no way to tell whether the re-crawl worked.

---

## 3. The trap that caused most of this

Next merges metadata **per field, not deeply**. A page that exports an
`openGraph` object replaces the layout's outright, so a page declaring
`openGraph` with no `images` shares with *no picture* — while the root
layout's card sits there looking correct and nothing fails at build.

That is what `/c/*`, `/studio`, `/studio/watch` and `/studio/pin/*` were
all doing, and it is only visible by fetching the page. Each now names
an image: the department's own tile photograph or the site card for
`/c/*`, the site card for the two Studio landing pages, and the room's
own photograph for a pin. `tests/seo.test.mts` fails on any page that
declares `openGraph` without `images`.

The per-item Studio pages keep the rule `studio/idea/[slug]` already
wrote down — **own picture, or none, never a generic fallback**, because
a share card is where a borrowed picture does the most damage. That
reasoning is about an individual room, which is why the section's front
door takes the site card and a pin takes its own photograph.

## 4. Two things found while verifying, neither fixed

- **`/studio` renders two `<h1>`, both reading "Studio".** `StudioChrome`
  is rendered twice — once inside `StudioShell`'s `hidden lg:block`
  desktop slot and once in the page's own `lg:hidden` phone slot — so
  both are in the document at every width. Not fixed: Google states
  plainly that multiple `h1`s are fine, a screen reader honours
  `display: none` so the duplicate is not announced, and the fix is
  either a heading-level prop threaded through the responsive
  duplication or a restructure of it. Neither is worth the risk to a
  layout nobody asked to change. Recorded so the next person measuring
  headings does not think it is new.
- **The home page's canonical resolves to `https://www.quoin.co.in`**
  with no trailing slash, while the sitemap submits
  `https://www.quoin.co.in/`. Next normalises `canonical: "/"` that way.
  The two are the same URL — an empty path *is* `/` — and every crawler
  treats them as such, so this is noted rather than worked around.


---

## 5. The brand-name collision, measured

The audit said searching "quoin" surfaces the architectural term and
several crypto projects (Qoin, Quoine, Quincoin), and noted its tool was
US-only. Run against Google with `&gl=in` on 29 November, the Indian
result is different and harder:

**The competitor for the word "quoin" in Delhi is a bar.** *Quoin*, the
24-hour sports bar at Novotel New Delhi Aerocity, owns the first screen:
a knowledge panel with **648 Google reviews at 4.7**, photos, hours, a
menu, posts from the last day, and listings on Zomato, Justdial,
MapQuest, LBB, VenueLook, EazyDiner and Swiggy, with Instagram, X,
Facebook and LinkedIn profiles attached. Below that sits the dictionary
sense — Wikipedia and Merriam-Webster in the image pack, and a
"People also ask" block running *What does quoin mean? · What is a quoin
in brick masonry? · Is quoin a scrabble word?*

No crypto project appears at all. The real problem is a same-city
namesake that Google has already resolved the entity "Quoin" to, which
is worse than a distant crypto token and much worse than a dictionary
word on its own.

`quoin building materials delhi` — the brand's own name plus its own
category — returns a local pack of three building-material stores and
then IndiaMART, Justdial and Hanuman Builders. The storefront is absent
from that too.

### What the HandyPanda comparison actually shows

HandyPanda is the right company to compare against and the comparison is
encouraging rather than discouraging. It is the same business in the same
market — construction and renovation materials delivered across Delhi
NCR, founded 2025, headquartered in Gurugram — and it ranks first for its
name with an AI Overview written about it.

It does not win because "handypanda" is an unusual word. Google's own
results note the name also belongs to a children's book and a range of
panda-themed desk accessories, so it has ambiguity too. It wins because
**other websites talk about it**: a ₹2 crore pre-seed round led by AJVC
reported on LinkedIn, an interview in Indian Startup Times, Instagram
and Facebook accounts posting video, a Google Business Profile.

Quoin has none of that, and that — not the name — is the gap.

### What this means for the name

Two different questions get confused here, and only one of them matters.

- **"Rank first for the bare word *quoin*."** Not realistic for a long
  time, and arguably not the right goal: somebody typing "quoin" in
  Delhi today wants a drink or a dictionary. Displacing a knowledge
  panel with 648 reviews is a multi-year entity problem.
- **"Rank first for *quoin* plus anything."** `quoin building materials`,
  `quoin delhi`, `quoin.co.in`, `quoin cement price` — this is winnable,
  and it is what brand search looks like in practice once anyone knows
  the name. Nobody who has heard of Quoin searches the bare word.

The second is the target, and nothing about the name prevents it. What
prevents it today is that the site is not in the index.

### The order to do things in

1. **Search Console** (CX-24). Verify, submit `/sitemap.xml`, then run
   URL Inspection on the home page. That single screen says whether
   Google has the page, when it last crawled it, and why it is or is not
   indexed — which is the question this whole document keeps having to
   answer by inference.
2. **A Google Business Profile** at the registered address, with the
   category set to a building-materials supplier. This is how a second
   entity called "Quoin" in Delhi comes to exist at all, and it is what
   gets the business into the local pack that `quoin building materials
   delhi` actually returns.
3. **Fill in `organizationSchema()`** — see below. Cheapest of the three
   and the only one that is code.
4. **Social profiles, then `sameAs`.** Instagram and LinkedIn at minimum,
   because they are what `sameAs` points at and what HandyPanda's panel
   is built from.
5. **Be written about.** A directory listing, a press mention. This is
   the slow one and it is the one doing the most work for HandyPanda.

### The code half: `organizationSchema()` is a stub

`src/lib/seo.ts` emits exactly this on the home page today:

```json
{"@context":"https://schema.org","@type":"Organization","name":"Quoin",
 "url":"https://www.quoin.co.in/","logo":"https://www.quoin.co.in/icon-512.png",
 "description":"Construction materials, premium interiors and verified expert services…"}
```

No address, no telephone, no legal name, no `sameAs`. Its own comment
says those "all belong here eventually" and are "facts about a legal
entity that this codebase does not yet hold" — **and that is no longer
true.** `COMPANY_DETAILS_ARE_SAMPLE` is `false`, and `src/lib/company.ts`
holds a real legal name (*Quoin Ventures*), a real registered address in
Multan Nagar and a real support phone, all already published on
`/privacy` and `/contact`.

So there is an organisation called Quoin in Delhi with 648 reviews and a
full profile, and an organisation called Quoin in Delhi that publishes a
name, a URL and a logo. Nothing in the markup tells a search engine they
are different things.

**Two decisions belong to the owner before this is written, which is why
it is not done here:**

- **Whether the support phone goes into JSON-LD.** `company.ts` keeps it
  off the footer deliberately — "a number in a footer is the first thing
  a scraper takes" — and structured data is a *more* convenient place
  for a scraper than a footer, not less. The counter-argument is that a
  phone number is one of the strongest signals that two same-named
  entities are different, and the number is already on `/contact`.
- **`Organization` or `LocalBusiness`.** `LocalBusiness` carries opening
  hours and a service area and is what feeds a local pack, but it is a
  claim about a place customers can come to. Quoin delivers from
  vendors; whether Multan Nagar is a shop front is a fact only the owner
  has.

`sameAs` waits on the social accounts existing.
