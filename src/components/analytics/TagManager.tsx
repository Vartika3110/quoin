import Script from "next/script";

/**
 * Google Tag Manager, loaded only when a container is configured.
 *
 * ## Why this is the provider
 *
 * `src/lib/analytics.ts` has pushed `{ event, ...props }` onto
 * `window.dataLayer` since it was written, and sent it nowhere. That
 * object shape is not incidental — it is Tag Manager's own queue
 * format, and its doc comment said the plan outright: "wiring a
 * provider later is a script tag, not a change at forty call sites."
 * This is that script tag. Not one of the forty call sites changed, and
 * every event already emitted — `checkout_started`, `payment_started`,
 * `payment_success`, `payment_reprice` and the rest — becomes a trigger
 * in the container with no further code.
 *
 * ## What it deliberately does not do
 *
 * **Nothing at all when `GTM_CONTAINER_ID` is unset**, which is every
 * environment until somebody sets it. No script, no cookie, no request
 * to Google. That is the right default rather than a placeholder: the
 * moment a container is configured this site starts sending customer
 * behaviour to a third party, which is a decision with a privacy notice
 * attached (`/privacy` names it), not a configuration detail.
 *
 * **No `<noscript>` iframe.** The conventional snippet carries one so
 * that a visitor with JavaScript disabled is still counted. It is
 * omitted here for a reason worth writing down: that iframe is the only
 * part of GTM that would need `frame-src` opened to
 * `googletagmanager.com`, and widening a *frame* permission on the pages
 * that take card details, to measure the vanishingly small number of
 * customers who both have JavaScript off and could still have used a
 * checkout that does not work without it, is a bad trade. The policy
 * stays narrower and the measurement loses nothing real.
 *
 * ## Strategy
 *
 * `afterInteractive`, which is Next's default for a reason and the right
 * one here. Analytics must never be in front of the first paint — the
 * theme script above it in the layout is `beforeInteractive` because a
 * flash of the wrong palette is a visible defect; a pageview recorded
 * 300ms later is not. The home page is already 1.3MB of HTML and the
 * container adds ~100KB more, so where it sits in the queue matters.
 */
export function TagManager({ containerId }: { containerId: string | undefined }) {
  if (!containerId) return null;

  return (
    <Script id="quoin-gtm" strategy="afterInteractive">
      {/* The container's own loader, verbatim apart from the id. It
          creates `window.dataLayer` if `analytics.ts` has not already —
          both use `??=`/`||` semantics against the same global, so
          whichever runs first wins and no event queued before the
          container loads is lost. That ordering is the whole reason
          `track()` was written to push rather than to call a provider. */}
      {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${containerId}');`}
    </Script>
  );
}
