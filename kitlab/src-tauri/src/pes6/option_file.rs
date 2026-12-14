//! PES 6 Option File (`KONAMI-WIN32PES6OPT`) reader, auto-discovery, `PES6.exe` league table,
//! PESLab6 external teams, and 128-colour / 16-colour club emblem decoder.

use super::constants::{OF_BLOCK, OF_BLOCK_SIZE, OF_BYTE_LENGTH, OF_KEY, OF_KEY_PC};
use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const CIPHER_MAGIC: u32 = 0x7AB3_684C;
const CLUBS_TOTAL: usize = 140;
const CLUBS_START: usize = 751_472;
const CLUB_REC_SIZE: usize = 88;
const FIRST_CUSTOM_EMBLEM: u16 = 292;

const EMB128_START: usize = 911_308;
const EMB128_SIZE: usize = 5_184;
const EMB16_SIZE: usize = 2_176;

const LEAGUE_NAME_ADR: usize = 11_859;
const LEAGUE_FIELD_LEN: usize = 84;
const LEAGUE_MAX_LEN: usize = 61;

const EXE_TABLE_A: usize = 0x95BEF0;
const EXE_DEFAULT_LEAGUES: [&str; 8] = [
    "Premier League",
    "Ligue 1",
    "Serie A",
    "Eredivisie",
    "Primera División",
    "League A",
    "League B",
    "League C",
];

const DEFAULT_NATIONS: [&str; 64] = [
    "Austria", "Belgium", "Bulgaria", "Croatia", "Czech Republic", "Denmark", "England", "Finland",
    "France", "Germany", "Greece", "Hungary", "Ireland", "Italy", "Latvia", "Netherlands",
    "Northern Ireland", "Norway", "Poland", "Portugal", "Romania", "Russia", "Scotland", "Serbia & Montenegro",
    "Slovakia", "Slovenia", "Spain", "Sweden", "Switzerland", "Turkey", "Ukraine", "Wales",
    "Angola", "Cameroon", "Cote d'Ivoire", "Ghana", "Nigeria", "South Africa", "Togo", "Tunisia",
    "Costa Rica", "Mexico", "Trinidad & Tobago", "United States", "Argentina", "Brazil", "Chile", "Colombia",
    "Ecuador", "Paraguay", "Peru", "Uruguay", "Iran", "Japan", "Saudi Arabia", "South Korea",
    "Australia", "Classic England", "Classic France", "Classic Germany", "Classic Italy",
    "Classic Netherlands", "Classic Argentina", "Classic Brazil",
];

pub struct DecryptedOptionFile {
    pub path: PathBuf,
    pub data: Vec<u8>,
}

fn cstr_utf8(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).trim().to_string()
}

impl DecryptedOptionFile {
    pub fn open(path: &Path) -> Result<Self> {
        let raw = fs::read(path)?;
        if raw.len() < OF_BYTE_LENGTH {
            return Err(anyhow!("Not a PES 6 PC Option File ({} bytes)", raw.len()));
        }
        let mut data = raw[..OF_BYTE_LENGTH].to_vec();
        for (i, byte) in data.iter_mut().enumerate() {
            *byte ^= OF_KEY_PC[i & 0xFF];
        }
        for block_idx in 1..OF_BLOCK.len() {
            let start = OF_BLOCK[block_idx];
            let end = start + OF_BLOCK_SIZE[block_idx];
            let mut k = 0usize;
            let mut a = start;
            while a + 3 < end {
                let c = u32::from_le_bytes([data[a], data[a + 1], data[a + 2], data[a + 3]]);
                let p = c.wrapping_sub(OF_KEY[k]).wrapping_add(CIPHER_MAGIC) ^ CIPHER_MAGIC;
                data[a..a + 4].copy_from_slice(&p.to_le_bytes());
                k = (k + 1) % OF_KEY.len();
                a += 4;
            }
        }
        Ok(Self { path: path.to_path_buf(), data })
    }

    pub fn club_name(&self, club_idx: usize) -> String {
        if club_idx >= CLUBS_TOTAL {
            return String::new();
        }
        let a = CLUBS_START + club_idx * CLUB_REC_SIZE;
        cstr_utf8(&self.data[a..a + 49])
    }

    pub fn club_abbr(&self, club_idx: usize) -> String {
        if club_idx >= CLUBS_TOTAL {
            return String::new();
        }
        let a = CLUBS_START + club_idx * CLUB_REC_SIZE + 49;
        cstr_utf8(&self.data[a..a + 3])
    }

    pub fn club_emblem_id(&self, club_idx: usize) -> u16 {
        if club_idx >= CLUBS_TOTAL {
            return 0;
        }
        let a = CLUBS_START + club_idx * CLUB_REC_SIZE + 60;
        u16::from_le_bytes([self.data[a], self.data[a + 1]])
    }

    pub fn league_name(&self, league_idx: usize) -> Option<String> {
        if league_idx >= 29 {
            return None;
        }
        let a = LEAGUE_NAME_ADR + league_idx * LEAGUE_FIELD_LEN;
        if a + LEAGUE_MAX_LEN + 2 > self.data.len() {
            return None;
        }
        let edited = self.data[a + LEAGUE_MAX_LEN + 1] != 0;
        if !edited || self.data[a] == 0 {
            return None;
        }
        let s = cstr_utf8(&self.data[a..a + LEAGUE_MAX_LEN]);
        (!s.is_empty()).then_some(s)
    }

    /// Decode a club's custom 64x64 RGBA emblem from the Option File (128-colour or 16-colour slot).
    pub fn club_emblem_rgba(&self, club_idx: usize) -> Option<(u32, u32, Vec<u8>)> {
        let emb = self.club_emblem_id(club_idx);
        if emb < FIRST_CUSTOM_EMBLEM || emb >= FIRST_CUSTOM_EMBLEM + 150 {
            return None;
        }
        let idx = (emb - FIRST_CUSTOM_EMBLEM) as usize;
        if idx < 50 {
            let base = EMB128_START + idx * EMB128_SIZE;
            if base + 1088 + 4096 > self.data.len() || self.data[base] == 0 {
                return None;
            }
            let mut pal = [[0u8; 4]; 128];
            for c in 0..128 {
                let pa = base + 64 + c * 4;
                let alpha_raw = self.data[pa + 3];
                // PES 6 stores PS2-range alpha 0..=128 (or 0..=255 in some tools)
                let alpha = if alpha_raw <= 128 { (alpha_raw as u16 * 255 / 128) as u8 } else { alpha_raw };
                pal[c] = [self.data[pa], self.data[pa + 1], self.data[pa + 2], alpha];
            }
            let pix_off = base + 1088;
            let mut rgba = Vec::with_capacity(64 * 64 * 4);
            for i in 0..4096 {
                let p = (self.data[pix_off + i] as usize) & 0x7F;
                rgba.extend_from_slice(&pal[p]);
            }
            Some((64, 64, rgba))
        } else {
            let slot = idx - 50;
            let base = (EMB128_START + 49 * EMB128_SIZE) - (slot / 2) * EMB128_SIZE + (slot % 2) * EMB16_SIZE;
            if base + 128 + 2048 > self.data.len() || self.data[base] == 0 {
                return None;
            }
            let mut pal = [[0u8; 4]; 16];
            for c in 0..16 {
                let pa = base + 64 + c * 4;
                let alpha_raw = self.data[pa + 3];
                let alpha = if alpha_raw <= 128 { (alpha_raw as u16 * 255 / 128) as u8 } else { alpha_raw };
                pal[c] = [self.data[pa], self.data[pa + 1], self.data[pa + 2], alpha];
            }
            let pix_off = base + 128;
            let mut rgba = Vec::with_capacity(64 * 64 * 4);
            for i in 0..2048 {
                let b = self.data[pix_off + i];
                let hi = ((b >> 4) & 0x0F) as usize;
                let lo = (b & 0x0F) as usize;
                rgba.extend_from_slice(&pal[hi]);
                rgba.extend_from_slice(&pal[lo]);
            }
            Some((64, 64, rgba))
        }
    }
}

/// Extract the custom `Documents\KONAMI\<save_folder>` name embedded inside `PES6.exe`
/// immediately following GUID `{20418978-752D-491c-AF1E-A2EDE086E000}`.
pub fn read_exe_save_folder(game_root: &Path) -> Option<String> {
    let exe_path = super::gdb::child_file(game_root, "PES6.exe")?;
    let bytes = fs::read(exe_path).ok()?;
    let guid = b"{20418978-752D-491c-AF1E-A2EDE086E000}";
    let pos = bytes.windows(guid.len()).position(|w| w == guid)?;
    let mut i = pos + guid.len();
    while i < bytes.len() && bytes[i] == 0 {
        i += 1;
    }
    let end = bytes[i..].iter().position(|&b| b == 0).map(|n| i + n).unwrap_or(bytes.len());
    if end <= i || end - i > 80 {
        return None;
    }
    let s = String::from_utf8_lossy(&bytes[i..end]).trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// Discover `KONAMI-WIN32PES6OPT` matching the PES 6 patch folder (same priority as PES6.exe & PES Editor AIo).
pub fn discover_option_file(game_root: &Path, explicit: Option<&str>) -> Option<PathBuf> {
    let is_valid_of = |p: &Path| -> bool {
        p.is_file() && p.metadata().map(|m| m.len() >= OF_BYTE_LENGTH as u64).unwrap_or(false)
    };
    if let Some(p) = explicit.filter(|s| !s.trim().is_empty()).map(PathBuf::from) {
        if is_valid_of(&p) {
            return Some(p);
        }
    }

    // 1. Portable save folder directly inside `game_root`
    for rel in [
        "save/folder1/KONAMI-WIN32PES6OPT",
        "save/KONAMI-WIN32PES6OPT",
        "KONAMI-WIN32PES6OPT",
    ] {
        let p = game_root.join(rel);
        if is_valid_of(&p) {
            return Some(p);
        }
    }

    let docs_roots: Vec<PathBuf> = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .map(|u| {
            vec![
                u.join("Documents"),
                u.join("OneDrive").join("Documents"),
                u.join("Documentos"),
                u.join("OneDrive").join("Documentos"),
            ]
        })
        .unwrap_or_default();

    // 2. Exact `Documents\KONAMI\<save_folder>\save\folder1\KONAMI-WIN32PES6OPT` embedded in `PES6.exe`!
    if let Some(save_folder) = read_exe_save_folder(game_root) {
        for doc in &docs_roots {
            for base in [doc.join("KONAMI").join(&save_folder), doc.join(&save_folder)] {
                let p = base.join("save").join("folder1").join("KONAMI-WIN32PES6OPT");
                if is_valid_of(&p) {
                    return Some(p);
                }
            }
        }
    }

    // 3. Fallback scan across `Documents\KONAMI\*\save\folder1\KONAMI-WIN32PES6OPT`
    let mut candidates: Vec<PathBuf> = Vec::new();
    let mut push_if_valid = |p: PathBuf| {
        if is_valid_of(&p) && !candidates.contains(&p) {
            candidates.push(p);
        }
    };
    for doc in &docs_roots {
        fn walk_ofs(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
            if depth > 5 {
                return;
            }
            let Ok(rd) = fs::read_dir(dir) else { return };
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk_ofs(&p, depth + 1, out);
                } else if p
                    .file_name()
                    .map(|n| n.to_string_lossy().eq_ignore_ascii_case("KONAMI-WIN32PES6OPT"))
                    .unwrap_or(false)
                {
                    out.push(p);
                }
            }
        }
        let mut found = Vec::new();
        walk_ofs(&doc.join("KONAMI"), 0, &mut found);
        for f in found {
            push_if_valid(f);
        }
    }

    if candidates.is_empty() {
        return None;
    }

    let game_name = game_root
        .file_name()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let tokens: Vec<String> = game_name
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.len() >= 3 && *t != "pes" && *t != "patch")
        .map(String::from)
        .collect();

    candidates.sort_by_key(|p| {
        let s = p.to_string_lossy().to_lowercase();
        let hits = tokens.iter().filter(|t| s.contains(t.as_str())).count();
        let mtime = p
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        (hits, mtime)
    });
    candidates.pop()
}

/// Read the 8 club league ranges `(first_team_id, last_team_id)` from `PES6.exe` Table A (`0x95BEF0` pairs 8..15).
pub fn read_exe_club_leagues(exe_path: Option<&Path>) -> Vec<(i32, i32)> {
    let default_ranges = vec![
        (64, 83),
        (84, 103),
        (104, 123),
        (124, 141),
        (142, 161),
        (162, 180),
        (181, 198),
        (199, 203),
    ];
    let Some(exe) = exe_path else { return default_ranges };
    let Ok(bytes) = fs::read(exe) else { return default_ranges };
    let off = EXE_TABLE_A + 16 * 4;
    if off + 16 * 4 > bytes.len() {
        return default_ranges;
    }
    let mut out = Vec::with_capacity(8);
    let mut valid = true;
    for g in 0..8 {
        let a = off + g * 8;
        let first = i32::from_le_bytes(bytes[a..a + 4].try_into().unwrap());
        let last = i32::from_le_bytes(bytes[a + 4..a + 8].try_into().unwrap());
        if first != -1 && (first < 64 || last > 203 || first > last) {
            valid = false;
            break;
        }
        out.push((first, last));
    }
    if valid { out } else { default_ranges }
}

pub const CLUB_LEAGUE_SLOTS: [Option<usize>; 8] = [
    Some(1), // Premier League / English league
    Some(2), // Ligue 1 / French league
    Some(4), // Serie A / Italian league
    Some(5), // Eredivisie / Dutch league
    Some(6), // Primera División / Spanish league
    None,    // League A (name from GDB/uni/map.txt section)
    None,    // League B (name from GDB/uni/map.txt section)
    None,    // League C (name from GDB/uni/map.txt section)
];

pub fn default_nation_name(idx: usize) -> &'static str {
    DEFAULT_NATIONS.get(idx).copied().unwrap_or("National Team")
}

pub fn default_league_name(idx: usize) -> &'static str {
    EXE_DEFAULT_LEAGUES.get(idx).copied().unwrap_or("Clubs")
}

/// Read the 5 national region ranges `(first_id, last_id)` from `PES6.exe` Table A (`0x95BEF0` pairs 0..4),
/// plus the trailing classics/other slot `57..63` (matching `ExeLeagues.java` & `LeagueGroups.java`).
pub fn read_exe_national_regions(exe_path: Option<&Path>) -> Vec<((i32, i32), &'static str)> {
    let default_regions = vec![
        ((0, 19), "Europa"),
        ((20, 31), "Europa"),
        ((32, 39), "África"),
        ((40, 51), "América"),
        ((52, 56), "Asia y Oceanía"),
        ((57, 63), "Clásicos / Otras"),
    ];
    let Some(exe) = exe_path else { return default_regions };
    let Ok(bytes) = fs::read(exe) else { return default_regions };
    if EXE_TABLE_A + 10 * 4 > bytes.len() {
        return default_regions;
    }
    let labels = ["Europa", "Europa", "África", "América", "Asia y Oceanía"];
    let mut out = Vec::with_capacity(6);
    let mut max_last = -1i32;
    for g in 0..5 {
        let a = EXE_TABLE_A + g * 8;
        let first = i32::from_le_bytes(bytes[a..a + 4].try_into().unwrap());
        let last = i32::from_le_bytes(bytes[a + 4..a + 8].try_into().unwrap());
        if first < 0 || last > 63 || first > last {
            return default_regions;
        }
        max_last = max_last.max(last);
        out.push(((first, last), labels[g]));
    }
    if max_last < 63 {
        out.push(((max_last + 1, 63), "Clásicos / Otras"));
    }
    out
}

fn strip_leading_section_numbers(s: &str) -> String {
    let mut chars = s.trim().chars().peekable();
    let mut saw_digit = false;
    while let Some(&c) = chars.peek() {
        if c.is_ascii_digit() {
            saw_digit = true;
            chars.next();
        } else if saw_digit && (c == '-' || c == ' ' || c == '.' || c == ')' || c == '_') {
            chars.next();
        } else {
            break;
        }
    }
    let rest: String = chars.collect();
    let trimmed = rest.trim();
    if trimmed.is_empty() {
        s.trim().to_string()
    } else {
        trimmed.to_string()
    }
}

fn letters_only_lower(s: &str) -> String {
    s.chars().filter(|c| c.is_alphabetic()).flat_map(|c| c.to_lowercase()).collect()
}

fn edit_dist_le2(a: &str, b: &str) -> bool {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    if ac.len().abs_diff(bc.len()) > 2 {
        return false;
    }
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    let mut curr = vec![0usize; bc.len() + 1];
    for (i, &ca) in ac.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &cb) in bc.iter().enumerate() {
            let cost = usize::from(ca != cb);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[bc.len()] <= 2
}

fn nice_title_if_shouty(s: &str) -> String {
    let has_lower = s.chars().any(|c| c.is_lowercase());
    let has_upper = s.chars().any(|c| c.is_uppercase());
    if has_upper && !has_lower {
        s.split_whitespace()
            .enumerate()
            .map(|(i, w)| {
                let lw = w.to_lowercase();
                if i > 0 && matches!(lw.as_str(), "de" | "del" | "la" | "el" | "y" | "e" | "do" | "da") {
                    return lw;
                }
                let mut cs = lw.chars();
                match cs.next() {
                    Some(f) => f.to_uppercase().collect::<String>() + cs.as_str(),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        s.to_string()
    }
}

/// Mirror PES Editor AIo's `GdbAssets.pretty(header, path)`:
/// `"7 PREMIER LEAGUE"` + `"07 Premier League\064 Arsenal"` -> `"Premier League"`.
fn pretty_section_name(header: &str, sample_path: Option<&str>) -> String {
    let h = strip_leading_section_numbers(header);
    if let Some(p) = sample_path {
        let norm = p.replace('/', "\\");
        if let Some((first_seg, _)) = norm.split_once('\\') {
            let folder = strip_leading_section_numbers(first_seg);
            if !folder.is_empty() && edit_dist_le2(&letters_only_lower(&folder), &letters_only_lower(&h)) {
                return nice_title_if_shouty(&folder);
            }
        }
    }
    nice_title_if_shouty(&h)
}

/// Parse `# Section Header` comments (and top-level folder names) from `GDB/uni/map.txt`,
/// mirroring PES Editor AIo's `GdbAssets.group(kitId)` + `pretty(header, path)`.
pub fn parse_uni_map_sections(map_text: &str) -> HashMap<u32, String> {
    let mut out: HashMap<u32, String> = HashMap::new();
    let mut current_header: Option<String> = None;
    let mut section_no = 0usize;
    let mut sections: Vec<(String, Vec<(u32, String)>)> = Vec::new();

    for raw in map_text.lines() {
        let l = raw.trim();
        if l.is_empty() {
            continue;
        }
        if let Some(rest) = l.strip_prefix('#') {
            let h = rest.trim_start_matches('#').trim();
            let low = h.to_ascii_lowercase();
            let is_commented_entry = h
                .split_once(',')
                .map(|(a, _)| !a.trim().is_empty() && a.trim().chars().all(|c| c.is_ascii_digit()))
                .unwrap_or(false);
            if !h.is_empty()
                && !is_commented_entry
                && !low.starts_with("kc-")
                && !low.starts_with("kitcreator")
                && !low.starts_with("map generated")
                && !low.starts_with("last updated")
                && !low.starts_with("format")
            {
                current_header = Some(h.to_string());
                section_no += 1;
                sections.push((h.to_string(), Vec::new()));
            }
            continue;
        }
        let Some((id_s, rhs)) = l.split_once(',') else { continue };
        let Ok(id) = id_s.trim().parse::<u32>() else { continue };
        let path = rhs.trim().trim_matches('"').trim().to_string();
        if current_header.is_some() && section_no > 0 {
            sections[section_no - 1].1.push((id, path));
        } else if let Some(top) = path.split(['\\', '/']).next().map(str::trim).filter(|s| !s.is_empty()) {
            out.insert(id, nice_title_if_shouty(&strip_leading_section_numbers(top)));
        }
    }

    for (header0, items) in sections {
        let plain = pretty_section_name(&header0, None);
        let mut chosen = plain.clone();
        for (_, path) in &items {
            let pr = pretty_section_name(&header0, Some(path));
            if pr != plain {
                chosen = pr;
                break;
            }
        }
        for (id, _) in items {
            out.insert(id, chosen.clone());
        }
    }
    out
}

/// Clean a GDB folder name like `"131 FK Bodo Glimt 25-26"` into `"FK Bodo Glimt"`.
pub fn clean_folder_team_name(rel: &str) -> Option<String> {
    let base = rel.replace('/', "\\");
    let leaf = base.rsplit('\\').next().unwrap_or(&base).trim();
    let trimmed = leaf.trim_start_matches(|c: char| c.is_ascii_digit() || c == ' ' || c == '.' || c == '_' || c == '-');
    if trimmed.len() >= 2 {
        Some(trimmed.to_string())
    } else {
        None
    }
}

/// Optional PESLab6 external teams (`296..=3193`) — only loaded when a published runtime (`runtime/leagues.ini`)
/// and `external_teams.ini` both exist, so unpublished/draft `.peslab6` folders do not pollute native PES 6 patches.
pub fn read_peslab6_teams(game_root: &Path) -> Vec<(u32, String, String, String)> {
    let data_dir = game_root.join(".peslab6").join("PESLab6_Data");
    let et = data_dir.join("external_teams.ini");
    if !et.is_file() || !data_dir.join("runtime").join("leagues.ini").is_file() {
        return vec![];
    }
    let parse_kv = |p: &Path| -> HashMap<String, String> {
        let mut m = HashMap::new();
        if let Ok(txt) = fs::read_to_string(p) {
            for line in txt.lines() {
                let s = line.trim();
                if s.is_empty() || s.starts_with('#') || s.starts_with(';') || s.starts_with('[') {
                    continue;
                }
                if let Some((k, v)) = s.split_once('=') {
                    m.insert(k.trim().to_string(), v.trim().to_string());
                }
            }
        }
        m
    };
    let ep_kv = parse_kv(&data_dir.join("editor_project.ini"));
    let mut league_names: HashMap<i32, String> = HashMap::new();
    let l_count: usize = ep_kv.get("league.count").and_then(|s| s.parse().ok()).unwrap_or(0);
    for i in 0..l_count {
        if let (Some(uid), Some(name)) = (
            ep_kv.get(&format!("league.{i}.uid")).and_then(|s| s.parse::<i32>().ok()),
            ep_kv.get(&format!("league.{i}.name")),
        ) {
            league_names.insert(uid, name.clone());
        }
    }

    let kv = parse_kv(&et);
    let count: usize = kv.get("team.count").and_then(|s| s.parse().ok()).unwrap_or(0);
    let mut out = Vec::new();
    for i in 0..count {
        let Some(id) = kv.get(&format!("team.{i}.id")).and_then(|s| s.parse::<u32>().ok()) else { continue };
        if !(296..=3193).contains(&id) {
            continue;
        }
        let name = kv.get(&format!("team.{i}.name")).cloned().unwrap_or_else(|| format!("Team {id}"));
        let abbr = kv.get(&format!("team.{i}.shortName")).cloned().unwrap_or_else(|| "EXT".into());
        let luid: i32 = kv.get(&format!("team.{i}.leagueUid")).and_then(|s| s.parse().ok()).unwrap_or(8);
        let lname = league_names.get(&luid).cloned().unwrap_or_else(|| format!("PESLab6 League {luid}"));
        out.push((id, name, abbr, lname));
    }
    out
}
