"""Every SKU a named brand sells on Handypanda, as a spreadsheet.

`scrape-competitors.py` reads the schema.org JSON-LD and gets one row per
product page. **For pipes and fittings that is one row too few.** An
Astral elbow is not a product with a price; it is eight sizes at eight
prices, and the page keeps all of them in the Next.js payload that
`scrape-handypanda-paints.py` already knows how to open:

    self.__next_f.push([1, "...escaped JSON..."])   ->  allVariants[]

So this borrows that reader, points it at whichever brands are asked
for, and writes one row per real SKU - size, MRP, selling price, stock -
with the catalogue photograph in the row beside it.

    .venv/bin/python research/scrape-handypanda-brand.py \
        --brands supreme astral \
        --out research/data/handypanda-supreme-astral

Which products belong to a brand is settled by the brand's own listing
page (`/brands/<slug>`) and, when one is given with `--products`, by the
`brand` field of a finished sitemap crawl. The two disagree - a listing
page paginates, a crawl goes stale - so both are read and the union is
fetched, which is the only way to not quietly lose products.

Polite by construction: robots.txt allows everything but /pay/, requests
are single-file with a delay, and only the matched brands' pages are
fetched in full.

Prices are what Handypanda charges, recorded for comparison. Nothing
here is a Quoin price.
"""

import argparse
import importlib.util
import json
import re
import time
from pathlib import Path
from urllib.request import Request, urlopen

from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from PIL import Image

_src = Path(__file__).with_name("scrape-handypanda-paints.py")
_spec = importlib.util.spec_from_file_location("hp_paints", _src)
_paints = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_paints)

fetch = _paints.fetch
payload_of = _paints.payload_of
array_after = _paints.array_after
variant_row = _paints.variant_row
SITE = _paints.SITE
UA = _paints.UA

SLUG = re.compile(r"/products/([a-z0-9\-]+)")
THUMB_PX = 160


def brand_page_slugs(brand_slug):
    """Product slugs linked from /brands/<slug>."""
    page = fetch(f"{SITE}/brands/{brand_slug}")
    if not page:
        return set()
    return set(SLUG.findall(page))


def slugs_from_crawl(path, brands):
    """Product slugs a finished sitemap crawl filed under these brands."""
    if not path or not Path(path).exists():
        return {}
    rows = json.load(open(path))
    out = {}
    for row in rows:
        brand = (row.get("brand") or "").strip().lower()
        if brand in brands:
            m = SLUG.search(row.get("url") or "")
            if m:
                out[m.group(1)] = brand
    return out


def thumb(url, images, thumbs):
    """Download a product photograph once; return the thumbnail's path."""
    if not url:
        return None
    name = re.sub(r"[^A-Za-z0-9._-]", "_", url.rsplit("/", 1)[-1].split("?")[0])
    if not name:
        return None
    full, small = images / name, thumbs / (Path(name).stem + ".png")
    if small.exists():
        return small
    if not full.exists():
        try:
            req = Request(url, headers={"User-Agent": UA})
            with urlopen(req, timeout=60) as r:
                full.write_bytes(r.read())
        except Exception as e:
            print(f"    image failed {url}: {type(e).__name__}", flush=True)
            return None
    try:
        with Image.open(full) as im:
            im = im.convert("RGB")
            im.thumbnail((THUMB_PX, THUMB_PX))
            im.save(small, "PNG")
    except Exception as e:
        print(f"    thumbnail failed {name}: {type(e).__name__}", flush=True)
        return None
    return small


HEAD_FILL = PatternFill("solid", fgColor="1F3864")
HEAD_FONT = Font(bold=True, color="FFFFFF", size=11)
THIN = Side(style="thin", color="D9D9D9")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

COLUMNS = [
    ("#", 6), ("Image", 20), ("Product", 34), ("Variant / size", 26),
    ("SKU code", 18), ("Category", 22), ("MRP (₹)", 13),
    ("Handypanda price (₹)", 20), ("In stock", 10), ("Product page", 52),
]


def write_sheet(wb, brand, rows, thumbs_of):
    ws = wb.create_sheet(brand)
    ws.append([h for h, _ in COLUMNS])
    for i, (_, width) in enumerate(COLUMNS, 1):
        ws.column_dimensions[get_column_letter(i)].width = width
        cell = ws.cell(row=1, column=i)
        cell.fill, cell.font = HEAD_FILL, HEAD_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center",
                                   wrap_text=True)
    ws.row_dimensions[1].height = 30

    for n, row in enumerate(rows, 1):
        r = n + 1
        rupees = lambda p: None if p is None else round(p / 100, 2)
        ws.cell(row=r, column=1, value=n)
        ws.cell(row=r, column=3, value=row.get("productName"))
        ws.cell(row=r, column=4, value=row.get("variant") or row.get("packSize"))
        ws.cell(row=r, column=5, value=row.get("skuId"))
        ws.cell(row=r, column=6, value=row.get("category")
                or row.get("primaryCategory"))
        ws.cell(row=r, column=7, value=rupees(row.get("mrpPaise")))
        ws.cell(row=r, column=8, value=rupees(row.get("sellingPricePaise")))
        stock = row.get("inStock")
        ws.cell(row=r, column=9,
                value="" if stock is None else ("Yes" if stock else "No"))
        link = ws.cell(row=r, column=10, value=row.get("url"))
        link.font = Font(color="0563C1", underline="single")
        ws.row_dimensions[r].height = 92
        for c in range(1, len(COLUMNS) + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.alignment = Alignment(vertical="center",
                                       wrap_text=c in (3, 4, 6),
                                       horizontal="center" if c in (1, 2, 9)
                                       else "left")
            if c in (7, 8):
                cell.number_format = '#,##0.00'
        path = thumbs_of.get(row.get("image"))
        if path:
            pic = XLImage(str(path))
            scale = min(110 / pic.width, 110 / pic.height, 1)
            pic.width, pic.height = int(pic.width * scale), int(pic.height * scale)
            ws.add_image(pic, f"B{r}")
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(COLUMNS))}{len(rows) + 1}"
    return ws


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--brands", nargs="+", required=True,
                    help="brand slugs as /brands/<slug> spells them")
    ap.add_argument("--out", required=True)
    ap.add_argument("--products", help="a finished hp-products.json to union in")
    ap.add_argument("--delay", type=float, default=0.4)
    ap.add_argument("--rebuild", action="store_true",
                    help="rewrite the workbook from brand-skus.json, fetching "
                         "nothing: for a layout change, not a price change")
    args = ap.parse_args()

    out = Path(args.out)
    images, thumbs = out / "images", out / "thumbs"
    for d in (out, images, thumbs):
        d.mkdir(parents=True, exist_ok=True)

    wanted = {b.strip().lower() for b in args.brands}
    json_path = out / "brand-skus.json"
    skipped = []

    # A variant carries no category of its own; the JSON-LD on the product
    # page does, so a finished crawl is where the column comes from.
    category_of = {}
    if args.products and Path(args.products).exists():
        for row in json.load(open(args.products)):
            if row.get("url") and row.get("category"):
                category_of[row["url"]] = row["category"]

    if args.rebuild:
        rows_by_brand = json.load(open(json_path))
        print(f"rebuilding from {json_path}: "
              + ", ".join(f"{b} {len(r)}" for b, r in rows_by_brand.items()),
              flush=True)
    else:
        from_crawl = slugs_from_crawl(args.products, wanted)
        per_brand = {}
        for brand in sorted(wanted):
            listed = brand_page_slugs(brand)
            crawled = {s for s, b in from_crawl.items() if b == brand}
            per_brand[brand] = sorted(listed | crawled)
            print(f"[{brand}] listing={len(listed)} crawl={len(crawled)} "
                  f"union={len(per_brand[brand])}", flush=True)

        rows_by_brand = {}
        for brand, slugs in per_brand.items():
            rows = []
            for i, slug in enumerate(slugs, 1):
                url = f"{SITE}/products/{slug}"
                time.sleep(args.delay)
                page = fetch(url)
                if not page:
                    skipped.append((brand, slug, "page not fetched"))
                    continue
                variants = array_after(payload_of(page), "allVariants")
                if not variants:
                    skipped.append((brand, slug, "no variants in payload"))
                    continue
                for v in variants:
                    rows.append(variant_row(v, url, brand.title()))
                print(f"  [{brand}] {i}/{len(slugs)} {slug}: "
                      f"{len(variants)} skus", flush=True)
            rows.sort(key=lambda r: ((r.get("productName") or "").lower(),
                                     r.get("sellingPricePaise") or 0))
            rows_by_brand[brand] = rows

    for rows in rows_by_brand.values():
        for row in rows:
            if not row.get("category"):
                row["category"] = category_of.get(row.get("url"))

    pages_of = {b: len({r.get("url") for r in rows})
                for b, rows in rows_by_brand.items()}

    json.dump({b: rows_by_brand[b] for b in sorted(rows_by_brand)},
              open(json_path, "w"), indent=1, ensure_ascii=False)
    print(f"wrote {json_path}", flush=True)

    urls = {r.get("image") for rows in rows_by_brand.values() for r in rows}
    thumbs_of = {}
    for url in sorted(u for u in urls if u):
        path = thumb(url, images, thumbs)
        if path:
            thumbs_of[url] = path
    print(f"thumbnails: {len(thumbs_of)} of {len(urls)} image urls", flush=True)

    wb = Workbook()
    wb.remove(wb.active)
    readme = wb.create_sheet("Read Me")
    readme.column_dimensions["A"].width = 26
    readme.column_dimensions["B"].width = 96
    notes = [
        ("HANDYPANDA — BRAND SKU LIST", ""),
        ("Source", "handypanda.in, scraped " + time.strftime("%d %B %Y")),
        ("Brands", ", ".join(b.title() for b in sorted(rows_by_brand))),
        ("One row per SKU", "A product sold in several sizes gives one row per "
         "size, read from the page's own variant payload — not one row per "
         "product page."),
        ("MRP / Handypanda price", "Both as printed on the product page, in "
         "rupees, GST-inclusive. These are a competitor's prices, recorded "
         "for comparison. Nothing here is a Quoin price."),
        ("In stock", "What the page said at the time of the scrape."),
    ]
    for brand, rows in sorted(rows_by_brand.items()):
        notes.append((f"{brand.title()} — SKUs",
                      f"{len(rows)} SKUs across {pages_of[brand]} product pages"))
    for brand, slug, why in skipped:
        notes.append((f"{brand.title()} — skipped", f"{slug}: {why}"))
    for i, (a, b) in enumerate(notes, 1):
        readme.cell(row=i, column=1, value=a).font = Font(bold=True)
        readme.cell(row=i, column=2, value=b).alignment = Alignment(
            wrap_text=True, vertical="top")
    readme.cell(row=1, column=1).font = Font(bold=True, size=14)

    for brand in sorted(rows_by_brand):
        write_sheet(wb, brand.title(), rows_by_brand[brand], thumbs_of)

    xlsx = out / "handypanda-brands.xlsx"
    wb.save(xlsx)
    print(f"wrote {xlsx}", flush=True)


if __name__ == "__main__":
    main()
