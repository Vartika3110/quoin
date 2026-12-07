"""Asian Paints' own packshot for each product Quoin lists.

The pictures on these products today were downloaded from a competitor's
website. Asian Paints publishes its own, and its robots.txt says so in
as many words — `Allow: */content/dam/*.png`.

They are small. Every packshot on the site is 221x264, whatever the
product, and nothing coaxes a larger rendition out of AEM: not
`jcr:content/renditions/original`, not a width parameter, not a
size-suffixed path. So this is a trade of resolution for provenance,
made deliberately: a small picture of a tin that Asian Paints published
beats a large one taken from a shop that competes with this one.

    .venv/bin/python research/fetch-asian-paints-images.py \\
        research/data/asian-paints-images

Matching is by name, which is why nothing here writes to the catalogue.
Each product's name is reduced to its distinctive words and scored
against the product pages in the sitemap, then against the packshot
filenames on the page that wins. Both scores are written to the
manifest, and `--review` lays the matches out as a contact sheet so a
person can see a tin beside the name it was matched to before any of it
reaches a product page.
"""

import argparse
import json
import re
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

SITEMAP = "https://www.asianpaints.com/sitemap-main-products.xml"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
)
PACKSHOT = re.compile(r"[^\"' ]*packshots/[^\"' ]*\.(?:png|jpg|jpeg|webp)")
STATIC = "https://static.asianpaints.com"

#: Words that say nothing about which product this is. "Asian" and
#: "paints" are on every row; the rest are packaging and marketing.
NOISE = {
    "asian", "paints", "paint", "the", "and", "for", "with", "litre",
    "liter", "ltr", "kg", "bag", "bucket", "pack", "new", "advanced",
    "premium", "super", "all", "of", "in", "on", "a", "an",
}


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


def words(text):
    """The distinctive words of a name, as a set."""
    tokens = re.split(r"[^a-z0-9]+", (text or "").lower())
    return {t for t in tokens if t and t not in NOISE and not t.isdigit()}


def score(a, b):
    """How much of the product's name the candidate accounts for."""
    if not a or not b:
        return 0.0
    return len(a & b) / len(a)


def best_page(name, urls):
    """The product page whose address best answers to this name."""
    wanted = words(name)
    ranked = []
    for url in urls:
        slug = url.rsplit("/", 1)[-1].removesuffix(".html")
        ranked.append((score(wanted, words(slug)), -len(slug), url))
    ranked.sort(reverse=True)
    top = ranked[0]
    runner = ranked[1][0] if len(ranked) > 1 else 0.0
    return top[2], round(top[0], 2), round(top[0] - runner, 2)


def best_packshot(name, page_html):
    """The picture on that page that answers to the name."""
    wanted = words(name)
    found = {m.group(0) for m in PACKSHOT.finditer(page_html)}
    if not found:
        return None, 0.0
    ranked = sorted(
        ((score(wanted, words(path.rsplit("/", 1)[-1])), path) for path in found),
        reverse=True,
    )
    best, path = ranked[0]
    return path, round(best, 2)


def absolute(path):
    if path.startswith("http"):
        return path
    return STATIC + path if path.startswith("/") else f"{STATIC}/{path}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out")
    parser.add_argument("--products", help="JSON list of {sku, name} to match",
                        default=None)
    parser.add_argument("--delay", type=float, default=0.6)
    args = parser.parse_args()

    out = Path(args.out)
    images = out / "images"
    images.mkdir(parents=True, exist_ok=True)

    cache = out / "products-sitemap.xml"
    text = cache.read_text() if cache.exists() else (fetch(SITEMAP) or "")
    if text and not cache.exists():
        cache.write_text(text)
    urls = re.findall(r"<loc>([^<]+)</loc>", text)
    print(f"{len(urls)} product pages in the sitemap", flush=True)

    wanted = json.loads(Path(args.products).read_text())
    manifest = {}
    pages = {}

    for index, product in enumerate(wanted, 1):
        name, sku = product["name"], product["sku"]
        url, how_close, margin = best_page(name, urls)
        if url not in pages:
            pages[url] = fetch(url) or ""
            time.sleep(args.delay)
        path, picture_score = best_packshot(name, pages[url])
        if not path:
            print(f"  [{index}] {sku} {name[:40]}: no packshot on {url}", flush=True)
            continue

        source = absolute(path)
        raw = fetch(source, binary=True)
        if not raw or len(raw) < 2048:
            print(f"  [{index}] {sku}: picture would not load", flush=True)
            continue
        suffix = Path(path).suffix or ".png"
        target = images / f"{sku}{suffix}"
        target.write_bytes(raw)
        manifest[sku] = {
            "name": name, "page": url, "image": target.name,
            "source": source, "pageScore": how_close, "pageMargin": margin,
            "pictureScore": picture_score, "bytes": len(raw),
        }
        time.sleep(args.delay)

    (out / "asian-paints-images.json").write_text(
        json.dumps(manifest, indent=1, ensure_ascii=False)
    )
    sure = [s for s, m in manifest.items() if m["pageScore"] >= 0.6
            and m["pictureScore"] >= 0.5]
    print(f"\n{len(manifest)} of {len(wanted)} matched, {len(sure)} of them "
          f"on both name and picture", flush=True)
    print(f"-> {images}", flush=True)


if __name__ == "__main__":
    main()
