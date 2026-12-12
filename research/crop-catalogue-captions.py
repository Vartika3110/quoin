"""Cut the catalogue's caption off a product picture.

Hindware's price list is laid out as a picture with its name, code, QR
square and price printed underneath, and the workbook's crops carry all
of it. Three in four of them have a line of the catalogue's own text
baked into the image — including, on some, a price that is not Quoin's.
Putting that on a product page is the surest way to have a customer
screenshot a competitor's number.

The product and its caption are separated by white. So: find the runs
of rows that carry ink, keep the tallest one, drop what follows. That
keeps a tall tap whose spout reaches the bottom of the frame, and drops
a caption that sits under a band of paper.

    .venv/bin/python research/crop-catalogue-captions.py DIR --write
    ... --min-height 320      # refuse a crop that leaves too little
    ... --before-after strip.png

A picture whose crop would be too small is left exactly as it was and
named in the report: a captioned photograph is bad, and a photograph
cropped to nothing is worse.
"""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw


def ink_rows(image, floor=238):
    """For each row of the picture, how much of it is not paper."""
    grey = image.convert("L")
    width, height = grey.size
    step = max(1, width // 200)
    pixels = grey.load()
    counts = []
    for y in range(height):
        dark = sum(1 for x in range(0, width, step) if pixels[x, y] < floor)
        counts.append(dark)
    return counts, len(range(0, width, step))


def product_band(image, share=0.015, gap=6):
    """The tallest run of inked rows: the product, not its caption."""
    counts, width = ink_rows(image)
    threshold = max(1, int(width * share))

    runs, start, blank = [], None, 0
    for y, count in enumerate(counts):
        if count > threshold:
            if start is None:
                start = y
            blank = 0
        elif start is not None:
            blank += 1
            # A few blank rows inside a product — the gap between a
            # spout and a handle — must not split it in two.
            if blank > gap:
                runs.append((start, y - blank))
                start, blank = None, 0
    if start is not None:
        runs.append((start, len(counts)))
    if not runs:
        return None
    return max(runs, key=lambda r: r[1] - r[0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--min-height", type=int, default=300)
    parser.add_argument("--before-after")
    args = parser.parse_args()

    directory = Path(args.directory)
    files = sorted(p for p in directory.iterdir()
                   if p.suffix.lower() in {".png", ".jpg", ".jpeg"})

    cropped, kept, pairs = 0, [], []
    for path in files:
        image = Image.open(path).convert("RGB")
        band = product_band(image)
        if not band:
            kept.append((path.name, "no ink found"))
            continue
        top, bottom = band
        height = bottom - top
        if height < args.min_height:
            kept.append((path.name, f"crop would be {height}px tall"))
            continue
        if height >= image.height * 0.97:
            continue  # nothing to cut; the picture is all product
        pad = 6
        box = (0, max(0, top - pad), image.width, min(image.height, bottom + pad))
        out = image.crop(box)
        pairs.append((path, image.copy(), out))
        if args.write:
            out.save(path)
        cropped += 1

    print(f"{len(files)} picture(s): {cropped} "
          + ("cropped" if args.write else "would be cropped")
          + f", {len(files) - cropped} left alone")
    for name, why in kept[:10]:
        print(f"  kept whole: {name} — {why}")
    if len(kept) > 10:
        print(f"  … and {len(kept) - 10} more left whole")

    if args.before_after and pairs:
        shown = pairs[:5]
        cell = 300
        strip = Image.new("RGB", (cell * len(shown) * 2, cell + 36), "white")
        draw = ImageDraw.Draw(strip)
        draw.text((10, 8), "before · after, caption removed", fill="#111")
        for i, (_, before, after) in enumerate(shown):
            for j, picture in enumerate((before, after)):
                thumb = picture.copy()
                thumb.thumbnail((cell - 16, cell - 20))
                strip.paste(thumb, ((i * 2 + j) * cell + 8, 26))
        strip.save(args.before_after)
        print(f"  comparison -> {args.before_after}")


if __name__ == "__main__":
    main()
