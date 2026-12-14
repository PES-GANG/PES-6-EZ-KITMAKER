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

pub fn decode_pes6_text(bytes: &[u8]) -> (String, bool, bool) {
    let has_bom = bytes.starts_with(&[0xEF, 0xBB, 0xBF]);
    let slice = if has_bom { &bytes[3..] } else { bytes };
    match std::str::from_utf8(slice) {
        Ok(s) => (s.to_string(), true, has_bom),
        Err(_) => {
            let s: String = slice.iter().map(|&b| b as char).collect();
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

/// Inspect a PES 6 team kit folder inside `GDB/uni/<team>` and list all valid `p*` / `g*` slots in alphabetical order.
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
    //         kept if they have a kit image OR a non-empty config.txt (so untouched canonical slots are preserved on export).
    // Pass 2: extra variant folders (`pa-2`, `pb-1`, ...) are only included if they actually have their own kit texture
    //         (`all.png`/`all.bmp`/`shirt.png`/`shirt.bmp`), and receive unique sequential IDs after the canonical slots
    //         so they never collide with or clone `pb`/`pc`.
    let mut used = std::collections::HashSet::<String>::new();
    let mut max_p = 0u32;
    let mut max_g = 0u32;
    let mut assigned: Vec<(String, u32, bool, String, PathBuf, Option<PathBuf>, BTreeMap<String, String>)> = Vec::with_capacity(folders.len());
    let mut extras: Vec<(String, PathBuf, PathBuf, BTreeMap<String, String>)> = Vec::new();

    for (fname, dir) in folders {
        let cfg = child_file(&dir, "config.txt").map(|p| parse_pes6_config(&p)).unwrap_or_default();
        let kit_img = child_file(&dir, "all.png")
            .or_else(|| child_file(&dir, "all.bmp"))
            .or_else(|| child_file(&dir, "shirt.png"))
            .or_else(|| child_file(&dir, "shirt.bmp"));

        if let Some((first, num, slot)) = canonical_pes6_slot(&fname) {
            if kit_img.is_none() && cfg.is_empty() {
                continue;
            }
            if used.insert(slot.clone()) {
                if first == 'g' {
                    max_g = max_g.max(num);
                } else {
                    max_p = max_p.max(num);
                }
                assigned.push((slot, num, first == 'g', fname, dir, kit_img, cfg));
                continue;
            }
        }
        if let Some(img) = kit_img {
            extras.push((fname, dir, img, cfg));
        }
    }

    let mut next_p = max_p + 1;
    let mut next_g = max_g + 1;
    for (fname, dir, img, cfg) in extras {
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
        assigned.push((slot, num, is_g, fname, dir, Some(img), cfg));
    }

    assigned.sort_by_key(|&(_, num, is_g, _, _, _, _)| (is_g, num));

    let mut out = Vec::with_capacity(assigned.len());
    for (kslot, _, _, fname, dir, kit_img, cfg) in assigned {

        let back_num = cfg
            .get("numbers")
            .and_then(|v| child_file(&dir, v).or_else(|| Some(dir.join(v)).filter(|p| p.is_file())))
            .or_else(|| child_file(&dir, "num_back.png"))
            .or_else(|| child_file(&dir, "number_back.png"))
            .or_else(|| child_file(&dir, "numbers.png"));

        let shorts_key = format!("shorts.num-pal.{}", fname.to_lowercase());
        let shorts_num = cfg
            .get(&shorts_key)
            .or_else(|| cfg.get("shorts.num-pal"))
            .and_then(|v| child_file(&dir, v).or_else(|| Some(dir.join(v)).filter(|p| p.is_file())))
            .or_else(|| child_file(&dir, "num_shorts.png"))
            .or_else(|| child_file(&dir, "number_shorts.png"))
            .or_else(|| back_num.clone());

        let name_font = child_file(&dir, "font.png").or_else(|| child_file(&dir, "font.bmp"));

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

/// Load a PES 6 kit slot texture as RGBA (`all.png`, or composed from split `shirt.png` + `shorts.png` + `socks.png`).
pub fn load_pes6_slot_rgba(slot: &Pes6SlotDisk) -> Option<(u32, u32, Vec<u8>)> {
    if let Some(all_p) = child_file(&slot.dir, "all.png").or_else(|| child_file(&slot.dir, "all.bmp")) {
        let img = image::open(all_p).ok()?.to_rgba8();
        return Some((img.width(), img.height(), img.into_raw()));
    }
    // Split kit fallback (legacy PES 5 / early PES 6 kits: shirt.png + shorts.png + socks.png)
    let resolve_part = |part: &str| -> Option<image::RgbaImage> {
        let dir = if let Some(sub) = slot.config.get(&format!("{part}.folder")) {
            slot.dir.parent().map(|p| p.join(sub.replace('/', "\\"))).unwrap_or_else(|| slot.dir.clone())
        } else {
            slot.dir.clone()
        };
        let p = child_file(&dir, &format!("{part}.png")).or_else(|| child_file(&dir, &format!("{part}.bmp")))?;
        Some(image::open(p).ok()?.to_rgba8())
    };
    let shirt = resolve_part("shirt")?;
    let mut canvas = image::imageops::resize(&shirt, 1024, 1024, image::imageops::FilterType::Lanczos3);
    if let Some(shorts) = resolve_part("shorts") {
        let sh = image::imageops::resize(&shorts, 912, 280, image::imageops::FilterType::Lanczos3);
        image::imageops::replace(&mut canvas, &sh, 0, 360);
    }
    if let Some(socks) = resolve_part("socks") {
        let sk = image::imageops::resize(&socks, 246, 384, image::imageops::FilterType::Lanczos3);
        image::imageops::replace(&mut canvas, &sk, 778, 640);
    }
    Some((1024, 1024, canvas.into_raw()))
}
