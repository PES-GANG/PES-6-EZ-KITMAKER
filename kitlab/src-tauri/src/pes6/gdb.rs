//! PES 6 Kitserver 6 `GDB/uni` folder discovery, slot mapping (`p1..p9` <-> `pa..pi`, `g1..g9` <-> `ga..gi`),
//! reading existing `all.png` / split `shirt.png+shorts.png+socks.png` kits, and safe `uni/map.txt` updates.

use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// Case-insensitive child folder lookup (`Kitserver` vs `kitserver`, `GDB` vs `gdb`).
pub fn child_dir(parent: &Path, name: &str) -> Option<PathBuf> {
    let direct = parent.join(name);
    if direct.is_dir() {
        return Some(direct);
    }
    let rd = fs::read_dir(parent).ok()?;
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() && e.file_name().to_string_lossy().eq_ignore_ascii_case(name) {
            return Some(p);
        }
    }
    None
}

/// Case-insensitive child file lookup (`PES6.exe` vs `pes6.exe`, `all.png` vs `ALL.PNG`).
pub fn child_file(parent: &Path, name: &str) -> Option<PathBuf> {
    let direct = parent.join(name);
    if direct.is_file() {
        return Some(direct);
    }
    let rd = fs::read_dir(parent).ok()?;
    for e in rd.flatten() {
        let p = e.path();
        if p.is_file() && e.file_name().to_string_lossy().eq_ignore_ascii_case(name) {
            return Some(p);
        }
    }
    None
}

pub fn find_kitserver_dir(game_root: &Path) -> Option<PathBuf> {
    child_dir(game_root, "kitserver")
}

pub fn find_gdb_dir(game_root: &Path) -> Option<PathBuf> {
    find_kitserver_dir(game_root).and_then(|ks| child_dir(&ks, "GDB"))
}

pub fn find_uni_dir(game_root: &Path) -> Option<PathBuf> {
    if let Some(gdb) = find_gdb_dir(game_root) {
        if let Some(uni) = child_dir(&gdb, "uni") {
            return Some(uni);
        }
        return Some(gdb.join("uni"));
    }
    None
}

/// Map KitLab slot (`p1`, `p2`, `p3`, `g1`, `p1x1`) -> PES 6 Kitserver folder (`pa`, `pb`, `pc`, `ga`, `pax1`).
pub fn kitlab_slot_to_pes6(slot: &str) -> String {
    let s = slot.trim().to_lowercase();
    let prefix = if s.starts_with('g') { 'g' } else { 'p' };
    let rest = s.get(1..).unwrap_or("1");
    let mut parts = rest.split('x');
    let n: u32 = parts.next().and_then(|x| x.parse().ok()).unwrap_or(1).max(1);
    let letter = (b'a' + ((n - 1).min(25) as u8)) as char;
    match parts.next() {
        Some(ver) if !ver.is_empty() => format!("{prefix}{letter}x{ver}"),
        _ => format!("{prefix}{letter}"),
    }
}

/// Map exact canonical PES 6 folder name (`pa..pz`, `ga..gz`, `p1..p9`, `g1..g9`) -> KitLab slot (`p1..`, `g1..`).
fn canonical_pes6_slot(folder_name: &str) -> Option<(char, u32, String)> {
    let s = folder_name.trim().to_lowercase();
    if s.is_empty() || s == "masks" || s.starts_with('_') || s.starts_with('.') {
        return None;
    }
    let first = s.chars().next()?;
    if first != 'p' && first != 'g' {
        return None;
    }
    let rest = &s[1..];
    if let Ok(num) = rest.parse::<u32>() {
        if num >= 1 {
            return Some((first, num, format!("{first}{num}")));
        }
    }
    if rest.len() == 1 {
        let ch = rest.as_bytes()[0];
        if ch.is_ascii_lowercase() {
            let idx = (ch - b'a') as u32 + 1;
            return Some((first, idx, format!("{first}{idx}")));
        }
    }
    None
}

/// Map PES 6 folder name (`pa`, `pb`, `pc`, `pd`, `ga`, `gb`, `p1`, `px`) -> KitLab slot (`p1`, `p2`, ..., `g1`...).
pub fn pes6_slot_to_kitlab(folder_name: &str, seq_p: &mut u32, seq_g: &mut u32) -> Option<String> {
    if let Some((first, num, slot)) = canonical_pes6_slot(folder_name) {
        if first == 'g' {
            *seq_g = (*seq_g).max(num + 1);
        } else {
            *seq_p = (*seq_p).max(num + 1);
        }
        return Some(slot);
    }
    let s = folder_name.trim().to_lowercase();
    if s.is_empty() || s == "masks" || s.starts_with('_') || s.starts_with('.') {
        return None;
    }
    let first = s.chars().next()?;
    if first != 'p' && first != 'g' {
        return None;
    }
    // Arbitrary `p*` / `g*` variant name (e.g. `pa-2`, `px`, `gk`): assign next sequential number
    let n = if first == 'g' {
        let v = *seq_g;
        *seq_g += 1;
        v
    } else {
        let v = *seq_p;
        *seq_p += 1;
        v
    };
    Some(format!("{first}{n}"))
}

const CP1252_80_9F: [char; 32] = [
    '\u{20AC}', '\u{0081}', '\u{201A}', '\u{0192}', '\u{201E}', '\u{2026}', '\u{2020}', '\u{2021}',
    '\u{02C6}', '\u{2030}', '\u{0160}', '\u{2039}', '\u{0152}', '\u{008D}', '\u{017D}', '\u{008F}',
    '\u{0090}', '\u{2018}', '\u{2019}', '\u{201C}', '\u{201D}', '\u{2022}', '\u{2013}', '\u{2014}',
    '\u{02DC}', '\u{2122}', '\u{0161}', '\u{203A}', '\u{0153}', '\u{009D}', '\u{017E}', '\u{0178}',
];

pub fn decode_pes6_text(bytes: &[u8]) -> (String, bool, bool) {
    let has_bom = bytes.starts_with(&[0xEF, 0xBB, 0xBF]);
    let slice = if has_bom { &bytes[3..] } else { bytes };
    match std::str::from_utf8(slice) {
        Ok(s) => (s.to_string(), true, has_bom),
        Err(_) => {
            let s: String = slice
                .iter()
                .map(|&b| {
                    if (0x80..=0x9F).contains(&b) {
                        CP1252_80_9F[(b - 0x80) as usize]
                    } else {
                        b as char
                    }
                })
                .collect();
            (s, false, false)
        }
    }
}

pub fn encode_pes6_text(text: &str, was_utf8: bool, had_bom: bool) -> Vec<u8> {
    if was_utf8 {
        let mut out = Vec::with_capacity(text.len() + 3);
        if had_bom {
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        }
        out.extend_from_slice(text.as_bytes());
        out
    } else {
        text.chars()
            .map(|c| if (c as u32) <= 0xFF { c as u8 } else { b'?' })
            .collect()
    }
}

static PES6_CFG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r##"^\s*([A-Za-z0-9_.-]+)\s*=\s*"?([^"#;\r\n]*)"?"##).unwrap());

pub fn parse_pes6_config(path: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Ok(bytes) = fs::read(path) else { return out };
    let (txt, _, _) = decode_pes6_text(&bytes);
    for line in txt.lines() {
        let s = line.trim();
        if s.is_empty() || s.starts_with('#') || s.starts_with(';') {
            continue;
        }
        if let Some(c) = PES6_CFG_RE.captures(s) {
            out.insert(c[1].trim().to_lowercase(), c[2].trim().trim_matches('"').to_string());
        }
    }
    out
}

#[derive(Clone, Debug)]
pub struct Pes6SlotDisk {
    pub kitlab_slot: String,
    pub pes6_folder: String,
    pub dir: PathBuf,
    pub config: BTreeMap<String, String>,
    pub kit_image: Option<PathBuf>,
    pub back_numbers: Option<PathBuf>,
    pub shorts_numbers: Option<PathBuf>,
    pub name_font: Option<PathBuf>,
}

fn resolve_part_dir(slot_dir: &Path, cfg: &BTreeMap<String, String>, part: &str) -> PathBuf {
    if let Some(other) = cfg.get(&format!("{part}.folder")).map(|s| s.trim()).filter(|s| !s.is_empty()) {
        if let Some(parent) = slot_dir.parent() {
            let rel = other.replace('/', "\\");
            if let Some(d) = child_dir(parent, &rel).or_else(|| Some(parent.join(&rel)).filter(|p| p.is_dir())) {
                return d;
            }
        }
    }
    slot_dir.to_path_buf()
}

fn resolve_part_file(dir: &Path, part: &str) -> Option<PathBuf> {
    for name in [
        format!("{part}.png"),
        "all.png".to_string(),
        format!("{part}.bmp"),
        "all.bmp".to_string(),
        "kit.png".to_string(),
        "kit.bmp".to_string(),
    ] {
        if let Some(f) = child_file(dir, &name) {
            return Some(f);
        }
    }
    None
}

fn resolve_rel_file(base_dir: &Path, rel: &str) -> Option<PathBuf> {
    let clean = rel.trim().trim_matches('"').replace('/', "\\");
    if clean.is_empty() {
        return None;
    }
    let direct = base_dir.join(&clean);
    if direct.is_file() {
        return Some(direct);
    }
    child_file(base_dir, &clean)
}

/// Inspect a PES 6 team kit folder inside `GDB/uni/<team>` and list all valid `p*` / `g*` slots.
pub fn read_pes6_team_folder(team_dir: &Path) -> Vec<Pes6SlotDisk> {
    let Ok(rd) = fs::read_dir(team_dir) else { return vec![] };
    let mut folders: Vec<(String, PathBuf)> = rd
        .flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .filter(|(n, _)| {
            let l = n.to_lowercase();
            l != "masks" && !l.starts_with('_') && (l.starts_with('p') || l.starts_with('g'))
        })
        .collect();

    // Kitserver 6 loads player kits (`p*`) in alphabetical order, and goalkeeper kits (`g*`) in alphabetical order
    folders.sort_by(|a, b| {
        let ga = a.0.to_lowercase().starts_with('g');
        let gb = b.0.to_lowercase().starts_with('g');
        (ga, a.0.to_lowercase()).cmp(&(gb, b.0.to_lowercase()))
    });

    // Two-pass slot assignment:
    // Pass 1: canonical folders (`pa`->`p1`, `pb`->`p2`, `pc`->`p3`, `ga`->`g1`, `gb`->`g2`, ...)
    //         kept if they resolve a kit image OR have a non-empty config.txt (so untouched canonical slots are preserved on export).
    // Pass 2: extra variant folders (`pa-2`, `pb-1`, ...) are included if they resolve a kit texture (either their own
    //         `all.png` or via `shirt.folder` + `shorts.folder` / `socks.folder` in `config.txt`), and receive unique
    //         sequential IDs after the canonical slots so they never collide with `pb`/`pc`.
    let mut used = std::collections::HashSet::<String>::new();
    let mut max_p = 0u32;
    let mut max_g = 0u32;
    let mut assigned: Vec<(String, u32, bool, String, PathBuf, Option<PathBuf>, BTreeMap<String, String>)> = Vec::with_capacity(folders.len());
    let mut extras: Vec<(String, PathBuf, PathBuf, BTreeMap<String, String>)> = Vec::new();

    for (fname, dir) in folders {
        let cfg_path = child_file(&dir, "config.txt");
        let cfg = cfg_path.as_ref().map(|p| parse_pes6_config(p)).unwrap_or_default();
        let own_img = child_file(&dir, "all.png")
            .or_else(|| child_file(&dir, "all.bmp"))
            .or_else(|| child_file(&dir, "shirt.png"))
            .or_else(|| child_file(&dir, "shirt.bmp"));
        let resolved_shirt = own_img
            .clone()
            .or_else(|| resolve_part_file(&resolve_part_dir(&dir, &cfg, "shirt"), "shirt"));
        // For stamp hashing: if the folder relies on config.txt combo (`shirt.folder`/`shorts.folder`), use config.txt path
        let stamp_file = own_img.or(cfg_path).or(resolved_shirt.clone());

        if let Some((first, num, slot)) = canonical_pes6_slot(&fname) {
            if resolved_shirt.is_none() && cfg.is_empty() {
                continue;
            }
            if used.insert(slot.clone()) {
                if first == 'g' {
                    max_g = max_g.max(num);
                } else {
                    max_p = max_p.max(num);
                }
                assigned.push((slot, num, first == 'g', fname, dir, stamp_file, cfg));
                continue;
            }
        }
        if resolved_shirt.is_some() {
            if let Some(sf) = stamp_file {
                extras.push((fname, dir, sf, cfg));
            }
        }
    }

    let mut next_p = max_p + 1;
    let mut next_g = max_g + 1;
    for (fname, dir, sf, cfg) in extras {
        let is_g = fname.to_lowercase().starts_with('g');
        let (slot, num) = if is_g {
            while used.contains(&format!("g{next_g}")) {
                next_g += 1;
            }
            let n = next_g;
            next_g += 1;
            (format!("g{n}"), n)
        } else {
            while used.contains(&format!("p{next_p}")) {
                next_p += 1;
            }
            let n = next_p;
            next_p += 1;
            (format!("p{n}"), n)
        };
        used.insert(slot.clone());
        assigned.push((slot, num, is_g, fname, dir, Some(sf), cfg));
    }

    assigned.sort_by_key(|&(_, num, is_g, _, _, _, _)| (is_g, num));

    let mut out = Vec::with_capacity(assigned.len());
    for (kslot, _, _, fname, dir, kit_img, cfg) in assigned {
        let shirt_dir = resolve_part_dir(&dir, &cfg, "shirt");
        let shorts_dir = resolve_part_dir(&dir, &cfg, "shorts");

        let back_num = cfg
            .get("numbers")
            .and_then(|v| resolve_rel_file(&dir, v).or_else(|| resolve_rel_file(&shirt_dir, v)))
            .or_else(|| child_file(&dir, "num_back.png"))
            .or_else(|| child_file(&dir, "number_back.png"))
            .or_else(|| child_file(&dir, "numbers.png"))
            .or_else(|| child_file(&shirt_dir, "num_back.png"))
            .or_else(|| child_file(&shirt_dir, "number_back.png"));

        let shorts_key = format!("shorts.num-pal.{}", fname.to_lowercase());
        let shorts_num = cfg
            .get(&shorts_key)
            .or_else(|| cfg.get("shorts.num-pal"))
            .and_then(|v| resolve_rel_file(&dir, v).or_else(|| resolve_rel_file(&shorts_dir, v)))
            .or_else(|| child_file(&dir, "num_shorts.png"))
            .or_else(|| child_file(&dir, "number_shorts.png"))
            .or_else(|| child_file(&shorts_dir, "num_shorts.png"))
            .or_else(|| back_num.clone());

        let name_font = child_file(&dir, "font.png")
            .or_else(|| child_file(&dir, "font.bmp"))
            .or_else(|| child_file(&shirt_dir, "font.png"));

        out.push(Pes6SlotDisk {
            kitlab_slot: kslot,
            pes6_folder: fname,
            dir,
            config: cfg,
            kit_image: kit_img,
            back_numbers: back_num,
            shorts_numbers: shorts_num,
            name_font,
        });
    }
    out
}

/// Load a PES 6 kit slot texture as RGBA, supporting:
/// 1. Direct `all.png` / `all.bmp`
/// 2. Kitserver combo folders (`shirt.folder`, `shorts.folder`, `socks.folder` + `mask` in `config.txt`, e.g. `pa-2`)
/// 3. Split legacy kits (`shirt.png` + `shorts.png` + `socks.png`)
/// 4. Sleeve/badge `overlay = "patch.png"` composited on top.
pub fn load_pes6_slot_rgba(slot: &Pes6SlotDisk) -> Option<(u32, u32, Vec<u8>)> {
    let shirt_dir = resolve_part_dir(&slot.dir, &slot.config, "shirt");
    let shorts_dir = resolve_part_dir(&slot.dir, &slot.config, "shorts");
    let socks_dir = resolve_part_dir(&slot.dir, &slot.config, "socks");

    let shirt_file = resolve_part_file(&shirt_dir, "shirt")?;
    let shorts_file = resolve_part_file(&shorts_dir, "shorts");
    let socks_file = resolve_part_file(&socks_dir, "socks");

    let is_split_name = |p: &Path| -> bool {
        let n = p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
        n.starts_with("shirt.") || n.starts_with("shorts.") || n.starts_with("socks.")
    };

    let same_all = !is_split_name(&shirt_file)
        && shorts_file.as_ref().map(|p| p == &shirt_file).unwrap_or(true)
        && socks_file.as_ref().map(|p| p == &shirt_file).unwrap_or(true);

    let mut canvas = if same_all {
        image::open(&shirt_file).ok()?.to_rgba8()
    } else if is_split_name(&shirt_file) {
        let shirt = image::open(&shirt_file).ok()?.to_rgba8();
        let mut c = image::imageops::resize(&shirt, 1024, 1024, image::imageops::FilterType::Triangle);
        if let Some(sf) = shorts_file.and_then(|p| image::open(p).ok()).map(|i| i.to_rgba8()) {
            let sh = image::imageops::resize(&sf, 912, 280, image::imageops::FilterType::Triangle);
            image::imageops::replace(&mut c, &sh, 0, 360);
        }
        if let Some(skf) = socks_file.and_then(|p| image::open(p).ok()).map(|i| i.to_rgba8()) {
            let sk = image::imageops::resize(&skf, 246, 384, image::imageops::FilterType::Triangle);
            image::imageops::replace(&mut c, &sk, 778, 640);
        }
        c
    } else {
        // Kitserver 6 `all.png` mask compositing (`shirt.folder` + `shorts.folder` + `socks.folder` + optional `mask`)
        let base_shirt = image::open(&shirt_file).ok()?.to_rgba8();
        let w = base_shirt.width().max(512);
        let h = base_shirt.height().max(512);
        let mut c = if base_shirt.width() == w && base_shirt.height() == h {
            base_shirt
        } else {
            image::imageops::resize(&base_shirt, w, h, image::imageops::FilterType::Triangle)
        };

        let shorts_img = shorts_file
            .filter(|p| p != &shirt_file)
            .and_then(|p| image::open(p).ok())
            .map(|i| {
                let r = i.to_rgba8();
                if r.width() == w && r.height() == h {
                    r
                } else {
                    image::imageops::resize(&r, w, h, image::imageops::FilterType::Triangle)
                }
            });
        let socks_img = socks_file
            .filter(|p| p != &shirt_file)
            .and_then(|p| image::open(p).ok())
            .map(|i| {
                let r = i.to_rgba8();
                if r.width() == w && r.height() == h {
                    r
                } else {
                    image::imageops::resize(&r, w, h, image::imageops::FilterType::Triangle)
                }
            });

        let mask_img = slot
            .config
            .get("mask")
            .and_then(|m| resolve_rel_file(&slot.dir, m))
            .and_then(|p| image::open(p).ok())
            .map(|i| image::imageops::resize(&i.to_rgba8(), w, h, image::imageops::FilterType::Nearest));

        if shorts_img.is_some() || socks_img.is_some() {
            for y in 0..h {
                let v256 = (y as f32 + 0.5) * 256.0 / h as f32;
                for x in 0..w {
                    let u512 = (x as f32 + 0.5) * 512.0 / w as f32;
                    // Kitserver 6 mask colours: Red = shirt, Blue = shorts, Yellow (R+G) = socks
                    let (take_shorts, take_socks) = if let Some(ref m) = mask_img {
                        let mp = m.get_pixel(x, y).0;
                        let is_blue = mp[2] > 140 && mp[0] < 100 && mp[1] < 100;
                        let is_yellow = mp[0] > 140 && mp[1] > 140 && mp[2] < 100;
                        (is_blue, is_yellow)
                    } else {
                        (v256 >= 90.0 && v256 < 160.0 && u512 < 482.0, u512 >= 389.0 && v256 >= 160.0)
                    };
                    if take_shorts {
                        if let Some(ref sh) = shorts_img {
                            c.put_pixel(x, y, *sh.get_pixel(x, y));
                        }
                    } else if take_socks {
                        if let Some(ref sk) = socks_img {
                            c.put_pixel(x, y, *sk.get_pixel(x, y));
                        }
                    }
                }
            }
        }
        c
    };

    // Apply `overlay = "patch.png"` if configured
    if let Some(ov_rel) = slot.config.get("overlay") {
        if let Some(ov_path) = resolve_rel_file(&slot.dir, ov_rel).or_else(|| resolve_rel_file(&shirt_dir, ov_rel)) {
            if let Ok(ov_raw) = image::open(ov_path) {
                let ov = ov_raw.to_rgba8();
                let (cw, ch) = (canvas.width(), canvas.height());
                let ov_scaled = if ov.width() == cw && ov.height() == ch {
                    ov
                } else {
                    image::imageops::resize(&ov, cw, ch, image::imageops::FilterType::Triangle)
                };
                image::imageops::overlay(&mut canvas, &ov_scaled, 0, 0);
            }
        }
    }

    Some((canvas.width(), canvas.height(), canvas.into_raw()))
}
