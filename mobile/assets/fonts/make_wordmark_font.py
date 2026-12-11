"""Builds GZWordmark-Medium.ttf, the GALLERYZONE wordmark face (client, 11 Dec 2026).

It is Cinzel Medium (SIL OFL 1.1, see OFL-Cinzel.txt) with one change: the A
and the small-cap a have no crossbar, like the brand banner. Each is the
font's own V (or v) turned half a turn, so the strokes keep Cinzel's thick
and thin and the serifs land on the feet. Renamed, as the OFL asks of a
modified font.

    python make_wordmark_font.py path/to/Cinzel-Medium.ttf

Writes the font here and into frontend-web/app/fonts/.
"""

import shutil
import sys
from pathlib import Path

from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

FAMILY = "GZ Wordmark"
HERE = Path(__file__).resolve().parent
WEB = HERE.parents[2] / "frontend-web" / "app" / "fonts"


def lambda_from(font, target, source):
    """`target` becomes `source` turned 180 degrees, centred where `target` was."""
    glyf, gs = font["glyf"], font.getGlyphSet()
    t, s = glyf[target], glyf[source]
    top = s.yMax  # the source's flat top serifs become the feet, on the baseline
    # x mirrors about the two glyphs' shared centre; y flips so the source's
    # baseline lands on the top line and its point drops to the baseline.
    cx = (t.xMin + t.xMax + s.xMin + s.xMax) / 2
    pen = TTGlyphPen(gs)
    gs[source].draw(TransformPen(pen, (-1, 0, 0, -1, cx, top)))
    glyf[target] = pen.glyph()
    glyf[target].recalcBounds(glyf)
    adv, _ = font["hmtx"][target]
    font["hmtx"][target] = (adv, glyf[target].xMin)


def build(src):
    font = TTFont(src)
    lambda_from(font, "A", "V")
    lambda_from(font, "a", "v")
    name = font["name"]
    for nid, value in {1: FAMILY, 4: f"{FAMILY} Medium", 6: "GZWordmark-Medium",
                       16: FAMILY, 17: "Medium", 3: "2.000;GZ;GZWordmark-Medium"}.items():
        name.setName(value, nid, 3, 1, 0x409)
    # Drop the STAT and the variable-font names it points at; one static face.
    del font["STAT"]
    name.names = [r for r in name.names if r.nameID < 256]
    out = HERE / "GZWordmark-Medium.ttf"
    font.save(out)
    WEB.mkdir(parents=True, exist_ok=True)
    shutil.copy(out, WEB / out.name)
    return out


def check(path):
    f = TTFont(path)
    g = f["glyf"]
    for n in ("A", "a"):
        # A crossbar is the second contour (the counter); a lambda has none.
        assert g[n].numberOfContours == g["V" if n == "A" else "v"].numberOfContours, n
        assert g[n].yMin == 0 < g[n].yMax, n
    assert f["name"].getDebugName(1) == FAMILY


if __name__ == "__main__":
    out = build(sys.argv[1])
    check(out)
    print("wrote", out)
