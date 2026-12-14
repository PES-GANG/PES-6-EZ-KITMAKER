"""Full auto mode for PES 6: build a complete kit for a club from its crest colours.

No GUI code here (see autoui.py). The kit texture comes from ``design.render`` (2048x2048 UV)
and is converted to PES 6 ``all.png`` (1024x1024 32-bit RGBA) via ``pes6.kitconv.convert_rgba``.
Names and numbers are generated as PES 6 4-bit indexed PNGs via ``pes6.kit_builder``.
"""

from __future__ import annotations

import random

from PIL import Image

from . import design
from .design import KitDesign, hex_rgb, rgb_hex

SLOTS = ("pa", "pb", "pc", "pd", "ga", "gb")
INSTALL_ALL_SLOTS = ("pa", "pb", "pc", "ga")


def _dist(a, b) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5


def crest_colours(crest: Image.Image | None) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    """(main, second) colours of a crest. The second is the most different of the other colours."""
    if crest is None:
        return (200, 30, 35), (255, 255, 255)
    rgba = crest.convert("RGBA").resize((64, 64))
    px = (
        [p[:3] for p in rgba.get_flattened_data() if p[3] > 128]
        if hasattr(rgba, "get_flattened_data")
        else [p[:3] for p in rgba.getdata() if p[3] > 128]
    )
    if not px:
        return (200, 30, 35), (255, 255, 255)
    img = Image.new("RGB", (len(px), 1))
    img.putdata(px)
    q = img.quantize(colors=5, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette() or []
    counts = sorted(q.getcolors() or [], reverse=True)
    cols = [tuple(pal[i * 3 : i * 3 + 3]) for _, i in counts]

    def vivid(c):
        return max(c) - min(c)

    main = next((c for c in cols if vivid(c) > 40), cols[0])
    rest = [c for c in cols if c != main and _dist(c, main) > 90]
    second = rest[0] if rest else ((255, 255, 255) if sum(main) < 380 else (20, 20, 20))
    return main, second  # type: ignore[return-value]


def _darker(c, f=0.45):
    return tuple(int(v * f) for v in c)


def auto_design(slot: str, main, second, pattern: str = "plain") -> KitDesign:
    """A complete design for a PES 6 slot: pa home, pb swapped, pc/pd dark/alt, ga/gb goalkeepers."""
    d = KitDesign()
    slot = slot.lower()
    if slot == "pb":
        main, second = second, main
    elif slot in ("pc", "pd"):
        main, second = _darker(main, 0.35), main
    elif slot in ("ga", "gb"):
        main, second = ((43, 140, 70), (255, 255, 255)) if slot == "ga" else ((240, 200, 30), (30, 30, 30))
        pattern = "plain"
    d.primary, d.secondary = rgb_hex(main), rgb_hex(second)
    d.pattern = pattern
    d.sleeves_follow = True
    d.cuffs = d.collar = d.secondary
    d.shorts = d.secondary if slot in ("pa", "pc") else d.primary
    d.shorts_trim = d.primary if slot in ("pa", "pc") else d.secondary
    d.socks = d.primary
    return d


def shuffle_pattern(rng: random.Random | None = None) -> str:
    return (rng or random).choice([k for k in design.PATTERN_KEYS if k not in ("plain", "gradient")])


def contrasting_hex(bg_hex: str) -> str:
    """Return #FFFFFF or #141414 depending on perceived luminance of bg_hex."""
    r, g, b = hex_rgb(bg_hex)
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    return "#141414" if lum > 155 else "#FFFFFF"
