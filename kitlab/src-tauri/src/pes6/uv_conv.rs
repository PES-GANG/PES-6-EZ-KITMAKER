//! Bidirectional UV texture conversion between PES KitLab's 2048x2048 layout (Comet / PES 2021 UV)
//! and PES 6 Kitserver's `all.png` (1024x1024 32-bit RGBA; 512x256 UV units = u*2, v*4).
//!
//! 0.2.6: the hand-written rectangle mapping of 0.2.4/0.2.5 is replaced by a measured UV mesh
//! (`pes6_uv_mesh.bin.z`, built by `kitlab/scripts/pes6_uv_mesh.py`). The PES 6 texture is cut into
//! 20 islands (front/back body, shoulder pieces, collar strip, armband, two shorts legs, short sleeves,
//! long sleeves, two socks...) on an 8 px grid; each grid node stores the Comet texel it shows.
//! The alpha mask is the one real Kitserver kits share (majority of The Den's Premier League `pa`).
//!
//! Real PES 6 layout (1024 px), as the mesh encodes it:
//! - body v 0..90 (y 0..358): front x ~40..535 (centre ~285), back x ~535..963 + 0..40 (wraps), top strip
//!   y 0..118 = front chest, two shoulder pieces (x 0..130, 505..625) and back top
//! - collar strip x 963..1024, y 0..358; captain armband x 963..1024, y 360..436
//! - shorts y 360..636: player's left leg x 316..796, right leg x 796..960 + 0..316 (wraps)
//! - short sleeves y 644..792 (x 0..388 right arm, 392..776 left arm); long sleeves y 796..1020
//! - socks x 780..1024: left sock y 645..828, right sock y 837..1020

use once_cell::sync::Lazy;

const MESH_Z: &[u8] = include_bytes!("pes6_uv_mesh.bin.z");
/// The mesh works in 1024x1024 PES 6 pixels and 2048x2048 Comet pixels.
const P6: f32 = 1024.0;
const K21: f32 = 2048.0;

struct Island {
    cx0: u32,
    cy0: u32,
    cw: u32,
    ch: u32,
    /// (cw+1)*(ch+1) nodes, Comet (x, y) in 2048 px
    nodes: Vec<[f32; 2]>,
}

struct Mesh {
    cs: u32,
    g: u32,
    /// g*g cells: island index or 255
    cells: Vec<u8>,
    islands: Vec<Island>,
    /// 1024*1024 opaque flags of a real all.png
    alpha: Vec<bool>,
}

static MESH: Lazy<Mesh> = Lazy::new(|| {
    use std::io::Read;
    let mut raw = Vec::new();
    flate2::read::ZlibDecoder::new(MESH_Z).read_to_end(&mut raw).expect("pes6 uv mesh");
    assert_eq!(&raw[0..4], b"P6UV");
    let rd16 = |o: usize| u16::from_le_bytes([raw[o], raw[o + 1]]);
    let cs = rd16(6) as u32;
    let n = rd16(8) as usize;
    let g = 1024 / cs;
    let mut o = 10;
    let cells = raw[o..o + (g * g) as usize].to_vec();
    o += (g * g) as usize;
    let mut islands = Vec::with_capacity(n);
    for _ in 0..n {
        let (cx0, cy0, cw, ch) = (rd16(o) as u32, rd16(o + 2) as u32, rd16(o + 4) as u32, rd16(o + 6) as u32);
        o += 8;
        let cnt = ((cw + 1) * (ch + 1)) as usize;
        let mut nodes = Vec::with_capacity(cnt);
        for _ in 0..cnt {
            let x = i16::from_le_bytes([raw[o], raw[o + 1]]) as f32 / 8.0;
            let y = i16::from_le_bytes([raw[o + 2], raw[o + 3]]) as f32 / 8.0;
            nodes.push([x, y]);
            o += 4;
        }
        islands.push(Island { cx0, cy0, cw, ch, nodes });
    }
    let mut alpha = vec![false; 1024 * 1024];
    for y in 0..1024usize {
        for x in 0..1024usize {
            alpha[y * 1024 + x] = raw[o + y * 128 + x / 8] & (0x80 >> (x % 8)) != 0;
        }
    }
    Mesh { cs, g, cells, islands, alpha }
});

impl Mesh {
    fn node(&self, isl: &Island, nx: u32, ny: u32) -> [f32; 2] {
        isl.nodes[((ny - isl.cy0) * (isl.cw + 1) + (nx - isl.cx0)) as usize]
    }

    /// PES 6 pixel (1024 space) -> Comet pixel (2048 space).
    fn to_comet(&self, x: f32, y: f32) -> Option<[f32; 2]> {
        let csf = self.cs as f32;
        let cx = ((x / csf).floor().max(0.0) as u32).min(self.g - 1);
        let cy = ((y / csf).floor().max(0.0) as u32).min(self.g - 1);
        let id = self.cells[(cy * self.g + cx) as usize];
        if id == 255 {
            return None;
        }
        let isl = &self.islands[id as usize];
        let fx = (x / csf - cx as f32).clamp(0.0, 1.0);
        let fy = (y / csf - cy as f32).clamp(0.0, 1.0);
        let a = self.node(isl, cx, cy);
        let b = self.node(isl, cx + 1, cy);
        let c = self.node(isl, cx, cy + 1);
        let d = self.node(isl, cx + 1, cy + 1);
        let mut out = [0.0f32; 2];
        for k in 0..2 {
            let top = a[k] + (b[k] - a[k]) * fx;
            let bot = c[k] + (d[k] - c[k]) * fx;
            out[k] = top + (bot - top) * fy;
        }
        Some(out)
    }

    fn opaque(&self, x: f32, y: f32) -> bool {
        let xi = (x.max(0.0) as usize).min(1023);
        let yi = (y.max(0.0) as usize).min(1023);
        self.alpha[yi * 1024 + xi]
    }
}

/// Where a PES 6 `all.png` texel (in 512x256 UV units) shows on the KitLab / Comet 2048x2048 texture.
pub fn pes6_uv_to_kit21(u: f32, v: f32) -> Option<(f32, f32)> {
    MESH.to_comet(u * 2.0, v * 4.0).map(|p| (p[0], p[1]))
}

/// Whether a PES 6 `all.png` texel (512x256 UV units) is opaque in real Kitserver kits.
pub fn pes6_uv_is_opaque(u: f32, v: f32) -> bool {
    MESH.opaque(u * 2.0, v * 4.0)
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
    // Dominant colour, not a per-channel median: on a white shirt with an orange stripe the per-channel
    // median mixes both into a pink that exists nowhere on the kit (it showed in the neck of Cobresal).
    let mut bins = std::collections::HashMap::<u16, (u32, [u32; 3])>::new();
    for i in 0..rs.len() {
        let key = ((rs[i] as u16 >> 3) << 10) | ((gs[i] as u16 >> 3) << 5) | (bs[i] as u16 >> 3);
        let e = bins.entry(key).or_insert((0, [0; 3]));
        e.0 += 1;
        e.1[0] += rs[i] as u32;
        e.1[1] += gs[i] as u32;
        e.1[2] += bs[i] as u32;
    }
    let (n, sum) = bins.into_values().max_by_key(|(n, _)| *n).unwrap();
    [(sum[0] / n) as u8, (sum[1] / n) as u8, (sum[2] / n) as u8]
}

/// Convert a 2048x2048 KitLab RGBA texture into a PES 6 32-bit RGBA `all.png` (`out_size` = 1024 by default).
pub fn kit21_to_pes6_rgba(src_rgba: &[u8], src_w: u32, src_h: u32, out_size: u32) -> Vec<u8> {
    let mesh = &*MESH;
    let out_w = out_size.max(512);
    let out_h = out_w;
    let kx = src_w as f32 / K21;
    let ky = src_h as f32 / K21;
    let sx = P6 / out_w as f32;
    let sy = P6 / out_h as f32;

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
    for r in 0..out_h {
        let y = (r as f32 + 0.5) * sy;
        for c in 0..out_w {
            let x = (c as f32 + 0.5) * sx;
            let idx = ((r * out_w + c) * 4) as usize;
            let rgb = match mesh.to_comet(x, y) {
                Some([px, py]) => sample_rgb(src_rgba, src_w, src_h, px * kx, py * ky),
                // unused texels: collar strip colour on the right, shorts colour in the shorts band
                None if x >= 963.0 && y < 640.0 => collar_base,
                None if (360.0..640.0).contains(&y) => shorts_base,
                None => shirt_base,
            };
            out[idx..idx + 3].copy_from_slice(&rgb);
            out[idx + 3] = if mesh.opaque(x, y) { 255 } else { 0 };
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
    let mesh = &*MESH;
    let out_w = out_size.clamp(64, 2048);
    let out_h = out_w;
    let k = out_w as f32 / K21; // Comet px -> output px
    let sx = w as f32 / P6; // PES 6 px (1024) -> source px
    let sy = h as f32 / P6;

    let shirt_col = median_box_rgb(pes6_rgba, w, h, (200.0 * sx) as u32, (80.0 * sy) as u32, (430.0 * sx) as u32, (320.0 * sy) as u32);
    let shorts_col = median_box_rgb(pes6_rgba, w, h, (330.0 * sx) as u32, (400.0 * sy) as u32, (780.0 * sx) as u32, (600.0 * sy) as u32);
    let socks_col = median_box_rgb(pes6_rgba, w, h, (800.0 * sx) as u32, (660.0 * sy) as u32, (1010.0 * sx) as u32, (1010.0 * sy) as u32);
    let sleeve_col = median_box_rgb(pes6_rgba, w, h, (20.0 * sx) as u32, (660.0 * sy) as u32, (370.0 * sx) as u32, (780.0 * sy) as u32);

    // Zone-aware background so texels no island reaches (and mip-map bleed) get the right part colour
    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    for y in 0..out_h {
        let yf = (y as f32 + 0.5) / k;
        for x in 0..out_w {
            let xf = (x as f32 + 0.5) / k;
            let col = if yf >= 1160.0 && yf < 1968.0 && (xf < 688.0 || xf >= 1360.0) {
                shorts_col
            } else if yf >= 628.0 && yf < 1160.0 && (xf < 405.0 || xf >= 1643.0) {
                socks_col
            } else if (yf < 660.0 && (xf < 700.0 || xf >= 1348.0)) || (yf >= 680.0 && yf < 1222.0 && ((xf >= 420.0 && xf < 704.0) || (xf >= 1344.0 && xf < 1628.0))) {
                sleeve_col
            } else {
                shirt_col
            };
            let idx = ((y * out_w + x) * 4) as usize;
            out[idx..idx + 3].copy_from_slice(&col);
            out[idx + 3] = 255;
        }
    }

    // Rasterise every mesh cell (two triangles) into Comet space; barycentric -> PES 6 texel
    let csf = mesh.cs as f32;
    let mut covered = vec![false; (out_w * out_h) as usize];
    for cy in 0..mesh.g {
        for cx in 0..mesh.g {
            let id = mesh.cells[(cy * mesh.g + cx) as usize];
            if id == 255 {
                continue;
            }
            let isl = &mesh.islands[id as usize];
            let p = |nx: u32, ny: u32| -> ([f32; 2], [f32; 2]) {
                let c = mesh.node(isl, nx, ny);
                ([c[0] * k, c[1] * k], [nx as f32 * csf, ny as f32 * csf])
            };
            let (a, b, c, d) = (p(cx, cy), p(cx + 1, cy), p(cx, cy + 1), p(cx + 1, cy + 1));
            for tri in [[a, b, d], [a, d, c]] {
                raster_tri(&tri, out_w, out_h, &mut |ox, oy, pu, pv| {
                    // only texels of this island that the kit really paints (edge cells reach past the island)
                    let (gx, gy) = ((pu / csf).floor(), (pv / csf).floor());
                    if gx < 0.0 || gy < 0.0 || gx >= mesh.g as f32 || gy >= mesh.g as f32 {
                        return;
                    }
                    if mesh.cells[(gy as u32 * mesh.g + gx as u32) as usize] != id || !mesh.opaque(pu, pv) {
                        return;
                    }
                    let (si, sj) = (((pu * sx) as u32).min(w - 1), ((pv * sy) as u32).min(h - 1));
                    if pes6_rgba[((sj * w + si) * 4 + 3) as usize] < 16 {
                        return;
                    }
                    let rgb = sample_rgb(pes6_rgba, w, h, pu * sx, pv * sy);
                    let i = (oy * out_w + ox) as usize;
                    out[i * 4..i * 4 + 3].copy_from_slice(&rgb);
                    covered[i] = true;
                });
            }
        }
    }

    // Neck hole (KitLab `NECK_HOLE`, Comet x 888..1156, y 900..1070): no PES 6 texel lands there, but the Comet
    // collar models show it as the inside of the collar. PES 6 draws the collar from the strip at x 963..1024,
    // so fill it with that strip (along the neck = strip length, across = strip width).
    let neck_rgba = |xf: f32, yf: f32| -> Option<[u8; 3]> {
        let inside = xf >= 888.0 && xf < 1156.0 && yf >= 900.0 && yf < 1070.0
            && !(yf < 920.0 && (xf < 893.0 || xf >= 1151.0));
        if !inside {
            return None;
        }
        let t = (xf - 888.0) / (1156.0 - 888.0);
        let s = (yf - 900.0) / (1070.0 - 900.0);
        Some(sample_rgb(pes6_rgba, w, h, (968.0 + s * 50.0) * sx, (6.0 + t * 348.0) * sy))
    };
    for y in sc_k(900.0, k)..sc_k(1070.0, k).min(out_h) {
        let yf = (y as f32 + 0.5) / k;
        for x in sc_k(888.0, k)..sc_k(1156.0, k).min(out_w) {
            let i = (y * out_w + x) as usize;
            if covered[i] {
                continue;
            }
            if let Some(rgb) = neck_rgba((x as f32 + 0.5) / k, yf) {
                out[i * 4..i * 4 + 3].copy_from_slice(&rgb);
                covered[i] = true;
            }
        }
    }

    // Bleed a few texels past the island edges so mip-maps and seams never show the background
    let passes = ((out_w as f32 / 512.0).ceil() as u32).max(1) * 2;
    for _ in 0..passes {
        let prev = covered.clone();
        for y in 0..out_h {
            for x in 0..out_w {
                let i = (y * out_w + x) as usize;
                if prev[i] {
                    continue;
                }
                let mut acc = [0u32; 3];
                let mut n = 0u32;
                for (dx, dy) in [(-1i32, 0i32), (1, 0), (0, -1), (0, 1)] {
                    let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                    if nx < 0 || ny < 0 || nx >= out_w as i32 || ny >= out_h as i32 {
                        continue;
                    }
                    let j = (ny as u32 * out_w + nx as u32) as usize;
                    if prev[j] {
                        for ch in 0..3 {
                            acc[ch] += out[j * 4 + ch] as u32;
                        }
                        n += 1;
                    }
                }
                if n > 0 {
                    for ch in 0..3 {
                        out[i * 4 + ch] = (acc[ch] / n) as u8;
                    }
                    covered[i] = true;
                }
            }
        }
    }
    out
}

#[inline]
fn sc_k(v: f32, k: f32) -> u32 {
    (v * k).floor().max(0.0) as u32
}

/// Fills a triangle given as ([comet_x, comet_y] in output px, [pes6_x, pes6_y] in 1024 px) vertices.
fn raster_tri(t: &[([f32; 2], [f32; 2]); 3], w: u32, h: u32, f: &mut dyn FnMut(u32, u32, f32, f32)) {
    let (p0, p1, p2) = (t[0].0, t[1].0, t[2].0);
    let d = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1]);
    if d.abs() < 1e-6 {
        return;
    }
    let x0 = p0[0].min(p1[0]).min(p2[0]).floor().max(0.0) as u32;
    let x1 = (p0[0].max(p1[0]).max(p2[0]).ceil().max(0.0) as u32).min(w);
    let y0 = p0[1].min(p1[1]).min(p2[1]).floor().max(0.0) as u32;
    let y1 = (p0[1].max(p1[1]).max(p2[1]).ceil().max(0.0) as u32).min(h);
    for y in y0..y1 {
        let py = y as f32 + 0.5;
        for x in x0..x1 {
            let px = x as f32 + 0.5;
            let l0 = ((p1[1] - p2[1]) * (px - p2[0]) + (p2[0] - p1[0]) * (py - p2[1])) / d;
            let l1 = ((p2[1] - p0[1]) * (px - p2[0]) + (p0[0] - p2[0]) * (py - p2[1])) / d;
            let l2 = 1.0 - l0 - l1;
            if l0 < -1e-4 || l1 < -1e-4 || l2 < -1e-4 {
                continue;
            }
            let u = l0 * t[0].1[0] + l1 * t[1].1[0] + l2 * t[2].1[0];
            let v = l0 * t[0].1[1] + l1 * t[1].1[1] + l2 * t[2].1[1];
            f(x, y, u, v);
        }
    }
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
