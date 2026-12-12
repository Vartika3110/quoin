"""The listings to build, written as the migration's instructions.

One row of choices per listing, never a grid: a pipe that varies by
size and by length becomes a 10ft listing and a 1ft listing, because a
10ft length and a 1ft offcut are different things to buy and a customer
choosing from two rows at once can choose a pair that does not exist.
"""
import json
import re
from collections import defaultdict

SRC = "/private/tmp/claude-501/-Users-gg-Desktop-Quion/fb2fa438-e204-489c-b764-0e80288141e4/scratchpad/live.json"

# --- reading a product's name ---------------------------------------------
#
# Inlined rather than imported. This file used to load the reader from a
# scratch directory, which worked on the machine that wrote it and
# nowhere else — a committed script that cannot run on a fresh checkout
# is not a script, it is a note.

#: Each attribute is (label, pattern), longest reading first: "30 Kg
#: Bag" is a pack and not a capacity, "1200mm" a sweep and not a length.
ATTRIBUTES = [
    ("Crank", r"\b(\d+)\s*crank\b"),
    ("Modules", r"\b(\d+)\s*module[s]?\b"),
    ("Pack", r"\bpack\s*of\s*(\d+)\b|\b(\d+)\s*nos?\s*/\s*pack\b"),
    ("Pack", r"\b(\d+(?:\.\d+)?)\s*(kg|g|l|ltr|litre|liter|ml)\b\s*(?:bag|bucket|pack|tin)?"),
    ("Wattage", r"\b(\d+(?:\.\d+)?)\s*w(?:att)?\b"),
    ("Current", r"\b(\d+)\s*a\b(?!\w)"),
    ("Length", r"\b(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\b"),
    ("Length", r"\b(\d+(?:\.\d+)?)\s*(?:m|meter|metre|meters|metres)\b(?!m)"),
    ("Size", r"\b(\d+(?:\.\d+)?|\d+/\d+)\s*[x*×]\s*(\d+(?:\.\d+)?|\d+/\d+)\s*inch\b"),
    ("Size", r"\b(\d+(?:\.\d+)?|\d+/\d+)\s*inch\b"),
    ("Size", r"\b(\d+(?:\.\d+)?)\s*mm\b"),
    ("Capacity", r"\b(\d+(?:\.\d+)?)\s*kgs?\b"),
]

#: Colours and finishes as these catalogues spell them. A word counts
#: only where the rest of the name matches too, so "White Wood Primer"
#: does not become a finish of something else.
FINISHES = [
    "antique", "anthracite", "black chrome", "black matt", "black",
    "brushed nickel", "chrome gloss", "chrome", "ivory", "brown", "beige",
    "grey", "gray", "white", "silver", "zinc", "gold", "rose gold",
    "stainless steel", "matt", "glossy", "gloss", "satin", "teracota",
    "terracotta", "sn", "cb", "ss",
]
FINISH_RE = re.compile(r"\b(" + "|".join(sorted(FINISHES, key=len, reverse=True)) + r")\b")
NOISE = re.compile(r"[(),.;:'\"®™]+")


def read_attributes(name):
    """Attributes pulled out of a name, and the name with them removed."""
    text = " " + (name or "").lower() + " "
    found = {}
    for label, pattern in ATTRIBUTES:
        for match in re.finditer(pattern, text, re.I):
            found.setdefault(label, []).append(match.group(0).strip())
            text = text[:match.start()] + " " * (match.end() - match.start()) + text[match.end():]
    for match in FINISH_RE.finditer(text):
        found.setdefault("Finish", []).append(match.group(1))
    text = FINISH_RE.sub(" ", text)
    return {k: ", ".join(dict.fromkeys(v)) for k, v in found.items()}, text


def base_of(name, brand, text):
    """What is left of a name once the attributes and the brand are out."""
    text = NOISE.sub(" ", text)
    if brand:
        text = re.sub(rf"\b{re.escape(brand.lower())}\b", " ", text)
    text = re.sub(r"\b(set|full set|pack|packet|bag|bucket|piece|pcs?|nos?)\b", " ", text)
    text = re.sub(r"[-/]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


ATTR_ORDER = ["Size", "Length", "Pack", "Capacity", "Wattage", "Current",
              "Modules", "Crank", "Finish"]
OUT = "/Users/gg/Desktop/Quion/research/data/variant-groups-2026-12-06.json"


def measure(value):
    text = (value or "").strip().lower()
    m = re.match(r"(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)", text)
    if m:
        a, b = float(m.group(1)), float(m.group(2))
        return (0, a / b if b else a, text)
    m = re.match(r"(\d+(?:\.\d+)?)", text)
    if m:
        n = float(m.group(1))
        if text.endswith("ml") or re.search(r"\bml\b", text):
            n /= 1000
        return (0, n, text)
    return (1, 0.0, text)


def tidy_label(text):
    """'3/4 inch' stays; 'antique' becomes 'Antique'; '20 inch' stays."""
    def one(part):
        if any(c.isdigit() for c in part):
            return part
        # CB and SN are Dorset's finish codes, not words to capitalise.
        return part.upper() if len(part) <= 2 else part.title()

    return " · ".join(one(part) for part in text.split(" · "))


def listing(brand, category, base, children, varying):
    children = sorted(children,
                      key=lambda c: measure(c["attributes"].get(varying[0], "")))

    def label_of(child):
        parts = [child["attributes"].get(a, "") for a in varying]
        return tidy_label(" · ".join(p for p in parts if p)) or child["name"]

    # The listing keeps one product's page, photograph and URL. A
    # photograph outweighs a short name: the page that already has one
    # is the page worth keeping.
    parent = min(children, key=lambda c: (not c["hasImage"], len(c["name"])))
    name = parent["name"]
    for attribute in varying:
        for part in parent["attributes"].get(attribute, "").split(", "):
            if part:
                name = re.sub(re.escape(part), " ", name, flags=re.I)
    name = re.sub(r"\s*,\s*", ", ", name)
    name = re.sub(r",\s*,", ",", " ".join(name.split())).strip(" ,-")
    return {
        "brand": brand, "category": category, "varying": varying,
        "parentSku": parent["sku"], "parentSlug": parent["slug"],
        "parentNameWas": parent["name"], "parentName": name or base.title(),
        "children": [{"sku": c["sku"], "name": c["name"], "label": label_of(c),
                      "isParent": c["sku"] == parent["sku"], "price": c["price"]}
                     for c in children],
    }


def main():
    products = json.load(open(SRC))
    rows = []
    for p in products:
        attributes, remainder = read_attributes(p["name"])
        variant = p["variants"][0] if p["variants"] else {}
        rows.append({
            "sku": p["sku"], "name": p["name"], "brand": p["brand"] or "(none)",
            "category": p["category"] or "(none)", "slug": p["slug"],
            "hasImage": p["hasImage"], "price": (variant.get("price") or 0) / 100,
            "attributes": attributes,
            "base": base_of(p["name"], p["brand"], remainder),
        })

    groups = defaultdict(list)
    for row in rows:
        groups[(row["brand"], row["category"], row["base"])].append(row)

    plan = []
    for (brand, category, base), members in groups.items():
        seen = {}
        for m in members:
            seen.setdefault(tuple(sorted(m["attributes"].items())), m)
        children = list(seen.values())
        if len(children) < 2:
            continue
        varying = [a for a in ATTR_ORDER
                   if len({c["attributes"].get(a, "") for c in children}) > 1]
        if not varying:
            continue

        if len(varying) > 1:
            rest = varying[1:]
            buckets = defaultdict(list)
            for child in children:
                buckets[tuple(child["attributes"].get(a, "") for a in rest)].append(child)
            for bucket in buckets.values():
                if len(bucket) > 1:
                    plan.append(listing(brand, category, base, bucket, varying[:1]))
        else:
            plan.append(listing(brand, category, base, children, varying))

    plan.sort(key=lambda g: (-len(g["children"]), g["parentName"]))
    json.dump(plan, open(OUT, "w"), indent=1, ensure_ascii=False)
    print(f"{OUT}: {len(plan)} listings, "
          f"{sum(len(g['children']) for g in plan)} products, "
          f"{sum(len(g['children']) - 1 for g in plan)} pages retired")
    for g in plan:
        print(f"  {g['parentName'][:38]:<38} [{g['brand']:<12}] "
              f"{len(g['children'])}: "
              + " / ".join(c["label"] for c in g["children"])[:62])


if __name__ == "__main__":
    main()
