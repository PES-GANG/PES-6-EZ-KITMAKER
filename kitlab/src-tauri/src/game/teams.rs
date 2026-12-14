//! Team list: Team.bin (+ livecpk override) joined with the Sider kit-server map and the game's own kit files.
use super::index::GameIndex;
use super::kitserver::{effective_map, parse_map, read_team_folder, read_text};
use anyhow::{anyhow, Result};
use regex::Regex;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct KitSlotInfo {
    pub slot: String,
    pub source: String, // "kitserver" | "game"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config: Option<BTreeMap<String, String>>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TeamInfo {
    pub id: u32,
    pub name: String,
    pub abbr: String,
    pub league: String,
    pub country: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tier: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kit_folder: Option<String>,
    pub managed_by_us: bool,
    pub slots: Vec<KitSlotInfo>,
    pub has_emblem: bool,
}

pub use crate::game::competitions::REFEREE_BASE;

/// Referee kit sets are listed as teams, one per competition (see game/competitions.rs): `p1`..`p5` are referee_1..5.ftex, and
/// `p6`..`p9` the game's own variant textures (referee_EU_1..4, referee_ACL_1..4) where the competition has them.
/// `abbr` is the competition code, `league` the category of the list and `tier` the order inside it.
pub fn referee_teams(entries: &[crate::game::competitions::Entry]) -> Vec<TeamInfo> {
    entries.iter().map(|e| TeamInfo {
        id: e.id, name: e.name.clone(), abbr: e.code.clone(), league: e.group.clone(), country: "Árbitros".into(), tier: Some(e.order()),
        kit_folder: None, managed_by_us: false, has_emblem: false,
        slots: (1..=5).map(|k| KitSlotInfo { slot: format!("p{k}"), source: "referee".into(), file: None, config: None }).collect(),
    }).collect()
}

const REC: usize = 1532;
const NAME_OFF: usize = 368;
const ABBR_OFF: usize = 882;

fn cstr(b: &[u8]) -> String {
    let z = b.iter().position(|&c| c == 0).unwrap_or(b.len());
    String::from_utf8_lossy(&b[..z]).into_owned()
}

/// (id, name, abbreviation, country id of the Country.bin: `(u32 @64 >> 9) & 0x1ff`, checked on 21 countries)
pub fn parse_team_bin(d: &[u8]) -> Vec<(u32, String, String, u32)> {
    let mut out = vec![];
    let mut o = 0;
    while o + REC <= d.len() {
        let id = u32::from_le_bytes(d[o + 8..o + 12].try_into().unwrap());
        let name = cstr(&d[o + NAME_OFF..o + NAME_OFF + 70]);
        let abbr = cstr(&d[o + ABBR_OFF..o + ABBR_OFF + 4]);
        let cid = (u32::from_le_bytes(d[o + 64..o + 68].try_into().unwrap()) >> 9) & 0x1ff;
        if !name.is_empty() { out.push((id, name, abbr, cid)); }
        o += REC;
    }
    out
}

pub fn kit_tex_name(id: u32, slot: &str) -> String { format!("u{id:04}{slot}") }
pub const KIT_TEX_DIR: &str = "Asset/model/character/uniform/texture/#windx11/";
/// Variants of a crest file, best first: a few teams (Sporting CP) only have the `_w` ones in the game.
pub const EMBLEM_SUFFIXES: [&str; 9] = ["_ll", "_l", "", "_w_ll", "_w_l", "_w", "_b_ll", "_b_l", "_b"];
pub fn emblem_path(id: u32, suffix: &str) -> String { format!("common/render/symbol/flag/e_{id:06}_r{suffix}.png") }

fn country_key(k: &str) -> Option<&'static str> {
    Some(match k {
        "ENGLAND" => "Inglaterra", "ITALY" => "Itália", "SPAIN" => "Espanha", "FRANCE" => "França", "NETHERLANDS" => "Países Baixos",
        "PORTUGAL" => "Portugal", "BRAZIL" => "Brasil", "ARGENTINA" => "Argentina", "CHILE" => "Chile", "GERMANY" => "Alemanha",
        "US" => "EUA", "JAPAN" => "Japão", "BELGIUM" => "Bélgica", "RUSSIA" => "Rússia", "GREECE" => "Grécia", "TURKEY" => "Turquia",
        "COLOMBIA" => "Colômbia", "CHINA" => "China", "DENMARK" => "Dinamarca", "SCOTLAND" => "Escócia", "KSA" => "Arábia Saudita",
        _ => return None,
    })
}

/// "MÉXICO" / "COREIA DO SUL" → "México" / "Coreia do Sul"
fn title_case(s: &str) -> String {
    s.to_lowercase()
        .split(' ')
        .enumerate()
        .map(|(i, w)| {
            if i > 0 && matches!(w, "de" | "do" | "da" | "dos" | "das" | "e") { return w.to_string(); }
            let mut c = w.chars();
            match c.next() { Some(f) => f.to_uppercase().collect::<String>() + c.as_str(), None => String::new() }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Country.bin: 1420-byte rows, country id = (u64 @0 >> 10) & 0x1ff, Portuguese name @568 (70 bytes).
pub fn parse_countries(d: &[u8]) -> HashMap<u32, String> {
    let mut out = HashMap::new();
    let mut o = 0;
    while o + 1420 <= d.len() {
        let id = ((u64::from_le_bytes(d[o..o + 8].try_into().unwrap()) >> 10) & 0x1ff) as u32;
        let name = cstr(&d[o + 568..o + 638]);
        if !name.is_empty() { out.insert(id, title_case(&name)); }
        o += 1420;
    }
    out
}

#[derive(Clone, Debug)]
struct LeagueInfo { league: String, country: Option<String>, tier: Option<u32> }

fn standard_league(name: &str) -> Option<LeagueInfo> {
    let m = Regex::new(r"^([A-Z]+)_D(\d)_LEAGUE$").unwrap().captures(name)?;
    let country = country_key(&m[1]).map(String::from).unwrap_or_else(|| title_case(&m[1]));
    Some(LeagueInfo { league: format!("{country} — {}ª divisão", &m[2]), country: Some(country), tier: m[2].parse().ok() })
}

/// In-game league names written by FL26 Mod Studio: fl26world.txt in a livecpk root.
fn world_leagues(gi: &GameIndex, countries: &HashMap<u32, String>) -> HashMap<u32, LeagueInfo> {
    let mut out = HashMap::new();
    let num = |line: &str, k: &str| Regex::new(&format!(r"\b{k}=(\d+)")).unwrap().captures(line).and_then(|c| c[1].parse::<u32>().ok());
    let name_re = Regex::new(r"\bname=(.+?)\s*$").unwrap();
    for r in &gi.paths.livecpk_roots {
        let Some(txt) = read_text(&r.join("fl26world.txt")) else { continue };
        for line in txt.lines() {
            if !line.starts_with("league ") { continue; }
            let Some(name) = name_re.captures(line).map(|c| c[1].to_string()) else { continue };
            let Some(cid) = num(line, "cid").filter(|&c| c > 0) else { continue };
            if out.contains_key(&cid) { continue; }
            let country = num(line, "country").and_then(|c| countries.get(&c).cloned());
            out.insert(cid, LeagueInfo { league: name, country, tier: num(line, "tier").filter(|&t| t > 0) });
        }
    }
    out
}

fn leagues_from_competitions(gi: &GameIndex, countries: &HashMap<u32, String>) -> (HashMap<u32, LeagueInfo>, HashMap<String, LeagueInfo>, HashMap<u32, &'static str>) {
    let mut by_team: HashMap<u32, LeagueInfo> = HashMap::new();
    let mut by_name: HashMap<String, LeagueInfo> = HashMap::new();
    let mut continent: HashMap<u32, &'static str> = HashMap::new();
    let world = world_leagues(gi, countries);
    for w in world.values() { by_name.insert(w.league.clone(), w.clone()); }
    let (Some(comp), Some(ent)) = (gi.read("common/etc/pesdb/Competition.bin"), gi.read("common/etc/pesdb/CompetitionEntry.bin")) else { return (by_team, by_name, continent) };
    let mut names: HashMap<u8, String> = HashMap::new();
    let mut o = 0;
    while o + 36 <= comp.len() {
        let raw = &comp[o + 8..o + 36];
        let z = raw.iter().position(|&c| c == 0).unwrap_or(28);
        names.insert(comp[o + 5], raw[..z].iter().map(|&c| c as char).collect());
        o += 36;
    }
    let national_re = Regex::new(r"^(FIFA_WORLD_CUP|EURO$|COPA_AMERICA|AFC_ASIA_CUP|AFRICA_NATIONS_CUP)").unwrap();
    let mut national = HashSet::new();
    let mut world_teams = HashSet::new();
    let mut o = 0;
    while o + 12 <= ent.len() {
        let team = u32::from_le_bytes(ent[o..o + 4].try_into().unwrap());
        let cid = ent[o + 8];
        o += 12;
        let Some(n) = names.get(&cid) else { continue };
        if national_re.is_match(n) { national.insert(team); }
        if let Some(c) = crate::game::continents::continent_of_competition(n) { continent.entry(team).or_insert(c); }
        let in_game = world.get(&(cid as u32)).cloned();
        let is_world = in_game.is_some();
        let Some(info) = in_game.or_else(|| standard_league(n)) else { continue };
        if !is_world { by_name.insert(info.league.clone(), info.clone()); }
        let replace = match by_team.get(&team) {
            None => true,
            Some(prev) => (is_world && !world_teams.contains(&team)) || (!is_world && !world_teams.contains(&team) && info.tier.unwrap_or(9) < prev.tier.unwrap_or(9)),
        };
        if replace { by_team.insert(team, info); }
        if is_world { world_teams.insert(team); }
    }
    for t in national {
        by_team.entry(t).or_insert(LeagueInfo { league: "Seleções".into(), country: Some("Seleções".into()), tier: None });
    }
    (by_team, by_name, continent)
}

/// A competition of Competition.bin with the teams of CompetitionEntry.bin. `world_n` is the league number of an FL26 Mod Studio world
/// file (`league <n> cid=<id>`): the Sider tournament id such a league plays under.
pub struct CompMember { pub id: u32, pub file: String, pub teams: Vec<u32>, pub world_n: Option<u32>, pub world_name: Option<String>, pub world_country: Option<u32>, pub world_tier: u32 }

pub fn competition_members(gi: &GameIndex) -> Vec<CompMember> {
    let (Some(comp), Some(ent)) = (gi.read("common/etc/pesdb/Competition.bin"), gi.read("common/etc/pesdb/CompetitionEntry.bin")) else { return vec![] };
    let mut world_n: HashMap<u32, (u32, Option<String>, Option<u32>, u32)> = HashMap::new();
    let (cid_re, n_re) = (Regex::new(r"cid=(\d+)").unwrap(), Regex::new(r"^league (\d+)").unwrap());
    for r in &gi.paths.livecpk_roots {
        let Some(txt) = read_text(&r.join("fl26world.txt")) else { continue };
        for line in txt.lines() {
            let (Some(n), Some(c)) = (n_re.captures(line), cid_re.captures(line)) else { continue };
            let num = |k: &str| Regex::new(&format!(r"{k}=(\d+)")).unwrap().captures(line).and_then(|c| c[1].parse::<u32>().ok());
            let name = Regex::new(r"name=(.+?)\s*$").unwrap().captures(line).map(|c| c[1].to_string());
            if let (Ok(n), Ok(c)) = (n[1].parse::<u32>(), c[1].parse::<u32>()) { world_n.entry(c).or_insert((n, name, num("country"), num("tier").unwrap_or(1))); }
        }
    }
    let mut names: Vec<(u32, String)> = vec![];
    let mut o = 0;
    while o + 36 <= comp.len() {
        let raw = &comp[o + 8..o + 36];
        let z = raw.iter().position(|&c| c == 0).unwrap_or(28);
        names.push((comp[o + 5] as u32, raw[..z].iter().map(|&c| c as char).collect()));
        o += 36;
    }
    let mut members: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut o = 0;
    while o + 12 <= ent.len() {
        members.entry(ent[o + 8] as u32).or_default().push(u32::from_le_bytes(ent[o..o + 4].try_into().unwrap()));
        o += 12;
    }
    names.into_iter().map(|(id, file)| {
        let mut teams = members.remove(&id).unwrap_or_default();
        teams.sort(); teams.dedup();
        let w = world_n.get(&id).cloned();
        CompMember { id, file, teams, world_n: w.as_ref().map(|w| w.0), world_name: w.as_ref().and_then(|w| w.1.clone()), world_country: w.as_ref().and_then(|w| w.2), world_tier: w.map(|w| w.3).unwrap_or(1) }
    }).collect()
}

pub fn country_name(key: &str) -> Option<&'static str> { country_key(key) }

/// Collar of every game kit from UniformParameter.bin (records of 120 / 96 bytes listed in a table of (offset, size, id)
/// triples that starts at byte 8; the kit file name `u0107p1` is at byte 40 and the collar model at byte 20, the
/// winter collar at 21: checked on Aston Villa / Greece / Hull City against the game). A livecpk copy wins over the game's.
fn game_collars(gi: &GameIndex) -> HashMap<String, u8> {
    let mut files: HashMap<String, [String; 4]> = HashMap::new();
    const NAME: &str = "common/character0/model/character/uniform/team/UniformParameter.bin";
    let mut out = HashMap::new();
    let roots = gi.paths.livecpk_roots.clone();
    for b in [gi.read(NAME), gi.read_opts(NAME, &roots)].into_iter().flatten() {
        let rd = |o: usize| b.get(o..o + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap()) as usize);
        let (mut i, mut start) = (0, b.len());
        while 8 + i * 12 + 12 <= start {
            let (Some(o), Some(s)) = (rd(8 + i * 12), rd(12 + i * 12)) else { break };
            if s == 0 || s > 200 || o + s > b.len() { break }
            start = start.min(o);
            let r = &b[o..o + s];
            if r.len() > 48 && r[40] == b'u' {
                let name = cstr(&r[40..r.len().min(56)]).to_lowercase();
                // number files of the record, 16 bytes each from byte 56 (back, chest, leg, name)
                if r.len() >= 120 { files.insert(name.clone(), std::array::from_fn(|i| cstr(&r[56 + 16 * i..72 + 16 * i]))); }
                out.entry(name).or_insert(r[20]);
            }
            i += 1;
        }
    }
    *NUMBER_FILES.lock().unwrap() = Some(files);
    out
}

/// Kit name (`u0100p1`) to the number files its `UniformParameter.bin` record names (back, chest, leg, name): the English, Serie A… clubs
/// share league sets (`EPL_whi_back`) instead of having `<kit>_back` files of their own.
static NUMBER_FILES: std::sync::Mutex<Option<HashMap<String, [String; 4]>>> = std::sync::Mutex::new(None);

/// File name (without extension) of a game kit's number texture: `part` is back / chest / leg / name.
pub fn number_file(kit: &str, part: &str) -> String {
    let i = match part { "back" => 0, "chest" => 1, "leg" => 2, _ => 3 };
    let named = NUMBER_FILES.lock().unwrap().as_ref().and_then(|m| m.get(&kit.to_lowercase()).map(|f| f[i].clone())).filter(|f| !f.is_empty());
    named.unwrap_or_else(|| format!("{kit}_{part}"))
}

/// Sidebar category of a team. National teams (the game's "Seleções" and any team named after a country) go to "Internacional" and
/// the rest without a country to "Outras equipas"; both are split by continent, whatever is left goes to "Outros".
/// Kit-server folders written by the injector tools (Misc. Editor / MEGA EDITOR: `FLOTPE\<id>_<name>`) or by this app: the first folder name
/// is a root, not a league.
fn injector_folder(parts: &[&str], id: u32) -> bool {
    let root = parts.first().map(|p| p.to_lowercase()).unwrap_or_default();
    matches!(root.as_str(), "flotpe" | "pes21editoraio" | "kitcreator") || parts.last().map(|l| l.starts_with(&format!("{id}_"))).unwrap_or(false)
}

fn categorize(name: &str, country: Option<String>, league: String, tier: Option<u32>, hint: Option<&'static str>, team_country: Option<&str>, injected: bool) -> (String, String, Option<u32>) {
    use crate::game::continents::{continent_of_keyword, continent_of_name};
    let by_name = continent_of_name(name);
    // the game's generic fictional teams ("Titans Classics"…) are filed under England in Team.bin: keep them apart
    let generic = name.trim().ends_with("Classics");
    match country.as_deref() {
        Some("Seleções") => ("Internacional".into(), by_name.or(hint).unwrap_or("Outros").into(), None),
        None if league == "Outras equipas" && by_name.is_some() => ("Internacional".into(), by_name.unwrap().into(), None),
        // a club added by Misc. Editor / MEGA EDITOR that no competition names a country for: file it under the country of its Team.bin row
        None if injected && !generic && team_country.is_some() => {
            (team_country.unwrap().to_string(), league, tier)
        }
        None if league == "Outras equipas" => {
            let c = if generic { None } else { team_country.and_then(continent_of_name).or(hint).or_else(|| continent_of_keyword(name)) };
            ("Outras equipas".into(), c.unwrap_or("Outros").into(), None)
        }
        None => ("Outras equipas".into(), league, tier),
        Some(c) => (c.to_string(), league, tier),
    }
}

pub fn load_teams(gi: &GameIndex) -> Result<Vec<TeamInfo>> {
    use crate::pes6::gdb::{decode_pes6_text, read_pes6_team_folder};
    use crate::pes6::option_file::{
        clean_folder_team_name, default_league_name, default_nation_name, parse_uni_map_sections,
        read_exe_club_leagues, read_exe_national_regions, read_peslab6_teams, CLUB_LEAGUE_SLOTS,
    };

    let kits_root = gi.paths.kits_root.clone();
    let map_text = kits_root
        .as_ref()
        .and_then(|k| std::fs::read(k.join("map.txt")).ok())
        .map(|b| decode_pes6_text(&b).0)
        .unwrap_or_default();
    let map = effective_map(parse_map(&map_text));
    let map_sections = parse_uni_map_sections(&map_text);

    let of = gi.pes6_of.as_deref();
    let ranges = read_exe_club_leagues(gi.paths.exe.as_deref());
    let mut league_names: Vec<String> = Vec::with_capacity(8);
    for g in 0..8 {
        let mut name = CLUB_LEAGUE_SLOTS[g].and_then(|slot| of.and_then(|o| o.league_name(slot)));
        if name.is_none() {
            let (first, last) = ranges[g];
            if first >= 64 && last >= first {
                let mut seen: Vec<String> = Vec::new();
                for id in (first as u32)..=(last as u32) {
                    if let Some(sec) = map_sections.get(&id) {
                        if !seen.contains(sec) {
                            seen.push(sec.clone());
                        }
                    }
                }
                if !seen.is_empty() && seen.len() <= 3 {
                    name = Some(seen.join(" / "));
                }
            }
        }
        league_names.push(name.unwrap_or_else(|| default_league_name(g).to_string()));
    }

    let build_slots = |id: u32| -> (Option<String>, bool, Vec<KitSlotInfo>) {
        let m = map.get(&id);
        let mut slots = Vec::new();
        if let (Some(m), Some(kr)) = (m, &kits_root) {
            let team_dir = kr.join(m.folder.replace('/', "\\"));
            for s in read_pes6_team_folder(&team_dir) {
                slots.push(KitSlotInfo {
                    slot: s.kitlab_slot,
                    source: "kitserver".into(),
                    file: s.kit_image.map(|p| p.to_string_lossy().into_owned()),
                    config: Some(s.config),
                });
            }
        }
        (m.map(|x| x.folder.clone()), m.map(|x| x.ours).unwrap_or(false), slots)
    };

    let has_png_emblem = |id: u32| -> bool {
        let Some(gdb) = &gi.paths.gdb_dir else { return false };
        gdb.join("PESLab6").join("emblems").join(format!("{id}.png")).is_file()
            || gdb.join("emblems").join(format!("{id}.png")).is_file()
    };

    use rayon::prelude::*;

    // 1. Clubs (GDB IDs 64..=203) in parallel
    let mut out: Vec<TeamInfo> = (0..140usize)
        .into_par_iter()
        .map(|club_idx| {
            let id = (club_idx + 64) as u32;
            let (kit_folder, managed_by_us, slots) = build_slots(id);
            let name = of
                .map(|o| o.club_name(club_idx))
                .filter(|s| !s.is_empty() && !s.starts_with('<'))
                .or_else(|| kit_folder.as_deref().and_then(clean_folder_team_name))
                .unwrap_or_else(|| format!("Club {club_idx}"));
            let abbr = of
                .map(|o| o.club_abbr(club_idx))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| name.chars().filter(|c| c.is_alphanumeric()).take(3).collect::<String>().to_uppercase());

            let mut league = "Other Clubs".to_string();
            let mut tier = Some(9u32);
            for (g, &(first, last)) in ranges.iter().enumerate() {
                if first != -1 && (id as i32) >= first && (id as i32) <= last {
                    league = league_names[g].clone();
                    tier = Some((g as u32) + 1);
                    break;
                }
            }
            let has_emblem = has_png_emblem(id) || of.and_then(|o| o.club_emblem_rgba(club_idx)).is_some();

            TeamInfo {
                id,
                name,
                abbr,
                country: league.clone(),
                league,
                tier,
                kit_folder,
                managed_by_us,
                slots,
                has_emblem,
            }
        })
        .collect();

    // 2. National teams (GDB IDs 0..=63) grouped by PES 6 national regions (like PES Editor AIo LeagueGroups.java)
    let nat_regions = read_exe_national_regions(gi.paths.exe.as_deref());
    let mut nat_region_names: Vec<((i32, i32), String, u32)> = Vec::with_capacity(nat_regions.len());
    for (r_idx, &((first, last), def_label)) in nat_regions.iter().enumerate() {
        let mut counts: HashMap<String, usize> = HashMap::new();
        for id in (first as u32)..=(last as u32) {
            if let Some(sec) = map_sections.get(&id) {
                // Merge "Europa A" / "Europa B" into "Europa" when appropriate
                let clean = sec
                    .trim_end_matches(" A")
                    .trim_end_matches(" B")
                    .trim()
                    .to_string();
                *counts.entry(if clean.is_empty() { sec.clone() } else { clean }).or_insert(0) += 1;
            }
        }
        let best = counts
            .into_iter()
            .max_by_key(|(_, c)| *c)
            .map(|(n, _)| n)
            .unwrap_or_else(|| def_label.to_string());
        nat_region_names.push(((first, last), best, 20 + r_idx as u32));
    }

    let nats: Vec<TeamInfo> = (0..64usize)
        .into_par_iter()
        .map(|nat_idx| {
            let id = nat_idx as u32;
            let (kit_folder, managed_by_us, slots) = build_slots(id);
            let name = kit_folder
                .as_deref()
                .and_then(clean_folder_team_name)
                .unwrap_or_else(|| default_nation_name(nat_idx).to_string());
            let abbr = name
                .chars()
                .filter(|c| c.is_alphanumeric())
                .take(3)
                .collect::<String>()
                .to_uppercase();
            let (region_name, tier) = nat_region_names
                .iter()
                .find(|((f, l), _, _)| (id as i32) >= *f && (id as i32) <= *l)
                .map(|(_, n, t)| (n.clone(), Some(*t)))
                .unwrap_or_else(|| ("Selecciones".to_string(), Some(29)));
            TeamInfo {
                id,
                name,
                abbr,
                country: "Internacional".into(),
                league: region_name,
                tier,
                kit_folder,
                managed_by_us,
                slots,
                has_emblem: has_png_emblem(id),
            }
        })
        .collect();
    out.extend(nats);

    // 3. PESLab6 external teams (GDB IDs 296..=3193), only when published runtime exists
    for (id, name, abbr, league) in read_peslab6_teams(&gi.paths.root) {
        let (kit_folder, managed_by_us, slots) = build_slots(id);
        out.push(TeamInfo {
            id,
            name,
            abbr,
            country: league.clone(),
            league,
            tier: Some(15),
            kit_folder,
            managed_by_us,
            slots,
            has_emblem: has_png_emblem(id),
        });
    }

    Ok(out)
}
