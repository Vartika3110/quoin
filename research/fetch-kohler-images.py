"""Kohler's own photograph for each SKU Quoin lists.

The price list Kohler sent carries a picture in every row, and those
pictures are 136x107 pixels — a fifth of the size a product card draws
at, with the catalogue's caption printed into most of them. They are
reference, not photography.

Kohler publishes the real thing. Every product has a page on
kohler.co.in whose URL ends in the SKU, and the page serves its
photography from Adobe Scene7, where the size is a query parameter:

    https://kohler.scene7.com/is/image/PAWEB/<asset>?wid=1200&hei=1200

So this matches each code to its page, reads the asset id out of the
page and pulls a 1200px copy on white.

    .venv/bin/python research/fetch-kohler-images.py \\
        "QUOIN - SELECTED (YES).xlsx" research/data/kohler-images

Polite: the sitemap is cached, pages are fetched one at a time with a
delay, robots.txt allows /p/ (it closes off search, cart and checkout),
and a code whose file is already on disk is not fetched again, so the
run resumes rather than restarting.

**These are Kohler's images of Kohler products.** Using them to sell
those products is a dealer's normal course, but it is the brand's
material and not Quoin's — which is why they land in `research/data`
for a person to approve, and nothing here writes to the catalogue.
"""

import argparse
import json
import re
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from openpyxl import load_workbook

SITEMAP = "https://www.kohler.co.in/pdp-sitemap.xml"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
)

#: The asset the page gives its own product image slot. The template URL
#: names it in `$product_src=is{PAWEB/<asset>}`, and the bare form
#: appears too; both are read, the template first because it is the one
#: the page actually renders.
TEMPLATE_ASSET = re.compile(r"\$product_src=is\{PAWEB/([A-Za-z0-9_\-]+)\}")
BARE_ASSET = re.compile(r"kohler\.scene7\.com/is/image/PAWEB/([A-Za-z0-9_\-]+)")

#: Assets that are furniture rather than a product: the empty slot, and
#: anything the navigation draws.
NOT_A_PRODUCT = re.compile(r"^(Template_|MainNavigation|$)")

#: The page's own list of which photograph belongs to which finish:
#:
#:   "EC27791IN-HB1|aah15771_rgb|IMGITEMISO||3/4 view of product|https://…"
#:
#: This matters more than it looks. One family page serves white, honed
#: black and honed platinum, and the slot the page renders is whichever
#: finish Kohler leads with — so a honed black SKU takes a photograph of
#: a white toilet unless its own line is read out of here.
LABELLED_IMAGE = re.compile(
    r"\"([A-Z0-9][A-Z0-9.\-]{3,})\|([A-Za-z0-9_\-]+)\|([A-Z]+)\|"
)

#: An isolated product shot on white, which is what a product page
#: wants, as against a lifestyle or detail photograph.
ISOLATED = "IMGITEMISO"


def fetch(url, tries=3, timeout=45, binary=False):
    for attempt in range(tries):
        try:
            request = Request(url, headers={"User-Agent": UA,
                                            "Accept-Language": "en-IN,en;q=0.9"})
            with urlopen(request, timeout=timeout) as response:
                raw = response.read()
                return raw if binary else raw.decode("utf-8", "replace")
        except (HTTPError, URLError, TimeoutError) as error:
            if isinstance(error, HTTPError) and error.code in (404, 410):
                return None
            if attempt == tries - 1:
                return None
            time.sleep(2 * (attempt + 1))
    return None


def sitemap_urls(cache):
    """Every product page, read once and kept."""
    if cache.exists():
        text = cache.read_text()
    else:
        text = fetch(SITEMAP) or ""
        if text:
            cache.write_text(text)
    return re.findall(r"<loc>([^<]+)</loc>", text)


def code_keys(code):
    """K-1381T-S-0 -> ['1381t-s-0', '1381t-s', '1381t'].

    Kohler's URLs drop the K- and, for most products, the finish
    suffix. Longest first, so a finish-specific page wins over the
    family page when the site has both.
    """
    body = re.sub(r"^K-?", "", code, flags=re.I).lower()
    parts = [p for p in body.split("-") if p]
    return ["-".join(parts[:n]) for n in range(len(parts), 0, -1)]


def match_pages(codes, urls):
    """Each code's product page, by the tail of the URL."""
    tails = {u.rsplit("/", 1)[-1].lower(): u for u in urls}
    found, missing = {}, []
    for code in codes:
        page = None
        for key in code_keys(code):
            if page:
                break
            for tail, url in tails.items():
                # The tail ends with the code, or carries it as a word:
                # "…-dual-flush-1381t-s" for K-1381T-S-0.
                if tail.endswith(key) or f"-{key}-" in tail:
                    page = url
                    break
        if page:
            found[code] = page
        else:
            missing.append(code)
    return found, missing


def bare_sku(text):
    """'EC27791IN-HB1' and 'K-27791IN-HB1' are the same thing."""
    upper = (text or "").upper()
    upper = re.sub(r"^(K-|EC)", "", upper)
    return re.sub(r"[^A-Z0-9]", "", upper)


def asset_of(page_html, code):
    """The Scene7 asset for *this* SKU, and how it was chosen.

    The exact finish first, because that is the product; then any
    isolated shot the page lists; then the slot the page renders, which
    is a photograph of the family rather than of this finish.
    """
    labelled = [
        (sku, asset, kind) for sku, asset, kind in LABELLED_IMAGE.findall(page_html)
        if not NOT_A_PRODUCT.match(asset)
    ]
    wanted = bare_sku(code)

    for sku, asset, kind in labelled:
        if bare_sku(sku) == wanted and kind == ISOLATED:
            return asset, "this finish"
    for sku, asset, kind in labelled:
        if bare_sku(sku) == wanted:
            return asset, "this finish"

    for pattern in (TEMPLATE_ASSET, BARE_ASSET):
        for asset in pattern.findall(page_html):
            if not NOT_A_PRODUCT.match(asset):
                return asset, "the family's photograph"
    return None, None


def codes_from_workbook(path):
    book = load_workbook(path)
    sheet = book["Kohler"]
    codes = []
    for row in range(2, sheet.max_row + 1):
        code = str(sheet.cell(row=row, column=3).value or "").strip()
        if code and code not in codes:
            codes.append(code)
    return codes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", help='the "(YES)" workbook with a Kohler sheet')
    parser.add_argument("out")
    parser.add_argument("--width", type=int, default=1200)
    parser.add_argument("--delay", type=float, default=0.6)
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()

    out = Path(args.out)
    images = out / "images"
    images.mkdir(parents=True, exist_ok=True)

    codes = codes_from_workbook(args.workbook)
    urls = sitemap_urls(out / "pdp-sitemap.xml")
    print(f"{len(codes)} codes, {len(urls)} product pages in the sitemap",
          flush=True)

    pages, missing = match_pages(codes, urls)
    print(f"matched {len(pages)}, no page for {len(missing)}", flush=True)

    manifest_path = out / "kohler-images.json"
    manifest = {}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())

    done = failed = skipped = 0
    for index, code in enumerate(codes, 1):
        if args.limit and done + failed >= args.limit:
            break
        if code not in pages:
            continue
        target = images / f"{code}.png"
        if target.exists() and code in manifest:
            skipped += 1
            continue

        page = fetch(pages[code])
        time.sleep(args.delay)
        if not page:
            print(f"  [{index}] {code}: page would not load", flush=True)
            failed += 1
            continue
        asset, how = asset_of(page, code)
        if not asset:
            print(f"  [{index}] {code}: no product image on the page", flush=True)
            failed += 1
            continue

        source = (f"https://kohler.scene7.com/is/image/PAWEB/{asset}"
                  f"?wid={args.width}&hei={args.width}&fmt=png")
        raw = fetch(source, binary=True)
        if not raw or len(raw) < 4096:
            print(f"  [{index}] {code}: image would not load ({asset})", flush=True)
            failed += 1
            continue
        target.write_bytes(raw)
        manifest[code] = {"page": pages[code], "asset": asset,
                          "image": target.name, "bytes": len(raw),
                          "matched": how}
        done += 1
        if done % 20 == 0:
            manifest_path.write_text(json.dumps(manifest, indent=1))
            print(f"  {done} fetched ({index}/{len(codes)})", flush=True)
        time.sleep(args.delay)

    manifest_path.write_text(json.dumps(manifest, indent=1))
    (out / "no-page.json").write_text(json.dumps(missing, indent=1))
    family = [c for c, m in manifest.items()
              if m.get("matched") == "the family's photograph"]
    print(f"\n{done} fetched, {skipped} already on disk, {failed} failed, "
          f"{len(missing)} had no page", flush=True)
    if family:
        print(f"{len(family)} took the family's photograph rather than their "
              f"own finish — check these before they go live:", flush=True)
        for code in family[:20]:
            print(f"  {code}", flush=True)
    print(f"-> {images}", flush=True)


if __name__ == "__main__":
    main()
