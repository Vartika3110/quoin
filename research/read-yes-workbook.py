"""The YES rows of a supplier's workbook, ready for the catalogue.

`read-approved-sheet.py` reads the sheet *this repo* writes, where a
human highlights rows and types a price. A supplier's own workbook is
not that sheet: Hindware and Kohler sent price lists with a YES/NO
column in front, a photograph in each row, and the brand's MRP as the
only figure on the page.

So this reads that shape and hands the same `approved.json` to
`prisma/import-approved-sheet.ts`:

    .venv/bin/python research/read-yes-workbook.py \\
        "QUOIN - SELECTED (YES).xlsx" research/data/yes-import

**The price is the MRP, and that is a decision, not a default.** The
importer refuses to invent one, and neither does this: it copies the
brand's printed price into both `cataloguePricePaise` and `pricePaise`,
which is Quoin selling at list with no discount shown. Passing
`--discount 10` sells at 10% off, with the MRP struck through.

One code appears twice wherever a catalogue lists a product in two
sections. Rows that agree on price and description are the same
product read twice and collapse into one; rows that differ — Hindware
prints its basins in matte black, matte white and plain at two prices —
become variants of one product, which is what the page means.
"""

import argparse
import io
import json
import re
from collections import defaultdict
from pathlib import Path

from openpyxl import load_workbook

#: Sheets that hold no products.
NOT_A_SHEET = {"Read Me"}

#: Where a product is browsed. Everything these two sent is bathroom
#: except the kitchen ranges, and the storefront's own categories are
#: the only ones the importer will accept.
BATHWARE = "Bathware & Sanitary"
KITCHEN = "Kitchen sinks & faucets"
KITCHEN_WORDS = re.compile(r"\bkitchen\b", re.I)

#: Sanitaryware and fittings are an 18% slab.
GST_PCT = 18

#: Series cells that say the catalogue did not say.
NO_SERIES = re.compile(
    r"^not\s+(separately|clearly)\s+(specified|stated)"
    r"(\s+in\s+(the\s+)?catalogue)?\s*$",
    re.I,
)

#: A Hindware name carries its finish in brackets: "AMAZON (MATTE
#: BLACK)". That is the variant, not part of the product's name.
FINISH_IN_NAME = re.compile(r"\(([^)]+)\)\s*$")

#: A series that names what the thing is, rather than what it is called.
#: "Over The Counter Basins" tells a customer more than "Amazon" does.
TYPE_WORDS = re.compile(
    r"\b(basin|toilet|shower|drain|faucet|mixer|tap|thermostat|diverter|"
    r"accessor|urinal|seat|cistern|sink)", re.I
)


def rupees_to_paise(value):
    """'₹12,975 | ₹16,125' -> 1297500. The first figure, as decided.

    Where a row prints two prices the left-hand one is the catalogue's
    own first answer; the alternative is listed in the run's report so
    it can be corrected rather than lost.
    """
    if value is None:
        return None, False
    if isinstance(value, (int, float)):
        return int(round(float(value) * 100)), False
    text = str(value)
    both = "|" in text
    cleaned = re.sub(r"[^\d.]", "", text.split("|")[0])
    if not cleaned or cleaned == ".":
        return None, both
    try:
        return int(round(float(cleaned) * 100)), both
    except ValueError:
        return None, both


def tidy(text):
    """Trim, collapse spaces, drop the trademark furniture."""
    out = re.sub(r"[™®]", "", str(text or ""))
    return re.sub(r"\s+", " ", out).strip(" ,;-")


def title_case(text):
    """'ELEMENT PLUS 32MM' -> 'Element Plus 32MM'.

    A word with a digit in it is a size or a code and keeps its case;
    `str.title()` turns "32MM" into "32Mm" and "F160149RGD" into
    something no one can look up.
    """
    words = []
    for word in tidy(text).split():
        if any(c.isdigit() for c in word) or len(word) <= 2:
            words.append(word)
        elif word.isupper():
            words.append(word.capitalize())
        else:
            words.append(word)
    return " ".join(words)


def kohler_rows(ws):
    """Kohler: the type is in 'Product Name', the range in 'Series'."""
    for r in range(2, ws.max_row + 1):
        code = tidy(ws.cell(row=r, column=3).value)
        if not code:
            continue
        kind = tidy(ws.cell(row=r, column=4).value)
        series = tidy(ws.cell(row=r, column=5).value)
        if NO_SERIES.match(series):
            series = ""
        description = tidy(ws.cell(row=r, column=6).value)
        paise, two = rupees_to_paise(ws.cell(row=r, column=7).value)
        page = ws.cell(row=r, column=8).value
        name = " ".join(p for p in (series, description) if p) or kind
        yield {
            "row": r, "code": code, "name": name[:1].upper() + name[1:],
            "series": series, "variant": "", "kind": kind,
            "paise": paise, "twoPrices": two,
            "category": KITCHEN if KITCHEN_WORDS.search(kind) else BATHWARE,
            "page": page if isinstance(page, int) else None,
            "sheetRow": ws.cell(row=r, column=9).value,
        }


def hindware_rows(ws):
    """Hindware: a model name, its finish in brackets, and a range."""
    for r in range(2, ws.max_row + 1):
        code = tidy(ws.cell(row=r, column=3).value)
        if not code:
            continue
        raw = tidy(ws.cell(row=r, column=4).value)
        series = tidy(ws.cell(row=r, column=5).value)
        finish = ""
        found = FINISH_IN_NAME.search(raw)
        if found:
            finish = title_case(found.group(1))
            raw = raw[: found.start()].strip()
        model = tidy(ws.cell(row=r, column=6).value)
        paise, two = rupees_to_paise(ws.cell(row=r, column=7).value)
        name = title_case(raw)
        if series and TYPE_WORDS.search(series):
            name = f"{name} {title_case(series)}"
        if model:
            name = f"{name}, {title_case(model)}"
        yield {
            "row": r, "code": code, "name": name,
            "series": title_case(series), "variant": finish, "kind": series,
            "paise": paise, "twoPrices": two,
            "category": KITCHEN if KITCHEN_WORDS.search(series) else BATHWARE,
            "page": None,
            "sheetRow": ws.cell(row=r, column=8).value,
        }


READERS = {"Kohler": kohler_rows, "Hindware": hindware_rows}


def copy_better(code, source, out_dir):
    """A brand's own photograph, copied in under the product's code."""
    out_dir.mkdir(parents=True, exist_ok=True)
    name = re.sub(r"[^A-Za-z0-9._-]", "-", f"{code}.png")
    (out_dir / name).write_bytes(source.read_bytes())
    return name


def save_images(ws, out_dir, prefix):
    """Each row's photograph, written once, keyed by its row number."""
    out_dir.mkdir(parents=True, exist_ok=True)
    by_row = {}
    for image in ws._images:
        anchor = image.anchor
        row = anchor._from.row + 1
        raw = image.ref.getvalue() if hasattr(image.ref, "getvalue") else None
        if raw is None:
            continue
        name = f"{prefix}-{row}.png"
        (out_dir / name).write_bytes(raw)
        by_row[row] = name
    return by_row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook")
    parser.add_argument("out", help="where images/ and approved.json go")
    parser.add_argument(
        "--discount", type=float, default=0.0,
        help="percent off MRP for the sell price; 0 sells at list",
    )
    parser.add_argument(
        "--only", action="append", default=[],
        help="read only these sheets, by name; default is all of them",
    )
    parser.add_argument(
        "--images-from", action="append", default=[],
        help="a directory of <CODE>.png files to use in place of the "
             "workbook's own crops, which are a fifth of the size a "
             "product card draws at. Repeat for more than one brand.",
    )
    args = parser.parse_args()

    out = Path(args.out)
    images_dir = out / "images"
    book = load_workbook(args.workbook)

    # A picture fetched from the brand beats the workbook's crop of it.
    better = {}
    for directory in args.images_from:
        for picture in Path(directory).glob("*.png"):
            better[picture.stem.upper()] = picture

    approved, declined, notes = [], [], []

    for sheet in book.worksheets:
        if sheet.title in NOT_A_SHEET or sheet.title not in READERS:
            continue
        if args.only and sheet.title not in args.only:
            continue
        brand = sheet.title
        pictures = save_images(sheet, images_dir, brand.lower())
        rows = list(READERS[brand](sheet))

        by_code = defaultdict(list)
        for row in rows:
            by_code[row["code"]].append(row)

        for code, group in by_code.items():
            # The same product printed in two sections of one catalogue.
            # Same price and same words is one product, read twice.
            seen, distinct = set(), []
            for row in group:
                fingerprint = (row["paise"], row["name"].lower(), row["variant"].lower())
                if fingerprint in seen:
                    continue
                seen.add(fingerprint)
                distinct.append(row)

            # Longest name first: where two sections describe one thing,
            # keep the fuller description and the real series.
            distinct.sort(key=lambda r: -len(r["name"]))
            if len(distinct) > 1:
                shortest = min(distinct, key=lambda r: len(r["name"]))
                for row in distinct:
                    if not row["variant"]:
                        row["variant"] = "Standard"
                    row["name"] = shortest["name"]

            for row in distinct:
                if row["paise"] is None or row["paise"] <= 0:
                    declined.append({
                        "sheet": brand, "row": row["row"], "code": code,
                        "reason": "no readable price",
                    })
                    continue
                if row["twoPrices"]:
                    notes.append(
                        f"{brand} row {row['row']} ({code}): two prices "
                        f"printed; took the first"
                    )
                price = row["paise"]
                if args.discount:
                    price = int(round(price * (100 - args.discount) / 100))
                picture = pictures.get(row["row"], "")
                replacement = better.get(code.upper())
                if replacement is not None:
                    picture = copy_better(code, replacement, images_dir)
                approved.append({
                    "brand": brand,
                    "name": row["name"],
                    "code": code,
                    "series": row["series"],
                    "variant": row["variant"],
                    "category": row["category"],
                    "unit": "per piece",
                    "gstRatePct": GST_PCT,
                    "cataloguePricePaise": row["paise"],
                    "pricePaise": price,
                    "image": picture,
                    "page": row["page"],
                    "sheetRow": row["sheetRow"] or row["row"],
                })

    out.mkdir(parents=True, exist_ok=True)
    payload = {
        "workbook": str(Path(args.workbook).resolve()),
        "imagesDir": str(images_dir.resolve()),
        "approved": approved,
        "declined": declined,
    }
    (out / "approved.json").write_text(
        json.dumps(payload, indent=1, ensure_ascii=False)
    )

    by_brand = defaultdict(int)
    products = defaultdict(set)
    for row in approved:
        by_brand[row["brand"]] += 1
        products[row["brand"]].add(row["code"])
    print(f"{len(approved)} row(s) approved")
    for brand, count in sorted(by_brand.items()):
        withpic = sum(1 for r in approved if r["brand"] == brand and r["image"])
        print(f"  {brand}: {count} rows, {len(products[brand])} products, "
              f"{withpic} with a photograph")
    if declined:
        print(f"\n{len(declined)} row(s) not importable:")
        for item in declined[:10]:
            print(f"  {item['sheet']} row {item['row']}: {item['reason']}")
    if notes:
        print(f"\n{len(notes)} note(s):")
        for note in notes:
            print(f"  {note}")
    print(f"\n-> {out / 'approved.json'}")


if __name__ == "__main__":
    main()
