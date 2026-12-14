"""Bidirectional PES 6 Kit Transformer: Human-readable Photoshop Sheet <-> PES 6 Kitserver `all.png`.

Sheet layout (2048 x 1536 PNG, fixed template resolution):
  The transformer memorizes the exact interior span [x_left(y), x_right(y)] of every garment
  silhouette at 2048x1536 (with a 4px inner safety inset so dark template borders/anti-aliasing
  never bleed into PES 6 `all.png`). No edge guessing, no stretched shoulder bars, and full
  1:1 chest/logo scale.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

SHEET_W = 2048
SHEET_H = 1536

# Fixed boxes (x0, y0, x1, y1) on the 2048x1536 sheet
SHEET_BOXES: Dict[str, Tuple[int, int, int, int]] = {
    "front": (64, 88, 960, 888),
    "back": (1088, 88, 1984, 888),
    "sleeve_l": (64, 984, 480, 1464),
    "sleeve_r": (544, 984, 960, 1464),
    "shorts": (1088, 984, 1504, 1464),
    "socks": (1568, 984, 1984, 1464),
}

BOX_TITLES: Dict[str, str] = {
    "front": "SHIRT FRONT  (Collar up / Hem down)",
    "back": "SHIRT BACK  (Collar up / Hem down)",
    "sleeve_l": "LEFT SLEEVE (Shoulder ↑ / Cuff ↓)",
    "sleeve_r": "RIGHT SLEEVE (Shoulder ↑ / Cuff ↓)",
    "shorts": "SHORTS (Waist ↑ / Hem ↓)",
    "socks": "SOCKS (Top ↑ / Foot ↓)",
}

SHEET_BG_RGB = (26, 30, 38)


def _load_ui_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for p in ("C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"):
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _garment_polygon(key: str, w: int, h: int) -> List[Tuple[int, int]]:
    """Exact memorized garment silhouette polygon in local box coordinates (0..w, 0..h)."""
    def pt(nx: float, ny: float) -> Tuple[int, int]:
        return (int(round(nx * w)), int(round(ny * h)))

    if key == "front":
        return [
            pt(0.35, 0.02), pt(0.41, 0.09), pt(0.50, 0.12), pt(0.59, 0.09), pt(0.65, 0.02),
            pt(0.84, 0.06), pt(0.95, 0.14),
            pt(0.92, 0.28), pt(0.88, 0.38),
            pt(0.87, 0.65), pt(0.90, 0.96),
            pt(0.70, 0.98), pt(0.50, 0.985), pt(0.30, 0.98),
            pt(0.10, 0.96), pt(0.13, 0.65),
            pt(0.12, 0.38), pt(0.08, 0.28),
            pt(0.05, 0.14), pt(0.16, 0.06),
        ]
    if key == "back":
        return [
            pt(0.34, 0.02), pt(0.42, 0.05), pt(0.50, 0.06), pt(0.58, 0.05), pt(0.66, 0.02),
            pt(0.84, 0.06), pt(0.95, 0.14),
            pt(0.92, 0.28), pt(0.88, 0.38),
            pt(0.87, 0.65), pt(0.90, 0.96),
            pt(0.70, 0.98), pt(0.50, 0.985), pt(0.30, 0.98),
            pt(0.10, 0.96), pt(0.13, 0.65),
            pt(0.12, 0.38), pt(0.08, 0.28),
            pt(0.05, 0.14), pt(0.16, 0.06),
        ]
    if key in ("sleeve_l", "sleeve_r"):
        return [
            pt(0.28, 0.06), pt(0.50, 0.02), pt(0.72, 0.06),
            pt(0.90, 0.22), pt(0.94, 0.44),
            pt(0.86, 0.96), pt(0.50, 0.97), pt(0.14, 0.96),
            pt(0.06, 0.44), pt(0.10, 0.22),
        ]
    if key == "shorts":
        return [
            pt(0.12, 0.04), pt(0.88, 0.04),
            pt(0.92, 0.24), pt(0.96, 0.62), pt(0.95, 0.94),
            pt(0.56, 0.95), pt(0.52, 0.60), pt(0.50, 0.56), pt(0.48, 0.60), pt(0.44, 0.95),
            pt(0.05, 0.94), pt(0.04, 0.62), pt(0.08, 0.24),
        ]
    # socks
    return [
        pt(0.26, 0.03), pt(0.74, 0.03),
        pt(0.76, 0.24), pt(0.74, 0.48), pt(0.68, 0.68),
        pt(0.84, 0.80), pt(0.90, 0.89), pt(0.85, 0.96), pt(0.56, 0.97),
        pt(0.28, 0.95), pt(0.20, 0.87), pt(0.26, 0.74),
        pt(0.26, 0.54), pt(0.22, 0.30),
    ]


@lru_cache(maxsize=16)
def _garment_mask(key: str, w: int, h: int) -> np.ndarray:
    m = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(m)
    d.polygon(_garment_polygon(key, w, h), fill=255)
    return np.asarray(m) > 127


@lru_cache(maxsize=16)
def _memorized_row_spans(key: str, w: int, h: int, inset: int = 4) -> Tuple[int, int, np.ndarray, np.ndarray]:
    """Precompute and memorize exact interior (x_left[y], x_right[y]) for each row of a garment silhouette.

    For front/back shirts, rows above the collar dip have two disconnected shoulder islands;
    for those top collar rows, we bridge cleanly from left shoulder inner edge to right shoulder inner edge
    using the nearest solid shoulder column, and clamp y_min right below the collar tip so no dark neck hole
    ever enters the texture!
    """
    mask = _garment_mask(key, w, h)
    # Find rows where the silhouette is a single continuous horizontal span (no collar cutout or shorts split)
    x_left = np.zeros(h, dtype=np.float32)
    x_right = np.full(h, w - 1, dtype=np.float32)
    valid_row = np.zeros(h, dtype=bool)

    for y in range(h):
        xs = np.where(mask[y])[0]
        if xs.size < 16:
            continue
        # Check if there is an interior gap (collar notch on shirt, inseam gap on shorts)
        gaps = np.where(np.diff(xs) > 2)[0]
        if gaps.size == 0:
            l = min(w - 2, int(xs[0]) + inset)
            r = max(l + 2, int(xs[-1]) - inset)
            x_left[y] = l
            x_right[y] = r
            valid_row[y] = True

    if not np.any(valid_row):
        return 0, h - 1, x_left, x_right

    ys = np.where(valid_row)[0]
    y_min = int(ys[0]) + inset
    y_max = int(ys[-1]) - inset

    # Fill any rows outside valid_row by clamping to nearest valid row
    for y in range(h):
        if not valid_row[y]:
            ny = ys[np.argmin(np.abs(ys - y))]
            x_left[y] = x_left[ny]
            x_right[y] = x_right[ny]

    return y_min, max(y_min + 2, y_max), x_left, x_right


def _unwrap_silhouette_to_rect(part_img: Image.Image, key: str, out_w: int, out_h: int) -> Image.Image:
    """Sample strictly inside the memorized garment silhouette borders into a clean full-bleed rectangle.

    - Zero background pixels ever enter the result.
    - Shoulder trims, sleeves, shorts legs, and sock stripes stay crisp and undistorted.
    """
    arr = np.asarray(part_img.convert("RGB"), dtype=np.float32)
    h, w = arr.shape[:2]

    if key == "front" or key == "back":
        # Sample strictly inside the straight interior torso width (0.13..0.87) so crests, brands,
        # and sponsors NEVER curve or distort with the armhole/waist silhouette!
        mask = _garment_mask(key, w, h)
        y_min_cont, y_max, _, _ = _memorized_row_spans(key, w, h, inset=6)
        any_rows = np.where(np.any(mask, axis=1))[0]
        y_top = int(any_rows[0]) + 6 if any_rows.size else y_min_cont

        ty = np.linspace(0.0, 1.0, out_h, dtype=np.float32)
        tx = np.linspace(0.0, 1.0, out_w, dtype=np.float32)
        xx_t, yy_t = np.meshgrid(tx, ty)

        xl_const = 0.13 * w
        xr_const = 0.87 * w
        sx = xl_const + xx_t * (xr_const - xl_const)
        sy = y_top + yy_t * (y_max - y_top)

        # Precompute safe interior vertical bounds [y_first[col], y_last[col]] with 7px inset
        # so the collar cutout never leaks a single dark or anti-aliased pixel!
        y_first = np.full(w, float(y_min_cont + 2), dtype=np.float32)
        y_last = np.full(w, float(y_max), dtype=np.float32)
        for col in range(w):
            col_ys = np.where(mask[:, col])[0]
            if col_ys.size > 14:
                y_first[col] = float(col_ys[0]) + 7.0
                y_last[col] = float(col_ys[-1]) - 6.0

        sx_i = np.clip(np.round(sx).astype(int), 0, w - 1)
        sy = np.clip(sy, y_first[sx_i], y_last[sx_i])

        sampled = _sample_bilinear(arr, sx, sy)
        return Image.fromarray(np.clip(sampled + 0.5, 0, 255).astype(np.uint8), "RGB")

    if key in ("sleeve_l", "sleeve_r"):
        y_min, y_max, x_left, x_right = _memorized_row_spans(key, w, h, inset=5)
        ty = np.linspace(0.0, 1.0, out_h, dtype=np.float32)
        tx = np.linspace(0.0, 1.0, out_w, dtype=np.float32)
        xx_t, yy_t = np.meshgrid(tx, ty)
        sy = y_min + yy_t * (y_max - y_min)
        row_idx = np.clip(np.round(sy).astype(int), y_min, y_max)
        sx = x_left[row_idx] + xx_t * (x_right[row_idx] - x_left[row_idx])
        sampled = _sample_bilinear(arr, sx, sy)
        return Image.fromarray(np.clip(sampled + 0.5, 0, 255).astype(np.uint8), "RGB")

    if key == "socks":
        # Sample strictly inside the memorized sock shaft (from elastic top to ankle/foot)
        mask = _garment_mask(key, w, h)
        y_min, y_max, x_left, x_right = _memorized_row_spans(key, w, h, inset=5)
        ty = np.linspace(0.0, 1.0, out_h, dtype=np.float32)
        tx = np.linspace(0.0, 1.0, out_w, dtype=np.float32)
        xx_t, yy_t = np.meshgrid(tx, ty)
        sy = y_min + yy_t * (y_max - y_min)
        row_idx = np.clip(np.round(sy).astype(int), y_min, y_max)
        sx = x_left[row_idx] + xx_t * (x_right[row_idx] - x_left[row_idx])
        sampled = _sample_bilinear(arr, sx, sy)
        return Image.fromarray(np.clip(sampled + 0.5, 0, 255).astype(np.uint8), "RGB")

    # Shorts: unwrap left leg (x < w/2) and right leg (x >= w/2) cleanly without the center inseam gap!
    return _unwrap_shorts_leg(arr, leg="left", out_w=out_w, out_h=out_h)


def _unwrap_shorts_leg(arr: np.ndarray, leg: str, out_w: int, out_h: int) -> Image.Image:
    """Sample strictly inside either the left or right leg of the memorized shorts silhouette."""
    h, w = arr.shape[:2]
    mask = _garment_mask("shorts", w, h)
    mid = w // 2
    sub_mask = mask.copy()
    if leg == "left":
        sub_mask[:, mid:] = False
    else:
        sub_mask[:, :mid] = False

    inset = 5
    x_left = np.zeros(h, dtype=np.float32)
    x_right = np.zeros(h, dtype=np.float32)
    valid = np.zeros(h, dtype=bool)
    for y in range(h):
        xs = np.where(sub_mask[y])[0]
        if xs.size >= 16:
            l = int(xs[0]) + inset
            r = max(l + 2, int(xs[-1]) - inset)
            x_left[y] = l
            x_right[y] = r
            valid[y] = True

    ys = np.where(valid)[0]
    y_min = int(ys[0]) + inset
    y_max = int(ys[-1]) - inset
    ty = np.linspace(0.0, 1.0, out_h, dtype=np.float32)
    tx = np.linspace(0.0, 1.0, out_w, dtype=np.float32)
    xx_t, yy_t = np.meshgrid(tx, ty)
    sy = y_min + yy_t * (y_max - y_min)
    row_idx = np.clip(np.round(sy).astype(int), y_min, y_max)
    sx = x_left[row_idx] + xx_t * (x_right[row_idx] - x_left[row_idx])
    sampled = _sample_bilinear(arr, sx, sy)
    return Image.fromarray(np.clip(sampled + 0.5, 0, 255).astype(np.uint8), "RGB")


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


def generate_photoshop_template(with_subtle_guides: bool = False) -> Image.Image:
    """Create the fixed 2048x1536 Photoshop kit template PNG with memorized garment silhouettes."""
    im = Image.new("RGB", (SHEET_W, SHEET_H), SHEET_BG_RGB)
    d = ImageDraw.Draw(im)
    f_hdr = _load_ui_font(28)
    f_lbl = _load_ui_font(22)
    f_sm = _load_ui_font(18)

    d.text(
        (64, 16),
        "PES 6: OTPE — PHOTOSHOP TEMPLATE 2048x1536 (Keep this resolution; each garment outline is memorized)",
        fill=(226, 232, 240),
        font=f_hdr,
    )

    garment_fills = {
        "front": (244, 246, 249),
        "back": (244, 246, 249),
        "sleeve_l": (244, 246, 249),
        "sleeve_r": (244, 246, 249),
        "shorts": (62, 72, 92),
        "socks": (236, 240, 245),
    }

    for key, (x0, y0, x1, y1) in SHEET_BOXES.items():
        bw, bh = x1 - x0, y1 - y0
        d.rectangle((x0 - 3, y0 - 3, x1 + 3, y1 + 3), outline=(71, 85, 105), width=2)
        d.text((x0, y0 - 32), BOX_TITLES[key], fill=(147, 197, 253), font=f_lbl)
        poly = [(x0 + px, y0 + py) for px, py in _garment_polygon(key, bw, bh)]
        d.polygon(poly, fill=garment_fills[key])

    d.text(
        (64, 1486),
        "Photoshop tip: do NOT resize (2048x1536). Paint inside each garment; the program reads exactly the inside of each silhouette, without dark edges.",
        fill=(148, 163, 184),
        font=f_sm,
    )

    if with_subtle_guides:
        ov = generate_photoshop_guide_overlay()
        im = Image.alpha_composite(im.convert("RGBA"), ov).convert("RGB")

    return im


def generate_photoshop_guide_overlay() -> Image.Image:
    """Transparent PNG overlay with garment outlines, seams, and true-scale PES 6 placement guides."""
    ov = Image.new("RGBA", (SHEET_W, SHEET_H), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    f_lbl = _load_ui_font(22)
    f_sm = _load_ui_font(18)

    for key, (x0, y0, x1, y1) in SHEET_BOXES.items():
        bw, bh = x1 - x0, y1 - y0
        poly = [(x0 + px, y0 + py) for px, py in _garment_polygon(key, bw, bh)]
        od.line(poly + [poly[0]], fill=(15, 23, 42, 180), width=3)
        if key in ("sleeve_l", "sleeve_r"):
            cy = y0 + int(bh * 0.84)
            od.line([(x0 + int(bw * 0.12), cy), (x0 + int(bw * 0.88), cy)], fill=(100, 116, 139, 170), width=2)
        elif key == "shorts":
            wy = y0 + int(bh * 0.14)
            od.line([(x0 + int(bw * 0.11), wy), (x0 + int(bw * 0.89), wy)], fill=(203, 213, 225, 170), width=2)
        elif key == "socks":
            sy = y0 + int(bh * 0.18)
            od.line([(x0 + int(bw * 0.25), sy), (x0 + int(bw * 0.75), sy)], fill=(100, 116, 139, 170), width=2)

    # True-scale PES 6 placement guides on Front
    fx0, fy0, fx1, fy1 = SHEET_BOXES["front"]
    fw, fh = fx1 - fx0, fy1 - fy0
    od.rectangle((fx0 + int(fw * 0.20), fy0 + int(fh * 0.19), fx0 + int(fw * 0.40), fy0 + int(fh * 0.34)), outline=(239, 68, 68, 210), width=3)
    od.text((fx0 + int(fw * 0.22), fy0 + int(fh * 0.21)), "BRAND", fill=(239, 68, 68, 230), font=f_sm)
    od.rectangle((fx0 + int(fw * 0.60), fy0 + int(fh * 0.19), fx0 + int(fw * 0.80), fy0 + int(fh * 0.36)), outline=(239, 68, 68, 210), width=3)
    od.text((fx0 + int(fw * 0.62), fy0 + int(fh * 0.21)), "CREST", fill=(239, 68, 68, 230), font=f_sm)
    od.rectangle((fx0 + int(fw * 0.18), fy0 + int(fh * 0.40), fx0 + int(fw * 0.82), fy0 + int(fh * 0.58)), outline=(37, 99, 235, 210), width=3)
    od.text((fx0 + int(fw * 0.42), fy0 + int(fh * 0.47)), "SPONSOR", fill=(37, 99, 235, 230), font=f_lbl)

    # Placement guides on Back
    bx0, by0, bx1, by1 = SHEET_BOXES["back"]
    bw, bh = bx1 - bx0, by1 - by0
    od.rectangle((bx0 + int(bw * 0.20), by0 + int(bh * 0.14), bx0 + int(bw * 0.80), by0 + int(bh * 0.26)), outline=(16, 185, 129, 210), width=3)
    od.text((bx0 + int(bw * 0.40), by0 + int(bh * 0.18)), "NAME", fill=(16, 185, 129, 230), font=f_lbl)
    od.rectangle((bx0 + int(bw * 0.26), by0 + int(bh * 0.30), bx0 + int(bw * 0.74), by0 + int(bh * 0.68)), outline=(37, 99, 235, 210), width=3)
    od.text((bx0 + int(bw * 0.42), by0 + int(bh * 0.46)), "NUMBER", fill=(37, 99, 235, 230), font=f_lbl)

    return ov


def extract_sheet_parts(sheet_img: Image.Image) -> Dict[str, Image.Image]:
    """Extract and unwrap the 6 parts strictly from the memorized 2048x1536 silhouette interiors."""
    rgb = sheet_img.convert("RGB")
    if rgb.size != (SHEET_W, SHEET_H):
        rgb = rgb.resize((SHEET_W, SHEET_H), Image.Resampling.LANCZOS)

    out: Dict[str, Image.Image] = {}
    for key, box in SHEET_BOXES.items():
        raw_part = rgb.crop(box)
        if key in ("front", "back"):
            out[key] = _unwrap_silhouette_to_rect(raw_part, key, 512, 512)
        elif key in ("sleeve_l", "sleeve_r"):
            out[key] = _unwrap_silhouette_to_rect(raw_part, key, 384, 384)
        elif key == "socks":
            out[key] = _unwrap_silhouette_to_rect(raw_part, key, 256, 384)
        else:
            # Keep raw shorts box; left & right legs are unwrapped individually in transform_sheet_to_pes6
            out[key] = raw_part
    return out


def transform_sheet_to_pes6(
    sheet_img: Image.Image,
    out_w: int = 1024,
    out_h: int = 1024,
    seam_blend: float = 8.0,
) -> Tuple[Image.Image, Dict[str, Image.Image]]:
    """Transform an edited 2048x1536 Photoshop sheet into a clean PES 6 Kitserver `all.png`."""
    parts = extract_sheet_parts(sheet_img)
    f_arr = np.asarray(parts["front"], dtype=np.float32)
    b_arr = np.asarray(parts["back"], dtype=np.float32)
    sl_arr = np.asarray(parts["sleeve_l"], dtype=np.float32)
    sr_arr = np.asarray(parts["sleeve_r"], dtype=np.float32)
    sh_raw = np.asarray(parts["shorts"], dtype=np.float32)
    sh_leg_l = np.asarray(_unwrap_shorts_leg(sh_raw, "left", 384, 384), dtype=np.float32)
    sh_leg_r = np.asarray(_unwrap_shorts_leg(sh_raw, "right", 384, 384), dtype=np.float32)
    so_arr = np.asarray(parts["socks"], dtype=np.float32)

    dom_shirt = np.median(f_arr.reshape(-1, 3), axis=0)
    out = np.zeros((out_h, out_w, 3), dtype=np.float32)
    out[:] = dom_shirt

    # 1. SHIRT BODY (v 0..90, u 0..512): front centered u=157.5, back u=413.5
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
        body = np.where(is_front[..., None], _sample_bilinear(f_arr, fx, fy), _sample_bilinear(b_arr, bx, by))

        blend = max(0.0, float(seam_blend))
        if blend > 0.5:
            d_seam = np.minimum(np.minimum(a, np.abs(a - 256.0)), 512.0 - a)
            w_seam = np.clip(1.0 - d_seam / blend, 0.0, 1.0) * 0.5
            f_edge = _sample_bilinear(f_arr, np.where(a < 128.0, 0.5, fw - 1.5), fy)
            b_edge = _sample_bilinear(b_arr, np.where(a < 128.0, bw - 1.5, 0.5), by)
            body = body * (1.0 - w_seam[..., None]) + (0.5 * f_edge + 0.5 * b_edge) * w_seam[..., None]
        out[rows, cols] = body

    # 2. SHORTS (v 90..160, two legs: u 0..228 from left half, u 228..456 from right half)
    for leg_idx, leg_arr in ((0, sh_leg_l), (1, sh_leg_r)):
        lh, lw = leg_arr.shape[:2]
        u0 = leg_idx * 228.0
        g = _grid(out_w, out_h, u0, u0 + 228.0, 90.0, 160.0)
        if g is None:
            continue
        rows, cols, uu, vv = g
        d = ((uu - u0 - 42.0) / 228.0 + 0.5) % 1.0
        sx = np.clip(d * lw, 0.0, lw - 1.0)
        sy = np.clip(((vv - 90.0) / 70.0) * lh, 0.0, lh - 1.0)
        out[rows, cols] = _sample_bilinear(leg_arr, sx, sy)

    # 3. SLEEVES (v 160..256, u 0..195 and u 195..389; cuff at v=160, shoulder at v=252)
    for (u0, u1, arr) in ((0.0, 195.0, sl_arr), (195.0, 389.0, sr_arr)):
        ah, aw = arr.shape[:2]
        g = _grid(out_w, out_h, u0, u1, 160.0, 256.0)
        if g is None:
            continue
        rows, cols, uu, vv = g
        tu = (uu - u0) / (u1 - u0)
        tv_cuff_to_sh = np.clip((vv - 160.0) / 92.0, 0.0, 1.0)
        px = np.clip(tu * aw, 0.0, aw - 1.0)
        py = np.clip((1.0 - tv_cuff_to_sh) * ah, 0.0, ah - 1.0)
        out[rows, cols] = _sample_bilinear(arr, px, py)

    # 4. SOCKS (u 389..512, v 160..208 and v 208..256; top of sock at u=512, foot at u=389)
    so_h, so_w = so_arr.shape[:2]
    for (v0, v1) in ((160.0, 208.0), (208.0, 256.0)):
        g = _grid(out_w, out_h, 389.0, 512.0, v0, v1)
        if g is None:
            continue
        rows, cols, uu, vv = g
        t_top_to_foot = np.clip((512.0 - uu) / (512.0 - 389.0), 0.0, 1.0)
        t_around = (vv - v0) / (v1 - v0)
        px = np.clip(t_around * so_w, 0.0, so_w - 1.0)
        py = np.clip(t_top_to_foot * so_h, 0.0, so_h - 1.0)
        out[rows, cols] = _sample_bilinear(so_arr, px, py)

    all_png = Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGB")
    return all_png, parts


def transform_pes6_to_sheet(all_png: Image.Image) -> Image.Image:
    """Inverse transform: unfold any existing PES 6 `all.png` into the silhouette Photoshop template."""
    sheet = generate_photoshop_template(with_subtle_guides=False)
    src = np.asarray(all_png.convert("RGB"), dtype=np.float32)
    sh, sw = src.shape[:2]

    def sample_uv(u_512: np.ndarray, v_256: np.ndarray) -> Image.Image:
        px = (u_512 % 512.0) / 512.0 * sw
        py = np.clip(v_256, 0.0, 255.99) / 256.0 * sh
        arr = _sample_bilinear(src, px, py)
        return Image.fromarray(np.clip(arr + 0.5, 0, 255).astype(np.uint8), "RGB")

    def paste_masked(key: str, patch: Image.Image):
        x0, y0, x1, y1 = SHEET_BOXES[key]
        mask_arr = (_garment_mask(key, x1 - x0, y1 - y0).astype(np.uint8)) * 255
        sheet.paste(patch, (x0, y0), mask=Image.fromarray(mask_arr, "L"))

    x0, y0, x1, y1 = SHEET_BOXES["front"]
    uu, vv = np.meshgrid(np.linspace(29.5, 285.5, x1 - x0), np.linspace(0.0, 90.0, y1 - y0))
    paste_masked("front", sample_uv(uu, vv))

    x0, y0, x1, y1 = SHEET_BOXES["back"]
    uu, vv = np.meshgrid(np.linspace(285.5, 285.5 + 256.0, x1 - x0), np.linspace(0.0, 90.0, y1 - y0))
    paste_masked("back", sample_uv(uu, vv))

    for key, u0, u1 in (("sleeve_l", 0.0, 195.0), ("sleeve_r", 195.0, 389.0)):
        x0, y0, x1, y1 = SHEET_BOXES[key]
        uu, vv = np.meshgrid(np.linspace(u0, u1, x1 - x0), np.linspace(252.0, 160.0, y1 - y0))
        paste_masked(key, sample_uv(uu, vv))

    x0, y0, x1, y1 = SHEET_BOXES["shorts"]
    d = np.linspace(-0.5, 0.5, x1 - x0)
    uu, vv = np.meshgrid((42.0 + d * 228.0) % 228.0, np.linspace(90.0, 160.0, y1 - y0))
    paste_masked("shorts", sample_uv(uu, vv))

    x0, y0, x1, y1 = SHEET_BOXES["socks"]
    vv, uu = np.meshgrid(np.linspace(160.0, 208.0, x1 - x0), np.linspace(512.0, 389.0, y1 - y0))
    paste_masked("socks", sample_uv(uu, vv))

    return sheet


# ==============================================================================
# Per-Garment Clean Templates for Blender Kit Studio (Shirt / Shorts / Socks / ALL)
# ==============================================================================

BLENDER_LAYOUTS: Dict[str, Tuple[int, int, Dict[str, Tuple[int, int, int, int]]]] = {
    "PES6_Shirt": (
        1600,
        1400,
        {
            "front": (60, 76, 770, 836),
            "back": (830, 76, 1540, 836),
            "sleeve_l": (130, 916, 700, 1360),
            "sleeve_r": (900, 916, 1470, 1360),
        },
    ),
    "PES6_Shorts": (
        1200,
        900,
        {
            "shorts_r": (80, 90, 560, 830),
            "shorts_l": (640, 90, 1120, 830),
        },
    ),
    "PES6_Socks": (
        1200,
        900,
        {
            "sock_r": (110, 90, 550, 830),
            "sock_l": (650, 90, 1090, 830),
        },
    ),
    "ALL": (
        2048,
        1536,
        {
            "front": (64, 88, 960, 868),
            "back": (1088, 88, 1984, 868),
            "sleeve_l": (64, 964, 480, 1464),
            "sleeve_r": (544, 964, 960, 1464),
            "shorts_r": (1088, 964, 1288, 1464),
            "shorts_l": (1304, 964, 1504, 1464),
            "sock_r": (1568, 964, 1768, 1464),
            "sock_l": (1784, 964, 1984, 1464),
        },
    ),
}

BLENDER_TITLES: Dict[str, str] = {
    "front": "SHIRT FRONT (Collar ↑ / Hem ↓)",
    "back": "SHIRT BACK (Collar ↑ / Hem ↓)",
    "sleeve_l": "LEFT SLEEVE (Shoulder ↑ / Cuff ↓)",
    "sleeve_r": "RIGHT SLEEVE (Shoulder ↑ / Cuff ↓)",
    "shorts_r": "SHORTS RIGHT LEG (Waist ↑ / Hem ↓)",
    "shorts_l": "SHORTS LEFT LEG (Waist ↑ / Hem ↓)",
    "sock_r": "RIGHT SOCK (Top ↑ / Foot ↓)",
    "sock_l": "LEFT SOCK (Top ↑ / Foot ↓)",
}

# Exact normalized UV inner span (nx0, ny0, nx1, ny1) inside each box shared 1:1 with Blender 3D UVs
BLENDER_INNER_SPAN: Dict[str, Tuple[float, float, float, float]] = {
    "front": (0.12, 0.04, 0.88, 0.97),
    "back": (0.12, 0.04, 0.88, 0.97),
    "sleeve_l": (0.10, 0.06, 0.90, 0.95),
    "sleeve_r": (0.10, 0.06, 0.90, 0.95),
    "shorts_r": (0.08, 0.05, 0.92, 0.95),
    "shorts_l": (0.08, 0.05, 0.92, 0.95),
    "sock_r": (0.12, 0.05, 0.88, 0.95),
    "sock_l": (0.12, 0.05, 0.88, 0.95),
}


def _blender_part_polygon(key: str, w: int, h: int) -> List[Tuple[int, int]]:
    def pt(nx: float, ny: float) -> Tuple[int, int]:
        return (int(round(nx * w)), int(round(ny * h)))

    if key in ("front", "back"):
        return _garment_polygon(key, w, h)
    if key in ("sleeve_l", "sleeve_r"):
        return _garment_polygon(key, w, h)
    if key in ("shorts_r", "shorts_l"):
        return [
            pt(0.10, 0.04), pt(0.90, 0.04),
            pt(0.95, 0.35), pt(0.93, 0.96),
            pt(0.07, 0.96), pt(0.05, 0.35),
        ]
    # sock_r / sock_l: clean straight athletic sock tube so stripes/logos are easy to read
    return [
        pt(0.14, 0.04), pt(0.86, 0.04),
        pt(0.88, 0.35), pt(0.84, 0.96),
        pt(0.16, 0.96), pt(0.12, 0.35),
    ]


def build_blender_template_from_pes6(all_png: Image.Image, focus_part: str = "PES6_Shirt") -> Image.Image:
    """Create a clean, isolated 2D template containing ONLY the active garment for Blender Texture Paint."""
    if focus_part not in BLENDER_LAYOUTS:
        focus_part = "PES6_Shirt"
    tw, th, boxes = BLENDER_LAYOUTS[focus_part]
    tpl = Image.new("RGB", (tw, th), SHEET_BG_RGB)
    draw = ImageDraw.Draw(tpl)
    f_hdr = _load_ui_font(24)
    f_lbl = _load_ui_font(20)

    titles_map = {
        "PES6_Shirt": "SHIRT + SLEEVES TEMPLATE",
        "PES6_Shorts": "SHORTS TEMPLATE",
        "PES6_Socks": "SOCKS TEMPLATE",
        "ALL": "FULL KIT TEMPLATE",
    }
    draw.text((60, 16), f"PES 6: OTPE — {titles_map[focus_part]}", fill=(226, 232, 240), font=f_hdr)

    src = np.asarray(all_png.convert("RGB"), dtype=np.float32)
    sh, sw = src.shape[:2]

    def sample_box(key: str, bw: int, bh: int) -> Image.Image:
        nx0, ny0, nx1, ny1 = BLENDER_INNER_SPAN[key]
        tx = np.clip((np.linspace(0.0, 1.0, bw) - nx0) / (nx1 - nx0), 0.0, 1.0)
        ty = np.clip((np.linspace(0.0, 1.0, bh) - ny0) / (ny1 - ny0), 0.0, 1.0)
        xx, yy = np.meshgrid(tx, ty)

        if key == "front":
            u_512 = 29.5 + xx * 256.0
            v_256 = yy * 90.0
        elif key == "back":
            u_512 = 285.5 + xx * 256.0
            v_256 = yy * 90.0
        elif key == "sleeve_l":
            u_512 = 195.0 + xx * (389.0 - 195.0)
            v_256 = 252.0 - yy * 92.0
        elif key == "sleeve_r":
            u_512 = 0.0 + xx * 195.0
            v_256 = 252.0 - yy * 92.0
        elif key == "shorts_r":
            u_512 = (42.0 + (xx - 0.5) * 228.0) % 228.0
            v_256 = 90.0 + yy * 70.0
        elif key == "shorts_l":
            u_512 = 228.0 + ((42.0 + (xx - 0.5) * 228.0) % 228.0)
            v_256 = 90.0 + yy * 70.0
        elif key == "sock_r":
            u_512 = 512.0 - yy * (512.0 - 389.0)
            v_256 = 160.0 + xx * 48.0
        else:  # sock_l
            u_512 = 512.0 - yy * (512.0 - 389.0)
            v_256 = 208.0 + xx * 48.0

        px = (u_512 % 512.0) / 512.0 * sw
        py = np.clip(v_256, 0.0, 255.99) / 256.0 * sh
        arr = _sample_bilinear(src, px, py)
        return Image.fromarray(np.clip(arr + 0.5, 0, 255).astype(np.uint8), "RGB")

    for key, (x0, y0, x1, y1) in boxes.items():
        bw, bh = x1 - x0, y1 - y0
        draw.rectangle((x0 - 4, y0 - 4, x1 + 4, y1 + 4), fill=(30, 38, 52), outline=(94, 112, 138), width=2)
        draw.text((x0, y0 - 30), BLENDER_TITLES[key], fill=(125, 211, 252), font=f_lbl)
        poly = _blender_part_polygon(key, bw, bh)
        mask_im = Image.new("L", (bw, bh), 0)
        ImageDraw.Draw(mask_im).polygon(poly, fill=255)
        patch = sample_box(key, bw, bh)
        tpl.paste(patch, (x0, y0), mask=mask_im)
        poly_abs = [(x0 + px, y0 + py) for px, py in poly]
        draw.line(poly_abs + [poly_abs[0]], fill=(56, 189, 248), width=3)

        # Exterior zone markers (drawn strictly outside the garment mask so they never bleed into all.png)
        f_sm = _load_ui_font(15)
        if key in ("front", "back"):
            sh_y = y0 + int(bh * 0.21)
            draw.line([(x0 + 2, sh_y), (x0 + int(bw * 0.08), sh_y)], fill=(250, 204, 21), width=3)
            draw.line([(x1 - int(bw * 0.08), sh_y), (x1 - 2, sh_y)], fill=(250, 204, 21), width=3)
            draw.text((x0 + 6, y0 + 6), "HOMBROS", fill=(250, 204, 21), font=f_sm)
            draw.text((x1 - 86, y0 + 6), "HOMBROS", fill=(250, 204, 21), font=f_sm)
            draw.text((x0 + bw // 2 - 32, y0 + 6), "COLLAR", fill=(148, 163, 184), font=f_sm)
            draw.text((x0 + 6, y0 + bh // 2), "SEAM", fill=(148, 163, 184), font=f_sm)
            draw.text((x1 - 52, y0 + bh // 2), "SEAM", fill=(148, 163, 184), font=f_sm)
        elif key in ("sleeve_l", "sleeve_r"):
            cuff_y = y0 + int(bh * 0.85)
            draw.line([(x0 + 2, cuff_y), (x0 + int(bw * 0.12), cuff_y)], fill=(250, 204, 21), width=3)
            draw.line([(x1 - int(bw * 0.12), cuff_y), (x1 - 2, cuff_y)], fill=(250, 204, 21), width=3)
            draw.text((x0 + 6, y0 + 6), "SHOULDER ↑", fill=(250, 204, 21), font=f_sm)
            draw.text((x0 + 6, y1 - 24), "CUFF ↓", fill=(250, 204, 21), font=f_sm)
        elif key in ("shorts_r", "shorts_l"):
            draw.text((x0 + 6, y0 + 6), "WAIST ↑", fill=(250, 204, 21), font=f_sm)
            draw.text((x0 + 6, y1 - 24), "HEM ↓", fill=(148, 163, 184), font=f_sm)
        elif key in ("sock_r", "sock_l"):
            draw.text((x0 + 6, y0 + 6), "TOP ↑", fill=(250, 204, 21), font=f_sm)
            draw.text((x0 + 6, y1 - 24), "FOOT ↓", fill=(148, 163, 184), font=f_sm)

    return tpl


def apply_blender_template_to_pes6(
    base_all_png: Image.Image,
    edited_tpl: Image.Image,
    focus_part: str = "PES6_Shirt",
    seam_blend: float = 6.0,
) -> Image.Image:
    """Fold ONLY the edited garment template back onto `base_all_png` with 1:1 UV correspondence."""
    if focus_part not in BLENDER_LAYOUTS:
        focus_part = "PES6_Shirt"
    tw, th, boxes = BLENDER_LAYOUTS[focus_part]
    tpl_rgb = edited_tpl.convert("RGB")
    if tpl_rgb.size != (tw, th):
        tpl_rgb = tpl_rgb.resize((tw, th), Image.Resampling.LANCZOS)

    out_w, out_h = base_all_png.size
    out = np.asarray(base_all_png.convert("RGB"), dtype=np.float32).copy()

    def crop_inner(key: str, res_w: int = 512, res_h: int = 512) -> np.ndarray:
        x0, y0, x1, y1 = boxes[key]
        bw, bh = x1 - x0, y1 - y0
        raw = np.asarray(tpl_rgb.crop((x0, y0, x1, y1)), dtype=np.float32)
        poly = _blender_part_polygon(key, bw, bh)
        mask_im = Image.new("L", (bw, bh), 0)
        ImageDraw.Draw(mask_im).polygon(poly, fill=255)
        mask = np.asarray(mask_im) > 127

        nx0, ny0, nx1, ny1 = BLENDER_INNER_SPAN[key]
        tx = np.linspace(nx0, nx1, res_w, dtype=np.float32) * bw
        ty = np.linspace(ny0, ny1, res_h, dtype=np.float32) * bh
        sx, sy = np.meshgrid(tx, ty)

        # Clamp vertical sampling inside silhouette (protects collar dip from dark background)
        y_first = np.zeros(bw, dtype=np.float32)
        y_last = np.full(bw, float(bh - 1), dtype=np.float32)
        for col in range(bw):
            ys = np.where(mask[:, col])[0]
            if ys.size > 10:
                y_first[col] = float(ys[0]) + 5.0
                y_last[col] = float(ys[-1]) - 5.0
        sx_i = np.clip(np.round(sx).astype(int), 0, bw - 1)
        sy = np.clip(sy, y_first[sx_i], y_last[sx_i])

        # Clamp horizontal sampling inside silhouette per row
        x_first = np.zeros(bh, dtype=np.float32)
        x_last = np.full(bh, float(bw - 1), dtype=np.float32)
        for row in range(bh):
            xs = np.where(mask[row])[0]
            if xs.size > 10 and np.where(np.diff(xs) > 2)[0].size == 0:
                x_first[row] = float(xs[0]) + 5.0
                x_last[row] = float(xs[-1]) - 5.0
            else:
                x_first[row] = nx0 * bw + 4.0
                x_last[row] = nx1 * bw - 4.0
        sy_i = np.clip(np.round(sy).astype(int), 0, bh - 1)
        sx = np.clip(sx, x_first[sy_i], x_last[sy_i])

        return _sample_bilinear(raw, sx, sy)

    if "front" in boxes and "back" in boxes:
        f_arr = crop_inner("front", 512, 512)
        b_arr = crop_inner("back", 512, 512)
        fh, fw = f_arr.shape[:2]
        g = _grid(out_w, out_h, 0.0, 512.0, 0.0, 90.0)
        if g is not None:
            rows, cols, uu, vv = g
            tv = vv / 90.0
            a = (uu - 29.5) % 512.0
            is_front = a < 256.0
            fx = np.clip((a / 256.0) * fw, 0.0, fw - 1.0)
            fy = np.clip(tv * fh, 0.0, fh - 1.0)
            bx = np.clip(((a - 256.0) / 256.0) * fw, 0.0, fw - 1.0)
            body = np.where(is_front[..., None], _sample_bilinear(f_arr, fx, fy), _sample_bilinear(b_arr, bx, fy))
            if seam_blend > 0.5:
                d_seam = np.minimum(np.minimum(a, np.abs(a - 256.0)), 512.0 - a)
                w_seam = np.clip(1.0 - d_seam / seam_blend, 0.0, 1.0) * 0.5
                f_edge = _sample_bilinear(f_arr, np.where(a < 128.0, 0.5, fw - 1.5), fy)
                b_edge = _sample_bilinear(b_arr, np.where(a < 128.0, fw - 1.5, 0.5), fy)
                body = body * (1.0 - w_seam[..., None]) + (0.5 * f_edge + 0.5 * b_edge) * w_seam[..., None]
            out[rows, cols] = body

    if "sleeve_l" in boxes and "sleeve_r" in boxes:
        sl_arr = crop_inner("sleeve_l", 384, 384)
        sr_arr = crop_inner("sleeve_r", 384, 384)
        for u0, u1, arr in ((0.0, 195.0, sr_arr), (195.0, 389.0, sl_arr)):
            ah, aw = arr.shape[:2]
            g = _grid(out_w, out_h, u0, u1, 160.0, 256.0)
            if g is not None:
                rows, cols, uu, vv = g
                tu = (uu - u0) / (u1 - u0)
                tv_sh_to_cuff = 1.0 - np.clip((vv - 160.0) / 92.0, 0.0, 1.0)
                out[rows, cols] = _sample_bilinear(arr, np.clip(tu * aw, 0.0, aw - 1.0), np.clip(tv_sh_to_cuff * ah, 0.0, ah - 1.0))

    if "shorts_r" in boxes and "shorts_l" in boxes:
        shr_arr = crop_inner("shorts_r", 384, 384)
        shl_arr = crop_inner("shorts_l", 384, 384)
        for u0, arr in ((0.0, shr_arr), (228.0, shl_arr)):
            lh, lw = arr.shape[:2]
            g = _grid(out_w, out_h, u0, u0 + 228.0, 90.0, 160.0)
            if g is not None:
                rows, cols, uu, vv = g
                d = ((uu - u0 - 42.0) / 228.0 + 0.5) % 1.0
                sx = np.clip(d * lw, 0.0, lw - 1.0)
                sy = np.clip(((vv - 90.0) / 70.0) * lh, 0.0, lh - 1.0)
                out[rows, cols] = _sample_bilinear(arr, sx, sy)

    if "sock_r" in boxes and "sock_l" in boxes:
        skr_arr = crop_inner("sock_r", 256, 384)
        skl_arr = crop_inner("sock_l", 256, 384)
        for v0, v1, arr in ((160.0, 208.0, skr_arr), (208.0, 256.0, skl_arr)):
            sh_h, sh_w = arr.shape[:2]
            g = _grid(out_w, out_h, 389.0, 512.0, v0, v1)
            if g is not None:
                rows, cols, uu, vv = g
                t_top_to_foot = np.clip((512.0 - uu) / (512.0 - 389.0), 0.0, 1.0)
                t_around = (vv - v0) / (v1 - v0)
                out[rows, cols] = _sample_bilinear(
                    arr, np.clip(t_around * sh_w, 0.0, sh_w - 1.0), np.clip(t_top_to_foot * sh_h, 0.0, sh_h - 1.0)
                )

    return Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGB")
