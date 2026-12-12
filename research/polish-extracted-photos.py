"""Clean up the photographs an extraction pulls out of a catalogue PDF.

A print catalogue embeds its pictures at the size it prints them, so
what comes out is small — Astral's CPVC Pro fittings are about 200x150
— on a grey studio backdrop, with the page's own paper tone in it.
Nothing can recover detail that is not in the file, and an image model
asked to "enhance" a fitting would invent threads that are not there.
What can be done is everything around the detail:

- trim the backdrop to the product, so the enlargement is spent on the
  fitting rather than on grey;
- lift the near-white backdrop to white, keeping the shadow, so the
  picture sits on a page the way the rest of the catalogue does;
- enlarge once, with a light unsharp, as far as the pixels bear;
- centre it on a square, which is the shape every product tile wants.

    .venv/bin/python research/polish-extracted-photos.py IN OUT
    ... --canvas 1000 --scale 3 --before-after strip.png

It writes new files and never touches the originals: the extraction is
evidence of what the catalogue said, and a cleaned picture is not.
"""

import argparse
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


def lift_white(image, headroom=0.985):
    """Pull the backdrop up to white with one curve, not a mask.

    The obvious way — paint every near-white pixel white — eats the
    product: a cream CPVC fitting is lighter than the grey backdrop
    behind it, so a brightness mask punches holes through the middle of
    it. A curve cannot do that. The backdrop's own tone is read from the
    corners and the whole image is scaled so that tone lands at white,
    which lifts the paper and leaves every relationship inside the
    picture where it was.
    """
    width, height = image.size
    patch = max(2, min(width, height) // 20)
    corners = [
        image.crop((0, 0, patch, patch)),
        image.crop((width - patch, 0, width, patch)),
        image.crop((0, height - patch, patch, height)),
        image.crop((width - patch, height - patch, width, height)),
    ]
    greys = sorted(
        sum(c.convert("L").getdata()) / (patch * patch) for c in corners
    )
    backdrop = greys[len(greys) // 2]
    if backdrop <= 0 or backdrop >= 250:
        return image

    gain = (255 * headroom) / backdrop
    table = [min(255, int(round(i * gain))) for i in range(256)]
    return image.point(table * 3)


def backdrop_colour(image, patch=None):
    """The paper behind the product, read from the four corners."""
    width, height = image.size
    patch = patch or max(2, min(width, height) // 20)
    corners = [
        image.crop((0, 0, patch, patch)),
        image.crop((width - patch, 0, width, patch)),
        image.crop((0, height - patch, patch, height)),
        image.crop((width - patch, height - patch, width, height)),
    ]
    channels = []
    for band in range(3):
        values = sorted(
            sum(c.getdata(band)) / (patch * patch) for c in corners
        )
        channels.append(values[len(values) // 2])
    return tuple(channels)


def content_box(image, tolerance=10, pad=8):
    """The product's own rectangle, read against the backdrop's colour.

    By colour distance, not brightness. A grey valve on a grey backdrop
    has almost no brightness difference, and a cream fitting is lighter
    than the paper — either way, what marks the product is that it is
    not the same colour as what is behind it.
    """
    base = backdrop_colour(image)
    width, height = image.size
    pixels = image.load()
    left, top, right, bottom = width, height, 0, 0
    step = 1 if width * height <= 120_000 else 2
    for y in range(0, height, step):
        for x in range(0, width, step):
            r, g, b = pixels[x, y][:3]
            if (abs(r - base[0]) + abs(g - base[1]) + abs(b - base[2])) <= tolerance * 3:
                continue
            if x < left: left = x
            if x > right: right = x
            if y < top: top = y
            if y > bottom: bottom = y
    if right <= left or bottom <= top:
        return None
    covers = ((right - left) * (bottom - top)) / float(width * height)
    if covers > 0.97:
        return None
    return (
        max(0, left - pad), max(0, top - pad),
        min(width, right + pad), min(height, bottom + pad),
    )


def polish(path, canvas=1000, scale=3.0, margin=0.84):
    source = Image.open(path).convert("RGB")
    flat = lift_white(source)

    box = content_box(flat)
    if box:
        flat = flat.crop(box)

    big = flat.resize(
        (max(1, int(flat.width * scale)), max(1, int(flat.height * scale))),
        Image.LANCZOS,
    )
    big = big.filter(ImageFilter.UnsharpMask(radius=1.6, percent=95, threshold=3))

    fit = canvas * margin
    factor = min(fit / big.width, fit / big.height, 1.0)
    big = big.resize(
        (max(1, int(big.width * factor)), max(1, int(big.height * factor))),
        Image.LANCZOS,
    )

    out = Image.new("RGB", (canvas, canvas), "white")
    out.paste(big, ((canvas - big.width) // 2, (canvas - big.height) // 2))
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("out")
    parser.add_argument("--canvas", type=int, default=1000)
    parser.add_argument("--scale", type=float, default=3.0)
    parser.add_argument("--before-after")
    args = parser.parse_args()

    source = Path(args.source)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    files = sorted(p for p in source.iterdir()
                   if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    done = []
    for path in files:
        try:
            polished = polish(path, args.canvas, args.scale)
        except Exception as error:
            print(f"  {path.name}: {type(error).__name__}")
            continue
        target = out / f"{path.stem}.png"
        polished.save(target, "PNG", optimize=True)
        done.append((path, target))

    print(f"{len(done)} of {len(files)} cleaned -> {out}")
    if done:
        was = Image.open(done[0][0])
        print(f"  {was.width}x{was.height} -> {args.canvas}x{args.canvas}")

    if args.before_after and done:
        shown = done[:6]
        cell = 260
        strip = Image.new("RGB", (cell * len(shown), cell * 2 + 44), "white")
        draw = ImageDraw.Draw(strip)
        draw.text((10, 8), "top: as the catalogue embeds it · "
                           "bottom: trimmed, whitened, enlarged", fill="#111")
        for i, (before, after) in enumerate(shown):
            old = Image.open(before).convert("RGB")
            old.thumbnail((cell - 16, cell - 30))
            top = Image.new("RGB", (cell - 8, cell - 20), "#f0f0f0")
            top.paste(old, ((top.width - old.width) // 2,
                            (top.height - old.height) // 2))
            strip.paste(top, (i * cell + 4, 24))
            new = Image.open(after).convert("RGB")
            new.thumbnail((cell - 16, cell - 30))
            strip.paste(new, (i * cell + 4 + (cell - 8 - new.width) // 2,
                              cell + 30))
        strip.save(args.before_after)
        print(f"  comparison -> {args.before_after}")


if __name__ == "__main__":
    main()
