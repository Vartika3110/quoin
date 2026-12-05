/**
 * Whether this deployment is allowed to appear in search results.
 *
 * ## Why this exists, and why it is a kill switch rather than a setting
 *
 * The site went live before it was finished. `quoin.co.in` was claimed
 * in Search Console on 2 December 2026 and a 523-URL sitemap submitted
 * the same day, while the terms page is still a placeholder (TRU-02),
 * no payment has ever been taken end to end (PAY-18) and 282 product
 * slugs still carry a duplicated brand. None of that should be the
 * first thing a customer finds under Quoin's name, and once Google has
 * indexed a page, taking it back is slow — far slower than putting it
 * there.
 *
 * So the default here is **hidden**, and visibility is opted into by
 * setting `SEARCH_VISIBILITY=public`. That direction is deliberate: a
 * variable accidentally dropped from Vercel makes the site invisible,
 * which is recoverable in an afternoon, rather than making a half-built
 * storefront indexable, which is not. Launch is one variable and a
 * redeploy.
 *
 * ## Why `noindex` and emphatically not `robots.txt`
 *
 * The obvious-looking move is `Disallow: /` in `robots.txt`. It is the
 * wrong one, and it is wrong in a way that is easy to miss because it
 * looks like it worked.
 *
 * `robots.txt` governs *crawling*, not *indexing*. A URL Google has
 * already seen stays in the index when crawling is forbidden — it just
 * gets shown without a title or description, because Google is no
 * longer allowed to fetch the page to find out what is on it. Worse,
 * blocking the crawl is what prevents the removal: Googlebot can only
 * learn a page is `noindex` by fetching that page. Disallow it and the
 * instruction to drop it can never be read, so the URL sits there
 * indefinitely.
 *
 * The working combination is therefore the opposite of the intuitive
 * one: **keep crawling allowed and serve `noindex`**. That is why
 * `src/app/robots.ts` is untouched by this switch and says so, and why
 * the sitemap keeps being served — a crawler walking all 523 URLs as
 * fast as it likes is exactly what gets them dropped.
 *
 * ## Why `noindex` alone and not `noindex, nofollow`
 *
 * `nofollow` tells a crawler not to follow links out of the page, which
 * works against the goal. Removal requires every page to be *visited*
 * so that each one's own `noindex` is read. Pages reachable only by a
 * link — and a footer link was the only route to six of them, see
 * `tests/sitemap.test.mts` — would be the last to go.
 *
 * `noarchive` is included because a cached copy is a search result too.
 *
 * The admin host's header stays `noindex, nofollow`
 * (`src/proxy.ts`): that one is not trying to un-index anything, it is
 * refusing to be walked at all.
 */

/** The value of `SEARCH_VISIBILITY` that permits indexing. Nothing else does. */
export const SEARCH_VISIBILITY_PUBLIC = "public";

/**
 * Sent as `X-Robots-Tag` on every response and as `<meta name="robots">`
 * on every page. Both, because the header reaches responses that have no
 * HTML to put a meta tag in.
 */
export const HIDDEN_ROBOTS_HEADER = "noindex, noarchive";

/** The same instruction in the shape Next's Metadata API wants. */
export const HIDDEN_ROBOTS_META = {
  index: false,
  /* Follow, for the reason in the note above: un-indexing needs the
     crawler to reach every page and read its own `noindex`. */
  follow: true,
  noarchive: true,
} as const;

/**
 * Reads the raw environment value.
 *
 * Takes the string rather than importing `@/lib/env`, because the proxy
 * runs on the edge runtime where that module throws at import — the same
 * reason `appOrigin` and `refreshSupabaseSession` read `process.env`
 * directly.
 *
 * Trimmed and lowercased so that `SEARCH_VISIBILITY=Public ` — a value
 * pasted into the Vercel dashboard with a trailing space, which is how
 * this gets set — is not silently treated as hidden.
 */
export function isHiddenFromSearch(raw: string | null | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() !== SEARCH_VISIBILITY_PUBLIC;
}
