//! PES 6 4-bit indexed PNG font/number encoder (`font.png` 256x64, `num_back.png` 256x128,
//! `num_shorts.png` 256x128), reverse atlas converter for KitLab 3D preview, and Kitserver 6
//! `config.txt` (`windows-1252`) generator.

use flate2::write::ZlibEncoder;
use flate2::Compression;
use std::collections::BTreeMap;
use std::io::Write;

/// Fixed X ranges in PES 6 `font.png` (256x64) measured on real PES 6 GDB fonts.
/// Each entry is `(ch, row_0_or_1, x0_inclusive, x1_inclusive)`.
pub const FONT_SLOTS: [(char, u32, u32, u32); 27] = [
    ('A', 0, 2, 19),   ('B', 0, 24, 37),  ('C', 0, 42, 57),  ('D', 0, 62, 77),
    ('E', 0, 81, 93),  ('F', 0, 97, 109), ('G', 0, 114, 129),('H', 0, 133, 147),
    ('I', 0, 152, 157),('J', 0, 162, 173),('K', 0, 178, 192),('L', 0, 196, 209),
    ('M', 0, 212, 231),('N', 0, 236, 252),
    ('O', 1, 2, 19),   ('P', 1, 23, 37),  ('Q', 1, 42, 59),  ('R', 1, 63, 79),
    ('S', 1, 83, 97),  ('T', 1, 102, 117),('U', 1, 122, 135),('V', 1, 140, 157),
    ('W', 1, 160, 181),('X', 1, 185, 201),('Y', 1, 205, 221),('Z', 1, 226, 241),
    ('.', 1, 246, 250),
];

const SHORTS_ALPHA_RAMP: [u8; 14] = [21, 36, 55, 71, 85, 108, 128, 151, 166, 185, 204, 218, 234, 255];

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn write_chunk(out: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]) {
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(tag);
    out.extend_from_slice(payload);
    let c = crc32(&out[start..]);
    out.extend_from_slice(&c.to_be_bytes());
}

/// Encode a 4-bit indexed PNG (`bit_depth=4`, `color_type=3`, 16-entry `PLTE` + 16-byte `tRNS`, no `bKGD`).
pub fn encode_4bit_indexed_png(indices: &[u8], w: u32, h: u32, plte: &[[u8; 3]; 16], trns: &[u8; 16]) -> Vec<u8> {
    assert_eq!(indices.len(), (w * h) as usize);
    assert_eq!(w % 2, 0);

    let mut out = Vec::with_capacity(2048);
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n");

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.push(4); // bit depth = 4
    ihdr.push(3); // color type = 3 (indexed)
    ihdr.extend_from_slice(&[0, 0, 0]);
    write_chunk(&mut out, b"IHDR", &ihdr);

    let mut plte_bytes = Vec::with_capacity(48);
    for rgb in plte {
        plte_bytes.extend_from_slice(rgb);
    }
    write_chunk(&mut out, b"PLTE", &plte_bytes);
    write_chunk(&mut out, b"tRNS", trns);

    let row_bytes = (w / 2) as usize;
    let mut raw_scanlines = Vec::with_capacity((row_bytes + 1) * h as usize);
    for y in 0..h {
        raw_scanlines.push(0); // filter type 0 (None)
        let row_off = (y * w) as usize;
        for x in (0..w as usize).step_by(2) {
            let hi = indices[row_off + x] & 0x0F;
            let lo = indices[row_off + x + 1] & 0x0F;
            raw_scanlines.push((hi << 4) | lo);
        }
    }
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
    enc.write_all(&raw_scanlines).unwrap();
    let idat = enc.finish().unwrap();
    write_chunk(&mut out, b"IDAT", &idat);
    write_chunk(&mut out, b"IEND", &[]);
    out
}

/// Extract dominant opaque glyph fill colour from an RGBA atlas, ensuring minimum contrast against `bg_rgb`.
pub fn dominant_glyph_color(rgba: &[u8], bg_rgb: [u8; 3]) -> [u8; 3] {
    let mut hist: BTreeMap<u16, (u32, u64, u64, u64)> = BTreeMap::new();
    for px in rgba.chunks_exact(4) {
        if px[3] > 180 {
            let key = (((px[0] >> 4) as u16) << 8) | (((px[1] >> 4) as u16) << 4) | ((px[2] >> 4) as u16);
            let e = hist.entry(key).or_insert((0, 0, 0, 0));
            e.0 += 1;
            e.1 += px[0] as u64;
            e.2 += px[1] as u64;
            e.3 += px[2] as u64;
        }
    }
    let fill = if let Some((_, (cnt, r, g, b))) = hist.into_iter().max_by_key(|(_, v)| v.0) {
        [(r / cnt as u64) as u8, (g / cnt as u64) as u8, (b / cnt as u64) as u8]
    } else {
        [250, 250, 250]
    };
    ensure_contrast(fill, bg_rgb)
}

fn luminance(c: [u8; 3]) -> f32 {
    0.299 * c[0] as f32 + 0.587 * c[1] as f32 + 0.114 * c[2] as f32
}

pub fn ensure_contrast(fill: [u8; 3], bg: [u8; 3]) -> [u8; 3] {
    let diff = (luminance(fill) - luminance(bg)).abs();
    let dist = ((fill[0] as i32 - bg[0] as i32).abs()
        + (fill[1] as i32 - bg[1] as i32).abs()
        + (fill[2] as i32 - bg[2] as i32).abs()) as f32;
    if diff < 38.0 && dist < 110.0 {
        if luminance(bg) > 140.0 { [20, 20, 20] } else { [250, 250, 250] }
    } else {
        fill
    }
}

fn encode_mono_ramp_4bit(alpha_sheet: &[u8], w: u32, h: u32, fill: [u8; 3], shorts_pal: bool) -> Vec<u8> {
    let mut plte = [fill; 16];
    let mut trns = [0u8; 16];
    let mut indices = vec![0u8; (w * h) as usize];

    if shorts_pal {
        plte[1] = [255, 255, 255];
        trns[0] = 0;
        trns[1] = 0;
        for (i, &a) in SHORTS_ALPHA_RAMP.iter().enumerate() {
            trns[i + 2] = a;
        }
        for (i, &a) in alpha_sheet.iter().enumerate() {
            if a < 12 {
                indices[i] = 0;
            } else {
                let mut best = 0usize;
                let mut best_d = i32::MAX;
                for (ri, &ra) in SHORTS_ALPHA_RAMP.iter().enumerate() {
                    let d = (a as i32 - ra as i32).abs();
                    if d < best_d {
                        best_d = d;
                        best = ri;
                    }
                }
                indices[i] = (best + 2) as u8;
            }
        }
    } else {
        trns[0] = 0;
        for i in 1..16 {
            trns[i] = ((255 * i + 7) / 15) as u8;
        }
        for (i, &a) in alpha_sheet.iter().enumerate() {
            if a < 12 {
                indices[i] = 0;
            } else {
                let idx = ((a as u32 * 15 + 127) / 255).clamp(1, 15) as u8;
                indices[i] = idx;
            }
        }
    }
    encode_4bit_indexed_png(&indices, w, h, &plte, &trns)
}

/// Find tight alpha bounding box `(x0, y0, x1_excl, y1_excl)` inside a cell of an RGBA image.
fn tight_alpha_bbox(rgba: &[u8], w: u32, cx0: u32, cy0: u32, cx1: u32, cy1: u32) -> Option<(u32, u32, u32, u32)> {
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (cx1, cy1, cx0, cy0);
    let mut any = false;
    for y in cy0..cy1 {
        for x in cx0..cx1 {
            let a = rgba[((y * w + x) * 4 + 3) as usize];
            if a >= 24 {
                any = true;
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x + 1);
                max_y = max_y.max(y + 1);
            }
        }
    }
    any.then_some((min_x, min_y, max_x, max_y))
}

/// Bilinearly blit an alpha sub-rect `(sx0..sx1, sy0..sy1)` from `src_rgba` into `dst_alpha` at `(dx0..dx1, dy0..dy1)`.
fn blit_alpha(
    src_rgba: &[u8],
    sw: u32,
    sh: u32,
    sx0: u32,
    sy0: u32,
    sx1: u32,
    sy1: u32,
    dst_alpha: &mut [u8],
    dw: u32,
    dx0: u32,
    dy0: u32,
    dw_box: u32,
    dh_box: u32,
) {
    if dw_box == 0 || dh_box == 0 || sx1 <= sx0 || sy1 <= sy0 {
        return;
    }
    let src_bw = (sx1 - sx0) as f32;
    let src_bh = (sy1 - sy0) as f32;
    for dy in 0..dh_box {
        let fy = sy0 as f32 + (dy as f32 + 0.5) * src_bh / dh_box as f32 - 0.5;
        let y0 = fy.floor().clamp(0.0, (sh - 1) as f32) as u32;
        let y1 = (y0 + 1).min(sh - 1);
        let ty = (fy - y0 as f32).clamp(0.0, 1.0);
        for dx in 0..dw_box {
            let fx = sx0 as f32 + (dx as f32 + 0.5) * src_bw / dw_box as f32 - 0.5;
            let x0 = fx.floor().clamp(0.0, (sw - 1) as f32) as u32;
            let x1 = (x0 + 1).min(sw - 1);
            let tx = (fx - x0 as f32).clamp(0.0, 1.0);

            let a = |xx: u32, yy: u32| src_rgba[((yy * sw + xx) * 4 + 3) as usize] as f32;
            let top = a(x0, y0) * (1.0 - tx) + a(x1, y0) * tx;
            let bot = a(x0, y1) * (1.0 - tx) + a(x1, y1) * tx;
            let val = (top * (1.0 - ty) + bot * ty).round().clamp(0.0, 255.0) as u8;
            let out_idx = ((dy0 + dy) * dw + (dx0 + dx)) as usize;
            if out_idx < dst_alpha.len() {
                dst_alpha[out_idx] = dst_alpha[out_idx].max(val);
            }
        }
    }
}

/// Segment glyphs across a horizontal row band (same algorithm as KitLab's `numbers.ts::segmentRow`),
/// so both KitLab-rendered 10/14-column atlases AND recoloured game atlases segment cleanly.
fn segment_glyph_boxes(rgba: &[u8], w: u32, y0: u32, y1: u32, expected: usize) -> Vec<(u32, u32, u32, u32)> {
    let mut col = vec![0u32; w as usize];
    for y in y0..y1 {
        for x in 0..w {
            if rgba[((y * w + x) * 4 + 3) as usize] > 32 {
                col[x as usize] += 1;
            }
        }
    }
    let mut raw: Vec<(u32, u32, u32, u32)> = Vec::new();
    let mut start: Option<u32> = None;
    for x in 0..=w {
        let on = x < w && col[x as usize] > 0;
        if on && start.is_none() {
            start = Some(x);
        } else if !on {
            if let Some(sx) = start {
                if x - sx > 4 {
                    if let Some(bb) = tight_alpha_bbox(rgba, w, sx, y0, x, y1) {
                        raw.push(bb);
                    }
                }
            }
            start = None;
        }
    }
    let mut merged: Vec<(u32, u32, u32, u32)> = Vec::new();
    for b in raw {
        if let Some(last) = merged.last_mut() {
            if b.0.saturating_sub(last.2) < 5 {
                last.2 = b.2;
                last.1 = last.1.min(b.1);
                last.3 = last.3.max(b.3);
                continue;
            }
        }
        merged.push(b);
    }
    if merged.len() == expected {
        return merged;
    }
    // Fallback to uniform grid cells
    let cols = expected as u32;
    (0..cols)
        .map(|i| {
            let cx0 = i * w / cols;
            let cx1 = (i + 1) * w / cols;
            tight_alpha_bbox(rgba, w, cx0, y0, cx1, y1).unwrap_or((cx0, y0, cx1, y1))
        })
        .collect()
}

/// Convert a KitLab digits atlas (`0..9`, typically 2048x256 RGBA) into PES 6 4-bit `num_back.png` or `num_shorts.png` (256x128).
pub fn kitlab_digits_to_pes6_4bit(rgba: &[u8], w: u32, h: u32, bg_rgb: [u8; 3], is_shorts: bool) -> Vec<u8> {
    let fill = dominant_glyph_color(rgba, bg_rgb);
    let boxes = segment_glyph_boxes(rgba, w, 0, h, 10);
    let mut alpha_sheet = vec![0u8; 256 * 128];

    for (digit, &(bx0, by0, bx1, by1)) in boxes.iter().take(10).enumerate() {
        if bx1 <= bx0 || by1 <= by0 {
            continue;
        }
        let row = (digit / 5) as u32;
        let col = (digit % 5) as u32;
        let cell_x = col * 32;
        let cell_y = row * 64;
        // Fit inside 26x54 with 3px horizontal & 5px vertical margin inside the 32x64 cell
        let max_w = 26.0f32;
        let max_h = 54.0f32;
        let gw = (bx1 - bx0) as f32;
        let gh = (by1 - by0) as f32;
        let scale = (max_w / gw).min(max_h / gh);
        let dw = (gw * scale).round().clamp(4.0, 28.0) as u32;
        let dh = (gh * scale).round().clamp(8.0, 58.0) as u32;
        let dx = cell_x + (32 - dw) / 2;
        let dy = cell_y + (64 - dh) / 2;
        blit_alpha(rgba, w, h, bx0, by0, bx1, by1, &mut alpha_sheet, 256, dx, dy, dw, dh);
    }

    encode_mono_ramp_4bit(&alpha_sheet, 256, 128, fill, is_shorts)
}

/// Convert a KitLab name atlas (`A..Z.`, typically 2048x512 RGBA in 2 rows of 14) into PES 6 4-bit `font.png` (256x64).
pub fn kitlab_name_to_pes6_4bit(rgba: &[u8], w: u32, h: u32, bg_rgb: [u8; 3]) -> Vec<u8> {
    let fill = dominant_glyph_color(rgba, bg_rgb);
    let half_h = h / 2;
    let mut boxes = segment_glyph_boxes(rgba, w, 0, half_h, 14);
    boxes.extend(segment_glyph_boxes(rgba, w, half_h, h, 13));

    let mut alpha_sheet = vec![0u8; 256 * 64];
    let cap_h = 22u32; // y 8..=29 inside each 32px row

    for (idx, &(ch, row, x0, x1)) in FONT_SLOTS.iter().enumerate() {
        let Some(&(bx0, by0, bx1, by1)) = boxes.get(idx) else { continue };
        if bx1 <= bx0 || by1 <= by0 {
            continue;
        }
        let slot_w = x1 - x0 + 1;
        let (dw, dh) = if ch == '.' {
            let s = slot_w.min(4).max(2);
            (s, s)
        } else {
            let gw = (bx1 - bx0) as f32;
            let gh = (by1 - by0) as f32;
            let nat_w = (gw * cap_h as f32 / gh.max(1.0)).round() as u32;
            let w_fit = if nat_w as f32 >= slot_w as f32 * 0.6 {
                slot_w
            } else {
                nat_w.clamp(2, slot_w)
            };
            (w_fit, cap_h)
        };
        let dx = x0 + (slot_w - dw) / 2;
        let dy = row * 32 + 30 - dh;
        blit_alpha(rgba, w, h, bx0, by0, bx1, by1, &mut alpha_sheet, 256, dx, dy, dw, dh);
    }

    encode_mono_ramp_4bit(&alpha_sheet, 256, 64, fill, false)
}

/// Generate a solid white fallback 4-bit `font.png` / `num_back.png` / `num_shorts.png` if a team has no font at all.
pub fn pes6_numbers_to_kitlab_rgba(pes6_rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    // PES 6 numbers are 256x128 with 0..4 at row 0 (x 0..160) and 5..9 at row 1 (x 0..160).
    // KitLab expects 10 columns across 2048x256.
    let out_w = 2048u32;
    let out_h = 256u32;
    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    let cell_w = w / 8; // 32 on 256x128
    let cell_h = h / 2; // 64 on 256x128
    if cell_w == 0 || cell_h == 0 {
        return out;
    }
    for d in 0..10u32 {
        let s_col = d % 5;
        let s_row = d / 5;
        let sx0 = s_col * cell_w;
        let sy0 = s_row * cell_h;
        let dx0 = d * (out_w / 10) + 20;
        let dw = (out_w / 10) - 40;
        let dy0 = 16u32;
        let dh = out_h - 32;
        for dy in 0..dh {
            let sy = (sy0 + dy * cell_h / dh).min(h - 1);
            for dx in 0..dw {
                let sx = (sx0 + dx * cell_w / dw).min(w - 1);
                let s_idx = ((sy * w + sx) * 4) as usize;
                let d_idx = (((dy0 + dy) * out_w + (dx0 + dx)) * 4) as usize;
                out[d_idx..d_idx + 4].copy_from_slice(&pes6_rgba[s_idx..s_idx + 4]);
            }
        }
    }
    out
}

/// Convert PES 6 `font.png` (256x64) into KitLab's 2048x512 2x14 RGBA name atlas for 3D preview.
pub fn pes6_font_to_kitlab_rgba(pes6_rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let out_w = 2048u32;
    let out_h = 512u32;
    let mut out = vec![0u8; (out_w * out_h * 4) as usize];
    let sx_k = w as f32 / 256.0;
    let sy_k = h as f32 / 64.0;
    let col_w = out_w / 14;
    for (idx, &(_, row, x0, x1)) in FONT_SLOTS.iter().enumerate() {
        let sx0 = (x0 as f32 * sx_k).round() as u32;
        let sx1 = ((x1 + 1) as f32 * sx_k).round().min(w as f32) as u32;
        let sy0 = (row as f32 * 32.0 * sy_k).round() as u32;
        let sy1 = ((row + 1) as f32 * 32.0 * sy_k).round().min(h as f32) as u32;
        if sx1 <= sx0 || sy1 <= sy0 {
            continue;
        }
        let d_row = (idx / 14) as u32;
        let d_col = (idx % 14) as u32;
        let src_w = sx1 - sx0;
        let dw = ((src_w * 7).min(col_w - 24)).max(16);
        let dx0 = d_col * col_w + (col_w - dw) / 2;
        let dy0 = d_row * 256 + 20;
        let dh = 216u32;
        for dy in 0..dh {
            let sy = (sy0 + dy * (sy1 - sy0) / dh).min(h - 1);
            for dx in 0..dw {
                let sx = (sx0 + dx * (sx1 - sx0) / dw).min(w - 1);
                let s_idx = ((sy * w + sx) * 4) as usize;
                let d_idx = (((dy0 + dy) * out_w + (dx0 + dx)) * 4) as usize;
                out[d_idx..d_idx + 4].copy_from_slice(&pes6_rgba[s_idx..s_idx + 4]);
            }
        }
    }
    out
}

/// Generate a valid Kitserver 6 `config.txt` (encoded as `windows-1252` / ASCII) from KitLab's kit parameters.
pub fn generate_pes6_config_txt(
    description: &str,
    pes6_slot: &str,
    is_national: bool,
    kitlab_cfg: &BTreeMap<String, serde_json::Value>,
    shirt_rgb: [u8; 3],
    shorts_rgb: [u8; 3],
    has_numbers: bool,
    existing_model: Option<u32>,
) -> Vec<u8> {
    let get_num = |k: &str, def: i64| -> i64 {
        kitlab_cfg
            .get(k)
            .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())))
            .unwrap_or(def)
    };

    let model = existing_model.unwrap_or(33);
    // In PES 2021 collars, models 2, 12..25, etc. are polo collars; default to "no" unless collar looks raised
    let collar_id = get_num("Collar", 66);
    let collar_yes = matches!(collar_id, 2 | 5 | 12 | 13 | 19 | 20 | 31 | 32 | 54 | 82 | 105);

    let name_off = get_num("Name", 0) != 0;
    let name_y = get_num("NameY", 29);
    let name_loc = if name_off {
        "off"
    } else if name_y < 12 {
        "bottom"
    } else {
        "top"
    };

    let name_shape = match get_num("NameShape", 0) {
        0 => "type1",
        1 => "type2",
        _ => "type3",
    };

    let chest_sz = get_num("ChestNumberSize", if is_national { 14 } else { 0 });
    let shirt_num_loc = if is_national && chest_sz > 0 { "center" } else { "off" };

    let shorts_sz = get_num("ShortsNumberSize", 14);
    let shorts_side = get_num("ShortsNumberSide", 0);
    let shorts_num_loc = if shorts_sz <= 0 {
        "off"
    } else if shorts_side == 1 {
        "right"
    } else {
        "left"
    };

    let clean_desc: String = description.chars().filter(|&c| c != '"' && c != '\r' && c != '\n').collect();
    let mut lines = vec![
        "# Generated by PES KitLab (PES 6 EZ KITMAKER)".to_string(),
        format!("description = \"{clean_desc}\""),
        format!("model = {model}"),
        format!("collar = {}", if collar_yes { "yes" } else { "no" }),
        format!("name.location = {name_loc}"),
        format!("name.shape = {name_shape}"),
        format!("shirt.number.location = {shirt_num_loc}"),
        format!("shorts.number.location = {shorts_num_loc}"),
        format!("radar.color = {:02X}{:02X}{:02X}", shirt_rgb[0], shirt_rgb[1], shirt_rgb[2]),
        format!("shorts.color = {:02X}{:02X}{:02X}", shorts_rgb[0], shorts_rgb[1], shorts_rgb[2]),
    ];
    if has_numbers {
        lines.push("numbers = \"num_back.png\"".to_string());
        lines.push(format!("shorts.num-pal.{pes6_slot} = \"num_shorts.png\""));
    }
    let text = lines.join("\r\n") + "\r\n";
    // Encode as windows-1252 (Latin-1 subset + '?' fallback)
    text.chars()
        .map(|c| if (c as u32) <= 0xFF { c as u8 } else { b'?' })
        .collect()
}
