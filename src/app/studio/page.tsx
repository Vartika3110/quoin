import type { Metadata } from "next";
import { SITE_OG_IMAGE } from "@/lib/seo/meta";
import Link from "next/link";
import { StudioShell } from "@/components/storefront/studio/StudioShell";
import { StudioChrome } from "@/components/storefront/studio/StudioChrome";
import { StudioFilters } from "@/components/storefront/studio/StudioFilters";
import { PinGrid } from "@/components/storefront/studio/PinGrid";
import { EmptyState } from "@/components/ui/EmptyState";
import { Camera, Play, Sparkle } from "@/components/icons";
import { getSession } from "@/lib/auth/session";
import { countWatchFeed, listFacets, listFeed } from "@/lib/data/studio";
import { countFilters, readFilters, toQueryString } from "@/lib/studio/query";

export const metadata: Metadata = {
  title: "Studio — Quoin",
  description:
    "Finished rooms, and what each one is made of — priced from the Quoin catalogue, line by line.",
  alternates: { canonical: "/studio" },
  openGraph: {
    title: "Studio — Quoin",
    description: "Rooms people have actually built, and the materials behind them.",
    url: "/studio",
    type: "website",
    /* The site card. Naming it is not optional on a page that
       declares its own `openGraph`: that object replaces the root
       layout's rather than merging into it, so without this line
       `/studio` shared with no picture at all.

       Quoin's own photograph, not a room from the feed. The per-idea
       and per-space pages deliberately show their own picture or none
       (see `studio/idea/[slug]`), and that reasoning — a share card is
       where a borrowed picture does the most damage — is about an
       individual room, not about the section's front door. */
    images: [SITE_OG_IMAGE],
  },
};

/**
 * Studio's front door.
 *
 * The filters are the URL and this page reads them, which is what makes
 * `/studio?room=kitchen&style=warm` a thing somebody can send to their
 * contractor. The first page of pins and the facets are fetched here and
 * handed to the client already rendered — fetching them from an effect
 * would mean the entire point of the page arrives one round trip late,
 * behind a skeleton, on every visit.
 *
 * Public. A signed-out visitor browses and filters; the save button sends
 * them to `/signin` with a `next` that brings them back.
 */
export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([getSession(), searchParams]);
  const filters = readFilters(params);

  const query = {
    tab: "new" as const,
    room: filters.room ?? undefined,
    styles: filters.styles,
    materials: filters.materials,
    q: filters.q ?? undefined,
  };

  /* No `countFeed` here. Discover used to open with "N rooms" above the
     wall and no longer draws it, and counting the feed is a second pass
     over the same filtered set — so the line went and the query went
     with it rather than being computed for nobody. Search still counts,
     because there the number is the answer. */
  const [feed, facets, clips] = await Promise.all([
    listFeed(session?.userId ?? null, query),
    listFacets(),
    countWatchFeed(),
  ]);

  return (
    <StudioShell
      header={
        <StudioChrome subtitle="Finished rooms, and what each one is made of — priced from the catalogue, line by line." />
      }
    >
      <div className="flex flex-col gap-5">
        {/* The pills are the only navigation on a phone once the rail is
            gone, so the masthead's tab row is rendered here too, without
            the display heading the top bar already carries. */}
        <div className="lg:hidden">
          <StudioChrome title="Studio" quietTitle />
        </div>

        {/* The way into the watch feed, and it is here rather than a
            permanent tab on the masthead for the reason the delivery
            copy already settled: a navigation item that always leads to
            "nothing yet" is an announcement of something Quoin does not
            have. With no footage this line is simply absent, and the
            route stays reachable by URL for whoever is loading the first
            clip. */}
        {clips > 0 && (
          <Link
            href="/studio/watch"
            className="mx-5 flex min-h-14 items-center gap-3 rounded-card border border-line-soft bg-surface px-4 transition-colors hover:bg-hover lg:mx-0"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-wash text-accent">
              <Play className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body-sm font-medium text-ink">
                Watch the rooms
              </span>
              <span className="block truncate text-caption text-muted">
                {clips} {clips === 1 ? "room" : "rooms"} on film, priced as they
                play
              </span>
            </span>
          </Link>
        )}

        <StudioFilters facets={facets} filters={filters} resultCount={null} />

        <PinGrid
          initial={feed.ideas}
          initialCursor={feed.nextCursor}
          queryString={toQueryString(filters, { tab: "new" })}
          label="Rooms"
          empty={
            countFilters(filters) > 0 || filters.q ? (
              <EmptyState
                icon={<Sparkle className="size-6" />}
                title="Nothing matches those filters"
                action={{ href: "/studio", label: "Clear filters" }}
                compact
              >
                Try removing one, or search for something else.
              </EmptyState>
            ) : (
              <EmptyState
                icon={<Camera className="size-6" />}
                title="No rooms here yet"
                action={{ href: "/studio/upload", label: "Add the first room" }}
                secondaryAction={{ href: "/products", label: "Browse the catalogue" }}
              >
                Studio shows finished rooms and prices what they are made of.
                Product and material photographs live in the shop — this wall is
                for rooms somebody has actually built.
              </EmptyState>
            )
          }
        />
      </div>
    </StudioShell>
  );
}
