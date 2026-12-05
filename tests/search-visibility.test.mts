import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const {
  HIDDEN_ROBOTS_HEADER,
  HIDDEN_ROBOTS_META,
  SEARCH_VISIBILITY_PUBLIC,
  isHiddenFromSearch,
} = await import("@/lib/seo/search-visibility");

/**
 * The pre-launch hide switch.
 *
 * Asked for in as many words — "i dont want quoin to be currently
 * visible on the google right now until everything is sorted" — with the
 * site already claimed in Search Console and a 523-URL sitemap
 * submitted against a terms page that is still a placeholder.
 *
 * Two things here are worth a test rather than a comment, because both
 * fail silently.
 *
 * The first is the direction of the default. Hidden-unless-told
 * otherwise is the whole safety property: it is what makes a variable
 * missing from Vercel harmless. A later refactor that makes the switch
 * read more naturally — `SEARCH_VISIBILITY=off` to hide, say — would
 * invert it, and nothing would look broken until a crawler arrived.
 *
 * The second is `robots.txt`. Reaching for `Disallow: /` is the
 * intuitive move and it is actively counterproductive: Google cannot
 * read a `noindex` on a page it is forbidden to fetch, so blocking the
 * crawl is what *keeps* already-indexed URLs in the index. The last test
 * in this file is there to stop somebody adding it later in the belief
 * they are strengthening the switch.
 */

describe("isHiddenFromSearch", () => {
  it("hides the site when the variable is unset", () => {
    /* The state every deployment is in until someone sets it, and the
       reason the whole mechanism is safe to leave in the tree. */
    assert.equal(isHiddenFromSearch(undefined), true);
    assert.equal(isHiddenFromSearch(null), true);
    assert.equal(isHiddenFromSearch(""), true);
  });

  it("permits indexing only for the exact opt-in value", () => {
    assert.equal(isHiddenFromSearch(SEARCH_VISIBILITY_PUBLIC), false);
    assert.equal(isHiddenFromSearch("public"), false);
  });

  it("tolerates the casing and whitespace a dashboard paste introduces", () => {
    /* This is set by hand in the Vercel UI, where a trailing space
       survives the paste. Failing closed on " public " would be correct
       and maddening: the owner would have flipped the switch, seen no
       change, and had nothing to look at. */
    for (const raw of ["Public", "PUBLIC", " public", "public ", "\tpublic\n"]) {
      assert.equal(isHiddenFromSearch(raw), false, `${JSON.stringify(raw)} should be visible`);
    }
  });

  it("hides on anything it does not recognise, rather than throwing", () => {
    /* A typo must fail closed, not take the deployment down — which is
       why the env schema keeps this a plain string and not an enum. */
    for (const raw of ["pubic", "true", "1", "yes", "off", "hidden", "no"]) {
      assert.equal(isHiddenFromSearch(raw), true, `${JSON.stringify(raw)} should be hidden`);
    }
  });
});

describe("the instruction sent while hidden", () => {
  it("says noindex", () => {
    assert.match(HIDDEN_ROBOTS_HEADER, /\bnoindex\b/);
    assert.equal(HIDDEN_ROBOTS_META.index, false);
  });

  it("does not say nofollow", () => {
    /* Removal requires every page to be visited so its own `noindex`
       can be read. Six pages reached only by a footer link — see
       tests/sitemap.test.mts — would be the last to go if the crawler
       stopped following links. */
    assert.doesNotMatch(HIDDEN_ROBOTS_HEADER, /nofollow/);
    assert.equal(HIDDEN_ROBOTS_META.follow, true);
  });

  it("drops cached copies too, because a cache is a search result", () => {
    assert.match(HIDDEN_ROBOTS_HEADER, /\bnoarchive\b/);
    assert.equal(HIDDEN_ROBOTS_META.noarchive, true);
  });
});

describe("the proxy and the layout both carry it", () => {
  const read = (rel: string) =>
    readFileSync(path.join(process.cwd(), rel), "utf8");

  it("is set as a header on every response the proxy sees", () => {
    /* The header rather than page metadata is the authoritative copy:
       it cannot be forgotten by a new page, and it reaches responses
       with no HTML to hold a meta tag. */
    const proxy = read("src/proxy.ts");
    assert.match(proxy, /isHiddenFromSearch\(process\.env\.SEARCH_VISIBILITY\)/);
    assert.match(proxy, /headers\.set\("X-Robots-Tag", HIDDEN_ROBOTS_HEADER\)/);
  });

  it("reads process.env in the proxy, not the env module", () => {
    /* `@/lib/env` throws at import on the edge runtime unless
       DATABASE_URL and AUTH_SECRET are present, which is why the switch
       takes a raw string. Importing it here would break every request,
       not just the hidden ones. */
    const proxy = read("src/proxy.ts");
    assert.doesNotMatch(proxy, /from "@\/lib\/env"/);
  });

  it("is also emitted as a meta tag by the root layout", () => {
    const layout = read("src/app/layout.tsx");
    assert.match(layout, /robots: isHiddenFromSearch\(env\.SEARCH_VISIBILITY\)/);
    assert.match(layout, /HIDDEN_ROBOTS_META/);
  });
});

describe("robots.txt", () => {
  const robots = readFileSync(
    path.join(process.cwd(), "src/app/robots.ts"),
    "utf8",
  );

  it("never disallows the whole site", () => {
    /* The guard this file exists for. `Disallow: /` forbids the crawl,
       and a page Google may not fetch is a page whose `noindex` Google
       can never read — so URLs already indexed would stay indexed,
       title-less, for as long as they liked. Hiding the site needs the
       crawl left open. */
    const disallowBlock = robots.slice(robots.indexOf("disallow"));
    assert.doesNotMatch(
      disallowBlock,
      /^\s*"\/",\s*$/m,
      'robots.txt must not carry a bare "/" disallow — it would prevent the noindex being read',
    );
  });

  it("does not consult the visibility switch at all", () => {
    /* Not "does not consult it yet": wiring this file to the switch is
       the mistake, not an unfinished feature.

       Comments are stripped before the check, because the file's own
       doc comment explains the switch at length — and should, since a
       reader arriving to add `Disallow: /` is exactly who needs to read
       it. What must stay absent is the code. */
    const code = robots
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /SEARCH_VISIBILITY|isHiddenFromSearch/);
  });

  it("keeps serving the sitemap while hidden", () => {
    /* 523 URLs a crawler can walk at speed is how 523 URLs get dropped.
       Search Console reporting them as "Submitted URL marked noindex"
       is the switch working. */
    assert.match(robots, /sitemap: `\$\{origin\}\/sitemap\.xml`/);
  });
});
