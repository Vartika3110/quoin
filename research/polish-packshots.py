"""Make a small packshot sit properly on a product page.

Asian Paints publishes its packshots at 221x264 with a transparent
background. Two things follow, and both of them look like bad
photography when they are not.

The transparency means the tin is drawn straight onto whatever is
behind it, so on a dark page it floats in the dark while the rest of
the catalogue sits on white. And 221 pixels stretched across a 1100px
gallery is soft, because there is no detail there to stretch.

So: composite onto white, enlarge about twice with a light sharpen —
as far as an image of this size goes before it turns to mush — and
centre it on an 800x800 square, which is the size the rest of this
catalogue's photography uses. The tin is then drawn near its real
resolution with white around it, the way a packshot is printed, rather
than blown up to fill a frame it cannot fill.

    .venv/bin/python research/polish-packshots.py \\
        public/catalogue/asian-paints --write

Without `--write` it reports what it would do. `--before-after` writes
a comparison strip so the change can be looked at rather than trusted.
"""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

CANVAS = 800
#: How much of the square the tin may fill. Below this it looks lost;
#: above it, the page has nothing to breathe with.
MARGIN = 0.78
#: Past about twice, the sharpening is inventing edges rather than
#: recovering them.
SCALE = 2.0


def polish(path, canvas=CANVAS, scale=SCALE, margin=MARGIN):
    """One packshot, on white, at a size it can hold."""
    source = Image.open(path)
    rgba = source.convert("RGBA")

    # The published asset is transparent, so the tin has to be given a
    # background here; left alone it takes the page's, and a dark page
    # turns a white tin into a cut-out floating in the dark.
    white = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    flat = Image.alpha_composite(white, rgba).convert("RGB")

    # Crop to the tin before enlarging: the published asset carries
    # transparent margins, and enlarging those wastes the budget.
    box = rgba.getchannel("A").getbbox()
    if box:
        flat = flat.crop(box)

    big = flat.resize(
        (int(flat.width * scale), int(flat.height * scale)), Image.LANCZOS
    )
    big = big.filter(ImageFilter.UnsharpMask(radius=1.3, percent=85, threshold=3))

    fit = canvas * margin
    factor = min(fit / big.width, fit / big.height, 1.0)
    big = big.resize(
        (max(1, int(big.width * factor)), max(1, int(big.height * factor))),
        Image.LANCZOS,
    )

    out = Image.new("RGB", (canvas, canvas), "white")
    out.paste(big, ((canvas - big.width) // 2, (canvas - big.height) // 2))
    return out, source.size, big.size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--before-after", help="where to write a comparison strip")
    args = parser.parse_args()

    directory = Path(args.directory)
    files = sorted(p for p in directory.glob("*.png"))
    if not files:
        print(f"no .png in {directory}")
        return

    pairs = []
    for path in files:
        polished, was, tin = polish(path)
        pairs.append((path, polished, was, tin))
        if args.write:
            polished.save(path, "PNG", optimize=True)
    print(f"{len(pairs)} packshot(s) "
          + ("rewritten" if args.write else "read — nothing written"))
    print(f"  {pairs[0][2][0]}x{pairs[0][2][1]} -> {CANVAS}x{CANVAS} "
          f"with the tin at {pairs[0][3][0]}x{pairs[0][3][1]}")

    if args.before_after:
        wide = 360
        shown = pairs[:4]
        strip = Image.new("RGB", (wide * 2 * len(shown), wide + 34), "white")
        draw = ImageDraw.Draw(strip)
        draw.text((10, 8), "before (as published, on the page's own background) "
                           "· after (on white, at 800px)", fill="#111")
        for i, (path, polished, _, _) in enumerate(shown):
            before = Image.open(path if args.write else path)
            if args.write:
                before = Image.open(path)  # already polished; show the pair anyway
            dark = Image.new("RGB", (wide, wide), "#111111")
            thumb = Image.open(path).convert("RGBA")
            thumb.thumbnail((wide - 40, wide - 40))
            dark.paste(thumb, ((wide - thumb.width) // 2,
                               (wide - thumb.height) // 2), thumb)
            strip.paste(dark, (i * wide * 2, 26))
            after = polished.copy()
            after.thumbnail((wide, wide))
            strip.paste(after, (i * wide * 2 + wide, 26))
        strip.save(args.before_after)
        print(f"  comparison -> {args.before_after}")


if __name__ == "__main__":
    main()
