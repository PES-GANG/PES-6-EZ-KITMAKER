//! Sider kit-server (kits.lua) files: map.txt, order.ini / gk_order.ini, per-kit config.txt.
//! kits.lua reads map.txt top to bottom and the LAST entry for a team id wins, so KitCreator appends its own section
//! at the end and never edits lines written by other tools.
use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub fn read_text(p: &Path) -> Option<String> {
    fs::read(p).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

// ---------------------------------------------------------------- config.txt
#[derive(Clone, Debug)]
pub struct ConfigLine { pub key: Option<String>, pub value: Option<String>, pub comment: Option<String>, pub raw: String }

#[derive(Clone, Debug, Default)]
pub struct KitConfig { pub lines: Vec<ConfigLine> }

static LINE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*([A-Za-z0-9_]+)\s*=\s*([^;]*?)\s*(;.*)?$").unwrap());

fn format_line(key: &str, value: &str, comment: Option<&str>) -> String {
    let kv = format!("{key}={value}");
    match comment { Some(c) => format!("{kv:<50}{c}"), None => kv }
}

impl KitConfig {
    pub fn parse(text: &str) -> KitConfig {
        let mut c = KitConfig::default();
        for raw in text.replace('\r', "").split('\n') {
            if let Some(m) = LINE_RE.captures(raw) {
                c.lines.push(ConfigLine { key: Some(m[1].to_string()), value: Some(m[2].to_string()), comment: m.get(3).map(|x| x.as_str().to_string()), raw: raw.to_string() });
            } else {
                c.lines.push(ConfigLine { key: None, value: None, comment: None, raw: raw.to_string() });
            }
        }
        while c.lines.last().map(|l| l.raw.is_empty()).unwrap_or(false) { c.lines.pop(); }
        c
    }
    pub fn get(&self, key: &str) -> Option<&str> {
        self.lines.iter().find(|l| l.key.as_deref() == Some(key)).and_then(|l| l.value.as_deref())
    }
    pub fn set(&mut self, key: &str, value: &str) {
        if let Some(l) = self.lines.iter_mut().find(|l| l.key.as_deref() == Some(key)) {
            l.value = Some(value.to_string());
            l.raw = format_line(key, value, l.comment.as_deref());
        } else {
            self.lines.push(ConfigLine { key: Some(key.into()), value: Some(value.into()), comment: None, raw: format_line(key, value, None) });
        }
    }
    pub fn remove(&mut self, key: &str) {
        self.lines.retain(|l| l.key.as_deref() != Some(key));
    }
    pub fn to_map(&self) -> BTreeMap<String, String> {
        self.lines.iter().filter_map(|l| Some((l.key.clone()?, l.value.clone().unwrap_or_default()))).collect()
    }
    pub fn to_text(&self) -> String {
        self.lines.iter().map(|l| l.raw.as_str()).collect::<Vec<_>>().join("\r\n") + "\r\n"
    }
}

/// Default config for a newly created kit (values taken from a working kit-server kit).
pub fn default_kit_config(file: &str, is_gk: bool) -> KitConfig {
    let chest = if is_gk { 0 } else { 14 };
    KitConfig::parse(&format!(
        "; shirt parameters
ShortSleevesModel=1                               ; 1=Normal (players), 2=Kappa (players), 3=Referee kits only
ShirtModel=144                                    ; 144, 151=Semi-long short sleeves, 160, 176=Legacy
Collar=66                                         ; 1 to 130
TightKit=1                                        ; 0=Off, 1=On
ShirtPattern=1                                    ; 0 to 6
WinterCollar=66                                   ; 1 to 130
LongSleevesType=62                                ; 62=Normal & Undershirt, 187=Only Undershirt

; shirt - back side
Name=0                                            ; 0=On, 1=Off
NameShape=1                                       ; 0=Straight, 1=Light curve, 2=Medium curve, 3=Extreme curve
NameY=29                                          ; 0 to 39
NameSize=6                                        ; 0 to 20
NameStretch=2                                     ; 0 to 3
BackNumberY=8                                     ; 0 to 29
BackNumberSize=24                                 ; 0 to 28
BackNumberSpacing=10                              ; 0 to 14
BackNumberType=0                                  ; 0=Normal, 1=Forced two-digit

; shirt - front side
ChestNumberX=15                                   ; 0 to 29
ChestNumberY=15                                   ; 0 to 29
ChestNumberSize={chest}                                ; 0 to 28

; shorts parameters
ShortsModel=1                                     ; 1 to 16
ShortsNumberSide=0                                ; 0=Left, 1=Right
ShortsNumberX=16                                  ; 0 to 14
ShortsNumberY=7                                   ; 0 to 15
ShortsNumberSize=14                               ; 0 to 28

; texture files
KitFile={file}
BackNumbersFile={file}_back
ChestNumbersFile=
LegNumbersFile={file}_leg
NameFontFile={file}_name

; kit colors
ShirtColor1=#ffffff
ShirtColor2=#000000
UndershirtColor=#ffffff
ShortsColor=#ffffff
SocksColor=#ffffff

; sleeve badge positions
RightShortX=14                                    ; 0 to 31
RightShortY=12                                    ; 0 to 31
RightLongX=14                                     ; 0 to 31
RightLongY=12                                     ; 0 to 31
LeftShortX=0                                      ; 0 to 31
LeftShortY=31                                     ; 0 to 31
LeftLongX=0                                       ; 0 to 31
LeftLongY=31                                      ; 0 to 31

; kit colors from UniColor.bin
UniColor_Color1=#ffffff
UniColor_Color2=#000000
"
    ))
}

// ---------------------------------------------------------------- map.txt
#[derive(Clone, Debug)]
/// `off`: a row of another tool that this app switched off with a reversible `#KC-off ` prefix (see sidermaps::apply).
pub struct MapEntry { pub id: u32, pub folder: String, pub ours: bool, pub off: bool }

pub const KC_BEGIN: &str = "# ---- KitCreator (do not edit by hand) ----";
pub const KC_END: &str = "# ---- end KitCreator ----";
static MAP_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"^\s*(\d+)\s*,\s*"?([^"]*)"#).unwrap());

pub fn parse_map(text: &str) -> Vec<MapEntry> {
    let mut out = vec![];
    let mut ours = false;
    for raw in text.replace('\r', "").split('\n') {
        if raw.starts_with(KC_BEGIN) { ours = true; } else if raw.starts_with(KC_END) { ours = false; }
        let (body, off) = match raw.strip_prefix(crate::game::sidermaps::OFF) { Some(r) => (r, true), None => (raw, false) };
        let line = body.split('#').next().unwrap_or("");
        if let Some(m) = MAP_RE.captures(line) {
            if let Ok(id) = m[1].parse() { out.push(MapEntry { id, folder: m[2].trim().to_string(), ours, off }); }
        }
    }
    out
}

/// Effective map (rows switched off are not part of it; of the rest the last entry of an id is taken).
pub fn effective_map(entries: Vec<MapEntry>) -> std::collections::HashMap<u32, MapEntry> {
    entries.into_iter().filter(|e| !e.off).map(|e| (e.id, e)).collect()
}

/// Replace KitCreator's own section with the given entries (others untouched).
pub fn write_our_section(text: &str, ours: &BTreeMap<u32, String>) -> String { write_our_section_with(text, ours, true) }

/// Same, for map files: `quote` writes `id, "folder"` (map.txt); without it `id, GROUP` (map_comp.txt and referee\map_competitions.txt,
/// whose Lua patterns do not accept quotes).
pub fn write_our_section_with(text: &str, ours: &BTreeMap<u32, String>, quote: bool) -> String {
    let lines: Vec<String> = ours.iter().map(|(id, f)| if quote { format!("{id}, \"{f}\"") } else { format!("{id}, {f}") }).collect();
    write_our_lines(text, &lines)
}

/// Our section (`id, "folder"`), and the rows of other tools for the same ids (a FL26 Mod Studio pack such as GigaPack, FLOTPE...) switched
/// off with the reversible `#KC-off ` prefix: with two rows for one id the kit-server may take either, so the other must not be there.
/// Rows of ids we no longer own are switched back on. Everything else of the file is kept byte for byte.
pub fn write_our_section_exclusive(text: &str, ours: &BTreeMap<u32, String>) -> String {
    let ids: std::collections::BTreeSet<u32> = ours.keys().copied().collect();
    let lines: Vec<String> = ours.iter().map(|(id, f)| format!("{id}, \"{f}\"")).collect();
    crate::game::sidermaps::apply(text, &ids, &lines)
}

/// Replaces KitCreator's own section with these ready-made lines (several lines per id are fine, e.g. referee kits).
pub fn write_our_lines(text: &str, lines: &[String]) -> String {
    let mut kept: Vec<String> = vec![];
    let mut skip = false;
    for l in text.replace('\r', "").split('\n') {
        if l.starts_with(KC_BEGIN) { skip = true; continue; }
        if l.starts_with(KC_END) { skip = false; continue; }
        if !skip { kept.push(l.to_string()); }
    }
    while kept.last().map(|s| s.is_empty()).unwrap_or(false) { kept.pop(); }
    if !lines.is_empty() {
        kept.push(String::new());
        kept.push(KC_BEGIN.into());
        kept.extend(lines.iter().cloned());
        kept.push(KC_END.into());
    }
    kept.join("\r\n") + "\r\n"
}

// ---------------------------------------------------------------- team folder
#[derive(Clone, Debug)]
pub struct KitSlotFiles {
    pub slot: String,
    pub dir: PathBuf,
    pub config: BTreeMap<String, String>,
    pub kit_file: Option<PathBuf>,
    pub back_file: Option<PathBuf>,
    pub leg_file: Option<PathBuf>,
    pub name_file: Option<PathBuf>,
    pub chest_file: Option<PathBuf>,
}

fn read_list(p: &Path) -> Vec<String> {
    // order.ini files saved with a BOM have it glued to the first name ("\u{feff}p1"): that kit would never be found
    read_text(p).map(|t| t.lines().map(|s| s.trim().trim_start_matches('\u{feff}').trim().to_string()).filter(|s| !s.is_empty() && !s.starts_with('#') && !s.starts_with(';')).collect()).unwrap_or_default()
}

pub fn read_team_folder(team_dir: &Path) -> Vec<KitSlotFiles> {
    static RE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"(?i)^[pg]\d+(x\d+)?$").unwrap());
    // the kit folders that really exist (p1, p1x1, g2…), players' first, by number
    let mut dirs: Vec<String> = fs::read_dir(team_dir).map(|rd| rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| re.is_match(n)).collect()).unwrap_or_default();
    let key = |n: &str| -> (bool, u32, u32) {
        let l = n.to_lowercase();
        let mut it = l[1..].split('x');
        (l.starts_with('g'), it.next().and_then(|x| x.parse().ok()).unwrap_or(0), it.next().and_then(|x| x.parse().ok()).unwrap_or(0))
    };
    dirs.sort_by_key(|n| key(n));
    let squash = |n: &str| -> String { n.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase() };
    let mut names: Vec<String> = vec![];
    for n in read_list(&team_dir.join("order.ini")).into_iter().chain(read_list(&team_dir.join("gk_order.ini"))) {
        // "p6x 1" in the list, "p6x1" on disk: same kit
        let n = if team_dir.join(&n).is_dir() { n } else { dirs.iter().find(|d| squash(d) == squash(&n)).cloned().unwrap_or(n) };
        if !names.contains(&n) { names.push(n); }
    }
    // folders the order files do not list are kits of the folder too
    for d in dirs { if !names.iter().any(|n| n.eq_ignore_ascii_case(&d)) { names.push(d); } }
    let mut slots = vec![];
    for slot in names {
        let dir = team_dir.join(&slot);
        let Some(txt) = read_text(&dir.join("config.txt")) else { continue };
        let cfg = KitConfig::parse(&txt);
        let f = |k: &str| cfg.get(k).filter(|v| !v.is_empty()).map(|v| dir.join(format!("{v}.ftex")));
        slots.push(KitSlotFiles {
            kit_file: f("KitFile"), back_file: f("BackNumbersFile"), leg_file: f("LegNumbersFile"), name_file: f("NameFontFile"), chest_file: f("ChestNumbersFile"),
            config: cfg.to_map(), slot, dir: dir.clone(),
        });
    }
    slots
}

// ---------------------------------------------------------------- competitions
/// Competition groups used by an order.ini / gk_order.ini (`[GROUP]` sections), without "default".
pub fn order_groups(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for (g, _) in read_order(&dir.join("order.ini")).into_iter().chain(read_order(&dir.join("gk_order.ini"))) {
        if g != "default" && !out.contains(&g) { out.push(g); }
    }
    out
}

/// Known competitions: code -> ids, from the Sider content folder (SleeveBadge\map.txt and referee\map_competitions.txt).
/// The two files spell the same competition differently ("eng1" / "ENG1", "lib" / "Libertadores"): game/competitions.rs joins them
/// under one code and the ids are added up. A name that is not in that table stays as it is (names that differ only in case are
/// one). Mod-pack folders (`_FL26MyWorld2`, our own `KitCreator_*`) are not competitions and are left out.
pub fn comp_groups_known(content: &Path) -> BTreeMap<String, Vec<u32>> {
    static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"^\s*(\d+)\s*,\s*"?([\w-]+)"#).unwrap());
    let mut out: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    let mut canon: std::collections::HashMap<String, String> = Default::default();
    for f in [content.join("SleeveBadge").join("map.txt"), content.join("referee").join("map_competitions.txt")] {
        for line in read_text(&f).unwrap_or_default().lines() {
            let l = line.trim_start_matches('\u{feff}').split('#').next().unwrap_or("");
            if let Some(m) = RE.captures(l) {
                if m[2].starts_with("KitCreator_") || m[2].starts_with('_') { continue; }
                if let Ok(id) = m[1].parse::<u32>() {
                    let name = match crate::game::competitions::find(&m[2]) {
                        Some(c) => c.code.to_string(),
                        None => canon.entry(m[2].to_lowercase()).or_insert_with(|| m[2].to_string()).clone(),
                    };
                    let v = out.entry(name).or_default();
                    if !v.contains(&id) { v.push(id); }
                }
            }
        }
    }
    out
}

/// Ids of a competition group, whatever the spelling of its name.
pub fn comp_ids(known: &BTreeMap<String, Vec<u32>>, group: &str) -> Vec<u32> {
    let key = crate::game::competitions::find(group).map(|c| c.code).unwrap_or(group);
    known.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.clone()).unwrap_or_default()
}

// ---------------------------------------------------------------- checker (read only)
/// One problem found by `check_kits`. `code` is a stable key the UI translates; `detail` is the raw key / file / value.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitIssue { pub team_id: u32, pub folder: String, pub slot: String, pub severity: String, pub code: String, pub detail: String }

/// `(group, slot)` pairs of an order.ini / gk_order.ini; `[GROUP]` lines start a competition group (kits.lua), the rest is "default".
fn read_order(p: &Path) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut group = "default".to_string();
    for line in read_text(p).unwrap_or_default().lines() {
        let l = line.trim_start_matches('\u{feff}').split(|c| c == ';' || c == '#').next().unwrap_or("").trim();
        if l.is_empty() { continue; }
        if l.starts_with('[') && l.ends_with(']') { group = l[1..l.len() - 1].to_string(); } else { out.push((group.clone(), l.to_string())); }
    }
    out
}

/// Groups named in map_comp.txt (`compId, GROUP[, matchInfo]`).
fn comp_groups(kits_root: &Path) -> std::collections::HashSet<String> {
    static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*\d+\s*,\s*([\w-]+)").unwrap());
    read_text(&kits_root.join("map_comp.txt")).unwrap_or_default().lines()
        .filter_map(|l| RE.captures(l.split('#').next().unwrap_or("")).map(|m| m[1].to_string())).collect()
}

/// Value ranges of config.txt keys, read from the `; 0 to 39` comments of the default config (single source).
fn config_ranges() -> Vec<(String, i64, i64)> {
    static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d+)\s+to\s+(\d+)").unwrap());
    default_kit_config("x", false).lines.iter().filter_map(|l| {
        let m = RE.captures(l.comment.as_deref()?)?;
        let (lo, hi): (i64, i64) = (m[1].parse().ok()?, m[2].parse().ok()?);
        // a key whose own default is outside its comment range (ShortsNumberX=16 "0 to 14") has an unreliable comment: skip it
        let d: i64 = l.value.as_deref()?.trim().parse().ok()?;
        (d >= lo && d <= hi).then(|| (l.key.clone().unwrap_or_default(), lo, hi))
    }).collect()
}

/// Checks the kit-server folders that map.txt points to: missing folder / slot / texture files, values outside the
/// config.txt ranges, competition groups of order.ini that map_comp.txt never names. Writes nothing.
pub fn check_kits(kits_root: &Path) -> Vec<KitIssue> {
    let map = effective_map(parse_map(&read_text(&kits_root.join("map.txt")).unwrap_or_default()));
    let comp = comp_groups(kits_root);
    let ranges = config_ranges();
    let mut entries: Vec<&MapEntry> = map.values().collect();
    entries.sort_by_key(|e| e.id);
    let mut out = vec![];
    let mut seen = std::collections::HashSet::new();
    for e in entries {
        if e.folder.is_empty() || !seen.insert(e.folder.clone()) { continue; }
        let mut add = |slot: &str, sev: &str, code: &str, detail: String| out.push(KitIssue {
            team_id: e.id, folder: e.folder.clone(), slot: slot.into(), severity: sev.into(), code: code.into(), detail,
        });
        let dir = kits_root.join(&e.folder);
        if !dir.is_dir() { add("", "error", "folder_missing", e.folder.clone()); continue; }
        let mut groups_warned = std::collections::HashSet::new();
        for (group, slot) in read_order(&dir.join("order.ini")).into_iter().chain(read_order(&dir.join("gk_order.ini"))) {
            if group != "default" && !comp.contains(&group) && groups_warned.insert(group.clone()) { add(&slot, "warn", "group_unmapped", group.clone()); }
            let sdir = dir.join(&slot);
            let Some(txt) = read_text(&sdir.join("config.txt")) else { add(&slot, "error", "slot_missing", slot.clone()); continue };
            let cfg = KitConfig::parse(&txt);
            for key in ["KitFile", "BackNumbersFile", "LegNumbersFile", "NameFontFile", "ChestNumbersFile"] {
                if let Some(v) = cfg.get(key).filter(|v| !v.is_empty()) {
                    if !sdir.join(format!("{v}.ftex")).exists() { add(&slot, "error", "file_missing", format!("{key}={v}")); }
                }
            }
            for (key, lo, hi) in &ranges {
                if let Some(n) = cfg.get(key).and_then(|v| v.trim().parse::<i64>().ok()) {
                    if n < *lo || n > *hi { add(&slot, "warn", "out_of_range", format!("{key}={n} ({lo}–{hi})")); }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exclusive_map_switches_foreign_rows_off_and_back_on() {
        let base = "# map\n100, \"_Pack\\L\\Team\"\n200, \"X\"\n# end of map";
        let mut ours = BTreeMap::new();
        ours.insert(100u32, "KitCreator\\100".to_string());
        let t = write_our_section_exclusive(base, &ours);
        assert!(t.contains("#KC-off 100, \"_Pack\\L\\Team\""));
        assert!(t.contains("200, \"X\""));
        let eff = effective_map(parse_map(&t));
        assert_eq!(eff[&100].folder, "KitCreator\\100");
        assert!(eff[&100].ours);
        // the switched-off row is still known as the original of the team
        assert!(parse_map(&t).iter().any(|e| e.off && e.id == 100 && e.folder == "_Pack\\L\\Team"));
        // handing the team back restores the row byte for byte
        let back = write_our_section_exclusive(&t, &BTreeMap::new());
        assert_eq!(back, base);
    }
    #[test]
    fn map_section_roundtrip() {
        let base = "# map\r\n100, \"A\\B\"\r\n200, \"X\"\r\n";
        let mut ours = BTreeMap::new();
        ours.insert(100u32, "KitCreator\\L\\T".to_string());
        let t = write_our_section(base, &ours);
        let m = effective_map(parse_map(&t));
        assert_eq!(m[&100].folder, "KitCreator\\L\\T");
        assert!(m[&100].ours);
        assert_eq!(m[&200].folder, "X");
        let back = write_our_section(&t, &BTreeMap::new());
        assert_eq!(back, base);
    }
    #[test]
    fn config_set_keeps_comment() {
        let mut c = default_kit_config("u0001p1", false);
        c.set("Collar", "12");
        assert_eq!(c.get("Collar"), Some("12"));
        assert!(c.to_text().contains("Collar=12"));
        assert!(c.to_text().contains("; 1 to 130"));
    }
    #[test]
    fn checker_finds_problems() {
        let root = std::env::temp_dir().join(format!("kc_check_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let t = root.join("T1");
        fs::create_dir_all(t.join("p1")).unwrap();
        fs::write(root.join("map.txt"), "1, \"T1\"\r\n2, \"Nope\"\r\n").unwrap();
        fs::write(t.join("order.ini"), "p1\r\n[UCL]\r\np2\r\n").unwrap();
        let mut c = default_kit_config("u1p1", false);
        c.set("NameY", "99");
        fs::write(t.join("p1").join("config.txt"), c.to_text()).unwrap();
        let codes: Vec<String> = check_kits(&root).iter().map(|i| format!("{}:{}", i.code, i.detail)).collect();
        for want in ["folder_missing:Nope", "file_missing:KitFile=u1p1", "out_of_range:NameY=99 (0–39)", "group_unmapped:UCL", "slot_missing:p2"] {
            assert!(codes.iter().any(|c| c == want), "missing {want} in {codes:?}");
        }
        let _ = fs::remove_dir_all(&root);
    }
    #[test]
    fn competitions_merge_case_and_skip_packs() {
        let root = std::env::temp_dir().join(format!("kc_comp_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("SleeveBadge")).unwrap();
        fs::create_dir_all(root.join("referee")).unwrap();
        fs::write(root.join("SleeveBadge").join("map.txt"), "17, \"eng1\"\r\n99, \"_FL26MyWorld2\"\r\n40, \"lib\"\r\n").unwrap();
        fs::write(root.join("referee").join("map_competitions.txt"), "# x\r\n17, ENG1\r\n18, ENG1\r\n5, KitCreator_X\r\n41, Libertadores\r\n").unwrap();
        let k = comp_groups_known(&root);
        assert_eq!(k.keys().collect::<Vec<_>>(), vec!["eng1", "lib"]);
        assert_eq!(comp_ids(&k, "ENG1"), vec![17, 18]);
        assert_eq!(comp_ids(&k, "Libertadores"), vec![40, 41]);
        let _ = fs::remove_dir_all(&root);
    }
    #[test]
    fn comp_section_without_quotes() {
        let mut ours = BTreeMap::new();
        ours.insert(2u32, "UCL".to_string());
        let t = write_our_section_with("# comp\r\n", &ours, false);
        assert!(t.contains("\r\n2, UCL\r\n") && !t.contains('"'));
        assert_eq!(write_our_section_with(&t, &BTreeMap::new(), false), "# comp\r\n");
    }
}
