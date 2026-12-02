import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const { fixedSitemapPages } = await import("@/lib/seo/sitemap-pages");
const {
  META_DESCRIPTION_MAX,
  NON_BRANDS,
  SITE_OG_IMAGE,
  productMetaDescription,
  realBrand,
} = await import("@/lib/seo/meta");

import type { Product } from "@/lib/types/catalog";

/**
 * What the `<head>` of a page says to a machine.
 *
 * A live audit of www.quoin.co.in on 27 November 2026 found three
 * things, all of which had passed every check this repository had
 * because nothing here read a rendered page:
 *
 *   - **No Open Graph or Twitter tags anywhere.** Zero `og:` matches in
 *     the served document on `/`, `/products`, `/faq` and `/trending`.
 *     `/p/*` and `/c/*` did have them, so the audit was wrong about
 *     those two — but the home page, which is what gets pasted into
 *     WhatsApp, had none.
 *   - **Canonicals on five pages out of twenty-one.** `/p/*`, `/c/*`
 *     and `/products` had one; the home page and every page added to
 *     the sitemap in 480ce0f did not.
 *   - **Four sitemap'd pages with no `h1` at all** — `/experts`,
 *     `/trending`, `/lighting`, `/rooted`. They were added to the
 *     sitemap without anybody looking at their markup. `/services`,
 *     which this file's own walk then found, had none either.
 *
 * The last two are the ones worth a test, because they are the same
 * failure twice: a page is put in front of a crawler and nobody checks
 * what the crawler is handed. `tests/sitemap.test.mts` already asserts
 * that every live page has been *decided about*; this asserts that the
 * ones submitted are fit to be submitted.
 */

const ORIGIN = "https://example.test";
const APP = path.join(process.cwd(), "src", "app");
const SRC = path.join(process.cwd(), "src");

/** The routes `fixedSitemapPages` submits, as bare paths. */
function submittedRoutes(): string[] {
  return fixedSitemapPages(ORIGIN).map((entry) =>
    entry.url.slice(ORIGIN.length) || "/",
  );
}

/** Route groups `(like-this)` are folders on disk and not URL segments. */
function pageFileFor(route: string): string {
  const segments = route === "/" ? [] : route.slice(1).split("/");
  const direct = path.join(APP, ...segments, "page.tsx");
  if (existsSync(direct)) return direct;

  /* `/faq` and the legal pages live inside `(legal)`. Only one level of
     group is searched, which is all this app uses — a deeper nest should
     fail loudly here rather than be quietly skipped. */
  for (const group of ["(legal)"]) {
    const grouped = path.join(APP, group, ...segments, "page.tsx");
    if (existsSync(grouped)) return grouped;
  }
  throw new Error(`${route} is in the sitemap and has no page.tsx`);
}

/**
 * A page's source, plus the source of everything it imports from this
 * repository.
 *
 * One level deep, deliberately. Several pages draw their heading from a
 * component rather than writing one — the legal pages share
 * `legal-ui.tsx`, `/studio` uses `StudioChrome`, `/consult` uses
 * `consult.tsx` — so a check that only reads `page.tsx` would report
 * five false failures. Following imports forever would instead make the
 * check meaningless, because somewhere in the tree something renders an
 * `h1`. One level is where a page's own heading actually lives.
 */
function pageSources(file: string): string {
  const own = readFileSync(file, "utf8");
  const parts = [own];

  for (const spec of own.matchAll(/from "([^"]+)"/g)) {
    const target = spec[1];
    let base: string | null = null;
    if (target.startsWith("@/")) base = path.join(SRC, target.slice(2));
    else if (target.startsWith(".")) base = path.resolve(path.dirname(file), target);
    if (!base) continue;

    for (const candidate of [
      `${base}.tsx`,
      `${base}.ts`,
      path.join(base, "index.tsx"),
    ]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        parts.push(readFileSync(candidate, "utf8"));
        break;
      }
    }
  }

  return parts.join("\n");
}

/** `<h1 …>`, or a `SectionHead`/`AccountShell` told to render one. */
const DECLARES_H1 = /<h1[\s>]|level=\{1\}|level:\s*1/;

describe("every page submitted to the sitemap", () => {
  it("declares its own canonical URL", () => {
    /* Not inherited from the root layout, and that is the whole reason
       this has to be per page: `alternates` is inherited exactly like
       `title` is, so one `canonical` on the layout would tell a crawler
       that all 523 URLs on this site are the home page. The cost of
       doing it per page is that a page can be added to the sitemap
       without one, which is what happened to six of them. */
    const missing: string[] = [];
    const wrong: string[] = [];

    for (const route of submittedRoutes()) {
      const source = readFileSync(pageFileFor(route), "utf8");
      const declared = source.match(/canonical:\s*"([^"]+)"/);
      if (!declared) missing.push(route);
      else if (declared[1] !== route) wrong.push(`${route} → ${declared[1]}`);
    }

    assert.deepEqual(
      missing,
      [],
      "these pages are submitted for indexing with no canonical, so every " +
        "URL that reaches them with a campaign or tracking query string is " +
        "a separate page to a crawler",
    );
    assert.deepEqual(wrong, [], "canonical does not match the submitted URL");
  });

  it("has a heading saying what it is", () => {
    /* Visible or `sr-only` — the home page and `/services` both carry a
       deliberately undrawn `h1`, because in both cases the visible
       heading was removed on purpose and putting it back to satisfy a
       crawler would be undoing a design decision to fix a different
       problem. What matters is that the document says what the page is;
       whether it is painted is a separate question. */
    const headless = submittedRoutes().filter(
      (route) => !DECLARES_H1.test(pageSources(pageFileFor(route))),
    );

    assert.deepEqual(
      headless,
      [],
      "these pages are submitted for indexing with no h1: a crawler and a " +
        "screen reader both have to fall back to the footer to find out " +
        "what the page is about",
    );
  });
});

describe("the site-wide link preview card", () => {
  it("exists as a file, at the size it claims", () => {
    /* The paths in `SITE_OG_IMAGE` are written into every page's head.
       A card that 404s is worse than no card: a crawler that cannot
       fetch the image falls back to showing the bare URL, which is the
       state this was all meant to fix, and nothing logs it. */
    const file = path.join(process.cwd(), "public", SITE_OG_IMAGE.url);
    assert.ok(existsSync(file), `${SITE_OG_IMAGE.url} is not in public/`);

    assert.equal(SITE_OG_IMAGE.width, 1200);
    assert.equal(SITE_OG_IMAGE.height, 630);

    /* WhatsApp declines to fetch a card much over 600KB and shows the
       bare URL instead. `scripts/build-og-image.ts` guards this when it
       writes the file; this guards a file written some other way. */
    assert.ok(
      statSync(file).size < 600_000,
      "WhatsApp will not preview a card this large",
    );

    assert.ok(SITE_OG_IMAGE.alt.length > 20, "the card needs real alt text");
  });

  it("is not silently dropped by a page that writes its own openGraph", () => {
    /**
     * The one trap in Next's metadata model, and it bit three pages.
     *
     * Metadata is merged **per field**, not deeply: a page that exports
     * an `openGraph` object replaces the layout's outright. So a page
     * that declares `openGraph` without `images` does not inherit the
     * site card — it shares with no picture at all, which is what
     * `/c/*`, `/studio` and `/studio/watch` were doing while the root
     * layout's card sat there looking correct.
     *
     * Nothing in the type system says so and nothing fails at build.
     * The only way to notice is to fetch the page, which is why this
     * walks the source instead.
     */
    const offenders: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === "page.tsx") {
          const source = readFileSync(full, "utf8");
          if (!/openGraph:\s*(\{|isPublic)/.test(source)) continue;
          if (/images:/.test(source)) continue;
          offenders.push(path.relative(APP, full));
        }
      }
    };
    walk(APP);

    assert.deepEqual(
      offenders,
      [],
      "these pages declare their own openGraph with no images, which " +
        "REPLACES the root layout's card rather than adding to it — so " +
        "they share with no picture. Name an image, or the site card.",
    );
  });

  it("is a format every link-preview crawler reads", () => {
    /* JPEG, although everything else this repo writes is WebP. The
       consumer here is WhatsApp's and Facebook's crawler rather than a
       browser, and both are documented against JPEG and PNG — a WebP
       card is the kind of thing that works in one client, silently
       shows nothing in another, and is noticed months later. */
    assert.match(SITE_OG_IMAGE.url, /\.(jpg|jpeg|png)$/);
  });
});

/** The smallest Product that type-checks, so each test varies one thing. */
function productFixture(over: Partial<Product> = {}): Product {
  return {
    id: "p1",
    slug: "a-thing",
    title: "Ashirvad Flowguard Plus CPVC Union",
    brand: "Ashirvad",
    categoryId: "c1",
    fulfilment: "scheduled",
    pricingUnit: "per_piece",
    variants: [
      {
        id: "v1",
        sku: "SKU1",
        label: "25mm",
        price: 5_400,
        mrp: 6_000,
        proPrice: 4_900,
        isActive: true,
        minQty: 1,
        stepQty: 1,
      },
    ],
    badges: [],
    gstRatePct: 18,
    image: "swatch",
    ...over,
  } as Product;
}

describe("a product's meta description", () => {
  it("spends the space the old template left empty", () => {
    /* The template was `"{name} by {brand} on Quoin."`, which came out
       at 46 characters on a product called "Ashirvad CPVC Union" — 17
       of 20 pages sampled in the live audit were under seventy, where
       Google renders about 155. */
    const description = productMetaDescription({
      product: productFixture(),
      categoryTitle: "Plumbing fittings",
    });

    assert.ok(description.length > 70, description);
    assert.ok(description.length <= META_DESCRIPTION_MAX, description);
    assert.match(description, /Plumbing fittings/);
    assert.match(description, /₹54 per piece/);
  });

  it("says the tax is inside the price, never added to it", () => {
    /* The one thing this file must not get wrong. Quoin's catalogue
       stores what the customer pays with GST already in it — see
       `taxForLine` — so a snippet promising a price "+ GST" would be
       quoting a number nobody is charged, in the surface a shopper
       compares prices in. */
    const description = productMetaDescription({
      product: productFixture(),
      categoryTitle: "Plumbing fittings",
    });

    assert.match(description, /GST included/);
    assert.doesNotMatch(description, /\+\s*GST|GST extra|plus GST|excluding GST/i);
  });

  it("quotes the standard price, not the Pro one", () => {
    /* A snippet is read by somebody who is not signed in. The fixture's
       variant has a ₹49 Pro rate against a ₹54 standard rate. */
    const description = productMetaDescription({ product: productFixture() });
    assert.match(description, /₹54/);
    assert.doesNotMatch(description, /₹49/);
  });

  it("says \"From\" only when there is more than one variant to be from", () => {
    const one = productMetaDescription({ product: productFixture() });
    assert.doesNotMatch(one, /From ₹/);

    const base = productFixture();
    const many = productMetaDescription({
      product: productFixture({
        variants: [
          ...base.variants,
          { ...base.variants[0], id: "v2", sku: "SKU2", price: 9_900 },
        ],
      }),
    });
    assert.match(many, /From ₹54/);
  });

  for (const placeholder of [...NON_BRANDS]) {
    it(`does not credit "${placeholder}" as a manufacturer`, () => {
      /* Three of twenty product pages in the audit described themselves
         to Google as "… by Generic". The importer writes something in
         the brand column for every row, so unbranded stock arrives
         under one of these names; saying it out loud is worse than
         saying nothing, because it reads as a brand nobody has heard
         of rather than as an unbranded line. */
      const description = productMetaDescription({
        product: productFixture({ brand: placeholder }),
        categoryTitle: "Plumbing fittings",
      });
      assert.doesNotMatch(description, new RegExp(`by ${placeholder}`, "i"));
      assert.match(description, /^Ashirvad Flowguard Plus CPVC Union —/);
    });
  }

  it("keeps a real brand, however it is capitalised", () => {
    assert.equal(realBrand("Jaquar"), "Jaquar");
    assert.equal(realBrand("  Hettich  "), "Hettich");
    assert.equal(realBrand("GENERIC"), null);
    assert.equal(realBrand(""), null);
    assert.equal(realBrand(null), null);
  });

  it("stays inside the budget when the product's name does not", () => {
    /* 201 of 3,214 catalogue rows run past 200 characters — the reason
       `PRODUCT_SLUG_MAX` exists. The snippet must end in a whole word,
       not half of one. */
    const long = "Jaquar ".repeat(40).trim();
    const description = productMetaDescription({
      product: productFixture({ title: long }),
      categoryTitle: "Bathware & Sanitary",
    });

    assert.ok(description.length <= META_DESCRIPTION_MAX, `${description.length}`);
    assert.doesNotMatch(description, /\s…$/, "ends on a dangling space");
  });

  it("says nothing about a price when there is no priced variant", () => {
    const description = productMetaDescription({
      product: productFixture({ variants: [] }),
      categoryTitle: "Plumbing fittings",
    });
    assert.doesNotMatch(description, /₹/);
    assert.doesNotMatch(description, /GST/);
  });

  it("promises what the product page's own promise block promises", () => {
    /* Read from `delivery-estimate.ts` rather than written out here.
       The retired "18 minutes" headline survived in four render paths
       precisely because each one had its own copy of the sentence. */
    assert.match(
      productMetaDescription({ product: productFixture() }),
      /Delivered today/,
    );
    assert.match(
      productMetaDescription({
        product: productFixture({ fulfilment: "made_to_order", leadTimeDays: 10 }),
      }),
      /Cut to order in about 10 days/,
    );
    assert.match(
      productMetaDescription({ product: productFixture({ fulfilment: "bookable" }) }),
      /Book a slot/,
    );
  });
});
