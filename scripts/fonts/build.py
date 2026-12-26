"""Cuts the web and print fonts out of the Google Fonts originals (all SIL OFL 1.1).

usage: python3 build.py <folder with the original .ttf files> <output folder>

The originals come from https://github.com/google/fonts:
  ofl/archivo/Archivo[wdth,wght].ttf, ofl/yesteryear/Yesteryear-Regular.ttf, ofl/sansita/Sansita-Black.ttf
Needs fontTools and brotli. Run once; the results are committed under public/fonts.
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset

SRC, OUT = sys.argv[1], sys.argv[2]
# Every Latin letter up to U+017F, the Romanian comma letters and capital sharp s, then dashes, quotes,
# arrows and the currency signs. What an original does not have is left out, app/print/fonts.ts copes.
CODES = [
    *range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x218, 0x21C), 0x1E9E,
    0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x2032, 0x2190, 0x2192, 0x2212,
    0x20A9, 0x20AA, 0x20AB, 0x20AC, 0x20B4, 0x20B9, 0x20BA,
]


def rename(font, name):
    """The licence reserves some names for the untouched original. What is cut here goes by another one."""
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16, 18):
            record.string = name.replace(" ", "") if record.nameID == 6 else name


def cut(font, path, flavor=None):
    missing = "".join(chr(c) for c in CODES if c not in font.getBestCmap())
    o = subset.Options()
    o.layout_features = ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "tnum", "lnum"]
    o.flavor = flavor
    o.name_IDs = [0, 1, 2, 4, 6, 13, 14]  # 0 is the copyright line, which the licence wants to stay
    s = subset.Subsetter(o)
    s.populate(unicodes=CODES)
    s.subset(font)
    font.flavor = flavor
    font.save(path)
    print(path, "has everything" if not missing else "lacks " + missing)


archivo = SRC + "/Archivo[wdth,wght].ttf"
v = TTFont(archivo)
v = instancer.instantiateVariableFont(v, {"wght": (400, 900), "wdth": (62, 125)})
cut(v, OUT + "/archivo.woff2", "woff2")

for name, axes in {
    "box": {"wght": 900, "wdth": 125},
    "cut": {"wght": 800, "wdth": 62},
    "text": {"wght": 600, "wdth": 100},
    "text-bold": {"wght": 800, "wdth": 100},
}.items():
    f = instancer.instantiateVariableFont(TTFont(archivo), axes)
    cut(f, f"{OUT}/{name}.ttf")

for name, file in {"brush": "Yesteryear-Regular.ttf", "round": "Sansita-Black.ttf"}.items():
    for ending, flavor in {"ttf": None, "woff2": "woff2"}.items():
        font = TTFont(f"{SRC}/{file}")
        if name == "brush":
            rename(font, "Peelstick Brush")
        cut(font, f"{OUT}/{name}.{ending}", flavor)
