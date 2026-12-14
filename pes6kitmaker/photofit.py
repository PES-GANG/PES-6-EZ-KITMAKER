"""Fit jersey photos to the kit UV with landmarks the user marks on the 3D shirt and on each photo.

A landmark is a *banner* (rectangle: sponsor stripe, chest band) or a *logo* (pin: maker mark, crest).
Every landmark marked on both the 3D shirt (normalised to the cropped view) and a photo (normalised to
the photo) gives matching points. From them the photo is scaled/shifted independently in x and y (least
squares; one point only moves it, none = the automatic body crop). The marks are made on the 3D model of the
shirt (as in game) and the photo is projected onto it, then unwrapped to the UV (the torso is a half cylinder,
so a flat photo cannot just be stretched).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image

from .kits import kit21, kitphoto

KINDS = (("rect", "Banner (rectangle)"), ("pin", "Logo (pin)"))
SIDES = (("front", "Front"), ("back", "Back"))
# Boundary points (Javier): delimit the zones so each is cut exactly. "Left" / "Right" are as YOU see the photo and the 3D shirt (screen sides): the screen-left sleeve is the wearer's right.
_SLEEVE_PTS = ("top: shoulder seam", "top: middle", "top: cuff", "bottom: armpit", "bottom: middle", "bottom: cuff")


def boundary_sets() -> dict[str, list[Landmark]]:
    sets = {}
    for grp, label in (("sleeve_right", "Left sleeve (screen left)"), ("sleeve_left", "Right sleeve (screen right)")):
        sets[f"{label} - 6 points"] = [Landmark(f"{label.split(' (')[0]} {n}", "pin", "front", grp, True) for n in _SLEEVE_PTS]
    sets["Collar - 4 points"] = [Landmark(f"Collar {n}", "pin", "front", "collar", True) for n in
                                 ("high left", "high right", "low left", "low right")]
    sets["Back of the shirt outline - 10 points"] = [Landmark(f"Back {n}", "pin", "back", "body_back") for n in
                                                      ("neck centre", "shoulder left", "shoulder right", "armpit left", "armpit right",
                                                       "side seam left", "side seam right", "hem left", "hem right", "hem centre")]
    sets["Shirt outline - 10 points"] = [Landmark(f"Shirt {n}", "pin", "front", "body") for n in
                                         ("neck centre", "shoulder left", "shoulder right", "armpit left", "armpit right",
                                          "side seam left", "side seam right", "hem left", "hem right", "hem centre")]
    return sets


PRESETS = (("Sponsor", "rect", "front"), ("Maker mark", "pin", "front"), ("Crest", "pin", "front"),
           ("Back sponsor", "rect", "back"), ("Back collar logo", "pin", "back"))


@dataclass
class Landmark:
    name: str
    kind: str = "pin"      # "rect" | "pin"
    side: str = "front"    # "front" | "back"
    group: str = ""        # boundary sets: "sleeve_right", "sleeve_left", "collar", "body"
    photo_only: bool = False   # only needs the point on the photo (sleeve / collar edges)

    @property
    def key(self) -> str:
        return f"{self.side}:{self.name}"


def region_size(side: str) -> tuple[int, int]:
    x0, y0, x1, y1 = kit21.REGIONS[side]
    return x1 - x0, y1 - y0


# --- the 3D view the user marks (the same model the game kit is wrapped on) -------------------
# Rows of the torso mesh (uv y, height z, half-width rx); keep in sync with kitmesh.shirt_front / shirt_back.
_FRONT_ROWS = ((940, 1.560, 0.080), (1040, 1.515, 0.180), (1170, 1.455, 0.222), (1340, 1.370, 0.205),
               (1550, 1.200, 0.180), (1710, 1.060, 0.188), (1855, 0.960, 0.196))
_BACK_ROWS = ((925, 1.560, 0.080), (820, 1.515, 0.180), (690, 1.455, 0.222), (520, 1.370, 0.205),
              (310, 1.200, 0.180), (150, 1.060, 0.188), (20, 0.960, 0.196))
RENDER = (420, 560)                 # full render of the model
CROP = (105, 70, 315, 280)           # torso + sleeves part shown to the user
_SCALE = min(RENDER[1] / 1.92, RENDER[0] / 1.18)
_MODEL = None


def template_view(side: str) -> Image.Image:
    """3D model of the shirt seen from the front / back (as in game), cropped to the torso."""
    global _MODEL
    from .kits import kit3d
    if _MODEL is None:
        _MODEL = kit3d.Model()
    from PIL import ImageDraw
    tex = Image.new("RGB", (2048, 2048), (226, 229, 236))
    d = ImageDraw.Draw(tex)
    for k in range(0, 2048, 60):     # faint grid so the shape of the shirt reads
        d.line((k, 0, k, 2048), fill=(190, 196, 208), width=2)
        d.line((0, k, 2048, k), fill=(190, 196, 208), width=2)
    arr = _MODEL.render(tex, 0.0 if side == "front" else 180.0, *RENDER)
    return Image.fromarray(arr).crop(CROP).resize((630, 630), Image.BICUBIC)


def view_to_model(nx: float, ny: float) -> tuple[float, float]:
    """Normalised point of the template view -> (screen x, height z) in model units."""
    px, py = CROP[0] + nx * (CROP[2] - CROP[0]), CROP[1] + ny * (CROP[3] - CROP[1])
    return (px - RENDER[0] / 2.0) / _SCALE, 0.92 + (RENDER[1] / 2.0 - py) / _SCALE


def region_model_coords(side: str) -> tuple[np.ndarray, np.ndarray]:
    """For every pixel of the (upright) UV region: screen x and height z it has on the 3D shirt."""
    rw, rh = region_size(side)
    rows = sorted(_FRONT_ROWS if side == "front" else _BACK_ROWS)
    ys, zs, rxs = (np.array(c, np.float64) for c in zip(*rows))
    r = np.arange(rh, dtype=np.float64)
    y_uv = (kit21.REGIONS["front"][1] + r) if side == "front" else (kit21.REGIONS["back"][1] + (rh - 1 - r))
    z = np.interp(y_uv, ys, zs)
    rx = np.interp(y_uv, ys, rxs)
    t = (np.arange(rw, dtype=np.float64) + 0.5) / rw
    sx = -rx[:, None] * np.cos(np.pi * t)[None, :]      # half-cylinder: even steps in angle, not in x
    return sx, np.broadcast_to(z[:, None], sx.shape)


def _bilinear(arr: np.ndarray, px: np.ndarray, py: np.ndarray, fill) -> np.ndarray:
    h, w = arr.shape[:2]
    out = np.empty(px.shape + (3,), np.float32)
    inside = (px >= 0) & (px <= w - 1) & (py >= 0) & (py <= h - 1)
    x0 = np.clip(np.floor(px).astype(int), 0, w - 2); y0 = np.clip(np.floor(py).astype(int), 0, h - 2)
    fx = np.clip(px - x0, 0, 1)[..., None]; fy = np.clip(py - y0, 0, 1)[..., None]
    a = arr[y0, x0]; b = arr[y0, x0 + 1]; c = arr[y0 + 1, x0]; d = arr[y0 + 1, x0 + 1]
    out = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
    out[~inside] = fill
    return out


def _points(lm: Landmark, marks) -> list[tuple[float, float]]:
    pts = list(marks or [])
    return pts[:2] if lm.kind == "rect" else pts[:1]


def _fit_axis(src: list[float], dst: list[float], a0: float, b0: float) -> tuple[float, float]:
    """photo coordinate -> model coordinate, dst = a*src + b. Starts from the automatic mapping (a0, b0)."""
    if not src:
        return a0, b0
    s, t = np.array(src, np.float64), np.array(dst, np.float64)
    if len(s) >= 2 and np.ptp(s) > 8:
        a, b = np.polyfit(s, t, 1)
        if 0.4 <= a / a0 <= 2.5:
            return float(a), float(b)
    return a0, float(np.mean(t - a0 * s))


def fit_side(photo: Image.Image, side: str, landmarks: list[Landmark], tmpl_marks: dict, photo_marks: dict,
             fill=(255, 255, 255)) -> Image.Image:
    """Region-sized RGBA image: the photo projected onto the 3D shirt and unwrapped to the UV of ``side``.
    The photo is placed on the model with the landmarks (marked on the 3D view and on the photo)."""
    rw, rh = region_size(side)
    rgba = photo.convert("RGBA")
    bg = Image.new("RGBA", rgba.size, (*fill, 255))
    bg.alpha_composite(rgba)
    arr = np.asarray(bg.convert("RGB"), np.float32)
    ph, pw = arr.shape[:2]
    sil = kitphoto._silhouette(photo)
    if sil is None:
        bx0, bx1, by0, by1 = pw * 0.19, pw * 0.81, 0.0, float(ph)
    else:
        _r, fg, bb = sil
        bx0, bx1 = kitphoto._body_span(fg, bb)
        by0, by1 = bb[1], bb[3]
    ax0 = 0.43 / (bx1 - bx0)                      # body width = 0.43 model units
    bxx0 = -0.215 - ax0 * bx0
    cz0 = (0.955 - 1.585) / (by1 - by0)           # shoulder line .. hem
    dz0 = 1.585 - cz0 * by0
    sx, dx, sy, dy = [], [], [], []
    for lm in landmarks:
        if lm.side != side or lm.photo_only:      # sleeve / collar points cut their zone; they do not fit the torso
            continue
        t, p = _points(lm, tmpl_marks.get(lm.key)), _points(lm, photo_marks.get(lm.key))
        if not t or len(t) != len(p):
            continue
        for (tx, ty), (px, py) in zip(t, p):
            mx, mz = view_to_model(tx, ty)
            sx.append(px * pw); dx.append(mx); sy.append(py * ph); dy.append(mz)
    ax, bxx = _fit_axis(sx, dx, ax0, bxx0)
    cz, dz = _fit_axis(sy, dy, cz0, dz0)
    mxs, mzs = region_model_coords(side)
    out = _bilinear(arr, (mxs - bxx) / ax, (mzs - dz) / cz, fill)
    img = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    return img


def generate(photos: list[Image.Image], roles: list[str], landmarks: list[Landmark], tmpl_marks: dict,
             photo_marks: dict[int, dict], back_mode: str = "pattern") -> Image.Image:
    """Kit texture from the photos. ``roles[i]`` is 'front', 'back' or 'ignore'; the first of each role is used.
    ``tmpl_marks[key]`` and ``photo_marks[i][key]`` hold normalised points for each landmark key."""
    def best(role: str):
        cand = [i for i, x in enumerate(roles) if x == role]
        return max(cand, key=lambda i: (len(photo_marks.get(i, {})), -i), default=None)   # the photo that has the marks
    idx = {r: best(r) for r in ("front", "back")}
    if idx["front"] is None:
        raise ValueError("Mark at least one photo as Front.")
    front = photos[idx["front"]]
    sil = kitphoto._silhouette(front)
    main = kitphoto._colours(sil[0], sil[1])[0] if sil else (255, 255, 255)
    bodies = {}
    for side in ("front", "back"):
        i = idx[side]
        if i is not None:
            bodies[side] = fit_side(photos[i], side, landmarks, tmpl_marks, photo_marks.get(i, {}), fill=main)
    parts = boundary_parts(front, landmarks, photo_marks.get(idx["front"], {}), main)
    return kitphoto.generate_kit_from_photos([front], front_body=bodies["front"], back_body=bodies.get("back"),
                                             overrides=parts, back_mode=back_mode)


# --- zones cut with boundary points ---------------------------------------------------------

def _poly(pts: np.ndarray, u: np.ndarray) -> np.ndarray:
    """Points along a polyline (n,2) for u in 0..1."""
    n = len(pts)
    t = np.clip(u, 0, 1) * (n - 1)
    i = np.clip(np.floor(t).astype(int), 0, n - 2)
    f = (t - i)[:, None]
    return pts[i] * (1 - f) + pts[i + 1] * f


def unwrap_strip(photo: Image.Image, top: list, bottom: list, size: tuple[int, int], fill=(255, 255, 255)) -> Image.Image:
    """The photo area between two edge polylines (normalised points), flattened to ``size``: columns follow
    the edges (u), rows go from the top edge to the bottom edge (v)."""
    bg = Image.new("RGBA", photo.size, (*fill, 255))
    bg.alpha_composite(photo.convert("RGBA"))
    arr = np.asarray(bg.convert("RGB"), np.float32)
    ph, pw = arr.shape[:2]
    w, h = size
    sc = np.array([pw, ph], np.float64)
    T, B = np.array(top, np.float64) * sc, np.array(bottom, np.float64) * sc
    u = (np.arange(w) + 0.5) / w
    v = ((np.arange(h) + 0.5) / h)[:, None, None]
    tu, bu = _poly(T, u)[None, :, :], _poly(B, u)[None, :, :]
    pts = tu + v * (bu - tu)
    out = _bilinear(arr, pts[..., 0], pts[..., 1], fill)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


def boundary_parts(photo: Image.Image, landmarks: list[Landmark], photo_marks: dict, fill) -> dict[str, Image.Image]:
    """Sleeves and collar cut with their boundary points (only the sets that are fully marked)."""
    from .kits import kit21
    got = {}
    for grp in ("sleeve_right", "sleeve_left", "collar"):
        lms = [lm for lm in landmarks if lm.group == grp]
        pts = [(photo_marks.get(lm.key) or [None])[0] for lm in lms]
        if not lms or any(p is None for p in pts):
            continue
        r = kit21.REGIONS[grp]
        size = (r[2] - r[0], r[3] - r[1])
        if grp == "collar":
            hl, hr, ll, lr = pts
            got[grp] = unwrap_strip(photo, [hl, hr], [ll, lr], size, fill)
        else:
            strip = unwrap_strip(photo, pts[:3], pts[3:], size, fill)
            got[grp] = strip.rotate(180) if grp == "sleeve_left" else strip   # shoulder at the UV edge nearest the body
    return got
