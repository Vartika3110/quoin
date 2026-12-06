"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/components/ui/cn";
import { Calendar, Cart, Check, Info } from "@/components/icons";
import { useCart, type BookingSlot } from "@/lib/store/cart";
import {
  applyWastage,
  areaFromDimensions,
  lineTotal,
  normalizeQty,
  WASTAGE_RATE,
} from "@/lib/cart/quantity";
import {
  formatPrice,
  PRICING_UNIT_LABEL,
  proSaving,
  resolveVariantPrice,
  type Product,
} from "@/lib/types/catalog";

/**
 * The buy box.
 *
 * The reason the product detail screen needs its own component at all:
 * "add one to cart" is meaningless for three of Quoin's four fulfilment
 * types. Area-priced stone needs a measurement, a site visit needs a slot,
 * and multi-variant paint needs a pack size chosen before a price is even
 * quotable. Each branch renders from `fulfilment` and `pricingUnit` rather
 * than being hand-wired per product.
 *
 * Both actions are real. "Add to cart" writes a line and confirms without
 * navigating — the most common next thing is to keep shopping. "Buy now"
 * adds the same line and goes straight to checkout, which is the only
 * difference between them; a "buy now" that bypasses the cart entirely
 * ends up with its own half of the checkout logic and they drift.
 */
export function PurchasePanel({
  product,
  isPro = false,
  option,
}: {
  product: Product;
  isPro?: boolean;
  /** The variant's SKU to open on, for a link that named one option of
      several — a redirect from a product that is now an option here, or
      a shared link to a particular size. Unknown SKUs fall back to the
      cheapest, which is the price the page quotes. */
  option?: string;
}) {
  const router = useRouter();
  const { add } = useCart();
  const toast = useToast();

  const [variantId, setVariantId] = useState(
    () =>
      (option && product.variants.find((v) => v.sku === option)?.id) ||
      product.variants[0].id,
  );
  const variant =
    product.variants.find((v) => v.id === variantId) ?? product.variants[0];

  const price = resolveVariantPrice(variant, isPro);
  const isArea = product.pricingUnit === "per_sqft";
  const isBookable = product.fulfilment === "bookable";

  /* Area products are driven by measurements; everything else by a plain
     count. Both funnel into the same normalised `qty`. */
  const [lengthFt, setLengthFt] = useState("10");
  const [widthFt, setWidthFt] = useState("12");
  const [wastage, setWastage] = useState(true);
  const [count, setCount] = useState(variant.minQty);
  const [slot, setSlot] = useState<BookingSlot | null>(null);
  const [added, setAdded] = useState(false);

  const measuredArea = areaFromDimensions(Number(lengthFt), Number(widthFt));
  const withWastage = applyWastage(measuredArea, wastage);

  const qty = isBookable
    ? 1
    : normalizeQty(variant, isArea ? withWastage : count);

  const total = lineTotal(price.amount, qty);

  const saving = proSaving(variant);

  /* See the note on the totals card below. */
  const showTotals =
    isArea ||
    qty > variant.minQty ||
    Boolean(price.strikethrough) ||
    (!isPro && Boolean(saving));

  function addLine() {
    add(product, variant, qty, slot ?? undefined);
  }

  function onAdd() {
    addLine();
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1800);
    toast.success(
      isBookable ? "Visit added to your cart" : `Added ${qty} to your cart`,
      { label: "View cart", onClick: () => router.push("/cart") },
    );
  }

  function onBuyNow() {
    addLine();
    router.push("/checkout");
  }

  return (
    <div className="space-y-5">
      {product.variants.length > 1 && (
        <Section label={isArea ? "Select slab" : "Select option"}>
          <div className="flex flex-wrap gap-2">
            {product.variants.map((v) => {
              const on = v.id === variant.id;
              const vp = resolveVariantPrice(v, isPro);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setVariantId(v.id);
                    setCount(v.minQty);
                  }}
                  aria-pressed={on}
                  className={cn(
                    /* `flex-1` with a floor rather than a fixed width:
                       two options split the row evenly, and a department
                       that one day has five wraps them into tidy rows
                       instead of a ragged line. */
                    "min-h-13 min-w-24 flex-1 rounded-lg border px-3 py-2 text-left transition-colors",
                    on
                      ? "border-accent bg-accent-wash"
                      : "border-line bg-raised hover:border-line-strong",
                  )}
                >
                  <span
                    className={cn(
                      "block text-caption",
                      on ? "text-ink" : "text-muted",
                    )}
                  >
                    {v.label}
                  </span>
                  <span
                    className={cn(
                      "nums block text-micro",
                      on ? "text-accent" : "text-faint",
                    )}
                  >
                    {formatPrice(vp.amount)}
                  </span>
                </button>
              );
            })}
          </div>
        </Section>
      )}

      {isBookable ? (
        <SlotPicker value={slot} onChange={setSlot} />
      ) : isArea ? (
        <Section label="Area required">
          <div className="rounded-card border border-line bg-surface p-4">
            <div className="flex items-end gap-3">
              <Dimension
                label="Length"
                value={lengthFt}
                onChange={setLengthFt}
              />
              <span className="pb-2.5 text-muted" aria-hidden>
                ×
              </span>
              <Dimension label="Width" value={widthFt} onChange={setWidthFt} />
              <span className="pb-2.5 text-caption text-muted">ft</span>
            </div>

            <button
              type="button"
              onClick={() => setWastage((w) => !w)}
              aria-pressed={wastage}
              className="mt-4 flex w-full items-center gap-2.5 text-left"
            >
              <span
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-xs border transition-colors",
                  wastage
                    ? "border-accent bg-accent text-on-accent"
                    : "border-line-strong text-transparent",
                )}
              >
                <Check className="size-3.5" strokeWidth={3} />
              </span>
              <span className="text-caption text-ink">
                Add {Math.round(WASTAGE_RATE * 100)}% cutting allowance
              </span>
            </button>
            <p className="ml-7.5 mt-1 text-micro leading-snug text-faint">
              Trade practice for stone and tile. Order the exact measured area
              and breakage during cutting will leave you short.
            </p>

            <dl className="mt-4 space-y-1.5 border-t border-line-hair pt-3 text-caption">
              <Row k="Measured area" v={`${measuredArea.toFixed(1)} sq.ft.`} />
              {wastage && (
                <Row
                  k={`With ${Math.round(WASTAGE_RATE * 100)}% allowance`}
                  v={`${withWastage.toFixed(1)} sq.ft.`}
                />
              )}
              <Row k="Ordering" v={`${qty} sq.ft.`} strong />
            </dl>

            <p className="mt-2.5 flex items-start gap-1.5 text-micro leading-snug text-faint">
              <Info className="mt-px size-3.5 shrink-0" />
              Sold in {variant.minQty} sq.ft. minimum, in steps of{" "}
              {variant.stepQty} — slabs cannot be cut smaller.
            </p>
          </div>
        </Section>
      ) : null}

      {/* **Shown only when it adds something.**
          
          At a quantity of one with no saving, this card read "₹495 Per
          Bag × 1" over "₹495" — the same number twice, under a price
          plate that had already said it once and above a sticky bar
          saying it a fourth time. It earns its place when the
          arithmetic is not obvious: more than one unit, a saving to
          show, a Pro rate, or an area-priced product, where the unit
          price bears no relation to what will actually be charged.

          The tax breakdown is not conditional — it moves outside and
          stays reachable, because "inclusive of all taxes" is a claim
          somebody should always be able to open. */}
      {showTotals ? (
        <div className="rounded-card border border-line bg-surface p-4">
          <div className="flex items-baseline justify-between gap-3">
            <span className="nums text-caption text-muted">
              {formatPrice(price.amount)}{" "}
              {PRICING_UNIT_LABEL[product.pricingUnit]}
              {!isBookable && ` × ${qty}`}
            </span>
            <span className="nums text-title font-semibold text-ink">
              {formatPrice(total)}
            </span>
          </div>

          {price.strikethrough && (
            <p className="nums mt-1 text-caption text-faint">
              <span className="line-through">
                {formatPrice(lineTotal(price.strikethrough, qty))}
              </span>{" "}
              <span className="text-success">
                Save{" "}
                {formatPrice(
                  lineTotal(price.strikethrough - price.amount, qty),
                )}
              </span>
            </p>
          )}

          {/* The tax split used to fold open here. It is on the
              checkout summary now, at the owner's instruction and to
              this page's benefit: the catalogue is tax-inclusive, so the
              breakdown never changed the figure above it, and it is
              wanted at the moment somebody is asked to pay rather than
              while they are still choosing. */}

          {!isPro && saving && (
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-pro-wash px-3 py-2 text-micro leading-snug text-pro">
              <Badge tone="pro" size="sm">
                Pro
              </Badge>
              Members pay {formatPrice(lineTotal(saving, qty))} less on this
              order.
            </p>
          )}
        </div>
      ) : null}

      <div className="space-y-2">
        {/* One row, at the owner's instruction. Stacked, "Add to cart" ran
            the full width and "Buy now" sat under it beside the heart,
            which made the two actions look like a primary and an
            afterthought — they are two ways to do the same thing, and the
            only difference is whether you carry on shopping.

            `flex-1`, never `block`: `block` is `w-full`, which in a flex
            row takes the whole line and pushes everything after it off the
            right edge. The labels lose a word each to fit three controls
            across 375px — "Added" rather than "Added to cart", which the
            tick already says, and "Add visit" rather than "Add this
            visit". */}
        <div className="flex gap-2">
          {/* **No quantity control here.**

              It was a titled section, then an inline stepper beside the
              button, and it is now neither: quantity lives in the sticky
              bar, which is where the reference puts it and where it stays
              under the thumb after the page has scrolled. Adding puts one
              in the basket and the bar counts from there.

              The cost is honest — a contractor buying forty bags taps +
              thirty-nine times or edits it in the cart, where the field
              takes a number. Set against that, every product page was
              carrying a stepper that reads 1 on almost every order, in
              front of the button it sits beside. */}
          <Button
            size="lg"
            onClick={onAdd}
            variant={added ? "subtle" : "primary"}
            className="min-w-0 flex-1"
          >
            {added ? (
              <>
                <Check className="size-4.5 shrink-0" />
                Added
              </>
            ) : (
              <>
                <Cart className="size-4.5 shrink-0" />
                {isBookable ? "Add visit" : "Add to cart"}
              </>
            )}
          </Button>

          <Button
            size="lg"
            variant="secondary"
            onClick={onBuyNow}
            className="min-w-0 flex-1"
          >
            Buy now
          </Button>
          {/* No heart here any more. `GalleryActions` puts one on the
              photograph, where the reference has it and where a thumb
              arrives first — two of them on one screen is one being
              ignored. */}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- parts */

/**
 * One titled block of the buy panel, as a card.
 *
 * It used to be a bare uppercase label with its controls loose on the
 * page ground. That was the only thing left on a product page not sitting
 * in a card — the picture, the name and price, the brand and the
 * specifications are all in one — so "SELECT OPTION" and its two chips
 * read as something that had fallen out of the layout rather than a step
 * in it.
 */
function Section({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="mb-2.5 text-micro font-semibold uppercase tracking-wide text-muted">
        {label}
      </p>
      {children}
    </div>
  );
}

function Dimension({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex-1">
      <span className="mb-1 block text-micro text-faint">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        /* 44px tall and 16px text, same as every other input in the
           storefront — 14px here would zoom the page in on focus on an
           iPhone, since Safari zooms to any focused field smaller than
           16px. */
        className="nums h-11 w-full rounded-lg border border-line bg-raised px-3 text-body-lg text-ink outline-none transition-colors focus:border-accent"
      />
    </label>
  );
}

/**
 * Slot picking for bookable services.
 *
 * Fixture windows for now — the real list comes from professional
 * availability in the services module, which is why the shape is already
 * date plus window rather than a free-text field. The chosen slot is
 * carried onto the cart line, so it survives to checkout rather than being
 * asked for twice.
 */
function SlotPicker({
  value,
  onChange,
}: {
  value: BookingSlot | null;
  onChange: (slot: BookingSlot) => void;
}) {
  const days = useMemo(() => {
    /* Formatted in IST explicitly rather than the runtime default. A UTC
       server would otherwise disagree with an IST browser about what day
       it is — a hydration mismatch. Slots are Indian business hours
       regardless of where the customer's device thinks it is. */
    const fmt = new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      day: "numeric",
      timeZone: "Asia/Kolkata",
    });
    const out: { key: string; day: string; date: string }[] = [];
    const base = new Date();
    for (let i = 1; i <= 5; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const parts = fmt.formatToParts(d);
      out.push({
        key: d.toISOString().slice(0, 10),
        day: parts.find((p) => p.type === "weekday")?.value ?? "",
        date: parts.find((p) => p.type === "day")?.value ?? "",
      });
    }
    return out;
  }, []);

  const times = [
    "09:00 – 11:00",
    "11:00 – 13:00",
    "14:00 – 16:00",
    "16:00 – 18:00",
  ];
  const day = value?.date ?? days[0].key;
  const window = value?.window ?? times[0];

  return (
    <Section label="Choose a slot">
      <div className="rounded-card border border-line bg-surface p-4">
        <div className="rail gap-2">
          {days.map((d) => {
            const on = d.key === day;
            return (
              <button
                key={d.key}
                type="button"
                onClick={() => onChange({ date: d.key, window })}
                aria-pressed={on}
                className={cn(
                  "flex w-14 flex-col items-center gap-0.5 rounded-lg border py-2 transition-colors",
                  on
                    ? "border-accent bg-accent-wash"
                    : "border-line hover:border-line-strong",
                )}
              >
                <span
                  className={cn(
                    "text-micro",
                    on ? "text-accent" : "text-faint",
                  )}
                >
                  {d.day}
                </span>
                <span
                  className={cn(
                    "nums text-body",
                    on ? "text-ink" : "text-muted",
                  )}
                >
                  {d.date}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          {times.map((t) => {
            const on = t === window;
            return (
              <button
                key={t}
                type="button"
                onClick={() => onChange({ date: day, window: t })}
                aria-pressed={on}
                className={cn(
                  "nums flex min-h-11 items-center justify-center gap-1.5 rounded-lg border text-caption transition-colors",
                  on
                    ? "border-accent bg-accent-wash text-accent"
                    : "border-line text-muted hover:border-line-strong",
                )}
              >
                <Calendar className="size-3.5" />
                {t}
              </button>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd
        className={cn("nums", strong ? "font-semibold text-ink" : "text-muted")}
      >
        {v}
      </dd>
    </div>
  );
}
