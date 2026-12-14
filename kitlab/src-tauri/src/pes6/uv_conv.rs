//! Bidirectional UV texture conversion between PES KitLab's 2048x2048 layout (Comet / PES 2021 UV)
//! and PES 6 Kitserver's `all.png` (512x256 normalized template, output as 32-bit RGBA 1024x1024).
//!
//! Coordinates verified against:
//! - KitLab Comet 3D mesh UVs (`kitlab/src/compositor/uv.ts`)
//! - Real PES 6 HD `all.png` kits (`Conocimiento-PES6` doc 14 + Chile, Arsenal, Boca, Barcelona)
//! - Kitserver 6 `kserv_std.cpp` & `GDB/uni/masks/pes6_nobadge.png`
//!
//! Includes the standard PES 6 front neck alpha cutout so Kitserver 6 (`kserv.dll`) always
//! renders strip-selection mini-kits cleanly instead of solid black.

// ---- PES 6 (512 x 256 normalized UV space; 1024x1024 pixels = u*2, v*4) ----
// Front torso: centred on u = 157.5, side seams at u = 35.0 (right side) and u = 280.0 (left side)
const P6_FRONT_U: (f32, f32) = (35.0, 280.0);
// Back torso: right side at u = 481.5 -> back centre at u = 398.0 -> left side at u = 314.5
// (never touches u = 482..512 collar strip or u = 0..35 shoulder tab!)
const P6_BACK_U: (f32, f32) = (481.5, 314.5);
const P6_BODY_V: (f32, f32) = (2.0, 90.0);

// Collar vertical strip (u 483..511, v 0..90) and captain armband strip (u 483..511, v 90..112)
const P6_COLLAR_U: (f32, f32) = (483.0, 511.0);
const P6_COLLAR_V: (f32, f32) = (0.0, 90.0);
const P6_ARMBAND_V: (f32, f32) = (90.0, 112.0);

// Shorts: two legs (0..228 right, 228..456 left), v 90..160 (waist -> hem), outer stripe at +44.5
const P6_SHORTS_V: (f32, f32) = (90.0, 160.0);
const P6_LEG_W: f32 = 228.0;
const P6_LEG_OUTER: f32 = 44.5;

// Sleeves: two sleeves (0..195 right arm, 195..390 left arm).
// Short sleeve spans v 216 (shoulder) -> v 162 (short-sleeve cuff).
// Long-sleeve forearm extension spans v 218 (elbow) -> v 255.5 (wrist cuff).
const P6_SLEEVE_W: f32 = 195.0;
const P6_SHORT_SLEEVE_V: (f32, f32) = (216.0, 162.0); // (shoulder, short cuff)
const P6_FOREARM_V: (f32, f32) = (218.0, 255.5);      // (elbow, wrist cuff)

// Socks: u 512 (top) -> 389 (foot), two copies at v 160..208 and v 208..256
const P6_SOCK_U: (f32, f32) = (512.0, 389.0);
const P6_SOCK_V: [(f32, f32); 2] = [(160.0, 208.0), (208.0, 256.0)];

// ---- KitLab / Comet 2048 x 2048 UV space (`kitlab/src/compositor/uv.ts`) ----
// Player's right side is x = 704 and player's left side is x = 1344 on BOTH front and back!
const K21_TORSO_X: (f32, f32) = (704.0, 1344.0);
const K21_FRONT_Y: (f32, f32) = (960.0, 1870.0); // shoulder seam -> hem
const K21_BACK_Y: (f32, f32) = (944.0, 38.0);    // shoulder seam -> hem (stored upside down)

// Short sleeves: shoulder -> cuff along x, around arm along y 684..1218
const K21_SHORT_SL_L: ((f32, f32), (f32, f32)) = ((762.0, 490.0), (684.0, 1218.0));   // (shoulder_x, cuff_x), (y0, y1)
const K21_SHORT_SL_R: ((f32, f32), (f32, f32)) = ((1286.0, 1558.0), (684.0, 1218.0));

// Long sleeves: shoulder -> elbow -> wrist along x, around arm along y 134..650
const K21_LONG_SL_L: ((f32, f32, f32), (f32, f32)) = ((700.0, 370.0, 8.0), (134.0, 650.0));
const K21_LONG_SL_R: ((f32, f32, f32), (f32, f32)) = ((1348.0, 1678.0, 2040.0), (134.0, 650.0));

// Shorts: waist -> hem along x, around leg along y 1167..1946 (outer side y=1590, front y=1745)
const K21_LEG_L: ((f32, f32), (f32, f32), f32) = ((640.0, 33.0), (1167.0, 1946.0), 1590.0);
const K21_LEG_R: ((f32, f32), (f32, f32), f32) = ((1408.0, 2015.0), (1167.0, 1946.0), 1590.0);

// Socks: top y=640 -> foot y=1150, around leg along x (10..370 and 1678..2038)
const K21_SOCK_Y: (f32, f32) = (640.0, 1150.0);
const K21_SOCK_L_X: (f32, f32) = (10.0, 370.0);
const K21_SOCK_R_X: (f32, f32) = (1678.0, 2038.0);

// Collar (x 664..1384, y 1866..2034) and Captain Armband (x 0..512, y 0..128)
const K21_COLLAR: ((f32, f32), (f32, f32)) = ((664.0, 1384.0), (1866.0, 2034.0));
const K21_ARMBAND: ((f32, f32), (f32, f32)) = ((0.0, 512.0), (0.0, 128.0));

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
        src_rgba, src_w, src_h,
        (720.0 * kx) as u32, (1250.0 * ky) as u32,
        (1320.0 * kx) as u32, (1840.0 * ky) as u32,
    );
    let shorts_base = median_box_rgb(
        src_rgba, src_w, src_h,
        (60.0 * kx) as u32, (1240.0 * ky) as u32,
        (580.0 * kx) as u32, (1880.0 * ky) as u32,
    );
    let collar_base = median_box_rgb(
        src_rgba, src_w, src_h,
        (800.0 * kx) as u32, (1900.0 * ky) as u32,
        (1248.0 * kx) as u32, (2020.0 * ky) as u32,
    );

    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    for y in 0..out_h {
        let v = (y as f32 + 0.5) / sy;
        let fill = if v >= P6_SHORTS_V.0 && v < P6_SHORTS_V.1 { shorts_base } else { shirt_base };
        for x in 0..out_w {
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&fill);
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
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    };

    // 1a. Front torso (u 35..280, v 0..90) + side/shoulder wrap (u 0..35 and u 280..314.5)
    put_box(&mut out, 0.0, 314.5, 0.0, P6_BODY_V.1, &|uu, vv| {
        let tv = ((vv - P6_BODY_V.0) / (P6_BODY_V.1 - P6_BODY_V.0)).clamp(0.0, 1.0);
        let tu = ((uu - P6_FRONT_U.0) / (P6_FRONT_U.1 - P6_FRONT_U.0)).clamp(-0.12, 1.12);
        (lerp(tu, K21_TORSO_X.0, K21_TORSO_X.1), lerp(tv, K21_FRONT_Y.0, K21_FRONT_Y.1))
    });

    // 1b. Back torso (u 314.5..482, v 0..90; u=314.5 is left side x=1344, u=481.5 is right side x=704)
    put_box(&mut out, 314.5, 482.0, 0.0, P6_BODY_V.1, &|uu, vv| {
        let tv = ((vv - P6_BODY_V.0) / (P6_BODY_V.1 - P6_BODY_V.0)).clamp(0.0, 1.0);
        let tu = ((uu - P6_BACK_U.0) / (P6_BACK_U.1 - P6_BACK_U.0)).clamp(0.0, 1.0);
        (lerp(tu, K21_TORSO_X.0, K21_TORSO_X.1), lerp(tv, K21_BACK_Y.0, K21_BACK_Y.1))
    });

    // 1c. Collar strip (u 482..512, v 0..90, rotated 90°) + collar fill (v 90..132) + captain armband (v 90..112)
    for r in 0..((132.0 * sy).round().min(out_h as f32) as u32) {
        for c in ((482.0 * sx).round() as u32)..out_w {
            let idx = ((r * out_w + c) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&collar_base);
        }
    }
    put_box(&mut out, P6_COLLAR_U.0, P6_COLLAR_U.1, P6_COLLAR_V.0, P6_COLLAR_V.1, &|uu, vv| {
        let tu = ((uu - P6_COLLAR_U.0) / (P6_COLLAR_U.1 - P6_COLLAR_U.0)).clamp(0.0, 1.0);
        let tv = ((vv - P6_COLLAR_V.0) / (P6_COLLAR_V.1 - P6_COLLAR_V.0)).clamp(0.0, 1.0);
        (lerp(tv, K21_COLLAR.0.0, K21_COLLAR.0.1), lerp(tu, K21_COLLAR.1.0, K21_COLLAR.1.1))
    });
    put_box(&mut out, P6_COLLAR_U.0, P6_COLLAR_U.1, P6_ARMBAND_V.0, P6_ARMBAND_V.1, &|uu, vv| {
        let tu = ((uu - P6_COLLAR_U.0) / (P6_COLLAR_U.1 - P6_COLLAR_U.0)).clamp(0.0, 1.0);
        let tv = ((vv - P6_ARMBAND_V.0) / (P6_ARMBAND_V.1 - P6_ARMBAND_V.0)).clamp(0.0, 1.0);
        (lerp(tv, K21_ARMBAND.0.0, K21_ARMBAND.0.1), lerp(tu, K21_ARMBAND.1.0, K21_ARMBAND.1.1))
    });

    // 2. Shorts: two legs (u 0..228, 228..456), cyclic wrap around outer side (+44.5 -> y=1590, front -> y=1745)
    for (n, leg) in [K21_LEG_L, K21_LEG_R].iter().enumerate() {
        let ((wx, hx), (ry0, ry1), side_y) = *leg;
        let circ = ry1 - ry0;
        let u_start = n as f32 * P6_LEG_W;
        put_box(&mut out, u_start, u_start + P6_LEG_W, P6_SHORTS_V.0, P6_SHORTS_V.1, &|uu, vv| {
            let tv = ((vv - P6_SHORTS_V.0) / (P6_SHORTS_V.1 - P6_SHORTS_V.0)).clamp(0.0, 1.0);
            let local_u = if n == 1 { P6_LEG_W - (uu - u_start) } else { uu - u_start };
            let d = ((local_u - P6_LEG_OUTER) / P6_LEG_W).rem_euclid(1.0);
            let y = ry0 + ((side_y - ry0) + d * circ).rem_euclid(circ);
            let x = lerp(tv, wx, hx);
            (x, y)
        });
    }

    // 3a. Short sleeves -> PES 6 v 160..217 (cuff at v=162, shoulder at v=216)
    for (n, sl) in [K21_SHORT_SL_L, K21_SHORT_SL_R].iter().enumerate() {
        let ((shx, cx), (sy0, sy1)) = *sl;
        let u_start = n as f32 * P6_SLEEVE_W;
        put_box(&mut out, u_start, u_start + P6_SLEEVE_W, 160.0, 217.0, &|uu, vv| {
            let mut tu = ((uu - u_start) / P6_SLEEVE_W).clamp(0.0, 1.0);
            if n == 1 {
                tu = 1.0 - tu;
            }
            // vv=216 -> shoulder (shx), vv=162 -> short cuff (cx)
            let tv = ((P6_SHORT_SLEEVE_V.0 - vv) / (P6_SHORT_SLEEVE_V.0 - P6_SHORT_SLEEVE_V.1)).clamp(0.0, 1.0);
            (lerp(tv, shx, cx), lerp(tu, sy0, sy1))
        });
    }

    // 3b. Long-sleeve forearm -> PES 6 v 217..256 (elbow -> wrist cuff from K21_LONG_SL)
    for (n, sl) in [K21_LONG_SL_L, K21_LONG_SL_R].iter().enumerate() {
        let ((_, elx, wx), (sy0, sy1)) = *sl;
        let u_start = n as f32 * P6_SLEEVE_W;
        put_box(&mut out, u_start, u_start + P6_SLEEVE_W, 217.0, 256.0, &|uu, vv| {
            let mut tu = ((uu - u_start) / P6_SLEEVE_W).clamp(0.0, 1.0);
            if n == 1 {
                tu = 1.0 - tu;
            }
            let tv = ((vv - P6_FOREARM_V.0) / (P6_FOREARM_V.1 - P6_FOREARM_V.0)).clamp(0.0, 1.0);
            (lerp(tv, elx, wx), lerp(tu, sy0, sy1))
        });
    }

    // 4. Socks: two copies in u 389..512 (top at u=512 -> y=640, foot at u=389 -> y=1150)
    let u_lo = P6_SOCK_U.0.min(P6_SOCK_U.1);
    let u_hi = P6_SOCK_U.0.max(P6_SOCK_U.1);
    for (i, &(sv0, sv1)) in P6_SOCK_V.iter().enumerate() {
        let (sx0, sx1) = if i == 0 { K21_SOCK_L_X } else { K21_SOCK_R_X };
        put_box(&mut out, u_lo, u_hi, sv0, sv1, &|uu, vv| {
            let tu = ((P6_SOCK_U.0 - uu) / (P6_SOCK_U.0 - P6_SOCK_U.1)).clamp(0.0, 1.0);
            let mut tv = ((vv - sv0) / (sv1 - sv0)).clamp(0.0, 1.0);
            if i == 1 {
                tv = 1.0 - tv;
            }
            (lerp(tv, sx0, sx1), lerp(tu, K21_SOCK_Y.0, K21_SOCK_Y.1))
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
        pes6_rgba, w, h,
        (100.0 * sx) as u32, (20.0 * sy) as u32,
        (215.0 * sx) as u32, (80.0 * sy) as u32,
    );
    let shorts_col = median_box_rgb(
        pes6_rgba, w, h,
        (60.0 * sx) as u32, (100.0 * sy) as u32,
        (210.0 * sx) as u32, (150.0 * sy) as u32,
    );
    let socks_col = median_box_rgb(
        pes6_rgba, w, h,
        (410.0 * sx) as u32, (168.0 * sy) as u32,
        (500.0 * sx) as u32, (248.0 * sy) as u32,
    );

    // Clean zone-aware background fill so 2D Texture View & mip seams never bleed wrong part colours
    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    for y in 0..out_h {
        let yf = (y as f32 + 0.5) * inv_k;
        for x in 0..out_w {
            let xf = (x as f32 + 0.5) * inv_k;
            let col = if yf >= 1160.0 && yf < 1968.0 && (xf < 688.0 || xf >= 1360.0) {
                shorts_col
            } else if yf >= 628.0 && yf < 1160.0 && (xf < 405.0 || xf >= 1643.0) {
                socks_col
            } else {
                shirt_col
            };
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&col);
            out[idx + 3] = 255;
        }
    }

    let sample_uv = |u: f32, v: f32| -> [u8; 3] {
        sample_rgb(pes6_rgba, w, h, u.clamp(0.0, 511.9) * sx, v.clamp(0.0, 255.9) * sy)
    };

    // 1a. Front shirt (Comet torso x 704..1344 with bleed 680..1368, y 944..1890)
    for y in sc(944.0)..sc(1890.0) {
        let yf = (y as f32 + 0.5) * inv_k;
        let tv = ((yf - K21_FRONT_Y.0) / (K21_FRONT_Y.1 - K21_FRONT_Y.0)).clamp(0.0, 1.0);
        let v = lerp(tv, P6_BODY_V.0, P6_BODY_V.1);
        for x in sc(680.0)..sc(1368.0) {
            let xf = (x as f32 + 0.5) * inv_k;
            let tx = (xf - K21_TORSO_X.0) / (K21_TORSO_X.1 - K21_TORSO_X.0);
            let u = lerp(tx, P6_FRONT_U.0, P6_FRONT_U.1).clamp(0.5, 314.0);
            let rgb = sample_uv(u, v);
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&rgb);
        }
    }

    // 1b. Back shirt (Comet torso x 704..1344 with bleed 680..1368, y 20..944; x=704 right side u=481.5, x=1344 left side u=314.5)
    for y in sc(20.0)..sc(944.0) {
        let yf = (y as f32 + 0.5) * inv_k;
        let tv = ((yf - K21_BACK_Y.0) / (K21_BACK_Y.1 - K21_BACK_Y.0)).clamp(0.0, 1.0);
        let v = lerp(tv, P6_BODY_V.0, P6_BODY_V.1);
        for x in sc(680.0)..sc(1368.0) {
            let xf = (x as f32 + 0.5) * inv_k;
            let tx = ((xf - K21_TORSO_X.0) / (K21_TORSO_X.1 - K21_TORSO_X.0)).clamp(0.0, 1.0);
            let u = lerp(tx, P6_BACK_U.0, P6_BACK_U.1).clamp(314.5, 481.5);
            let rgb = sample_uv(u, v);
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&rgb);
        }
    }

    // 2a. SHORT SLEEVES (Comet x 420..764 left, 1284..1628 right, y 680..1222) -> PES 6 v 216..162!
    for (n, sl, x_bleed) in [
        (0usize, K21_SHORT_SL_L, (420.0f32, 766.0f32)),
        (1usize, K21_SHORT_SL_R, (1282.0f32, 1628.0f32)),
    ] {
        let ((shx, cx), (sy0, sy1)) = sl;
        let u_start = n as f32 * P6_SLEEVE_W;
        for y in sc(sy0 - 4.0)..sc(sy1 + 4.0) {
            let yf = (y as f32 + 0.5) * inv_k;
            let mut tu = ((yf - sy0) / (sy1 - sy0)).clamp(0.0, 1.0);
            if n == 1 {
                tu = 1.0 - tu;
            }
            let u = u_start + tu * (P6_SLEEVE_W - 0.5);
            for x in sc(x_bleed.0)..sc(x_bleed.1) {
                let xf = (x as f32 + 0.5) * inv_k;
                // tv = 0 at shoulder (shx) -> v=216, tv = 1 at short cuff (cx) -> v=162
                let tv = ((xf - shx) / (cx - shx)).clamp(0.0, 1.0);
                let v = lerp(tv, P6_SHORT_SLEEVE_V.0, P6_SHORT_SLEEVE_V.1);
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // 2b. LONG SLEEVES (Comet x 4..700 left, 1348..2044 right, y 128..656) -> upper arm v 216..162 + forearm v 218..255.5
    for (n, sl, x_bleed) in [
        (0usize, K21_LONG_SL_L, (0.0f32, 700.0f32)),
        (1usize, K21_LONG_SL_R, (1348.0f32, 2048.0f32)),
    ] {
        let ((shx, elx, wx), (sy0, sy1)) = sl;
        let u_start = n as f32 * P6_SLEEVE_W;
        for y in sc(128.0)..sc(656.0) {
            let yf = (y as f32 + 0.5) * inv_k;
            let mut tu = ((yf - sy0) / (sy1 - sy0)).clamp(0.0, 1.0);
            if n == 1 {
                tu = 1.0 - tu;
            }
            let u = u_start + tu * (P6_SLEEVE_W - 0.5);
            for x in sc(x_bleed.0)..sc(x_bleed.1) {
                let xf = (x as f32 + 0.5) * inv_k;
                // Did we pass the elbow toward the wrist?
                let on_forearm = if n == 0 { xf < elx } else { xf > elx };
                let v = if !on_forearm {
                    let tv = ((xf - shx) / (elx - shx)).clamp(0.0, 1.0);
                    lerp(tv, P6_SHORT_SLEEVE_V.0, P6_SHORT_SLEEVE_V.1)
                } else {
                    let tv = ((xf - elx) / (wx - elx)).clamp(0.0, 1.0);
                    lerp(tv, P6_FOREARM_V.0, P6_FOREARM_V.1)
                };
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // 3. SHORTS LEGS (Comet x 0..672 right leg, 1376..2048 left leg, y 1164..1956)
    // Cyclic wrap around outer stripe (+44.5 at y=1590) so front of thigh (y=1745) maps to u ~ 90 (front crest/brand!)
    for (n, leg, x_bleed) in [
        (0usize, K21_LEG_L, (0.0f32, 672.0f32)),
        (1usize, K21_LEG_R, (1376.0f32, 2048.0f32)),
    ] {
        let ((wx, hx), (ry0, ry1), side_y) = leg;
        let circ = ry1 - ry0;
        let u_start = n as f32 * P6_LEG_W;
        for y in sc(1164.0)..sc(1956.0) {
            let yf = (y as f32 + 0.5) * inv_k;
            let d = ((yf - side_y) / circ).rem_euclid(1.0);
            let local_u = (P6_LEG_OUTER + d * P6_LEG_W).rem_euclid(P6_LEG_W);
            let u = u_start + if n == 1 { P6_LEG_W - local_u } else { local_u };
            for x in sc(x_bleed.0)..sc(x_bleed.1) {
                let xf = (x as f32 + 0.5) * inv_k;
                // Avoid overwriting short sleeve underside notch (x 410..672, y < 1222)
                if yf < 1222.0 && xf > 410.0 && xf < 1638.0 {
                    continue;
                }
                let tv = ((xf - wx) / (hx - wx)).clamp(0.0, 1.0);
                let v = lerp(tv, P6_SHORTS_V.0, P6_SHORTS_V.1);
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // 4. SOCKS (Comet y 634..1156: top y=640 -> u=512, foot y=1150 -> u=389)
    for (i, (xs_f, xe_f, bx0, bx1)) in [
        (K21_SOCK_L_X.0, K21_SOCK_L_X.1, 0.0f32, 396.0f32),
        (K21_SOCK_R_X.0, K21_SOCK_R_X.1, 1652.0f32, 2048.0f32),
    ]
    .iter()
    .enumerate()
    {
        let (sv0, sv1) = P6_SOCK_V[i];
        for y in sc(634.0)..sc(1156.0) {
            let yf = (y as f32 + 0.5) * inv_k;
            let tu = ((yf - K21_SOCK_Y.0) / (K21_SOCK_Y.1 - K21_SOCK_Y.0)).clamp(0.0, 1.0);
            let u = lerp(tu, P6_SOCK_U.0, P6_SOCK_U.1);
            for x in sc(*bx0)..sc(*bx1) {
                let xf = (x as f32 + 0.5) * inv_k;
                let mut tv = ((xf - xs_f) / (xe_f - xs_f)).clamp(0.0, 1.0);
                if i == 1 {
                    tv = 1.0 - tv;
                }
                let v = lerp(tv, sv0, sv1);
                let rgb = sample_uv(u, v);
                let idx = ((y * out_w + x) * 4) as usize;
                out[idx..idx + 3].copy_from_slice(&rgb);
            }
        }
    }

    // 5. Collar (x 664..1384, y 1866..2048) & Captain Armband (x 0..512, y 0..128)
    for y in sc(K21_COLLAR.1.0)..out_h {
        let yf = (y as f32 + 0.5) * inv_k;
        let tu = ((yf - K21_COLLAR.1.0) / (K21_COLLAR.1.1 - K21_COLLAR.1.0)).clamp(0.0, 1.0);
        let u = lerp(tu, P6_COLLAR_U.0, P6_COLLAR_U.1);
        for x in sc(K21_COLLAR.0.0)..sc(K21_COLLAR.0.1) {
            let xf = (x as f32 + 0.5) * inv_k;
            let tv = ((xf - K21_COLLAR.0.0) / (K21_COLLAR.0.1 - K21_COLLAR.0.0)).clamp(0.0, 1.0);
            let v = lerp(tv, P6_COLLAR_V.0, P6_COLLAR_V.1);
            let rgb = sample_uv(u, v);
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&rgb);
        }
    }
    for y in 0..sc(K21_ARMBAND.1.1) {
        let yf = (y as f32 + 0.5) * inv_k;
        let tu = ((yf - K21_ARMBAND.1.0) / (K21_ARMBAND.1.1 - K21_ARMBAND.1.0)).clamp(0.0, 1.0);
        let u = lerp(tu, P6_COLLAR_U.0, P6_COLLAR_U.1);
        for x in 0..sc(K21_ARMBAND.0.1) {
            let xf = (x as f32 + 0.5) * inv_k;
            let tv = ((xf - K21_ARMBAND.0.0) / (K21_ARMBAND.0.1 - K21_ARMBAND.0.0)).clamp(0.0, 1.0);
            let v = lerp(tv, P6_ARMBAND_V.0, P6_ARMBAND_V.1);
            let rgb = sample_uv(u, v);
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&rgb);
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
