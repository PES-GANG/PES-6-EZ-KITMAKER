"""Local photo-to-FL-2027-kit generator (2048x2048 UV projection from a jersey front photo)."""

import numpy as np
from PIL import Image, ImageFilter

from . import kit21


def _strip_background(img: Image.Image) -> tuple[Image.Image, np.ndarray]:
    """Remove uniform studio/white/grey background using corner colour distance."""
    rgba = img.convert("RGBA")
    arr = np.asarray(rgba, np.float32)
    h, w = arr.shape[:2]
    corners = np.concatenate([
        arr[:8, :8, :3].reshape(-1, 3),
        arr[:8, -8:, :3].reshape(-1, 3),
        arr[-8:, :8, :3].reshape(-1, 3),
        arr[-8:, -8:, :3].reshape(-1, 3),
    ], axis=0)
    bg = np.median(corners, axis=0)
    dist = np.linalg.norm(arr[:, :, :3] - bg, axis=2)
    alpha = arr[:, :, 3]
    fg = (dist > 26.0) & (alpha > 40)
    return rgba, fg


def _dominant_color(arr: np.ndarray, mask: np.ndarray) -> tuple[int, int, int]:
    pts = arr[mask][:, :3]
    if len(pts) == 0:
        return (200, 35, 40)
    med = np.median(pts, axis=0)
    return (int(med[0]), int(med[1]), int(med[2]))


def _silhouette(photo: Image.Image):
    """(rgba, fg mask, bbox) of a product photo with the plain background removed, or None."""
    rgba, fg = _strip_background(photo)
    ys, xs = np.where(fg)
    if len(ys) < 100:
        return None
    return rgba, fg, (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)


def _body_span(fg: np.ndarray, bbox) -> tuple[int, int]:
    """x range of the shirt body: below the sleeve cuffs the silhouette is the body alone."""
    x0, y0, x1, y1 = bbox
    h = y1 - y0
    rows = []
    for f in (0.62, 0.70, 0.78):
        xs = np.where(fg[int(y0 + h * f)])[0]
        if len(xs):
            rows.append((int(xs.min()), int(xs.max()) + 1))
    if not rows:
        w = x1 - x0
        return int(x0 + w * 0.19), int(x0 + w * 0.81)
    return min(r[0] for r in rows), max(r[1] for r in rows)


def _body_crop(photo: Image.Image) -> Image.Image:
    """The shirt body only (no sleeves), shoulder line to hem."""
    sil = _silhouette(photo)
    if sil is None:
        w, h = photo.size
        return photo.convert("RGBA").crop((int(w * 0.19), 0, int(w * 0.81), h))
    rgba, fg, bbox = sil
    bx0, bx1 = _body_span(fg, bbox)
    return rgba.crop((bx0, bbox[1], bx1, bbox[3]))


def _sleeve(photo: Image.Image, left_in_photo: bool, base_rgb) -> Image.Image | None:
    """One sleeve straightened: shoulder at the left edge, cuff at the right edge (viewer-left sleeve),
    or the mirrored layout for the viewer-right one, as the UV regions need."""
    import math
    sil = _silhouette(photo)
    if sil is None:
        return None
    rgba, fg, bbox = sil
    x0, y0, x1, y1 = bbox
    bx0, bx1 = _body_span(fg, bbox)
    arm_bottom = int(y0 + (y1 - y0) * 0.5)
    mask = np.zeros_like(fg)
    if left_in_photo:
        mask[y0:arm_bottom, x0:bx0] = fg[y0:arm_bottom, x0:bx0]
    else:
        mask[y0:arm_bottom, bx1:x1] = fg[y0:arm_bottom, bx1:x1]
    ys, xs = np.where(mask)
    if len(xs) < 200:
        return None
    # Sleeve axis = main axis of its pixels, pointing from the body (shoulder) to the cuff.
    pts = np.stack([xs, ys], 1).astype(np.float32)
    ctr = pts.mean(0)
    _w, vec = np.linalg.eigh(np.cov((pts - ctr).T))
    ax = vec[:, -1]
    outward = np.array([-1.0, 0.0]) if left_in_photo else np.array([1.0, 0.0])
    if ax @ outward < 0:
        ax = -ax
    a = math.degrees(math.atan2(-ax[1], ax[0]))            # direction shoulder->cuff, y up
    target = 0.0 if left_in_photo else 180.0
    arr = np.asarray(rgba).copy()
    arr[..., 3] = np.where(mask, arr[..., 3], 0)
    crop = Image.fromarray(arr, "RGBA").crop((x0, y0, x1, arm_bottom))
    rot = crop.rotate(target - a, expand=True, resample=Image.BICUBIC)
    bb = rot.getchannel("A").getbbox()
    if not bb:
        return None
    rot = rot.crop(bb)
    return _fill_columns(rot, base_rgb)


def _fill_columns(img: Image.Image, base_rgb) -> Image.Image:
    """Opaque copy: transparent pixels take the nearest opaque pixel of their column (keeps stripes
    that run across the sleeve), columns with nothing take the base colour."""
    arr = np.asarray(img).copy()
    h, w = arr.shape[:2]
    for x in range(w):
        col = arr[:, x]
        ok = np.where(col[:, 3] > 128)[0]
        if len(ok) == 0:
            arr[:, x, :3] = base_rgb
            continue
        idx = np.searchsorted(ok, np.arange(h))
        idx = np.clip(idx, 0, len(ok) - 1)
        prev = np.clip(idx - 1, 0, len(ok) - 1)
        near = np.where(np.abs(ok[idx] - np.arange(h)) <= np.abs(ok[prev] - np.arange(h)), ok[idx], ok[prev])
        arr[:, x, :3] = col[near, :3]
    arr[..., 3] = 255
    return Image.fromarray(arr, "RGBA")


def _colours(rgba: Image.Image, fg: np.ndarray):
    """(main, accent): the most common colour and the most saturated of the other main colours."""
    pts = np.asarray(rgba)[fg][:, :3]
    if len(pts) > 20000:
        pts = pts[:: len(pts) // 20000]
    im = Image.new("RGB", (len(pts), 1))
    im.putdata([tuple(p) for p in pts])
    q = im.quantize(colors=4, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette() or []
    counts = sorted(q.getcolors() or [], reverse=True)
    cols = [tuple(pal[i * 3:i * 3 + 3]) for _, i in counts]
    main = cols[0]
    sat = lambda c: max(c) - min(c)  # noqa: E731
    accent = max(cols[1:], key=sat) if len(cols) > 1 and max(sat(c) for c in cols[1:]) > 40 else main
    return main, accent


BACK_MODES = (("pattern", "Pattern from the front (logos removed)"), ("plain", "Plain colour"), ("front", "Copy of the front"))


def back_from_front(front_body: Image.Image, mode: str = "pattern") -> Image.Image | None:
    """A back for a shirt photographed only from the front (upright, same size as the front region).

    ``pattern``: rebuilds the shirt's own pattern without logos / sponsors. A hoops or plain shirt is the median
    colour of each *row*, a vertically striped one the median of each *column* (the median ignores the minority
    pixels that are the logos); whichever rebuilds the front better is used. Diagonal or graphic patterns are only
    approximated (the closer of the two). ``front``: the front as it is. ``plain``: None (caller fills the colour)."""
    if mode == "front":
        return front_body.convert("RGBA")
    if mode != "pattern":
        return None
    a = np.asarray(front_body.convert("RGB"), np.float32)
    h, w = a.shape[:2]
    m = max(2, int(w * 0.16))
    edge = np.concatenate([a[:, :m], a[:, w - m:]], axis=1)          # logos sit in the middle: the sides are clean
    rows = np.repeat(np.median(edge, axis=1, keepdims=True), w, axis=1)
    cols = np.repeat(np.median(a, axis=0, keepdims=True), h, axis=0)
    er = np.mean(np.abs(edge - np.concatenate([rows[:, :m], rows[:, w - m:]], axis=1)))
    ec = np.mean(np.abs(edge - np.concatenate([cols[:, :m], cols[:, w - m:]], axis=1)))
    out = rows if er <= ec else cols
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


def generate_kit_from_photos(
    photos: list[Image.Image],
    shorts_rgb: tuple[int, int, int] | None = None,
    socks_rgb: tuple[int, int, int] | None = None,
    front_body: Image.Image | None = None,
    back_body: Image.Image | None = None,
    overrides: dict[str, Image.Image] | None = None,
    back_mode: str = "pattern",
) -> Image.Image:
    """First photo = front (also gives sleeves and colours); an optional second photo = the back.
    ``front_body`` / ``back_body``: already fitted region images (see photofit) used instead of the automatic crop.
    Body, sleeves and back are measured from the silhouette so proportions stay as in the photo."""
    front = photos[0]
    sil = _silhouette(front)
    main, accent = _colours(sil[0], sil[1]) if sil else ((200, 35, 40),) * 2
    kit = kit21.plain_kit(shirt_rgb=main, shorts_rgb=shorts_rgb or (240, 240, 245),
                          socks_rgb=socks_rgb or accent, accent_rgb=accent)
    fx0, fy0, fx1, fy1 = kit21.REGIONS["front"]
    kit.paste(front_body or _body_crop(front).resize((fx1 - fx0, fy1 - fy0), Image.LANCZOS), (fx0, fy0))
    bx0, by0, bx1, by1 = kit21.REGIONS["back"]
    if back_body is not None or len(photos) > 1:
        back = back_body or _body_crop(photos[1]).resize((bx1 - bx0, by1 - by0), Image.LANCZOS)
        kit.paste(back.rotate(180), (bx0, by0))
    else:      # only a front photo: build the back from it
        src = (front_body or _body_crop(front)).convert("RGBA").resize((bx1 - bx0, by1 - by0), Image.LANCZOS)
        back = back_from_front(src, back_mode)
        if back is None:
            back = Image.new("RGBA", (bx1 - bx0, by1 - by0), (*main, 255))
        kit.paste(back.rotate(180), (bx0, by0))
    for region, left in (("sleeve_right", True), ("sleeve_left", False)):
        sl = _sleeve(front, left, main)
        if sl is not None:
            r = kit21.REGIONS[region]
            kit.paste(sl.resize((r[2] - r[0], r[3] - r[1]), Image.LANCZOS), (r[0], r[1]))
    for region, img in (overrides or {}).items():     # parts fitted with boundary points (photofit)
        r = kit21.REGIONS[region]
        kit.paste(img.convert("RGBA").resize((r[2] - r[0], r[3] - r[1]), Image.LANCZOS), (r[0], r[1]))
    return kit


def generate_kit_from_photo(
    photo: Image.Image,
    shorts_rgb: tuple[int, int, int] | None = None,
    socks_rgb: tuple[int, int, int] | None = None,
) -> Image.Image:
    """Project a front jersey photo onto the 2048x2048 Football Life 2027 kit UV layout."""
    rgba, fg = _strip_background(photo)
    arr = np.asarray(rgba, np.uint8)
    ys, xs = np.where(fg)
    if len(ys) < 100:
        x0, y0, x1, y1 = 0, 0, rgba.width, rgba.height
        base_rgb = (200, 35, 40)
    else:
        x0, x1 = int(xs.min()), int(xs.max()) + 1
        y0, y1 = int(ys.min()), int(ys.max()) + 1
        base_rgb = _dominant_color(arr, fg)

    crop = rgba.crop((x0, y0, x1, y1))
    cw, ch = crop.size
    kit = kit21.plain_kit(
        shirt_rgb=base_rgb,
        shorts_rgb=shorts_rgb or (240, 240, 245),
        socks_rgb=socks_rgb or base_rgb,
        accent_rgb=base_rgb,
    )

    # 1. Front torso: central 54% width of the jersey crop
    tx0, tx1 = int(cw * 0.23), int(cw * 0.77)
    torso = crop.crop((tx0, int(ch * 0.04), tx1, ch))
    fx0, fy0, fx1, fy1 = kit21.REGIONS["front"]
    front_resized = torso.resize((fx1 - fx0, fy1 - fy0), Image.LANCZOS)
    kit.paste(front_resized, (fx0, fy0), front_resized)

    # 2. Sponsor-free back synthesis (smooth median colour + upper/lower jersey texture)
    bx0, by0, bx1, by1 = kit21.REGIONS["back"]
    back_base = Image.new("RGBA", (bx1 - bx0, by1 - by0), (*base_rgb, 255))
    lower_band = torso.crop((0, int(torso.height * 0.65), torso.width, torso.height))
    lower_tile = lower_band.resize((bx1 - bx0, by1 - by0), Image.LANCZOS).filter(ImageFilter.GaussianBlur(6))
    back_img = Image.blend(back_base, lower_tile, 0.35).rotate(180)
    kit.paste(back_img, (bx0, by0))

    # 3. Sleeves: left & right outer 25% upper strips
    sh = int(ch * 0.48)
    sl_crop = crop.crop((0, 0, max(4, int(cw * 0.26)), max(4, sh))).rotate(90, expand=True)
    sr_crop = crop.crop((min(cw - 4, int(cw * 0.74)), 0, cw, max(4, sh))).rotate(-90, expand=True)

    sr = kit21.REGIONS["sleeve_right"]
    sr_r = sr_crop.resize((sr[2] - sr[0], sr[3] - sr[1]), Image.LANCZOS)
    kit.paste(sr_r, (sr[0], sr[1]), sr_r)

    sl = kit21.REGIONS["sleeve_left"]
    sl_r = sl_crop.resize((sl[2] - sl[0], sl[3] - sl[1]), Image.LANCZOS)
    kit.paste(sl_r, (sl[0], sl[1]), sl_r)

    return kit
