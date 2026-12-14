"""Parametric kit designer: colours, patterns, crest, sponsor and logo -> 2048x2048 FL / PES 2021 kit texture.

UV regions come from FL-PES-2021-CONOCIMIENTO doc 04 (kits/kit21.REGIONS):

* front  x 635..1415, y 940..1855, neck at the top.
* back   x 666..1382, y 20..925, stored rotated 180 degrees (neck at the bottom).
* sleeve_right (wearer's right, viewer's left on the front) x 1400..2020, shoulder at x=1400.
* sleeve_left  x 28..648, shoulder at x=648.
* shorts_right x 1460..2010 waist at x=1460; shorts_left x 38..588 waist at x=588.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field

from PIL import Image, ImageDraw

from .kits.kit21 import REGIONS, H, W

RGB = tuple[int, int, int]

PATTERNS = (
    ("plain", "Plain"),
    ("stripes", "Vertical stripes"),
    ("pinstripes", "Pinstripes"),
    ("hoops", "Hoops"),
    ("halves", "Halves"),
    ("quarters", "Quarters"),
    ("sash", "Sash"),
    ("diagonal", "Diagonal stripes"),
    ("chevron", "Chevron"),
    ("chestband", "Chest band"),
    ("centerstripe", "Centre stripe"),
    ("checkers", "Checkers"),
    ("sides", "Side panels"),
    ("yoke", "Shoulder yoke"),
    ("gradient", "Gradient"),
)
PATTERN_KEYS = tuple(k for k, _ in PATTERNS)

# Virtual torso canvas: the front and back are drawn on the same canvas so stripes line up.
TORSO = (800, 920)


def hex_rgb(s: str) -> RGB:
    s = s.strip().lstrip("#")
    return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def rgb_hex(c) -> str:
    return "#%02x%02x%02x" % tuple(int(v) for v in c[:3])


@dataclass
class Placement:
    """Logo placed on the front torso: centre (x, y) and width, all in % of the torso canvas."""
    path: str = ""
    x: float = 50.0
    y: float = 20.0
    size: float = 15.0
    enabled: bool = True


@dataclass
class KitDesign:
    primary: str = "#c81e23"
    secondary: str = "#ffffff"
    pattern: str = "plain"
    count: int = 5          # stripes / hoops / checkers count
    width: int = 50         # % of each repeat filled with the secondary colour (thin = pinstripe look)
    sleeves: str = "#c81e23"
    sleeves_follow: bool = True  # sleeves use the primary colour unless unticked
    cuffs: str = "#ffffff"
    collar: str = "#ffffff"
    shorts: str = "#ffffff"
    shorts_trim: str = "#c81e23"
    socks: str = "#c81e23"
    crest: Placement = field(default_factory=lambda: Placement(x=68.0, y=19.0, size=15.0))
    use_game_crest: bool = True
    sponsor: Placement = field(default_factory=lambda: Placement(x=50.0, y=42.0, size=55.0))
    brand: Placement = field(default_factory=lambda: Placement(x=32.0, y=19.0, size=10.0))

    # --- persistence -------------------------------------------------------
    def to_json(self) -> str:
        return json.dumps(asdict(self), indent=2)

    @classmethod
    def from_json(cls, text: str) -> "KitDesign":
        raw = json.loads(text)
        d = cls()
        for k, v in raw.items():
            if k in ("crest", "sponsor", "brand") and isinstance(v, dict):
                setattr(d, k, Placement(**{kk: vv for kk, vv in v.items() if kk in Placement.__dataclass_fields__}))
            elif k in cls.__dataclass_fields__:
                setattr(d, k, v)
        if d.pattern not in PATTERN_KEYS:
            d.pattern = "plain"
        return d


# --- pattern layer --------------------------------------------------------------------------

def pattern_layer(pattern: str, size: tuple[int, int], primary: RGB, secondary: RGB, count: int = 5, width: int = 50) -> Image.Image:
    """Torso as seen from the front (neck at the top, wearer's right on the viewer's left)."""
    w, h = size
    img = Image.new("RGBA", size, (*primary, 255))
    d = ImageDraw.Draw(img)
    sec = (*secondary, 255)
    n = max(1, int(count))
    frac = min(95, max(5, int(width))) / 100.0

    if pattern == "stripes" or pattern == "pinstripes":
        if pattern == "pinstripes":
            n, frac = max(n, 8) * 2, min(frac, 0.12)
        step = w / n
        for i in range(n):
            x0 = i * step + step * (1 - frac) / 2
            d.rectangle((x0, 0, x0 + step * frac, h), fill=sec)
    elif pattern == "hoops":
        step = h / n
        for i in range(n):
            y0 = i * step + step * (1 - frac) / 2
            d.rectangle((0, y0, w, y0 + step * frac), fill=sec)
    elif pattern == "halves":
        d.rectangle((w // 2, 0, w, h), fill=sec)
    elif pattern == "quarters":
        d.rectangle((w // 2, 0, w, h // 2), fill=sec)
        d.rectangle((0, h // 2, w // 2, h), fill=sec)
    elif pattern == "sash":
        # From the wearer's left shoulder (viewer's right, top) to the right hip.
        band = w * 0.28 * frac * 2
        d.polygon([(w, -band / 2), (w, band / 2), (0, h + band / 2), (0, h - band / 2)], fill=sec)
    elif pattern == "diagonal":
        step = (w + h) / n
        for i in range(-n, 2 * n):
            x0 = i * step
            band = step * frac
            d.polygon([(x0, 0), (x0 + band, 0), (x0 + band - h, h), (x0 - h, h)], fill=sec)
    elif pattern == "chevron":
        t = h * 0.14 * frac * 2
        top = h * 0.12
        mid = h * 0.42
        d.polygon([(0, top), (w / 2, mid), (w, top), (w, top + t), (w / 2, mid + t), (0, top + t)], fill=sec)
    elif pattern == "chestband":
        y0 = h * 0.24
        d.rectangle((0, y0, w, y0 + h * 0.22 * frac * 2), fill=sec)
    elif pattern == "centerstripe":
        bw = w * 0.3 * frac * 2
        d.rectangle((w / 2 - bw / 2, 0, w / 2 + bw / 2, h), fill=sec)
    elif pattern == "checkers":
        cs = w / n
        rows = int(h / cs) + 1
        for r in range(rows):
            for c in range(n):
                if (r + c) % 2:
                    d.rectangle((c * cs, r * cs, (c + 1) * cs, (r + 1) * cs), fill=sec)
    elif pattern == "sides":
        bw = w * 0.16 * frac * 2
        d.rectangle((0, 0, bw, h), fill=sec)
        d.rectangle((w - bw, 0, w, h), fill=sec)
    elif pattern == "yoke":
        d.rectangle((0, 0, w, h * 0.22 * frac * 2), fill=sec)
    elif pattern == "gradient":
        for y in range(h):
            t = y / max(1, h - 1)
            c = tuple(int(primary[k] + (secondary[k] - primary[k]) * t) for k in range(3))
            d.line((0, y, w, y), fill=(*c, 255))
    return img


# --- logos --------------------------------------------------------------------------------

def _load_logo(src) -> Image.Image | None:
    if src is None:
        return None
    if isinstance(src, Image.Image):
        return src.convert("RGBA")
    if isinstance(src, str) and src and os.path.isfile(src):
        try:
            if src.lower().endswith(".ftex"):
                from .core import ftex
                with open(src, "rb") as fh:
                    return ftex.load_any_image(fh.read())
            return Image.open(src).convert("RGBA")
        except Exception:
            return None
    return None


def _trim(img: Image.Image) -> Image.Image:
    bbox = img.getchannel("A").getbbox()
    return img.crop(bbox) if bbox else img


def place_logo(canvas: Image.Image, logo: Image.Image | None, p: Placement) -> None:
    if logo is None or not p.enabled:
        return
    logo = _trim(logo)
    cw, ch = canvas.size
    tw = max(4, int(cw * p.size / 100.0))
    th = max(4, int(logo.height * tw / max(1, logo.width)))
    lg = logo.resize((tw, th), Image.LANCZOS)
    cx, cy = cw * p.x / 100.0, ch * p.y / 100.0
    canvas.alpha_composite(lg, (int(cx - tw / 2), int(cy - th / 2)))


# --- render --------------------------------------------------------------------------------

def _paste_into(kit: Image.Image, region: str, img: Image.Image) -> None:
    x0, y0, x1, y1 = REGIONS[region]
    kit.paste(img.resize((x1 - x0, y1 - y0), Image.LANCZOS), (x0, y0))


def render(design: KitDesign, crest: Image.Image | None = None, base: Image.Image | None = None) -> Image.Image:
    """Build the 2048x2048 RGBA kit texture.

    ``crest``: club crest (game crest) used when ``design.use_game_crest`` and no crest file is set.
    ``base``: an existing kit texture; when given, only the logos are added on top of it."""
    primary, secondary = hex_rgb(design.primary), hex_rgb(design.secondary)
    crest_img = _load_logo(design.crest.path) or (crest if design.use_game_crest else None)
    sponsor_img = _load_logo(design.sponsor.path)
    brand_img = _load_logo(design.brand.path)

    if base is not None:
        kit = base.convert("RGB").convert("RGBA")  # drop BC7 shading alpha (doc 04, trap #2)
        if kit.size != (W, H):
            kit = kit.resize((W, H), Image.LANCZOS)
        fx0, fy0, fx1, fy1 = REGIONS["front"]
        front = kit.crop((fx0, fy0, fx1, fy1)).resize(TORSO, Image.LANCZOS)
        place_logo(front, crest_img, design.crest)
        place_logo(front, sponsor_img, design.sponsor)
        place_logo(front, brand_img, design.brand)
        _paste_into(kit, "front", front)
        return kit

    kit = Image.new("RGBA", (W, H), (*primary, 255))
    d = ImageDraw.Draw(kit)

    torso = pattern_layer(design.pattern, TORSO, primary, secondary, design.count, design.width)
    front = torso.copy()
    place_logo(front, crest_img, design.crest)
    place_logo(front, sponsor_img, design.sponsor)
    place_logo(front, brand_img, design.brand)
    _paste_into(kit, "front", front)
    # Seen from behind the wearer's sides swap: mirror, then store upside down like the game does.
    back = torso.transpose(Image.Transpose.FLIP_LEFT_RIGHT).rotate(180)
    _paste_into(kit, "back", back)

    sleeve = primary if design.sleeves_follow else hex_rgb(design.sleeves)
    cuff = hex_rgb(design.cuffs)
    for name, cuff_at_right in (("sleeve_right", True), ("sleeve_left", False)):
        x0, y0, x1, y1 = REGIONS[name]
        d.rectangle((x0, y0, x1, y1), fill=(*sleeve, 255))
        if cuff_at_right:
            d.rectangle((x1 - 44, y0, x1, y1), fill=(*cuff, 255))
        else:
            d.rectangle((x0, y0, x0 + 44, y1), fill=(*cuff, 255))

    d.rectangle(REGIONS["collar"], fill=(*hex_rgb(design.collar), 255))

    shorts, trim = hex_rgb(design.shorts), hex_rgb(design.shorts_trim)
    for name, hem_at_right in (("shorts_right", True), ("shorts_left", False)):
        x0, y0, x1, y1 = REGIONS[name]
        d.rectangle((x0, y0, x1, y1), fill=(*shorts, 255))
        if hem_at_right:
            d.rectangle((x1 - 34, y0, x1, y1), fill=(*trim, 255))
        else:
            d.rectangle((x0, y0, x0 + 34, y1), fill=(*trim, 255))

    socks = hex_rgb(design.socks)
    for name in ("sock_right", "sock_left"):
        d.rectangle(REGIONS[name], fill=(*socks, 255))
    return kit


def dominant_colours(kit: Image.Image) -> tuple[RGB, RGB]:
    """(shirt, second) colours of a kit texture's front torso, for UniformParameter / menus."""
    x0, y0, x1, y1 = REGIONS["front"]
    torso = kit.convert("RGB").crop((x0, y0, x1, y1)).resize((48, 48))
    q = torso.quantize(colors=2, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette() or []
    counts = sorted(q.getcolors() or [], reverse=True)
    cols = [tuple(pal[i * 3:i * 3 + 3]) for _, i in counts]
    if not cols:
        return (255, 255, 255), (255, 255, 255)
    return cols[0], cols[1] if len(cols) > 1 else cols[0]  # type: ignore[return-value]
