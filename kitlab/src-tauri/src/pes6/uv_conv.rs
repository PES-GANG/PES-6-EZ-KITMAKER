//! Bidirectional UV texture conversion between PES KitLab's 2048x2048 layout (PES 2021 UV)
//! and PES 6 Kitserver's `all.png` (512x256 normalized template, output as 32-bit RGBA 1024x1024).
//!
//! Includes the standard PES 6 front neck alpha cutout so Kitserver 6 (`kserv.dll`) always
//! renders strip-selection mini-kits cleanly instead of solid black.

const FRONT_CENTRE: f32 = 157.5;
const BODY_V: (f32, f32) = (0.0, 90.0);
const SHORTS_V: (f32, f32) = (90.0, 160.0);
const LEG_WIDTH: f32 = 228.0;
const LEG_OUTER: f32 = 42.0;
const SLEEVE_V: (f32, f32) = (160.0, 252.0);
const SLEEVE_WIDTH: f32 = 195.0;
const SOCK_U: (f32, f32) = (512.0, 389.0);
const SOCK_V: [(f32, f32); 2] = [(160.0, 208.0), (208.0, 256.0)];

const FRONT_X: (f32, f32) = (610.0, 1440.0);
const FRONT_Y: (f32, f32) = (930.0, 1860.0);
const BACK_X: (f32, f32) = (1382.0, 666.0);
const BACK_Y: (f32, f32) = (930.0, 13.0);
const SLEEVE_L: ((f32, f32), (f32, f32)) = ((0.0, 666.0), (154.0, 589.0));
const SLEEVE_R: ((f32, f32), (f32, f32)) = ((2048.0, 1382.0), (154.0, 589.0));
const LEG_L: ((f32, f32), (f32, f32), f32) = ((600.0, 0.0), (1165.0, 1920.0), 1565.0);
const LEG_R: ((f32, f32), (f32, f32), f32) = ((1448.0, 2048.0), (1165.0, 1920.0), 1565.0);
const SOCK_L: ((f32, f32), (f32, f32)) = ((1160.0, 590.0), (0.0, 461.0));

#[inline]
fn lerp(t: f32, a: f32, b: f32) -> f32 {
    a + (b - a) * t
}

#[inline]
fn sample_rgb(src: &[u8], w: u32, h: u32, x: f32, y: f32) -> [u8; 3] {
    let wf = w as f32;
    let hf = h as f32;
    let cx = (x - 0.5).clamp(0.0, (wf - 1.001).max(0.0));
    let cy = (y - 0.5).clamp(0.0, (hf - 1.001).max(0.0));
    let x0 = cx.floor() as u32;
    let y0 = cy.floor() as u32;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let fx = cx - x0 as f32;
    let fy = cy - y0 as f32;

    let px = |xx: u32, yy: u32| -> [f32; 3] {
        let idx = ((yy * w + xx) * 4) as usize;
        [src[idx] as f32, src[idx + 1] as f32, src[idx + 2] as f32]
    };
    let p00 = px(x0, y0);
    let p10 = px(x1, y0);
    let p01 = px(x0, y1);
    let p11 = px(x1, y1);

    let mut out = [0u8; 3];
    for c in 0..3 {
        let top = p00[c] * (1.0 - fx) + p10[c] * fx;
        let bot = p01[c] * (1.0 - fx) + p11[c] * fx;
        out[c] = (top * (1.0 - fy) + bot * fy).round().clamp(0.0, 255.0) as u8;
    }
    out
}

pub fn median_box_rgb(rgba: &[u8], w: u32, h: u32, x0: u32, y0: u32, x1: u32, y1: u32) -> [u8; 3] {
    let x0 = x0.min(w.saturating_sub(1));
    let y0 = y0.min(h.saturating_sub(1));
    let x1 = x1.clamp(x0 + 1, w);
    let y1 = y1.clamp(y0 + 1, h);
    let mut rs = Vec::new();
    let mut gs = Vec::new();
    let mut bs = Vec::new();
    let step_x = ((x1 - x0) / 24).max(1);
    let step_y = ((y1 - y0) / 24).max(1);
    let mut y = y0;
    while y < y1 {
        let mut x = x0;
        while x < x1 {
            let idx = ((y * w + x) * 4) as usize;
            if rgba[idx + 3] >= 16 {
                rs.push(rgba[idx]);
                gs.push(rgba[idx + 1]);
                bs.push(rgba[idx + 2]);
            }
            x += step_x;
        }
        y += step_y;
    }
    if rs.is_empty() {
        return [200, 200, 200];
    }
    rs.sort_unstable();
    gs.sort_unstable();
    bs.sort_unstable();
    [rs[rs.len() / 2], gs[gs.len() / 2], bs[bs.len() / 2]]
}

/// Convert a 2048x2048 KitLab RGBA texture into a PES 6 32-bit RGBA `all.png` (`out_size` = 1024 by default).
pub fn kit21_to_pes6_rgba(src_rgba: &[u8], src_w: u32, src_h: u32, out_size: u32) -> Vec<u8> {
    let out_w = out_size.max(512);
    let out_h = out_size.max(512);
    let kx = src_w as f32 / 2048.0;
    let ky = src_h as f32 / 2048.0;
    let sx = out_w as f32 / 512.0;
    let sy = out_h as f32 / 256.0;

    let shirt_base = median_box_rgb(
        src_rgba,
        src_w,
        src_h,
        (700.0 * kx) as u32,
        (1250.0 * ky) as u32,
        (1350.0 * kx) as u32,
        (1850.0 * ky) as u32,
    );
    let shorts_base = median_box_rgb(
        src_rgba,
        src_w,
        src_h,
        (60.0 * kx) as u32,
        (1200.0 * ky) as u32,
        (540.0 * kx) as u32,
        (1880.0 * ky) as u32,
    );
    let collar_base = median_box_rgb(
        src_rgba,
        src_w,
        src_h,
        (850.0 * kx) as u32,
        (1930.0 * ky) as u32,
        (1200.0 * kx) as u32,
        (2035.0 * ky) as u32,
    );

    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    for y in 0..out_h {
        let v = (y as f32 + 0.5) / sy;
        let fill = if v >= SHORTS_V.0 && v < SHORTS_V.1 { shorts_base } else { shirt_base };
        for x in 0..out_w {
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx] = fill[0];
            out[idx + 1] = fill[1];
            out[idx + 2] = fill[2];
            out[idx + 3] = 255;
        }
    }

    let put_box = |out: &mut [u8], u0: f32, u1: f32, v0: f32, v1: f32, f: &dyn Fn(f32, f32) -> (f32, f32)| {
        let c0 = (u0 * sx).round().max(0.0) as u32;
        let c1 = (u1 * sx).round().min(out_w as f32) as u32;
        let r0 = (v0 * sy).round().max(0.0) as u32;
        let r1 = (v1 * sy).round().min(out_h as f32) as u32;
        for r in r0..r1 {
            let vv = (r as f32 + 0.5) / sy;
            for c in c0..c1 {
                let uu = (c as f32 + 0.5) / sx;
                let (px, py) = f(uu, vv);
                let rgb = sample_rgb(src_rgba, src_w, src_h, px * kx, py * ky);
                let idx = ((r * out_w + c) * 4) as usize;
                out[idx] = rgb[0];
                out[idx + 1] = rgb[1];
                out[idx + 2] = rgb[2];
            }
        }
    };

    // 1. Shirt body (u 0..482, v 0..90) + collar strip (u 482..512, v 0..132)
    let fw = (FRONT_X.1 - FRONT_X.0).abs();
    let bw = (BACK_X.1 - BACK_X.0).abs();
    let half = 256.0 * fw / (fw + bw);
    put_box(&mut out, 0.0, 512.0, BODY_V.0, BODY_V.1, &|uu, vv| {
        let tv = (vv - BODY_V.0) / (BODY_V.1 - BODY_V.0);
        let a = (uu - (FRONT_CENTRE - half)).rem_euclid(512.0);
        if a < 2.0 * half {
            (lerp(a / (2.0 * half), FRONT_X.0, FRONT_X.1), lerp(tv, FRONT_Y.0, FRONT_Y.1))
        } else {
            (
                lerp((a - 2.0 * half) / (512.0 - 2.0 * half), BACK_X.0, BACK_X.1),
                lerp(tv, BACK_Y.0, BACK_Y.1),
            )
        }
    });

    // Collar strip u 482..512, v 0..132
    let c0 = (482.0 * sx).round() as u32;
    let r1 = (132.0 * sy).round().min(out_h as f32) as u32;
    for r in 0..r1 {
        for c in c0..out_w {
            let idx = ((r * out_w + c) * 4) as usize;
            out[idx] = collar_base[0];
            out[idx + 1] = collar_base[1];
            out[idx + 2] = collar_base[2];
        }
    }

    // 2. Shorts: two legs (0..228, 228..456)
    for (n, leg) in [LEG_L, LEG_R].iter().enumerate() {
        let ((wx, hx), (ry0, ry1), side) = *leg;
        let u_start = n as f32 * LEG_WIDTH;
        put_box(&mut out, u_start, u_start + LEG_WIDTH, SHORTS_V.0, SHORTS_V.1, &|uu, vv| {
            let tv = (vv - SHORTS_V.0) / (SHORTS_V.1 - SHORTS_V.0);
            let mut tu = (uu - u_start) / LEG_WIDTH;
            if n == 1 {
                tu = 1.0 - tu;
            }
            let x = lerp(tv, wx, hx);
            let out_t = LEG_OUTER / LEG_WIDTH;
            let y = if tu <= out_t {
                lerp(tu / out_t, ry1, side)
            } else {
                lerp((tu - out_t) / (1.0 - out_t), side, ry0)
            };
            (x, y)
        });
    }

    // 3. Sleeves: two sleeves (0..195, 195..390)
    for (n, sl) in [SLEEVE_L, SLEEVE_R].iter().enumerate() {
        let ((cx, shx), (sy0, sy1)) = *sl;
        let u_start = n as f32 * SLEEVE_WIDTH;
        put_box(&mut out, u_start, u_start + SLEEVE_WIDTH, SLEEVE_V.0, SLEEVE_V.1, &|uu, vv| {
            let tv = (vv - SLEEVE_V.0) / (SLEEVE_V.1 - SLEEVE_V.0);
            let mut tu = (uu - u_start) / SLEEVE_WIDTH;
            if n == 1 {
                tu = 1.0 - tu;
            }
            (lerp(tv, cx, shx), lerp(tu, sy0, sy1))
        });
    }

    // 4. Socks: two copies in u 389..512, v 160..208 and 208..256
    let ((ty, fy), (sx0, sx1)) = SOCK_L;
    let u_lo = SOCK_U.0.min(SOCK_U.1);
    let u_hi = SOCK_U.0.max(SOCK_U.1);
    for &(sv0, sv1) in &SOCK_V {
        put_box(&mut out, u_lo, u_hi, sv0, sv1, &|uu, vv| {
            let tu = (uu - SOCK_U.0) / (SOCK_U.1 - SOCK_U.0);
            let tv = (vv - sv0) / (sv1 - sv0);
            (lerp(tv, sx0, sx1), lerp(tu, ty, fy))
        });
    }

    // 5. Standard PES 6 neck alpha cutout (doc 14: x ~ 260..370, y ~ 0..35 on 1024x1024)
    let neck_cx = 315.0 * (out_w as f32 / 1024.0);
    let neck_rx = 55.0 * (out_w as f32 / 1024.0);
    let neck_ry = 35.0 * (out_h as f32 / 1024.0);
    let max_y = (neck_ry.ceil() as u32 + 1).min(out_h);
    for y in 0..max_y {
        let dy = y as f32 / neck_ry.max(1.0);
        for x in 0..out_w {
            let dx = (x as f32 - neck_cx) / neck_rx.max(1.0);
            if dx * dx + dy * dy <= 1.0 {
                out[((y * out_w + x) * 4 + 3) as usize] = 0;
            }
        }
    }

    out
}

/// Convert a PES 6 `all.png` (any resolution, 512x256 UV units) into a 2048x2048 RGBA KitLab texture.
pub fn pes6_to_kit21_rgba(pes6_rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    pes6_to_kit21_rgba_sized(pes6_rgba, w, h, 2048)
}

/// Fast direct-to-mipsize conversion of a PES 6 `all.png` into an `out_size x out_size` KitLab RGBA texture
/// (e.g. `256` or `512` for thumbnails = 16x-64x faster than rendering 2048x2048 and downscaling).
pub fn pes6_to_kit21_rgba_sized(pes6_rgba: &[u8], w: u32, h: u32, out_size: u32) -> Vec<u8> {
    let out_w = out_size.clamp(64, 2048);
    let out_h = out_w;
    let inv_k = 2048.0 / out_w as f32;
    let sc = |v: f32| -> u32 { ((v / inv_k).round() as u32).min(out_w) };

    let sx = w as f32 / 512.0;
    let sy = h as f32 / 256.0;

    let shirt_col = median_box_rgb(
        pes6_rgba,
        w,
        h,
        (100.0 * sx) as u32,
        (20.0 * sy) as u32,
        (215.0 * sx) as u32,
        (80.0 * sy) as u32,
    );
    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    for p in out.chunks_exact_mut(4) {
        p[0] = shirt_col[0];
        p[1] = shirt_col[1];
        p[2] = shirt_col[2];
        p[3] = 255;
    }

    let sample_uv = |u: f32, v: f32| -> [u8; 3] {
        sample_rgb(pes6_rgba, w, h, u.rem_euclid(512.0) * sx, v.clamp(0.0, 255.9) * sy)
    };

    let fw = (FRONT_X.1 - FRONT_X.0).abs();
    let bw = (BACK_X.1 - BACK_X.0).abs();
    let half = 256.0 * fw / (fw + bw);

    // Front shirt (2048 coords: x 580..1470, y 900..1900)
    for y in sc(900.0)..sc(1900.0) {
        let yf = (y as f32 + 0.5) * inv_k;
        let tv = ((yf - FRONT_Y.0) / (FRONT_Y.1 - FRONT_Y.0)).clamp(0.0, 1.0);
        let v = lerp(tv, BODY_V.0, BODY_V.1);
        for x in sc(580.0)..sc(1470.0) {
            let xf = (x as f32 + 0.5) * inv_k;
            let tx = ((xf - FRONT_X.0) / (FRONT_X.1 - FRONT_X.0)).clamp(0.0, 1.0);
            let u = FRONT_CENTRE - half + tx * (2.0 * half);
            let rgb = sample_uv(u, v);
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&rgb);
        }
    }

    // Back shirt (stored upside-down in PES 2021: x 640..1408, y 10..930)
    for y in sc(10.0)..sc(930.0) {
        let yf = (y as f32 + 0.5) * inv_k;
        let tv = ((yf - BACK_Y.0) / (BACK_Y.1 - BACK_Y.0)).clamp(0.0, 1.0);
        let v = lerp(tv, BODY_V.0, BODY_V.1);
        for x in sc(640.0)..sc(1408.0) {
            let xf = (x as f32 + 0.5) * inv_k;
            let tx = ((xf - BACK_X.0) / (BACK_X.1 - BACK_X.0)).clamp(0.0, 1.0);
            let u = (FRONT_CENTRE + half) + tx * (512.0 - 2.0 * half);
            let rgb = sample_uv(u, v);
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&rgb);
        }
    }

    // Left & Right sleeves
    for (n, sl) in [SLEEVE_L, SLEEVE_R].iter().enumerate() {
        let ((cx, shx), (sy0, sy1)) = *sl;
        let x_lo = sc(cx.min(shx));
        let x_hi = sc(cx.max(shx));
        let u_start = n as f32 * SLEEVE_WIDTH;
        for y in sc(sy0)..sc(sy1) {
            let yf = (y as f32 + 0.5) * inv_k;
            let mut tu = ((yf - sy0) / (sy1 - sy0)).clamp(0.0, 1.0);
            if n == 1 {
                tu = 1.0 - tu;
            }
            let u = u_start + tu * SLEEVE_WIDTH;
            for x in x_lo..x_hi {
                let xf = (x as f32 + 0.5) * inv_k;
                let tv = ((xf - cx) / (shx - cx)).clamp(0.0, 1.0);
                let v = lerp(tv, SLEEVE_V.0, SLEEVE_V.1);
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // Left & Right shorts legs
    for (n, leg) in [LEG_L, LEG_R].iter().enumerate() {
        let ((wx, hx), (ry0, ry1), side) = *leg;
        let x_lo = sc(wx.min(hx));
        let x_hi = sc(wx.max(hx));
        let u_start = n as f32 * LEG_WIDTH;
        let out_t = LEG_OUTER / LEG_WIDTH;
        for y in sc(ry0)..sc(ry1) {
            let yf = (y as f32 + 0.5) * inv_k;
            let mut tu = if yf >= side {
                out_t * (1.0 - (yf - side) / (ry1 - side).max(1.0))
            } else {
                out_t + (1.0 - out_t) * ((side - yf) / (side - ry0).max(1.0))
            }
            .clamp(0.0, 1.0);
            if n == 1 {
                tu = 1.0 - tu;
            }
            let u = u_start + tu * LEG_WIDTH;
            for x in x_lo..x_hi {
                let xf = (x as f32 + 0.5) * inv_k;
                let tv = ((xf - wx) / (hx - wx)).clamp(0.0, 1.0);
                let v = lerp(tv, SHORTS_V.0, SHORTS_V.1);
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // Left & Right socks
    let ((ty, fy), _) = SOCK_L;
    let y_lo = sc(ty.min(fy));
    let y_hi = sc(ty.max(fy));
    for (x_start_f, x_end_f, flip) in [(0.0f32, 462.0f32, false), (1586.0f32, 2048.0f32, true)] {
        let xs = sc(x_start_f);
        let xe = sc(x_end_f);
        let span = (xe - xs).max(1) as f32;
        for y in y_lo..y_hi {
            let yf = (y as f32 + 0.5) * inv_k;
            let tu = ((yf - ty) / (fy - ty)).clamp(0.0, 1.0);
            let u = lerp(tu, SOCK_U.0, SOCK_U.1);
            for x in xs..xe {
                let mut tv = (x - xs) as f32 / span;
                if flip {
                    tv = 1.0 - tv;
                }
                let v = lerp(tv, SOCK_V[0].0, SOCK_V[0].1);
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // Collar strip at bottom (y 1910..2048)
    let collar_col = sample_uv(496.0, 40.0);
    for y in sc(1910.0)..out_h {
        for x in 0..out_w {
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&collar_col);
        }
    }

    out
}

/// Detect (shirt_rgb, shorts_rgb, back_rgb) from a PES 6 `all.png`.
pub fn detect_pes6_kit_colors(all_rgba: &[u8], w: u32, h: u32) -> ([u8; 3], [u8; 3], [u8; 3]) {
    let sx = w as f32 / 512.0;
    let sy = h as f32 / 256.0;
    let shirt = median_box_rgb(all_rgba, w, h, (100.0 * sx) as u32, (20.0 * sy) as u32, (215.0 * sx) as u32, (80.0 * sy) as u32);
    let shorts = median_box_rgb(all_rgba, w, h, (10.0 * sx) as u32, (100.0 * sy) as u32, (440.0 * sx) as u32, (150.0 * sy) as u32);
    let back = median_box_rgb(all_rgba, w, h, (370.0 * sx) as u32, (15.0 * sy) as u32, (457.0 * sx) as u32, (80.0 * sy) as u32);
    (shirt, shorts, back)
}
