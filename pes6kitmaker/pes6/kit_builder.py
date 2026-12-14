"""Quick Kit & Kit Designer engine for PES 6 Kitserver (all.png, config.txt, font.png, num_back.png, num_shorts.png).

PES 6 Kitserver "pes6" template coordinate system (512 x 256 normalized units):
  - Shirt body : v 0..90,   u 0..512 (band around torso; front centered at u=157.5, back at u=413.5)
  - Shorts     : v 90..160, u 0..456 (two legs: 0..228 and 228..456; outer side at +42; waist v=90, hem v=160)
  - Sleeves    : v 160..256, u 0..195 (left) and u 195..389 (right); cuff at v=160, shoulder at v=252
  - Socks      : v 160..256, u 389..512 (two bands: 160..208 and 208..256; top at u=512, foot at u=389)
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import datetime
import math
from pathlib import Path
import shutil
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

RGB = Tuple[int, int, int]

# Canvas size for the interactive front/back shirt designer
DESIGN_W = 512
DESIGN_H = 600


@dataclass
class CropBox:
    """Normalized crop rectangle (0.0 .. 1.0) inside a trimmed shirt image."""

    left: float = 0.24
    top: float = 0.06
    right: float = 0.76
    bottom: float = 0.96

    def clamped(self) -> "CropBox":
        l = max(0.0, min(0.95, self.left))
        t = max(0.0, min(0.95, self.top))
        r = max(l + 0.05, min(1.0, self.right))
        b = max(t + 0.05, min(1.0, self.bottom))
        return CropBox(l, t, r, b)


@dataclass
class StickerLayer:
    """A PNG logo/brand/sponsor overlay placed onto a kit zone."""

    name: str
    image: Image.Image  # RGBA
    zone: str = "front"  # "front" | "back" | "sleeve_l" | "sleeve_r" | "shorts"
    x: float = 0.50  # normalized center X (0..1)
    y: float = 0.35  # normalized center Y (0..1)
    scale: float = 0.24  # normalized width fraction (0.04..0.95)
    rotation: float = 0.0  # degrees (-180..180)
    visible: bool = True


@dataclass
class UVStickerLayer:
    """A PNG logo/brand/sponsor stamped directly in PES 6 512x256 UV coordinates."""

    name: str
    image: Image.Image  # RGBA
    part_group: str = "shirt"  # "shirt" | "shorts" | "socks"
    u_pes6: float = 157.5  # 0..512
    v_pes6: float = 32.0   # 0..256
    size_u: float = 34.0   # width in PES 6 UV units
    rotation: float = 0.0  # degrees
    visible: bool = True


@dataclass
class QuickKitParams:
    """All parameters controlling a single PES 6 kit slot (pa, pb, ga, gb, ...)."""

    # Slot metadata
    slot_code: str = "pa"
    slot_label: str = "Player 1 (Home)"
    is_gk: bool = False

    # Creation mode: "designer" (draw + patterns + stickers) or "photo" (front/back photos)
    source_mode: str = "designer"  # "designer" | "photo"

    # Designer pattern settings
    base_color: RGB = (200, 28, 36)
    pattern_type: str = "solid"  # "solid"|"v_stripes"|"h_hoops"|"sash"|"halves"|"yoke"|"chevron"|"side_panels"
    pattern_color: RGB = (245, 245, 245)
    pattern_count: int = 5  # stripes/hoops count
    collar_color: RGB = (245, 245, 245)

    # Back panel box (solid rectangle behind number/name on striped shirts)
    back_box_enabled: bool = False
    back_box_color: RGB = (200, 28, 36)
    back_box_x: float = 0.50
    back_box_y: float = 0.54
    back_box_w: float = 0.54
    back_box_h: float = 0.44

    # Font & numbers (generates font.png, num_back.png, num_shorts.png)
    generate_font_files: bool = True
    font_path: str = ""  # path to .ttf/.otf (empty = auto Windows Arial Bold / DejaVu)
    font_fill_color: RGB = (250, 250, 250)
    font_outline_color: RGB = (20, 20, 20)
    font_outline_width: int = 2
    sample_name: str = "PLAYER"
    sample_number: str = "10"
    show_back_guides: bool = True

    # Background auto-trimming (photo mode)
    auto_trim: bool = True
    trim_tolerance: int = 28

    # Torso crop regions (photo mode, relative to trimmed photo)
    front_crop: CropBox = field(default_factory=lambda: CropBox(0.24, 0.06, 0.76, 0.96))
    back_crop: CropBox = field(default_factory=lambda: CropBox(0.24, 0.06, 0.76, 0.96))
    seam_blend: float = 10.0

    # Sleeves
    sleeve_mode: str = "solid"  # "from_front" | "solid"
    sleeve_length: str = "short"  # "short" | "tight" | "long"
    collar_style: str = "round"  # "round" | "v_neck" | "polo"
    sleeve_color: RGB = (200, 28, 36)
    cuff_color: RGB = (245, 245, 245)
    cuff_height: float = 0.12

    # Shorts
    shorts_color: RGB = (25, 35, 65)
    shorts_accent: RGB = (245, 245, 245)
    shorts_style: str = "side_stripe"  # "solid" | "side_stripe" | "hem_trim"

    # Socks
    socks_color: RGB = (200, 28, 36)
    socks_accent: RGB = (245, 245, 245)
    socks_style: str = "top_band"  # "solid" | "top_band" | "double_band"

    # Output resolution
    out_w: int = 1024
    out_h: int = 1024

    # Kitserver config.txt metadata
    description: str = "Player 1 (Home)"
    model: int = 33
    collar: bool = True
    name_location: str = "top"  # "top" | "bottom" | "off"
    name_shape: str = "type1"  # "type1" (straight) | "type2" (slightly curved) | "type3" (curved)
    # FRONT number. Clubs don't carry one (real PECH/Den kits all use "off"); only national teams do.
    shirt_number_location: str = "off"  # "off" | "center" | "topright"
    shorts_number_location: str = "left"  # "left" | "right" | "both" | "off"


@dataclass
class KitSlotState:
    """Complete mutable state for one uniform slot (pa, pb, ga, gb, ...)."""

    params: QuickKitParams
    sheet_image: Optional[Image.Image] = None  # Edited Photoshop readable template (2048x1536)
    base_all_image: Optional[Image.Image] = None  # Imported all.png base texture (1024x1024)
    front_photo: Optional[Image.Image] = None
    back_photo: Optional[Image.Image] = None
    front_paint: Image.Image = field(default_factory=lambda: Image.new("RGBA", (DESIGN_W, DESIGN_H), (0, 0, 0, 0)))
    back_paint: Image.Image = field(default_factory=lambda: Image.new("RGBA", (DESIGN_W, DESIGN_H), (0, 0, 0, 0)))
    uv_paint: Image.Image = field(default_factory=lambda: Image.new("RGBA", (1024, 1024), (0, 0, 0, 0)))
    stickers: List[StickerLayer] = field(default_factory=list)
    uv_stickers: List[UVStickerLayer] = field(default_factory=list)


def default_team_slots() -> List[KitSlotState]:
    """Create the 4 standard PES 6 Kitserver uniform slots: pa, pb, ga, gb."""
    pa = QuickKitParams(
        slot_code="pa",
        slot_label="Player 1 (Home)",
        is_gk=False,
        description="Home (pa)",
        base_color=(245, 245, 245),
        pattern_type="solid",
        pattern_color=(20, 20, 20),
        collar_color=(245, 245, 245),
        sleeve_color=(245, 245, 245),
        cuff_color=(245, 245, 245),
        shorts_color=(245, 245, 245),
        shorts_accent=(20, 20, 20),
        shorts_style="solid",
        socks_color=(245, 245, 245),
        socks_accent=(20, 20, 20),
        socks_style="solid",
        font_fill_color=(20, 20, 20),
        font_outline_color=(245, 245, 245),
        font_outline_width=0,
        back_box_color=(245, 245, 245),
    )
    pb = QuickKitParams(
        slot_code="pb",
        slot_label="Player 2 (Away)",
        is_gk=False,
        description="Away (pb)",
        base_color=(242, 244, 248),
        pattern_type="sash",
        pattern_color=(24, 56, 130),
        collar_color=(24, 56, 130),
        sleeve_color=(242, 244, 248),
        cuff_color=(24, 56, 130),
        shorts_color=(242, 244, 248),
        shorts_accent=(24, 56, 130),
        socks_color=(242, 244, 248),
        socks_accent=(24, 56, 130),
        font_fill_color=(24, 56, 130),
        font_outline_color=(255, 255, 255),
        back_box_color=(242, 244, 248),
    )
    ga = QuickKitParams(
        slot_code="ga",
        slot_label="Goalkeeper 1",
        is_gk=True,
        description="GK 1 (ga)",
        base_color=(36, 165, 92),
        pattern_type="yoke",
        pattern_color=(20, 26, 32),
        collar_color=(20, 26, 32),
        sleeve_color=(36, 165, 92),
        cuff_color=(20, 26, 32),
        shorts_color=(20, 26, 32),
        shorts_accent=(36, 165, 92),
        socks_color=(36, 165, 92),
        socks_accent=(20, 26, 32),
        back_box_color=(36, 165, 92),
    )
    gb = QuickKitParams(
        slot_code="gb",
        slot_label="Goalkeeper 2",
        is_gk=True,
        description="GK 2 (gb)",
        base_color=(235, 175, 24),
        pattern_type="side_panels",
        pattern_color=(24, 24, 28),
        collar_color=(24, 24, 28),
        sleeve_color=(235, 175, 24),
        cuff_color=(24, 24, 28),
        shorts_color=(24, 24, 28),
        shorts_accent=(235, 175, 24),
        socks_color=(235, 175, 24),
        socks_accent=(24, 24, 28),
        font_fill_color=(20, 20, 24),
        font_outline_color=(255, 255, 255),
        back_box_color=(235, 175, 24),
    )
    return [KitSlotState(p) for p in (pa, pb, ga, gb)]


def next_slot_code(existing_codes: List[str], is_gk: bool) -> Tuple[str, str]:
    """Return the next available Kitserver slot code (pc, pd... or gc, gd...) and friendly label."""
    prefix = "g" if is_gk else "p"
    used = {c.lower() for c in existing_codes}
    for idx in range(26):
        code = f"{prefix}{chr(ord('a') + idx)}"
        if code not in used:
            num = idx + 1
            label = f"Goalkeeper {num}" if is_gk else f"Player {num}"
            return code, label
    n = len(existing_codes) + 1
    code = f"{prefix}x{n}"
    return code, (f"Goalkeeper {n}" if is_gk else f"Player {n}")


# ------------------------------------------------------------------ Fonts discovery & rendering
def list_system_fonts() -> List[Tuple[str, str]]:
    """Return a sorted list of (display_name, file_path) for installed Windows TTF/OTF fonts."""
    fonts_dir = Path("C:/Windows/Fonts")
    preferred = [
        ("Arial Bold", "arialbd.ttf"),
        ("Impact", "impact.ttf"),
        ("Segoe UI Bold", "segoeuib.ttf"),
        ("Calibri Bold", "calibrib.ttf"),
        ("Verdana Bold", "verdanab.ttf"),
        ("Tahoma Bold", "tahomabd.ttf"),
        ("Trebuchet MS Bold", "trebucbd.ttf"),
        ("Consolas Bold", "consolab.ttf"),
        ("Franklin Gothic Heavy", "FRAHV.TTF"),
        ("Bahnschrift", "bahnschrift.ttf"),
    ]
    found: List[Tuple[str, str]] = []
    seen_paths = set()
    if fonts_dir.exists():
        for label, fname in preferred:
            p = fonts_dir / fname
            if p.exists():
                found.append((label, str(p)))
                seen_paths.add(str(p).lower())
        for p in sorted(fonts_dir.glob("*.ttf")):
            if str(p).lower() not in seen_paths and len(found) < 40:
                found.append((p.stem, str(p)))
                seen_paths.add(str(p).lower())
    if not found:
        found.append(("Default PIL Font", ""))
    return found


def _load_font(font_path: str, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Load a scalable font. Never silently falls back to PIL's tiny 6x11 bitmap font if avoidable.

    Order: user font -> Windows bold fonts -> Linux DejaVu -> Pillow's bundled scalable font
    (``load_default(size)``, Pillow >= 10.1) -> legacy bitmap font (last resort).
    """
    candidates = [font_path] if font_path else []
    candidates.extend([
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/impact.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    ])
    for path in candidates:
        if path and Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


# ---- Kitserver 6 glyph grids (verified against real PECH / Den Patch kits, 2026-12-04) ----
# num_back.png / num_shorts.png (256x128): 8 columns x 2 rows of 32x64 cells.
#   Digits 0-4 occupy columns 0..4 of row 0 and 5-9 columns 0..4 of row 1 (x = 0..160).
#   Columns 5..7 (x = 160..256) are NOT digits; the game never samples them for 0-9.
#   Glyph ink box inside each 32x64 cell ~= x 2..29, y 3..58 (fills the cell).
# font.png (256x64): 14 columns x 2 rows, cell = 256/14 (~18.29) x 32.
#   Row 0: A..N, row 1: O..Z '.' ' '. Glyph ink ~14 px wide x ~21 px tall, bottom-aligned (y ~7..29).
NUMBERS_GRID_COLS = 8
NUMBERS_GRID_ROWS = 2
FONT_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ. "
FONT_GRID_COLS = 14
FONT_GRID_ROWS = 2

_GLYPH_RENDER_PX = 160  # glyphs are drawn big and then downscaled into their cell


def _render_glyph_big(ch: str, params: QuickKitParams, target_h: int) -> Optional[Image.Image]:
    """Render one glyph large (fill + outline) and crop to its ink bbox. Outline scales to target size."""
    font = _load_font(params.font_path, _GLYPH_RENDER_PX)
    scale = _GLYPH_RENDER_PX / max(1.0, float(target_h))
    sw = int(round(max(0, int(params.font_outline_width)) * scale * 0.55))
    pad = _GLYPH_RENDER_PX // 2 + sw * 2
    canvas = Image.new("RGBA", (_GLYPH_RENDER_PX * 2 + pad * 2, _GLYPH_RENDER_PX * 2 + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(canvas)
    kwargs = {}
    if sw > 0:
        kwargs = {"stroke_width": sw, "stroke_fill": (*params.font_outline_color, 255)}
    try:
        d.text((canvas.width // 2, canvas.height // 2), ch, font=font, fill=(*params.font_fill_color, 255), anchor="mm", **kwargs)
    except Exception:  # legacy bitmap font without anchor/stroke support
        d.text((pad, pad), ch, font=font, fill=(*params.font_fill_color, 255))
    bbox = canvas.getchannel("A").getbbox()
    if bbox is None:
        return None
    return canvas.crop(bbox)


def _fit_glyphs_into_grid(
    chars: str,
    params: QuickKitParams,
    size: Tuple[int, int],
    cols: int,
    rows: int,
    box_w_frac: float,
    box_h_frac: float,
    bottom_margin_frac: float,
    uniform_height: bool,
) -> Image.Image:
    """Place chars[i] at cell (i % per_row, i // per_row), scaled to fill the ink box of the cell."""
    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    cell_w = w / float(cols)
    cell_h = h / float(rows)
    box_w = cell_w * box_w_frac
    box_h = cell_h * box_h_frac
    glyphs = [(_render_glyph_big(ch, params, int(box_h)) if ch.strip() else None) for ch in chars]
    # Reference = median glyph height, so a tall J/Q does not shrink every other letter.
    heights = sorted(g.height for g in glyphs if g is not None)
    ref_h = heights[len(heights) // 2] if heights else 1
    per_row = int(math.ceil(len(chars) / float(rows)))
    for i, g in enumerate(glyphs):
        if g is None:
            continue
        # Same vertical scale for every glyph (constant cap height; '.' stays small). Wide glyphs are
        # condensed horizontally instead of shrunk, like the hand-made fonts of real patch kits.
        # Glyphs taller than the reference (J/Q descenders in many fonts) are scaled down as a whole so
        # they never stick out of the cap height (they did in 0.0.15: a tall "J" above the other letters).
        s = box_h / float(max(ref_h, g.height) if uniform_height else g.height)
        gh = max(1, min(int(round(g.height * s)), int(cell_h * (1.0 - bottom_margin_frac)) - 1))
        gw = max(1, min(int(round(g.width * s)), int(box_w)))
        glyph = g.resize((gw, gh), Image.Resampling.LANCZOS)
        col = i % per_row
        row = i // per_row
        x0 = int(round(col * cell_w + (cell_w - gw) / 2.0))
        y_bottom = (row + 1) * cell_h - cell_h * bottom_margin_frac
        y0 = int(round(y_bottom - gh))
        img.alpha_composite(glyph, (max(0, x0), max(0, y0)))
    return img


# Fixed letter slots of the PES 6 name font (font.png 256x64), measured 2026-12-04 on 8 real PECH 2026
# kits (Velez, River, Argentinos, Independiente, Defensa y Justicia, Platense, Central Cordoba, Union):
# every real font puts each letter inside these SAME x ranges (inclusive), proportional (I narrow, M/W wide).
# The game cuts each letter from these fixed ranges, NOT from a 14-column grid: with equal 18.3 px cells
# (OTPE <= 0.0.16) an "R" was cut half R + half S, so names showed stray bars/gaps ("BA?IIOS", "TIOBA?").
FONT_GLYPH_SLOTS = {
    "A": (0, 2, 19), "B": (0, 24, 37), "C": (0, 42, 57), "D": (0, 62, 77), "E": (0, 81, 93),
    "F": (0, 97, 109), "G": (0, 114, 129), "H": (0, 133, 147), "I": (0, 152, 157), "J": (0, 162, 173),
    "K": (0, 178, 192), "L": (0, 196, 209), "M": (0, 212, 231), "N": (0, 236, 252),
    "O": (1, 2, 19), "P": (1, 23, 37), "Q": (1, 42, 59), "R": (1, 63, 79), "S": (1, 83, 97),
    "T": (1, 102, 117), "U": (1, 122, 135), "V": (1, 140, 157), "W": (1, 160, 181), "X": (1, 185, 201),
    "Y": (1, 205, 221), "Z": (1, 226, 241), ".": (1, 246, 250),
}
FONT_CAP_TOP = 8  # letter ink y range inside each 32 px row (real kits: ~y 8..30)
FONT_CAP_BOTTOM = 29


def render_font_png(params: QuickKitParams) -> Image.Image:
    """Generate Kitserver 6 `font.png` (256x64 RGBA): each letter fitted into its fixed PES 6 slot.

    Same cap height for every letter (bottom-aligned), width = the slot width (narrow I, wide M/W),
    so the game's fixed cut-out ranges always contain exactly one whole letter.
    """
    img = Image.new("RGBA", (256, 64), (0, 0, 0, 0))
    cap_h = FONT_CAP_BOTTOM - FONT_CAP_TOP + 1
    glyphs = {ch: _render_glyph_big(ch, params, cap_h) for ch in FONT_GLYPH_SLOTS}
    heights = sorted(g.height for ch, g in glyphs.items() if g is not None and ch != ".")
    ref_h = heights[len(heights) // 2] if heights else 1
    for ch, (row, x0, x1) in FONT_GLYPH_SLOTS.items():
        g = glyphs[ch]
        if g is None:
            continue
        slot_w = x1 - x0 + 1
        if ch == ".":
            side = max(3, min(slot_w, cap_h // 5))
            gw, gh = slot_w if slot_w < side else side, side
        else:
            gh = min(cap_h, int(round(g.height * cap_h / float(max(ref_h, g.height)))))
            gh = max(1, gh)
            # Letters fill their slot horizontally (like real patch fonts); a much narrower glyph is centred.
            natural_w = int(round(g.width * gh / float(g.height)))
            gw = slot_w if natural_w >= slot_w * 0.6 else max(1, natural_w)
            gw = min(gw, slot_w)
        glyph = g.resize((max(1, gw), max(1, gh)), Image.Resampling.LANCZOS)
        gx = x0 + (slot_w - glyph.width) // 2
        gy = row * 32 + FONT_CAP_BOTTOM + 1 - glyph.height
        img.alpha_composite(glyph, (gx, gy))
    return img


def render_numbers_png(params: QuickKitParams, size: Tuple[int, int] = (256, 128)) -> Image.Image:
    """Generate Kitserver 6 `num_back.png` / `num_shorts.png` (256x128).

    Layout used by PES 6: 32x64 cells, digits 0-4 in row 0 and 5-9 in row 1, only columns 0..4
    (x = 0..160). Spreading 5 digits across the full 256 px width (old OTPE <= 0.0.14) makes the game
    sample half-empty cells, so back numbers come out missing or wrong.
    """
    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    cell_w = w / float(NUMBERS_GRID_COLS)
    digits_area = _fit_glyphs_into_grid(
        "0123456789", params, (int(round(cell_w * 5)), h), 5, NUMBERS_GRID_ROWS,
        box_w_frac=0.86, box_h_frac=0.86, bottom_margin_frac=0.06, uniform_height=True,
    )
    img.alpha_composite(digits_area, (0, 0))
    return img


def _color_dist(a: RGB, b: RGB) -> float:
    return math.sqrt(sum((int(x) - int(y)) ** 2 for x, y in zip(a, b)))


def ensure_number_contrast(params: QuickKitParams, back_color: RGB, min_dist: float = 90.0) -> Optional[str]:
    """If the number fill colour is (almost) the shirt colour, switch it to black/white so it is readable.

    Returns a human-readable note when a change was made, else None.
    """
    if _color_dist(params.font_fill_color, back_color) >= min_dist:
        return None
    lum = 0.299 * back_color[0] + 0.587 * back_color[1] + 0.114 * back_color[2]
    new_fill: RGB = (20, 20, 20) if lum > 140 else (250, 250, 250)
    old = params.font_fill_color
    params.font_fill_color = new_fill
    if _color_dist(params.font_outline_color, new_fill) < 60:
        params.font_outline_color = (250, 250, 250) if new_fill == (20, 20, 20) else (20, 20, 20)
    return (
        f"Number colour {hex_rgb(old)} is almost the shirt colour {hex_rgb(back_color)}: "
        f"used {hex_rgb(new_fill)} so the name/number is visible."
    )


# ------------------------------------------------------------------ Photo utilities
def trim_background(img: Image.Image, tolerance: int = 28) -> Image.Image:
    """Trim uniform border background (or transparent margins) around a shirt photo."""
    rgba = img.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.int16)
    h, w = arr.shape[:2]
    if h < 8 or w < 8:
        return img.convert("RGB")

    alpha = arr[..., 3]
    has_transparency = bool(np.any(alpha < 240))
    if has_transparency:
        fg = alpha > 24
    else:
        corners = np.concatenate(
            [
                arr[:4, :4, :3].reshape(-1, 3),
                arr[:4, -4:, :3].reshape(-1, 3),
                arr[-4:, :4, :3].reshape(-1, 3),
                arr[-4:, -4:, :3].reshape(-1, 3),
            ],
            axis=0,
        )
        bg = np.median(corners, axis=0)
        dist = np.sqrt(np.sum((arr[..., :3] - bg) ** 2, axis=-1))
        fg = dist > max(8, int(tolerance))

    ys, xs = np.where(fg)
    if xs.size < 16 or ys.size < 16:
        return img.convert("RGB")

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    if (x1 - x0) < max(8, w // 10) or (y1 - y0) < max(8, h // 10):
        return img.convert("RGB")

    cropped = rgba.crop((x0, y0, x1, y1))
    if has_transparency:
        c_arr = np.asarray(cropped, dtype=np.uint8)
        fg_pixels = c_arr[c_arr[..., 3] > 200][..., :3]
        fill = tuple(int(v) for v in np.median(fg_pixels, axis=0)) if fg_pixels.size else (235, 235, 235)
        bg_im = Image.new("RGB", cropped.size, fill)
        bg_im.paste(cropped, mask=cropped.split()[3])
        return bg_im
    return cropped.convert("RGB")


def extract_shirt_palette(img: Image.Image) -> Tuple[RGB, RGB]:
    """Return (dominant_color, accent_color) sampled from the central torso."""
    rgb = img.convert("RGB")
    w, h = rgb.size
    torso = rgb.crop((int(w * 0.28), int(h * 0.18), int(w * 0.72), int(h * 0.85)))
    small = torso.resize((64, 64), Image.Resampling.BILINEAR)
    pixels = np.asarray(small, dtype=np.int16).reshape(-1, 3)

    dom = np.median(pixels, axis=0)
    dom_rgb: RGB = (int(dom[0]), int(dom[1]), int(dom[2]))

    dists = np.sqrt(np.sum((pixels - dom) ** 2, axis=1))
    thresh = np.percentile(dists, 85)
    far = pixels[dists >= thresh]
    if far.size > 0 and thresh > 28:
        acc = np.median(far, axis=0)
        acc_rgb: RGB = (int(acc[0]), int(acc[1]), int(acc[2]))
    else:
        luma = 0.299 * dom_rgb[0] + 0.587 * dom_rgb[1] + 0.114 * dom_rgb[2]
        acc_rgb = (25, 28, 36) if luma > 140 else (240, 240, 240)
    return dom_rgb, acc_rgb


def _crop_normalized(img: Image.Image, box: CropBox) -> Image.Image:
    b = box.clamped()
    w, h = img.size
    x0 = int(round(b.left * w))
    y0 = int(round(b.top * h))
    x1 = max(x0 + 2, int(round(b.right * w)))
    y1 = max(y0 + 2, int(round(b.bottom * h)))
    return img.crop((x0, y0, x1, y1))


def _sample_bilinear(src: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    h, w = src.shape[:2]
    x = np.clip(x - 0.5, 0.0, w - 1.001)
    y = np.clip(y - 0.5, 0.0, h - 1.001)
    x0 = np.floor(x).astype(int)
    y0 = np.floor(y).astype(int)
    fx = (x - x0)[..., None]
    fy = (y - y0)[..., None]
    a = src[y0, x0] * (1.0 - fx) + src[y0, x0 + 1] * fx
    b = src[y0 + 1, x0] * (1.0 - fx) + src[y0 + 1, x0 + 1] * fx
    return a * (1.0 - fy) + b * fy


def _grid(out_w: int, out_h: int, u0: float, u1: float, v0: float, v1: float):
    sx, sy = out_w / 512.0, out_h / 256.0
    c0, c1 = int(round(u0 * sx)), int(round(u1 * sx))
    r0, r1 = int(round(v0 * sy)), int(round(v1 * sy))
    c0, c1 = max(0, c0), min(out_w, c1)
    r0, r1 = max(0, r0), min(out_h, r1)
    if c1 <= c0 or r1 <= r0:
        return None
    u = (np.arange(c0, c1) + 0.5) / sx
    v = (np.arange(r0, r1) + 0.5) / sy
    uu, vv = np.meshgrid(u, v)
    return slice(r0, r1), slice(c0, c1), uu, vv


# ------------------------------------------------------------------ Procedural Shirt Designer + Stickers
def _render_pattern_canvas(params: QuickKitParams, is_back: bool) -> Image.Image:
    """Render the base procedural shirt pattern (DESIGN_W x DESIGN_H RGB)."""
    w, h = DESIGN_W, DESIGN_H
    im = Image.new("RGB", (w, h), params.base_color)
    d = ImageDraw.Draw(im)
    pcol = params.pattern_color
    cnt = max(2, min(15, int(params.pattern_count)))

    pt = params.pattern_type
    if pt == "v_stripes":
        sw = w / float(cnt)
        for i in range(cnt):
            if i % 2 == 1:
                d.rectangle((int(i * sw), 0, int((i + 1) * sw), h), fill=pcol)
    elif pt == "h_hoops":
        sh = h / float(cnt)
        for i in range(cnt):
            if i % 2 == 1:
                d.rectangle((0, int(i * sh), w, int((i + 1) * sh)), fill=pcol)
    elif pt == "sash":
        band = int(w * 0.22)
        if not is_back:
            d.polygon([(0, 0), (band, 0), (w, h), (w - band, h)], fill=pcol)
        else:
            d.polygon([(w - band, 0), (w, 0), (band, h), (0, h)], fill=pcol)
    elif pt == "halves":
        if not is_back:
            d.rectangle((w // 2, 0, w, h), fill=pcol)
        else:
            d.rectangle((0, 0, w // 2, h), fill=pcol)
    elif pt == "yoke":
        d.rectangle((0, 0, w, int(h * 0.24)), fill=pcol)
    elif pt == "chevron":
        y0 = int(h * 0.22)
        thick = int(h * 0.14)
        d.polygon(
            [(0, y0), (w // 2, y0 + int(h * 0.16)), (w, y0), (w, y0 + thick), (w // 2, y0 + int(h * 0.16) + thick), (0, y0 + thick)],
            fill=pcol,
        )
    elif pt == "side_panels":
        pw = int(w * 0.12)
        d.rectangle((0, 0, pw, h), fill=pcol)
        d.rectangle((w - pw, 0, w, h), fill=pcol)

    # Subtle collar band at top
    d.rectangle((0, 0, w, int(h * 0.045)), fill=params.collar_color)

    # Subtle fabric shading
    arr = np.asarray(im, dtype=np.float32)
    y_grad = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    arr *= 1.02 - 0.06 * y_grad
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def _apply_stickers(base_img: Image.Image, stickers: List[StickerLayer], zone: str) -> Image.Image:
    """Composite all visible stickers belonging to `zone` onto `base_img`."""
    out = base_img.convert("RGBA")
    w, h = out.size
    for st in stickers:
        if not st.visible or st.zone != zone:
            continue
        src = st.image.convert("RGBA")
        target_w = max(8, int(round(w * max(0.03, min(0.98, st.scale)))))
        aspect = src.height / max(1, src.width)
        target_h = max(8, int(round(target_w * aspect)))
        resized = src.resize((target_w, target_h), Image.Resampling.LANCZOS)
        if abs(st.rotation) > 0.1:
            resized = resized.rotate(-st.rotation, expand=True, resample=Image.Resampling.BICUBIC)
        px = int(round(st.x * w - resized.width / 2.0))
        py = int(round(st.y * h - resized.height / 2.0))
        out.alpha_composite(resized, (px, py))
    return out.convert("RGB")


def _apply_back_box(back_img: Image.Image, params: QuickKitParams) -> Image.Image:
    """Draw the optional solid back number/name box onto the back torso image."""
    if not params.back_box_enabled:
        return back_img
    im = back_img.copy()
    w, h = im.size
    bw = max(0.10, min(0.95, params.back_box_w)) * w
    bh = max(0.10, min(0.95, params.back_box_h)) * h
    cx = params.back_box_x * w
    cy = params.back_box_y * h
    x0 = int(round(cx - bw / 2.0))
    y0 = int(round(cy - bh / 2.0))
    x1 = int(round(cx + bw / 2.0))
    y1 = int(round(cy + bh / 2.0))
    d = ImageDraw.Draw(im)
    d.rectangle((x0, y0, x1, y1), fill=params.back_box_color)
    return im


def compose_back_preview_with_guides(back_torso: Image.Image, params: QuickKitParams) -> Image.Image:
    """Render back torso with live name/number preview boxes using the selected font."""
    im = back_torso.convert("RGBA")
    w, h = im.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)

    # Optional back box outline guide
    if params.back_box_enabled and params.show_back_guides:
        bw = max(0.10, min(0.95, params.back_box_w)) * w
        bh = max(0.10, min(0.95, params.back_box_h)) * h
        x0 = int(round(params.back_box_x * w - bw / 2.0))
        y0 = int(round(params.back_box_y * h - bh / 2.0))
        x1 = int(round(params.back_box_x * w + bw / 2.0))
        y1 = int(round(params.back_box_y * h + bh / 2.0))
        d.rectangle((x0, y0, x1, y1), outline=(255, 220, 60, 220), width=2)

    fill = (*params.font_fill_color, 255)
    stroke = (*params.font_outline_color, 255)
    sw = max(0, int(params.font_outline_width))

    # Name box preview
    if params.name_location != "off":
        ny = int(h * (0.20 if params.name_location == "top" else 0.78))
        if params.show_back_guides:
            d.rectangle((int(w * 0.16), ny - int(h * 0.065), int(w * 0.84), ny + int(h * 0.065)), outline=(0, 230, 160, 200), width=2)
        name_font = _load_font(params.font_path, max(16, int(h * 0.075)))
        d.text(
            (w // 2, ny),
            (params.sample_name or "PLAYER").upper()[:15],
            font=name_font,
            fill=fill,
            anchor="mm",
            stroke_width=sw,
            stroke_fill=stroke if sw > 0 else None,
        )

    # Number box preview. The BACK number is always printed by PES 6; shirt.number.location only
    # controls the small FRONT number (national teams), so it must not hide the back preview.
    if True:
        num_y = int(h * 0.48)
        if params.show_back_guides:
            d.rectangle((int(w * 0.24), num_y - int(h * 0.18), int(w * 0.76), num_y + int(h * 0.18)), outline=(90, 190, 255, 200), width=2)
        num_font = _load_font(params.font_path, max(36, int(h * 0.29)))
        d.text(
            (w // 2, num_y),
            (params.sample_number or "10")[:2],
            font=num_font,
            fill=fill,
            anchor="mm",
            stroke_width=max(sw, 1) if sw > 0 else 0,
            stroke_fill=stroke if sw > 0 else None,
        )

    return Image.alpha_composite(im, overlay).convert("RGB")


def _make_clean_back(front_torso: Image.Image, base_color: RGB) -> Image.Image:
    w, h = max(128, front_torso.size[0]), max(128, front_torso.size[1])
    y = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    shade = 1.02 - 0.06 * y
    base = np.array(base_color, dtype=np.float32)[None, None, :] * shade
    arr = np.broadcast_to(base, (h, w, 3))
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def _extract_sleeve_patch(front_trimmed: Image.Image, side: str, base_color: RGB) -> Image.Image:
    w, h = front_trimmed.size
    if side == "left":
        region = front_trimmed.crop((0, int(h * 0.08), max(4, int(w * 0.25)), max(8, int(h * 0.48))))
        patch = region.transpose(Image.Transpose.ROTATE_270)
    else:
        region = front_trimmed.crop((min(w - 4, int(w * 0.75)), int(h * 0.08), w, max(8, int(h * 0.48))))
        patch = region.transpose(Image.Transpose.ROTATE_90)

    arr = np.asarray(patch.convert("RGB"), dtype=np.float32)
    corners = np.concatenate(
        [
            arr[:3, :3].reshape(-1, 3),
            arr[:3, -3:].reshape(-1, 3),
            arr[-3:, :3].reshape(-1, 3),
            arr[-3:, -3:].reshape(-1, 3),
        ],
        axis=0,
    )
    bg = np.median(corners, axis=0)
    base = np.array(base_color, dtype=np.float32)
    if np.linalg.norm(bg - base) > 35.0:
        dist_bg = np.linalg.norm(arr - bg, axis=-1)
        arr[dist_bg < 26.0] = base
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def build_kit_from_slot(slot: KitSlotState) -> Tuple[Image.Image, Image.Image, Image.Image, Optional[Image.Image], Optional[Image.Image]]:
    """Build full PES 6 `all.png` from a `KitSlotState` (works in Sheet/Photoshop, Designer, or Photo mode).

    Returns: (all_png, composed_front_torso, composed_back_torso, trimmed_front_photo, trimmed_back_photo)
    """
    params = slot.params
    out_w, out_h = params.out_w, params.out_h

    if params.source_mode == "base_texture" and slot.base_all_image is not None:
        all_png = slot.base_all_image.convert("RGB").resize((out_w, out_h), Image.Resampling.LANCZOS)
        all_png = _apply_uv_overlays(all_png, slot)
        f_torso = _extract_torso_from_all(all_png, is_back=False)
        b_torso = _extract_torso_from_all(all_png, is_back=True)
        return all_png, f_torso, b_torso, None, None

    if params.source_mode == "sheet" and slot.sheet_image is not None:
        from .kit_transformer import transform_sheet_to_pes6

        all_png, parts = transform_sheet_to_pes6(
            slot.sheet_image,
            out_w=out_w,
            out_h=out_h,
            seam_blend=params.seam_blend,
        )
        f_torso = parts["front"].resize((DESIGN_W, DESIGN_H), Image.Resampling.LANCZOS)
        b_torso = _apply_back_box(parts["back"].resize((DESIGN_W, DESIGN_H), Image.Resampling.LANCZOS), params)
        # If the user also added PNG stickers or back box on top of the Photoshop sheet, apply them cleanly
        if slot.stickers or params.back_box_enabled:
            f_torso = _apply_stickers(f_torso, slot.stickers, "front")
            b_torso = _apply_stickers(b_torso, slot.stickers, "back")
            # Re-project updated front/back onto body band
            out_arr = np.asarray(all_png, dtype=np.float32)
            f_arr = np.asarray(f_torso, dtype=np.float32)
            b_arr = np.asarray(b_torso, dtype=np.float32)
            g = _grid(out_w, out_h, 0.0, 512.0, 0.0, 90.0)
            if g is not None:
                rows, cols, uu, vv = g
                tv = vv / 90.0
                a = (uu - 29.5) % 512.0
                is_front = a < 256.0
                fx = np.clip((a / 256.0) * f_arr.shape[1], 0.0, f_arr.shape[1] - 1.0)
                fy = np.clip(tv * f_arr.shape[0], 0.0, f_arr.shape[0] - 1.0)
                bx = np.clip(((a - 256.0) / 256.0) * b_arr.shape[1], 0.0, b_arr.shape[1] - 1.0)
                by = np.clip(tv * b_arr.shape[0], 0.0, b_arr.shape[0] - 1.0)
                out_arr[rows, cols] = np.where(
                    is_front[..., None], _sample_bilinear(f_arr, fx, fy), _sample_bilinear(b_arr, bx, by)
                )
                all_png = Image.fromarray(np.clip(out_arr + 0.5, 0, 255).astype(np.uint8), "RGB")
        all_png = _apply_uv_overlays(all_png, slot)
        return all_png, f_torso, b_torso, None, None

    f_trim: Optional[Image.Image] = None
    b_trim: Optional[Image.Image] = None

    if params.source_mode == "photo" and slot.front_photo is not None:
        f_trim = trim_background(slot.front_photo, params.trim_tolerance) if params.auto_trim else slot.front_photo.convert("RGB")
        if slot.back_photo is not None:
            b_trim = trim_background(slot.back_photo, params.trim_tolerance) if params.auto_trim else slot.back_photo.convert("RGB")
        dom_color, _ = extract_shirt_palette(f_trim)
        f_base = _crop_normalized(f_trim, params.front_crop).resize((DESIGN_W, DESIGN_H), Image.Resampling.LANCZOS)
        b_base = (
            _crop_normalized(b_trim, params.back_crop).resize((DESIGN_W, DESIGN_H), Image.Resampling.LANCZOS)
            if b_trim is not None
            else _make_clean_back(f_base, dom_color)
        )
    else:
        dom_color = params.base_color
        f_base = _render_pattern_canvas(params, is_back=False)
        b_base = _render_pattern_canvas(params, is_back=True)

    # Apply freehand paint layer (available in both modes!)
    f_comp = f_base.convert("RGBA")
    if slot.front_paint is not None:
        paint_f = slot.front_paint if slot.front_paint.size == f_comp.size else slot.front_paint.resize(f_comp.size, Image.Resampling.LANCZOS)
        f_comp.alpha_composite(paint_f)
    f_torso = _apply_stickers(f_comp.convert("RGB"), slot.stickers, "front")

    b_comp = _apply_back_box(b_base, params).convert("RGBA")
    if slot.back_paint is not None:
        paint_b = slot.back_paint if slot.back_paint.size == b_comp.size else slot.back_paint.resize(b_comp.size, Image.Resampling.LANCZOS)
        b_comp.alpha_composite(paint_b)
    b_torso = _apply_stickers(b_comp.convert("RGB"), slot.stickers, "back")

    out = np.zeros((out_h, out_w, 3), dtype=np.float32)
    out[:] = np.array(dom_color, dtype=np.float32)

    # 1. SHIRT BODY (v 0..90, u 0..512)
    f_arr = np.asarray(f_torso, dtype=np.float32)
    b_arr = np.asarray(b_torso, dtype=np.float32)
    fh, fw = f_arr.shape[:2]
    bh, bw = b_arr.shape[:2]

    g = _grid(out_w, out_h, 0.0, 512.0, 0.0, 90.0)
    if g is not None:
        rows, cols, uu, vv = g
        tv = vv / 90.0
        a = (uu - 29.5) % 512.0
        is_front = a < 256.0
        fx = np.clip((a / 256.0) * fw, 0.0, fw - 1.0)
        fy = np.clip(tv * fh, 0.0, fh - 1.0)
        bx = np.clip(((a - 256.0) / 256.0) * bw, 0.0, bw - 1.0)
        by = np.clip(tv * bh, 0.0, bh - 1.0)
        front_col = _sample_bilinear(f_arr, fx, fy)
        back_col = _sample_bilinear(b_arr, bx, by)
        body = np.where(is_front[..., None], front_col, back_col)

        blend = max(0.0, float(params.seam_blend))
        if blend > 0.5:
            d_seam = np.minimum(np.minimum(a, np.abs(a - 256.0)), 512.0 - a)
            w_seam = np.clip(1.0 - d_seam / blend, 0.0, 1.0) * 0.5
            f_edge = _sample_bilinear(f_arr, np.where(a < 128.0, 0.5, fw - 1.5), fy)
            b_edge = _sample_bilinear(b_arr, np.where(a < 128.0, bw - 1.5, 0.5), by)
            seam_mix = 0.5 * f_edge + 0.5 * b_edge
            body = body * (1.0 - w_seam[..., None]) + seam_mix * w_seam[..., None]
        out[rows, cols] = body

    # 2. SHORTS (v 90..160, u 0..456)
    g = _grid(out_w, out_h, 0.0, 456.0, 90.0, 160.0)
    if g is not None:
        rows, cols, uu, vv = g
        shorts_arr = np.empty((uu.shape[0], uu.shape[1], 3), dtype=np.float32)
        shorts_arr[:] = np.array(params.shorts_color, dtype=np.float32)
        tv = (vv - 90.0) / 70.0
        shorts_arr *= (1.03 - 0.07 * tv)[..., None]
        accent = np.array(params.shorts_accent, dtype=np.float32)
        if params.shorts_style == "side_stripe":
            stripe_mask = (np.abs(uu - 42.0) < 9.0) | (np.abs(uu - 270.0) < 9.0)
            shorts_arr[stripe_mask] = accent
        elif params.shorts_style == "hem_trim":
            shorts_arr[vv >= 152.0] = accent
        shorts_im = Image.fromarray(np.clip(shorts_arr, 0, 255).astype(np.uint8), "RGB")
        shorts_im = _apply_stickers(shorts_im, slot.stickers, "shorts")
        out[rows, cols] = np.asarray(shorts_im, dtype=np.float32)

    # 3. SLEEVES (v 160..256, u 0..389)
    for u0, u1, side, zone_name in ((0.0, 195.0, "left", "sleeve_l"), (195.0, 389.0, "right", "sleeve_r")):
        g = _grid(out_w, out_h, u0, u1, 160.0, 256.0)
        if g is None:
            continue
        rows, cols, uu, vv = g
        tv = np.clip((vv - 160.0) / 92.0, 0.0, 1.0)
        if params.sleeve_mode == "from_front" and f_trim is not None:
            patch = _extract_sleeve_patch(f_trim, side, dom_color)
            p_arr = np.asarray(patch, dtype=np.float32)
            ph, pw = p_arr.shape[:2]
            tu = (uu - u0) / (u1 - u0)
            tu_sym = 1.0 - np.abs(2.0 * tu - 1.0)
            px = np.clip(tu_sym * (pw - 1.0), 0.0, pw - 1.0)
            py = np.clip(tv * (ph - 1.0), 0.0, ph - 1.0)
            sl_arr = _sample_bilinear(p_arr, px, py)
        else:
            sl_arr = np.empty((uu.shape[0], uu.shape[1], 3), dtype=np.float32)
            sl_arr[:] = np.array(params.sleeve_color, dtype=np.float32)
            sl_arr *= (0.98 + 0.04 * tv)[..., None]
            if params.cuff_height > 0.005:
                sl_arr[tv <= params.cuff_height] = np.array(params.cuff_color, dtype=np.float32)
        sl_im = Image.fromarray(np.clip(sl_arr, 0, 255).astype(np.uint8), "RGB")
        sl_im = _apply_stickers(sl_im, slot.stickers, zone_name)
        out[rows, cols] = np.asarray(sl_im, dtype=np.float32)

    # 4. SOCKS (v 160..256, u 389..512)
    g = _grid(out_w, out_h, 389.0, 512.0, 160.0, 256.0)
    if g is not None:
        rows, cols, uu, vv = g
        socks_arr = np.empty((uu.shape[0], uu.shape[1], 3), dtype=np.float32)
        socks_arr[:] = np.array(params.socks_color, dtype=np.float32)
        tu = (512.0 - uu) / (512.0 - 389.0)
        accent = np.array(params.socks_accent, dtype=np.float32)
        if params.socks_style == "top_band":
            socks_arr[(tu >= 0.04) & (tu <= 0.20)] = accent
        elif params.socks_style == "double_band":
            socks_arr[((tu >= 0.04) & (tu <= 0.13)) | ((tu >= 0.18) & (tu <= 0.27))] = accent
        out[rows, cols] = socks_arr

    all_png = Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGB")
    all_png = _apply_uv_overlays(all_png, slot)
    return all_png, f_torso, b_torso, f_trim, b_trim


def build_quick_kit(
    front_img: Image.Image,
    back_img: Optional[Image.Image],
    params: QuickKitParams,
) -> Tuple[Image.Image, Image.Image, Optional[Image.Image]]:
    """Backwards-compatible helper for photo-based Quick Kit generation."""
    params.source_mode = "photo"
    slot = KitSlotState(params=params, front_photo=front_img, back_photo=back_img)
    all_png, _, _, f_trim, b_trim = build_kit_from_slot(slot)
    assert f_trim is not None
    return all_png, f_trim, b_trim


def draw_template_guides(all_png: Image.Image) -> Image.Image:
    im = all_png.convert("RGBA")
    overlay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    w, h = im.size
    sx, sy = w / 512.0, h / 256.0

    def rect(u0, v0, u1, v1, color, label):
        box = (int(u0 * sx), int(v0 * sy), int(u1 * sx), int(v1 * sy))
        d.rectangle(box, outline=color, width=max(2, w // 300))
        d.text((box[0] + 8, box[1] + 6), label, fill=color)

    rect(29.5, 0, 285.5, 90, (0, 255, 160, 220), "FRONT")
    rect(285.5, 0, 512, 90, (255, 220, 60, 220), "BACK")
    rect(0, 0, 29.5, 90, (255, 220, 60, 220), "B")
    rect(0, 90, 228, 160, (90, 190, 255, 220), "SHORTS L")
    rect(228, 90, 456, 160, (90, 190, 255, 220), "SHORTS R")
    rect(0, 160, 195, 256, (255, 120, 210, 220), "SLEEVE L")
    rect(195, 160, 389, 256, (255, 120, 210, 220), "SLEEVE R")
    rect(389, 160, 512, 256, (255, 170, 60, 220), "SOCKS")
    return Image.alpha_composite(im, overlay).convert("RGB")


def draw_crop_overlay(trimmed_img: Image.Image, crop: CropBox, show_sleeves: bool = False) -> Image.Image:
    im = trimmed_img.convert("RGBA")
    overlay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    w, h = im.size
    b = crop.clamped()
    x0, y0, x1, y1 = int(b.left * w), int(b.top * h), int(b.right * w), int(b.bottom * h)
    lw = max(2, min(w, h) // 120)
    d.rectangle((x0, y0, x1, y1), outline=(0, 240, 150, 240), width=lw)
    if show_sleeves:
        d.rectangle((0, int(h * 0.08), int(w * 0.25), int(h * 0.48)), outline=(255, 120, 210, 220), width=lw)
        d.rectangle((int(w * 0.75), int(h * 0.08), w - 1, int(h * 0.48)), outline=(255, 120, 210, 220), width=lw)
    return Image.alpha_composite(im, overlay).convert("RGB")


# ------------------------------------------------------------------ Mini-kit renderer (Kitserver kserv_std.cpp)
_MINI_POLYS = (
    ((21, 0, 75, 0), (42, 0, 130, 0), (21, 8, 75, 8), (55, 8, 157, 8), (21, 78, 75, 90), (55, 78, 157, 90)),
    ((89, 0, 240, 0), (68, 0, 185, 0), (89, 8, 240, 8), (55, 8, 157, 8), (89, 78, 240, 90), (55, 78, 157, 90)),
    ((21, 0, 75, 200), (38, 14, 190, 200), (-3, 25, 75, 160), (16, 43, 190, 160)),
    ((89, 0, 268, 200), (72, 14, 385, 200), (113, 25, 268, 160), (94, 43, 385, 160)),
    ((40, 84, 224, 90), (84, 84, 332, 90), (40, 142, 224, 160), (84, 142, 332, 160)),
    ((27, 84, 68, 90), (40, 84, 116, 90), (20, 140, 68, 160), (40, 142, 157, 160)),
    ((26, 156, 512, 215), (51, 156, 512, 239), (26, 206, 412, 215), (51, 201, 420, 239)),
)


def _draw_tri(dst: np.ndarray, alpha_mask: np.ndarray, src: np.ndarray, tri, scale: float, x_off: float):
    h, w = src.shape[:2]
    X = np.array([[(q[0] + x_off) * scale, q[1] * scale] for q in tri], dtype=np.float64)
    U = np.array([[q[2] / 512.0 * w, q[3] / 256.0 * h] for q in tri], dtype=np.float64)
    x0 = max(0, int(np.floor(X[:, 0].min())))
    y0 = max(0, int(np.floor(X[:, 1].min())))
    x1 = min(dst.shape[1] - 1, int(np.ceil(X[:, 0].max())))
    y1 = min(dst.shape[0] - 1, int(np.ceil(X[:, 1].max())))
    if x1 < x0 or y1 < y0:
        return
    m = np.array([[X[1, 0] - X[0, 0], X[2, 0] - X[0, 0]], [X[1, 1] - X[0, 1], X[2, 1] - X[0, 1]]])
    if abs(np.linalg.det(m)) < 1e-9:
        return
    inv = np.linalg.inv(m)
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
    rel = np.stack([xs - X[0, 0], ys - X[0, 1]])
    b = np.tensordot(inv, rel, axes=1)
    l1, l2 = b[0], b[1]
    inside = (l1 >= -0.01) & (l2 >= -0.01) & (l1 + l2 <= 1.01)
    uu = U[0, 0] + l1 * (U[1, 0] - U[0, 0]) + l2 * (U[2, 0] - U[0, 0])
    vv = U[0, 1] + l1 * (U[1, 1] - U[0, 1]) + l2 * (U[2, 1] - U[0, 1])
    col = _sample_bilinear(src, uu, vv)
    dst[y0:y1 + 1, x0:x1 + 1][inside] = col[inside]
    alpha_mask[y0:y1 + 1, x0:x1 + 1][inside] = 255


def render_mini_kit(all_png: Image.Image, scale: float = 2.0) -> Image.Image:
    src = np.asarray(all_png.convert("RGB"), dtype=np.float32)
    x_off = 8.0
    w = int(round(126 * scale))
    h = int(round(214 * scale))
    dst = np.zeros((h, w, 3), dtype=np.float32)
    alpha = np.zeros((h, w), dtype=np.uint8)
    for strip in _MINI_POLYS:
        for i in range(len(strip) - 2):
            _draw_tri(dst, alpha, src, (strip[i], strip[i + 1], strip[i + 2]), scale, x_off)
    rgba = np.dstack([np.clip(dst + 0.5, 0, 255).astype(np.uint8), alpha])
    return Image.fromarray(rgba, "RGBA")


def hex_rgb(c: RGB) -> str:
    return "%02X%02X%02X" % (int(c[0]), int(c[1]), int(c[2]))


def detect_kit_colors(all_png: Image.Image) -> Tuple[RGB, RGB]:
    w, h = all_png.size
    sx, sy = w / 512.0, h / 256.0
    shirt_crop = np.asarray(
        all_png.convert("RGB").crop((int(100 * sx), int(20 * sy), int(215 * sx), int(80 * sy)))
    ).reshape(-1, 3)
    shorts_crop = np.asarray(
        all_png.convert("RGB").crop((int(10 * sx), int(100 * sy), int(440 * sx), int(150 * sy)))
    ).reshape(-1, 3)
    shirt = tuple(int(v) for v in np.median(shirt_crop, axis=0))
    shorts = tuple(int(v) for v in np.median(shorts_crop, axis=0))
    return shirt, shorts


_KSERV_VALUES = {
    # Exact values accepted by kitserver6 src/gdb.cpp (gdbLoadConfig). Anything else is silently ignored.
    "name.location": ("off", "top", "bottom"),
    "name.shape": ("type1", "type2", "type3"),
    "shirt.number.location": ("off", "center", "topright"),
    "shorts.number.location": ("off", "left", "right", "both"),
}
_KSERV_ALIASES = {"top": "topright", "top-right": "topright", "topRight": "topright", "centre": "center"}


def _kserv_value(key: str, value: str, default: str) -> str:
    v = (value or "").strip()
    if key == "shirt.number.location":
        v = _KSERV_ALIASES.get(v, v)
    return v if v in _KSERV_VALUES[key] else default


def generate_config_txt(all_png: Image.Image, params: QuickKitParams) -> str:
    shirt, shorts = detect_kit_colors(all_png)
    lines = [
        "# Generated by PES 6: OTPE (Off The Pitch Editor)",
        f'description = "{params.description}"',
        f"model = {int(params.model)}",
        f"collar = {'yes' if params.collar else 'no'}",
        f"name.location = {_kserv_value('name.location', params.name_location, 'top')}",
        f"name.shape = {_kserv_value('name.shape', params.name_shape, 'type1')}",
        f"shirt.number.location = {_kserv_value('shirt.number.location', params.shirt_number_location, 'off')}",
        f"shorts.number.location = {_kserv_value('shorts.number.location', params.shorts_number_location, 'left')}",
        f"radar.color = {hex_rgb(shirt)}",
        f"shorts.color = {hex_rgb(shorts)}",
    ]
    if params.generate_font_files:
        # kserv loads <kit>\font.png by fixed name (there is no "font" key in gdb.cpp); the numbers
        # texture is the file named by "numbers". shorts.num-pal.<folder> must match the kit folder name.
        lines.append('numbers = "num_back.png"')
        if params.slot_code:
            lines.append(f'shorts.num-pal.{params.slot_code} = "num_shorts.png"')
    return "\r\n".join(lines) + "\r\n"


def detect_back_color(all_png: Image.Image) -> RGB:
    """Median colour of the back torso area (where name and number are printed)."""
    w, h = all_png.size
    sx, sy = w / 512.0, h / 256.0
    crop = np.asarray(
        all_png.convert("RGB").crop((int(370 * sx), int(15 * sy), int(457 * sx), int(80 * sy)))
    ).reshape(-1, 3)
    return tuple(int(v) for v in np.median(crop, axis=0))  # type: ignore[return-value]


def _save_pes6_indexed_png(im: Image.Image, path: Path):
    """Save RGBA image as 4-bit paletted PNG (16 colors, index 0 transparent) for PES 6 kserv."""
    rgba = im.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.uint8)
    alpha = arr[:, :, 3]
    fg_mask = alpha >= 12

    # Replace transparent pixels with a representative foreground pixel so FASTOCTREE
    # does not waste one of the 15 foreground palette slots on (0, 0, 0, 0).
    fg_pixels = arr[fg_mask]
    if fg_pixels.size > 0:
        seed_rgba = fg_pixels[len(fg_pixels) // 2]
        quant_arr = np.where(fg_mask[:, :, None], arr, seed_rgba[None, None, :])
        quant_im = Image.fromarray(quant_arr.astype(np.uint8), mode="RGBA")
    else:
        quant_im = rgba

    q = quant_im.quantize(colors=15, method=Image.Quantize.FASTOCTREE)
    q_arr = np.asarray(q, dtype=np.uint8)
    raw_pal = q.getpalette("RGBA") or []
    n_q = min(15, len(raw_pal) // 4)

    out_idx = np.where(fg_mask, np.minimum(q_arr, max(0, n_q - 1)) + 1, 0).astype(np.uint8)
    pal_rgb: List[int] = [0, 0, 0]
    trns: List[int] = [0]
    for i in range(n_q):
        r, g, b, a = raw_pal[i * 4 : i * 4 + 4]
        pal_rgb.extend([int(r), int(g), int(b)])
        trns.append(int(a))
    while len(trns) < 16:
        pal_rgb.extend([0, 0, 0])
        trns.append(255)

    out_im = Image.fromarray(out_idx, mode="P")
    out_im.putpalette(pal_rgb)
    out_im.save(path, format="PNG", bits=4, transparency=bytes(trns))


_PES6_SHORTS_ALPHA_RAMP = (21, 36, 55, 71, 85, 108, 128, 151, 166, 185, 204, 218, 234, 255)


def _save_pes6_shorts_pal_png(im: Image.Image, fill_color: RGB, path: Path):
    """Save 256x128 4-bit paletted PNG with canonical PES 6 16-entry alpha ramp for shorts.num-pal."""
    rgba = im.convert("RGBA")
    alpha = np.asarray(rgba, dtype=np.uint8)[:, :, 3]
    ramp = np.array(_PES6_SHORTS_ALPHA_RAMP, dtype=np.int16)

    # Map alpha < 12 -> index 0 (transparent), >= 12 -> nearest ramp index in 2..15
    diffs = np.abs(alpha[:, :, None].astype(np.int16) - ramp[None, None, :])
    ramp_idx = np.argmin(diffs, axis=2).astype(np.uint8) + 2
    out_idx = np.where(alpha < 12, 0, ramp_idx).astype(np.uint8)

    fr, fg, fb = int(fill_color[0]), int(fill_color[1]), int(fill_color[2])
    pal_rgb: List[int] = [fr, fg, fb, 255, 255, 255]
    trns: List[int] = [0, 0]
    for a in _PES6_SHORTS_ALPHA_RAMP:
        pal_rgb.extend([fr, fg, fb])
        trns.append(int(a))

    out_im = Image.fromarray(out_idx, mode="P")
    out_im.putpalette(pal_rgb)
    out_im.save(path, format="PNG", bits=4, transparency=bytes(trns))


# 16-step alpha ramp used by real patch name fonts / back numbers (GDB Manager style):
# index 0 transparent, indices 1..15 = the SAME colour with increasing alpha.
_PES6_GLYPH_ALPHA_RAMP = tuple(int(round(255 * i / 15.0)) for i in range(1, 16))


def _save_pes6_mono_ramp_png(im: Image.Image, fill_color: RGB, path: Path):
    """Save a glyph sheet (font.png / num_back.png) exactly like real PECH / Den Patch kits.

    Every real patch `font.png` / `num_back.png` checked (2026-12-04) is ONE colour + a 16-step alpha
    ramp. OTPE <= 0.0.15 quantized fill + outline + anti-aliased edges into 15 mixed colours with random
    alpha; in-game the contrasting outline/edge entries turn into blobs and names become unreadable
    (white name with dark outline on Brujas de Salamanca, black with white outline on Colchagua).
    Only the alpha (coverage) of `im` is used; the colour is `fill_color`.
    """
    alpha = np.asarray(im.convert("RGBA"), dtype=np.uint8)[:, :, 3].astype(np.int16)
    ramp = np.array(_PES6_GLYPH_ALPHA_RAMP, dtype=np.int16)
    diffs = np.abs(alpha[:, :, None] - ramp[None, None, :])
    idx = np.argmin(diffs, axis=2).astype(np.uint8) + 1
    out_idx = np.where(alpha < 12, 0, idx).astype(np.uint8)
    fr, fg, fb = (int(fill_color[0]), int(fill_color[1]), int(fill_color[2]))
    pal_rgb: List[int] = [fr, fg, fb] * 16
    trns = bytes([0, *_PES6_GLYPH_ALPHA_RAMP])
    out_im = Image.fromarray(out_idx, mode="P")
    out_im.putpalette(pal_rgb)
    out_im.save(path, format="PNG", bits=4, transparency=trns)


def _mono_glyph_params(params: QuickKitParams) -> QuickKitParams:
    """Copy of params for name/number sheets: single colour, no outline (outlines can't survive 16 colours)."""
    return replace(params, font_outline_width=0)


LAST_EXPORT_NOTES: List[str] = []


def export_kit_folder(out_dir: Path, all_png: Image.Image, params: QuickKitParams) -> Tuple[Path, Path]:
    """Export all.png, config.txt, and optionally font/number PNGs to out_dir with backups.

    Notes about automatic fixes (e.g. number colour equal to the shirt) are left in LAST_EXPORT_NOTES.
    """
    LAST_EXPORT_NOTES.clear()
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    png_path = out_dir / "all.png"
    cfg_path = out_dir / "config.txt"

    targets = [png_path, cfg_path]
    if params.generate_font_files:
        targets.extend([out_dir / "font.png", out_dir / "num_back.png", out_dir / "num_shorts.png"])

    for p in targets:
        if p.exists():
            shutil.copy2(p, p.with_name(f"{p.name}.bak-{stamp}"))

    all_png.convert("RGBA").save(png_path, format="PNG")
    # write_bytes: write_text() in text mode on Windows turns "\r\n" into "\r\r\n" (blank line after every key).
    cfg_path.write_bytes(generate_config_txt(all_png, params).encode("windows-1252", errors="replace"))

    if params.generate_font_files:
        back_params = replace(params)
        note = ensure_number_contrast(back_params, detect_back_color(all_png))
        if note:
            LAST_EXPORT_NOTES.append("Back: " + note)
        if params.font_outline_width > 0:
            LAST_EXPORT_NOTES.append(
                "Back name/number exported without outline: PES 6 uses 1 colour + transparency (16 levels); "
                "an outline in another colour shows up as blotches and the name becomes unreadable."
            )
        mono = _mono_glyph_params(back_params)
        _save_pes6_mono_ramp_png(render_font_png(mono), mono.font_fill_color, out_dir / "font.png")
        _save_pes6_mono_ramp_png(render_numbers_png(mono, (256, 128)), mono.font_fill_color, out_dir / "num_back.png")

        shorts_params = replace(params)
        note = ensure_number_contrast(shorts_params, detect_kit_colors(all_png)[1])
        if note:
            LAST_EXPORT_NOTES.append("Shorts: " + note)
        _save_pes6_shorts_pal_png(
            render_numbers_png(_mono_glyph_params(shorts_params), (256, 128)), shorts_params.font_fill_color,
            out_dir / "num_shorts.png",
        )

    return png_path, cfg_path


def export_team_slots(team_dir: Path, slots: List[KitSlotState]) -> Dict[str, Path]:
    """Export all uniform slots (pa, pb, ga, gb, ...) into subdirectories of team_dir."""
    exported: Dict[str, Path] = {}
    for slot in slots:
        all_png, _, _, _, _ = build_kit_from_slot(slot)
        sub = team_dir / slot.params.slot_code
        export_kit_folder(sub, all_png, slot.params)
        exported[slot.params.slot_code] = sub
    return exported


def _extract_torso_from_all(all_png: Image.Image, is_back: bool = False) -> Image.Image:
    """Extract a 2D front or back torso preview from a PES 6 all.png texture."""
    w, h = all_png.size
    arr = np.asarray(all_png.convert("RGB"), dtype=np.float32)
    u_center = 413.5 if is_back else 157.5
    u_vals = (np.linspace(u_center - 105.0, u_center + 105.0, DESIGN_W) % 512.0) * (w / 512.0)
    v_vals = np.linspace(0.0, 90.0, DESIGN_H) * (h / 256.0)
    uu, vv = np.meshgrid(u_vals, v_vals)
    sampled = _sample_bilinear(arr, np.clip(uu, 0.0, w - 1.0), np.clip(vv, 0.0, h - 1.0))
    return Image.fromarray(np.clip(sampled + 0.5, 0, 255).astype(np.uint8), "RGB")


def _apply_uv_overlays(all_png: Image.Image, slot: KitSlotState) -> Image.Image:
    """Composite 3D freehand UV paint and 3D-placed UV stickers onto all_png."""
    has_paint = slot.uv_paint is not None and slot.uv_paint.getbbox() is not None
    visible_stickers = [st for st in slot.uv_stickers if st.visible]
    if not has_paint and not visible_stickers:
        return all_png

    comp = all_png.convert("RGBA")
    w, h = comp.size

    if has_paint and slot.uv_paint is not None:
        paint_layer = slot.uv_paint if slot.uv_paint.size == (w, h) else slot.uv_paint.resize((w, h), Image.Resampling.LANCZOS)
        comp.alpha_composite(paint_layer)

    sx = w / 512.0
    sy = h / 256.0
    for st in visible_stickers:
        target_w = max(8, int(round(st.size_u * sx)))
        aspect = st.image.height / max(1, st.image.width)
        target_h = max(8, int(round(target_w * aspect * (sy / sx) * (512.0 / 256.0) * 0.5)))
        # Keep visual proportions balanced on PES 6 shirt/shorts/socks UV aspect
        if st.part_group == "socks":
            target_h = max(8, int(round(target_w * aspect)))
        else:
            target_h = max(8, int(round(target_w * aspect * 0.55)))
        stamp = st.image.convert("RGBA").resize((target_w, target_h), Image.Resampling.LANCZOS)
        if abs(st.rotation) > 0.1:
            stamp = stamp.rotate(-st.rotation, resample=Image.Resampling.BICUBIC, expand=True)
        cx = int(round(st.u_pes6 * sx))
        cy = int(round(st.v_pes6 * sy))
        px = cx - stamp.width // 2
        py = cy - stamp.height // 2
        comp.alpha_composite(stamp, dest=(px, py))

    return comp.convert("RGB")


def paint_uv_brush(
    uv_paint: Image.Image,
    u_pes6: float,
    v_pes6: float,
    radius_px: int,
    color: Tuple[int, int, int, int],
    erase: bool = False,
):
    """Paint or erase a circular brush dab on the 1024x1024 UV paint layer."""
    paint_uv_stroke(uv_paint, u_pes6, v_pes6, u_pes6, v_pes6, radius_px, color, erase=erase)


def paint_uv_stroke(
    uv_paint: Image.Image,
    u0: float,
    v0: float,
    u1: float,
    v1: float,
    radius_px: int,
    color: Tuple[int, int, int, int],
    erase: bool = False,
):
    """Paint or erase a smooth continuous stroke between (u0, v0) and (u1, v1) in PES 6 UV space."""
    w, h = uv_paint.size
    du = u1 - u0
    dv = v1 - v0
    # Avoid drawing a giant line across UV wrap seams (u=0..512)
    if abs(du) > 90.0 or abs(dv) > 55.0:
        u0, v0 = u1, v1
        du, dv = 0.0, 0.0

    r_x = max(1, int(round(radius_px)))
    r_y = max(1, int(round(radius_px * 0.65)))
    draw = ImageDraw.Draw(uv_paint)
    fill = (0, 0, 0, 0) if erase else color

    dist_px = math.hypot(du * (w / 512.0), dv * (h / 256.0))
    steps = max(1, int(math.ceil(dist_px / max(1.0, radius_px * 0.35))))
    for i in range(steps + 1):
        t = i / float(steps)
        cx = int(round(((u0 + du * t) / 512.0) * w))
        cy = int(round(((v0 + dv * t) / 256.0) * h))
        draw.ellipse((cx - r_x, cy - r_y, cx + r_x, cy + r_y), fill=fill)


def sticker_uv_bbox(st: UVStickerLayer) -> Tuple[float, float, float, float]:
    """Return (u_min, v_min, u_max, v_max) in PES 6 512x256 units for a UVStickerLayer."""
    aspect = st.image.height / max(1, st.image.width)
    half_u = max(4.0, st.size_u * 0.5)
    # Visual aspect ratio in PES 6 UV coordinates (1024x1024 -> sx=2, sy=4)
    if st.part_group == "socks":
        half_v = half_u * aspect * 0.5
    else:
        half_v = half_u * aspect * 0.55
    return (st.u_pes6 - half_u, st.v_pes6 - half_v, st.u_pes6 + half_u, st.v_pes6 + half_v)


def hit_test_uv_sticker(
    stickers: List[UVStickerLayer],
    u_pes6: float,
    v_pes6: float,
    selected_idx: int = -1,
) -> Tuple[int, str]:
    """Hit-test UV stickers and selection handles.

    Returns (sticker_index, action) where action is 'resize' | 'rotate' | 'move' | 'none'.
    """
    if 0 <= selected_idx < len(stickers) and stickers[selected_idx].visible:
        st = stickers[selected_idx]
        u0, v0, u1, v1 = sticker_uv_bbox(st)
        tol_u = max(4.5, (u1 - u0) * 0.16)
        tol_v = max(3.5, (v1 - v0) * 0.18)
        # Rotation handle above top center
        rot_u = st.u_pes6
        rot_v = v0 - max(5.0, (v1 - v0) * 0.28)
        if abs(u_pes6 - rot_u) <= tol_u and abs(v_pes6 - rot_v) <= tol_v:
            return selected_idx, "rotate"
        # 4 corner resize handles
        for cu, cv in ((u0, v0), (u1, v0), (u0, v1), (u1, v1)):
            if abs(u_pes6 - cu) <= tol_u and abs(v_pes6 - cv) <= tol_v:
                return selected_idx, "resize"

    for idx in range(len(stickers) - 1, -1, -1):
        st = stickers[idx]
        if not st.visible:
            continue
        u0, v0, u1, v1 = sticker_uv_bbox(st)
        pad_u = 2.5
        pad_v = 2.0
        if (u0 - pad_u) <= u_pes6 <= (u1 + pad_u) and (v0 - pad_v) <= v_pes6 <= (v1 + pad_v):
            return idx, "move"
    return -1, "none"


def import_part_texture(slot: KitSlotState, part_group: str, img: Image.Image, current_all: Optional[Image.Image] = None):
    """Import an external PNG/JPG texture onto the full kit or an isolated garment UV region."""
    w = slot.params.out_w
    h = slot.params.out_h
    if part_group == "full":
        slot.base_all_image = img.convert("RGB").resize((w, h), Image.Resampling.LANCZOS)
        slot.params.source_mode = "base_texture"
        return

    base = (current_all or slot.base_all_image)
    if base is None:
        base_all = Image.new("RGB", (w, h), slot.params.base_color)
    else:
        base_all = base.convert("RGB").resize((w, h), Image.Resampling.LANCZOS)

    sx, sy = w / 512.0, h / 256.0
    src = img.convert("RGB")
    if part_group == "shirt":
        # Paste onto torso (v 0..90) and sleeves (v 160..256, u 0..389)
        torso_h = int(round(90.0 * sy))
        base_all.paste(src.resize((w, torso_h), Image.Resampling.LANCZOS), (0, 0))
        sl_w = int(round(389.0 * sx))
        sl_y = int(round(160.0 * sy))
        base_all.paste(src.resize((sl_w, h - sl_y), Image.Resampling.LANCZOS), (0, sl_y))
    elif part_group == "shorts":
        sh_w = int(round(456.0 * sx))
        sh_y0 = int(round(90.0 * sy))
        sh_y1 = int(round(160.0 * sy))
        base_all.paste(src.resize((sh_w, sh_y1 - sh_y0), Image.Resampling.LANCZOS), (0, sh_y0))
    elif part_group == "socks":
        sk_x0 = int(round(389.0 * sx))
        sk_y0 = int(round(160.0 * sy))
        base_all.paste(src.resize((w - sk_x0, h - sk_y0), Image.Resampling.LANCZOS), (sk_x0, sk_y0))

    slot.base_all_image = base_all
    slot.params.source_mode = "base_texture"


def render_3d_preview_texture(
    all_png: Image.Image,
    params: QuickKitParams,
    show_numbers: bool = True,
    stickers: Optional[List[UVStickerLayer]] = None,
    selected_sticker_idx: int = -1,
) -> Image.Image:
    """Return an RGBA texture for the 3D viewer with live name/number and selection gizmo overlaid."""
    tex = all_png.convert("RGBA")
    w, h = tex.size
    sx, sy = w / 512.0, h / 256.0
    draw = ImageDraw.Draw(tex)

    if stickers and 0 <= selected_sticker_idx < len(stickers) and stickers[selected_sticker_idx].visible:
        st = stickers[selected_sticker_idx]
        u0, v0, u1, v1 = sticker_uv_bbox(st)
        x0, y0, x1, y1 = int(u0 * sx), int(v0 * sy), int(u1 * sx), int(v1 * sy)
        gizmo_col = (56, 189, 248, 255)
        draw.rectangle((x0, y0, x1, y1), outline=gizmo_col, width=max(2, int(round(1.5 * sx))))
        # 4 corner resize handles
        hr = max(4, int(round(2.6 * sx)))
        for cx, cy in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
            draw.rectangle((cx - hr, cy - hr, cx + hr, cy + hr), fill=(255, 255, 255, 255), outline=gizmo_col, width=2)
        # Top rotation handle
        rx = (x0 + x1) // 2
        ry = y0 - max(14, int(round((y1 - y0) * 0.28)))
        draw.line((rx, y0, rx, ry), fill=gizmo_col, width=2)
        draw.ellipse((rx - hr, ry - hr, rx + hr, ry + hr), fill=(250, 204, 21, 255), outline=gizmo_col, width=2)

    if not show_numbers:
        return tex

    fill_col = (*params.font_fill_color, 255)
    out_col = (*params.font_outline_color, 255)
    stroke_w = max(0, int(params.font_outline_width))

    # 1. Back name (u centered at 413.5)
    if params.name_location != "off" and params.sample_name.strip():
        name_txt = params.sample_name.strip().upper()[:14]
        name_font = _load_font(params.font_path, max(12, int(round(13 * sy))))
        name_v = 17.0 if params.name_location == "top" else 74.0
        if params.name_shape in ("type2", "type3") and len(name_txt) > 1:
            arc_amp = 4.5 if params.name_shape == "type2" else 7.5
            total_span = min(115.0, len(name_txt) * 10.5)
            for idx, ch in enumerate(name_txt):
                frac = (idx / max(1, len(name_txt) - 1)) * 2.0 - 1.0  # -1..1
                ch_u = 413.5 + frac * (total_span * 0.5)
                ch_v = name_v + (frac * frac) * arc_amp
                draw.text(
                    (int(ch_u * sx), int(ch_v * sy)),
                    ch,
                    font=name_font,
                    fill=fill_col,
                    stroke_width=stroke_w,
                    stroke_fill=out_col,
                    anchor="mm",
                )
        else:
            draw.text(
                (int(413.5 * sx), int(name_v * sy)),
                name_txt,
                font=name_font,
                fill=fill_col,
                stroke_width=stroke_w,
                stroke_fill=out_col,
                anchor="mm",
            )

    # 2. Back shirt number (u centered at 413.5)
    num_txt = (params.sample_number.strip() or "10")[:2]
    if True:  # back number is always printed in-game (shirt.number.location = front number only)
        num_font = _load_font(params.font_path, max(24, int(round(36 * sy))))
        num_v = 48.0
        draw.text(
            (int(413.5 * sx), int(num_v * sy)),
            num_txt,
            font=num_font,
            fill=fill_col,
            stroke_width=max(1, stroke_w),
            stroke_fill=out_col,
            anchor="mm",
        )

    # 3. Shorts number (left leg u=114, right leg u=342, or front-outer sides)
    if params.shorts_number_location != "off":
        sh_font = _load_font(params.font_path, max(14, int(round(16 * sy))))
        sh_v = 142.0
        if params.shorts_number_location in ("left", "both"):
            draw.text(
                (int(306.0 * sx), int(sh_v * sy)),
                num_txt,
                font=sh_font,
                fill=fill_col,
                stroke_width=max(1, stroke_w),
                stroke_fill=out_col,
                anchor="mm",
            )
        if params.shorts_number_location in ("right", "both"):
            draw.text(
                (int(78.0 * sx), int(sh_v * sy)),
                num_txt,
                font=sh_font,
                fill=fill_col,
                stroke_width=max(1, stroke_w),
                stroke_fill=out_col,
                anchor="mm",
            )

    return tex
