import { siteOrigin } from "@/lib/env";
import type { Category, Product } from "@/lib/types/catalog";
import { COMPANY } from "@/lib/company";

/**
 * Structured data.
 *
 * None of this existed: no Product schema, no Organization, no
 * breadcrumbs, and no Open Graph tags outside Studio — so a shared
 * product link previewed as a bare URL and a catalogue of three thousand
 * priced items was invisible to the rich results that make a shopping
 * query useful.
 *
 * Two rules run through everything below, and both are the same rule the
 * rest of this app follows about money and provenance.
 *
 * **Only claim what the page actually shows.** Every field here is read
 * from the same row the page renders from. There is no invented rating,
 * no review count, no fabricated `priceValidUntil` — those are the fields
 * that win rich results, and inventing them is lying to a search engine
 * about a product someone is about to buy. When Quoin has real reviews
 * they can be added from real rows.
 *
 * **Prices are GST-inclusive, and said so.** The catalogue stores what
 * the customer pays, tax already inside it — see `taxForLine`. Schema.org
 * has a field for exactly this (`valueAddedTaxIncluded`), and setting it
 * is the difference between a listing that matches the price on the page
 * and one that a shopping surface decides to "correct" upward.
 */

/** Absolute, because every one of these fields requires it. */
export function absolute(path: string): string {
  return new URL(path, siteOrigin()).toString();
}

/** Paise to the decimal string schema.org wants ("4150.00"). */
function rupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

/**
 * The registered address, in the parts `PostalAddress` wants.
 *
 * `COMPANY.registeredAddress` is one string, because that is what a
 * legal page prints. Schema.org needs it split, and the split lives
 * here rather than in `company.ts` for a reason worth stating: that
 * file is the legal record and its single string is what `/privacy`
 * and `/grievance` publish verbatim. Two representations of one address
 * can drift, so `tests/seo-business.test.mts` asserts that every part
 * below appears in the string above it — a correction made in one place
 * fails the suite until it is made in both.
 *
 * `addressLocality` is "New Delhi" rather than "West Delhi": the
 * locality is the city, and West Delhi is the district the string
 * already carries in `streetAddress`.
 */
const REGISTERED_ADDRESS = {
  "@type": "PostalAddress",
  streetAddress: "Second Floor, D-30, Surya Enclave, Multan Nagar, West Delhi",
  addressLocality: "New Delhi",
  addressRegion: "Delhi",
  postalCode: "110063",
  addressCountry: "IN",
} as const;

/**
 * `COMPANY.supportHours` in the notation schema.org specifies.
 *
 * "Mon–Sun, 9am–9pm" is for a person to read; `Mo-Su 09:00-21:00` is
 * the same fact in the format a crawler parses. Written out rather than
 * computed from the prose, because parsing an en dash and a twelve-hour
 * clock to save one line would be the kind of cleverness that fails
 * silently the first time somebody writes "9.30am".
 */
const OPENING_HOURS = "Mo-Su 09:00-21:00";

/**
 * The business, for the home page only.
 *
 * ## Why this stopped being thin
 *
 * It used to emit a name, a URL, a logo and a description, and its own
 * comment explained that a telephone and a postal address "belong here
 * eventually" but were "facts about a legal entity that this codebase
 * does not yet hold". That discipline was right and the premise has
 * expired: `COMPANY_DETAILS_ARE_SAMPLE` is `false`, and `company.ts`
 * carries a real legal name, a real registered address and a real
 * support line — all three already published on `/contact`, `/privacy`
 * and in the footer. Withholding from a search engine what the footer
 * states is not caution, it is just a quieter listing.
 *
 * ## Why it matters more here than on most sites
 *
 * Searching "quoin" in Delhi returns a 24-hour bar at Novotel Aerocity
 * with a knowledge panel and 648 reviews. There are two organisations
 * called Quoin in this city and, until this block carried an address
 * and a phone number, nothing in the markup said they were different
 * things. An address is the strongest disambiguating signal available
 * without a Google Business Profile, which is the owner's to claim.
 *
 * ## `LocalBusiness`, not `Organization`
 *
 * The owner's call, and the right one: `LocalBusiness` is what carries
 * `address`, `telephone`, `openingHours` and `areaServed` as
 * first-class properties. `HardwareStore` is a narrower subtype that
 * would also fit the materials half, and is a one-word change here if
 * the catalogue ever becomes the whole business — but Quoin sells
 * expert services as well, and the broader type does not misdescribe
 * either half.
 *
 * ## What is still left out, on purpose
 *
 * `sameAs` needs social profiles that do not exist yet; `geo` needs
 * coordinates nobody has verified; `priceRange` would be a guess about
 * a catalogue spanning ₹29 to six figures. The old comment's rule still
 * governs: an incomplete block is honest, an invented one is a false
 * statement about a real company.
 */
export function organizationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    /* A stable identifier for the entity, so a later `Product` or
       `BreadcrumbList` can point at *this* business rather than leave a
       crawler to infer which Quoin it belongs to. */
    "@id": `${absolute("/")}#business`,
    name: COMPANY.tradingName,
    legalName: COMPANY.legalName,
    url: absolute("/"),
    logo: absolute("/icon-512.png"),
    /* The share card, which is a photograph of a real site rather than
       an icon — what a knowledge panel would show. */
    image: absolute("/og/quoin.jpg"),
    description:
      "Construction materials, premium interiors and verified expert services, delivered to your project.",
    telephone: COMPANY.supportPhone,
    email: COMPANY.supportEmail,
    address: REGISTERED_ADDRESS,
    areaServed: { "@type": "City", name: "New Delhi" },
    /* Derived from `COMPANY.supportHours`, which is the same string the
       footer, `/contact` and `/grievance` already show a customer. It
       describes when Quoin can be reached, which for a business that
       delivers rather than receives visitors is the honest reading of
       this property. */
    openingHours: OPENING_HOURS,
    currenciesAccepted: "INR",
  };
}

/**
 * WebSite with a search action, so a site-links search box can work.
 *
 * Points at `/products?q=`, which is the real catalogue search — not the
 * command palette's API route, which answers JSON and would be useless to
 * someone arriving from a search result.
 */
export function webSiteSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Quoin",
    url: absolute("/"),
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${absolute("/products")}?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}

/**
 * Product, from the row the page is already rendering.
 *
 * `offers` takes the cheapest active variant, matching the "from" price
 * the card and the detail page show, and `availability` is passed in by
 * the page rather than assumed — the caller has already done the stock
 * lookup and this must not claim `InStock` for something the page itself
 * is showing as out of stock.
 *
 * `sku` is the variant's own SKU rather than the product id, because that
 * is the code on the invoice, in the admin, and on the shelf — it is what
 * a person matching this listing to a real thing would use.
 */
export function productSchema(input: {
  product: Product;
  category?: Category;
  inStock: boolean;
}) {
  const { product, category, inStock } = input;

  /* The page shows a "from" price taken the same way. Sorting here rather
     than trusting input order: nothing in `Product.variants` promises
     one, and a schema price that disagrees with the visible price is the
     kind of mismatch a shopping surface penalises. */
  const cheapest = [...product.variants].sort((a, b) => a.price - b.price)[0];

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    url: absolute(`/p/${product.slug}`),
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    ...(category ? { category: category.title } : {}),
    /* Only a real photograph. A generated illustration is labelled as one
       everywhere it is rendered ("actual product may vary"), and passing
       it off as product imagery in structured data would undo that
       labelling at exactly the surface where nobody can see the caption. */
    ...(product.photo && !product.photoIsIllustration
      ? { image: absolute(product.photo) }
      : {}),
    ...(cheapest
      ? {
          sku: cheapest.sku,
          offers: {
            "@type": "Offer",
            url: absolute(`/p/${product.slug}`),
            priceCurrency: "INR",
            price: rupees(cheapest.price),
            /* The one field that keeps this listing honest about Indian
               pricing — see the module comment. */
            valueAddedTaxIncluded: true,
            itemCondition: "https://schema.org/NewCondition",
            availability: inStock
              ? "https://schema.org/InStock"
              : "https://schema.org/OutOfStock",
            seller: { "@type": "Organization", name: "Quoin" },
          },
        }
      : {}),
  };
}

/**
 * Breadcrumbs, from the same trail the page renders visually.
 *
 * Takes the list rather than deriving it, so the two cannot disagree: if
 * the visible breadcrumb changes, this changes with it because it is the
 * same array.
 */
export function breadcrumbSchema(items: { label: string; href: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.label,
      item: absolute(item.href),
    })),
  };
}
