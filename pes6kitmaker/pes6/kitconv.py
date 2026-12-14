"""PES 2021 / Football Life kit texture -> PES 6 kitserver kit (all.png + config.txt).

PES 6 Stealer's own conversion (not PES Master's). The PES 6 side is kitserver 6's "pes6" kit template
(512x256 units, stretched to the size of all.png), as kitserver 6 describes it: its masks
(GDB/uni/masks/pes6_nobadge.png: red shirt, blue shorts, yellow socks), the mini-kit UV tables of
kserv (src/kserv_std.cpp) and the sample kit of its manual (docs/kit_badge.jpg):

  shirt body   v 0-90    a band around the body: front centred on u 157, back centred on u 413
  shorts       v 90-160  two legs of 228 units (0-228 and 228-456), outer side at +42, the hem near v 160
  sleeves      v 160-256 two sleeves of 195 units (0-195, 195-389), top of the sleeve at the middle,
                         cuff at v 160
  socks        u 389-512 v 160-256 ("no badge" models), the top of the sock at u 512

The PES 2021 side (2048x2048) was measured on FL kits: front of the shirt in the middle of the lower
half (neck up), back in the middle of the upper half (upside down), sleeves in the upper corners
(cuffs at the outer edges), socks below them (upside down: the top of the sock is their lower edge), shorts legs in the lower corners (hems at the outer
edges), collar at the bottom.

Every number of the mapping is in TEMPLATE below, so the mapping can be tuned without touching code.
"""

import numpy as np
from PIL import Image

OUT_W, OUT_H = 1024, 1024       # all.png size written (HD); the template is 512x256 units

TEMPLATE = {
    # PES 6 (units of 512x256)
    "front_centre": 157.5,
    "body_v": (0.0, 90.0),
    "shorts_v": (90.0, 160.0),
    "leg_width": 228.0, "leg_outer": 42.0,           # legs at 0 and 228
    "sleeve_v": (160.0, 252.0), "sleeve_width": 195.0,
    "sock_u": (512.0, 389.0), "sock_v": ((160.0, 208.0), (208.0, 256.0)),
    # PES 2021 (pixels of 2048x2048)
    "front_x": (610.0, 1440.0), "front_y": (930.0, 1860.0),      # shoulders -> hem
    "back_x": (1382.0, 666.0), "back_y": (930.0, 13.0),          # read right->left, shoulders -> hem
    "sleeve_l": ((0.0, 666.0), (154.0, 589.0)),                  # x cuff -> shoulder, y round the arm
    "sleeve_r": ((2048.0, 1382.0), (154.0, 589.0)),
    "leg_l": ((600.0, 0.0), (1165.0, 1920.0), 1565.0),           # x waist -> hem, y round, outer side
    "leg_r": ((1448.0, 2048.0), (1165.0, 1920.0), 1565.0),
    "sock_l": ((1160.0, 590.0), (0.0, 461.0)),                   # y top -> foot, x round
    "sock_r": ((1160.0, 590.0), (2048.0, 1587.0)),
}


def _sample(src, x, y):
    """Bilinear sample of src (H x W x C float) at pixel coordinates x, y (arrays)."""
    h, w = src.shape[:2]
    x = np.clip(x - 0.5, 0, w - 1.001)
    y = np.clip(y - 0.5, 0, h - 1.001)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]
    a = src[y0, x0] * (1 - fx) + src[y0, x0 + 1] * fx
    b = src[y0 + 1, x0] * (1 - fx) + src[y0 + 1, x0 + 1] * fx
    return a * (1 - fy) + b * fy


def _grid(u0, u1, v0, v1):
    """Output pixel grid of the template box u0..u1 x v0..v1, as (rows, cols, u, v)."""
    sx, sy = OUT_W / 512.0, OUT_H / 256.0
    c0, c1 = int(round(u0 * sx)), int(round(u1 * sx))
    r0, r1 = int(round(v0 * sy)), int(round(v1 * sy))
    if c1 <= c0 or r1 <= r0:
        return None
    u = (np.arange(c0, c1) + 0.5) / sx
    v = (np.arange(r0, r1) + 0.5) / sy
    uu, vv = np.meshgrid(u, v)
    return slice(r0, r1), slice(c0, c1), uu, vv


def _lerp(t, a, b):
    return a + (b - a) * t


def median_colour(im, box):
    a = np.asarray(im.convert("RGB").crop(box)).reshape(-1, 3)
    return tuple(int(c) for c in np.median(a, axis=0))


def convert(src_img, t=TEMPLATE):
    """A PES 2021 kit texture (PIL image, any size, PES 2021 layout) -> PES 6 all.png (PIL RGB)."""
    im = src_img.convert("RGB")
    k = im.size[0] / 2048.0
    src = np.asarray(im, dtype=np.float32)
    out = np.zeros((OUT_H, OUT_W, 3), dtype=np.float32)

    def S(x, y):
        return _sample(src, x * k, y * k)

    # base colours, so that nothing is left black
    shirt = median_colour(im, tuple(int(c * k) for c in (700, 1250, 1350, 1850)))
    shorts = median_colour(im, tuple(int(c * k) for c in (60, 1200, 540, 1880)))
    out[:] = shirt
    g = _grid(0, 512, *t["shorts_v"])
    out[g[0], g[1]] = shorts

    # shirt body: a band round the body
    fx0, fx1 = t["front_x"]
    bx0, bx1 = t["back_x"]
    fw, bw = abs(fx1 - fx0), abs(bx1 - bx0)
    half = 256.0 * fw / (fw + bw)                       # front half-width in template units
    fc = t["front_centre"]
    v0, v1 = t["body_v"]
    rows, cols, uu, vv = _grid(0, 512, v0, v1)
    tv = (vv - v0) / (v1 - v0)
    a = (uu - (fc - half)) % 512.0                      # 0 at the front's left edge, going right
    front = a < 2 * half
    x = np.where(front, _lerp(a / (2 * half), fx0, fx1),
                 _lerp((a - 2 * half) / (512.0 - 2 * half), bx0, bx1))
    y = np.where(front, _lerp(tv, *t["front_y"]), _lerp(tv, *t["back_y"]))
    out[rows, cols] = S(x, y)

    # shorts: two legs, the same way round
    sv0, sv1 = t["shorts_v"]
    lw, lo = t["leg_width"], t["leg_outer"]
    for n, key in enumerate(("leg_l", "leg_r")):
        (wx, hx), (ry0, ry1), side = t[key]
        g = _grid(n * lw, (n + 1) * lw, sv0, sv1)
        if g is None:
            continue
        rows, cols, uu, vv = g
        d = (uu - n * lw - lo) / lw                     # 0 at the outer side, one turn = 1
        circ = ry1 - ry0
        y = ry0 + ((side - ry0) + d * circ) % circ
        x = _lerp((vv - sv0) / (sv1 - sv0), wx, hx)
        out[rows, cols] = S(x, y)

    # sleeves
    lv0, lv1 = t["sleeve_v"]
    sw = t["sleeve_width"]
    for n, key in enumerate(("sleeve_l", "sleeve_r")):
        (cx, shx), (ry0, ry1) = t[key]
        g = _grid(n * sw, (n + 1) * sw, lv0, 256)
        if g is None:
            continue
        rows, cols, uu, vv = g
        y = _lerp((uu - n * sw) / sw, ry0, ry1)
        x = _lerp(np.clip((vv - lv0) / (lv1 - lv0), 0, 1), cx, shx)
        out[rows, cols] = S(x, y)

    # socks
    su0, su1 = t["sock_u"]
    for (cv0, cv1), key in zip(t["sock_v"], ("sock_l", "sock_r")):
        (ty, fy), (rx0, rx1) = t[key]
        g = _grid(min(su0, su1), max(su0, su1), cv0, cv1)
        rows, cols, uu, vv = g
        y = _lerp((uu - su0) / (su1 - su0), ty, fy)
        x = _lerp((vv - cv0) / (cv1 - cv0), rx0, rx1)
        out[rows, cols] = S(x, y)

    return Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGB")


def colours(pes6_img):
    """(shirt, shorts) colours of a converted kit, for radar.color / shorts.color."""
    w, h = pes6_img.size
    sx, sy = w / 512.0, h / 256.0
    shirt = median_colour(pes6_img, (int(100 * sx), int(20 * sy), int(215 * sx), int(80 * sy)))
    shorts = median_colour(pes6_img, (int(10 * sx), int(100 * sy), int(440 * sx), int(150 * sy)))
    return shirt, shorts


def hexrgb(c):
    return "%02X%02X%02X" % c


def config_txt(label, pes6_img, model=33):
    shirt, shorts = colours(pes6_img)
    return ("# PES 6 Stealer: converted from Football Life (PES 2021)\r\n"
            "description = \"%s\"\r\n"
            "model = %d\r\n"
            "collar = yes\r\n"
            "name.location = top\r\n"
            "radar.color = %s\r\n"
            "shorts.color = %s\r\n" % (label, model, hexrgb(shirt), hexrgb(shorts)))


# ------------------------------------------------------------ mini-kit (preview)
# kserv's strip-selection drawing for the "pes6 template" models (type 3 of kitserver6 src/kserv_std.cpp,
# the same tables as PES Editor AIo's KitRender): screen x, y and texture u (/512), v (/256).
_MINI = (
    ((21, 0, 75, 0), (42, 0, 130, 0), (21, 8, 75, 8), (55, 8, 157, 8), (21, 78, 75, 90), (55, 78, 157, 90)),
    ((89, 0, 240, 0), (68, 0, 185, 0), (89, 8, 240, 8), (55, 8, 157, 8), (89, 78, 240, 90), (55, 78, 157, 90)),
    ((21, 0, 75, 200), (38, 14, 190, 200), (-3, 25, 75, 160), (16, 43, 190, 160)),
    ((89, 0, 268, 200), (72, 14, 385, 200), (113, 25, 268, 160), (94, 43, 385, 160)),
    ((40, 84, 224, 90), (84, 84, 332, 90), (40, 142, 224, 160), (84, 142, 332, 160)),
    ((27, 84, 68, 90), (40, 84, 116, 90), (20, 140, 68, 160), (40, 142, 157, 160)),
    ((26, 156, 512, 215), (51, 156, 512, 239), (26, 206, 412, 215), (51, 201, 420, 239)),
)


def _tri(dst, src, p, scale):
    """Affine-textures triangle p (3 vertices x, y, u, v) from src (numpy) into dst (numpy)."""
    h, w = src.shape[:2]
    X = np.array([[q[0] * scale, q[1] * scale] for q in p], dtype=np.float64)
    U = np.array([[q[2] / 512.0 * w, q[3] / 256.0 * h] for q in p], dtype=np.float64)
    x0, y0 = np.floor(X.min(axis=0)).astype(int)
    x1, y1 = np.ceil(X.max(axis=0)).astype(int)
    x0, y0 = max(x0, 0), max(y0, 0)
    x1, y1 = min(x1, dst.shape[1] - 1), min(y1, dst.shape[0] - 1)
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
    col = _sample(src, uu, vv)
    reg = dst[y0:y1 + 1, x0:x1 + 1]
    reg[inside] = col[inside]


def mini_kit(pes6_img, scale=2):
    """A small front view of a PES 6 kit texture, drawn the way kserv draws its mini-kits."""
    src = np.asarray(pes6_img.convert("RGB"), dtype=np.float32)
    W, H, ox, oy = 120, 230, 4, 2
    dst = np.zeros((H * scale, W * scale, 3), dtype=np.float32)
    alpha = np.zeros((H * scale, W * scale), dtype=bool)
    for poly in _MINI:
        pts = [(q[0] + ox, q[1] + oy, q[2], q[3]) for q in poly]
        tris = [(pts[i], pts[i + 1], pts[i + 2]) for i in range(len(pts) - 2)]
        for tr in tris:
            before = dst.copy()
            _tri(dst, src, tr, scale)
            alpha |= np.any(dst != before, axis=2)
    # the right sock (shifted copy of the left one)
    shift = 32
    for poly in _MINI[6:]:
        pts = [(q[0] + ox + shift, q[1] + oy, q[2], q[3]) for q in poly]
        for i in range(len(pts) - 2):
            before = dst.copy()
            _tri(dst, src, (pts[i], pts[i + 1], pts[i + 2]), scale)
            alpha |= np.any(dst != before, axis=2)
    rgba = np.dstack([np.clip(dst, 0, 255), alpha * 255.0]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA")


def default_pes6_alpha(width: int = OUT_W, height: int = OUT_H) -> Image.Image:
    """Standard PES 6 all.png alpha channel: opaque everywhere except the front neck cutout.

    Kitserver 6 (kserv) requires 32-bit RGBA PNGs for clean mini-kit rendering; RGB-only PNGs
    cause solid black mini-kits in strip selection.
    """
    alpha = np.full((height, width), 255, dtype=np.uint8)
    sx, sy = width / 1024.0, height / 1024.0
    # Elliptical neck cutout at x in [260..370], y in [0..35] on 1024x1024 (doc 14)
    cx, cy = 315.0 * sx, 0.0
    rx, ry = 55.0 * sx, 35.0 * sy
    yy, xx = np.ogrid[:height, :width]
    neck = (((xx - cx) / max(rx, 1.0)) ** 2 + ((yy - cy) / max(ry, 1.0)) ** 2) <= 1.0
    alpha[neck] = 0
    return Image.fromarray(alpha, "L")


def convert_rgba(src_img: Image.Image, alpha_template: Image.Image | None = None, t=TEMPLATE) -> Image.Image:
    """Convert a PES 2021 2048x2048 kit texture to a PES 6 1024x1024 32-bit RGBA all.png."""
    rgb = convert(src_img, t=t)
    rgba = rgb.convert("RGBA")
    if alpha_template is not None:
        a = alpha_template.convert("RGBA").getchannel("A")
        if a.size != rgba.size:
            a = a.resize(rgba.size, Image.BILINEAR)
        rgba.putalpha(a)
    else:
        rgba.putalpha(default_pes6_alpha(rgba.width, rgba.height))
    return rgba

