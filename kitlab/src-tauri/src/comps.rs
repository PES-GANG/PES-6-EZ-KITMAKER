//! Competitions tab: per-competition stadium / scoreboard / ball / logo / sleeve badge and per-team stadium, written to the Sider content maps
//! (our section only, see game/sidermaps.rs) and to our livecpk root. Choices live in KitCreatorData\competitions.json, only in the app, until
//! `comps_import` ("Importar para o jogo") replays them into the game.
use crate::game::sidermaps::{self as sm, BallPick, StadiumPick};
use crate::game::tex::{decode_ftex, encode_ftex, ftex_info, TexFormat};
use crate::store::{b64, encode_png, write_zip, Store};
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

pub const EXHIBITION: u32 = 65535;
/// emblemLc variants the game reads (all PNG in a livecpk root): name suffix, size.
const LOGO_VARIANTS: [(&str, u32); 6] = [("_l", 256), ("_ll", 512), ("_b_l", 256), ("_b_ll", 512), ("_w_l", 256), ("_w_ll", 512)];

#[derive(Default, Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CompAssign {
    pub stadium: Option<StadiumPick>,
    pub scoreboard: Option<String>,
    pub ball: Option<BallPick>,
    pub logo: bool,
    pub badge: bool,
}
impl CompAssign { fn is_empty(&self) -> bool { *self == CompAssign::default() } }

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompState {
    pub comps: BTreeMap<u32, CompAssign>,
    pub team_stadiums: BTreeMap<u32, StadiumPick>,
    pub teams: BTreeMap<u32, TeamEdit>,
    /// changes saved here that the game does not have yet
    pub pending: bool,
    /// teams whose crest the game has from here (while pending), so a crest removed here is removed there
    pub applied_emblems: BTreeSet<u32>,
}
impl CompState {
    fn emblem_teams(&self) -> BTreeSet<u32> { self.teams.iter().filter(|(_, e)| e.emblem).map(|(t, _)| *t).collect() }
    /// Call before changing anything: the choices stop matching the game.
    fn touch(&mut self) {
        if !self.pending { self.applied_emblems = self.emblem_teams(); self.pending = true; }
    }
}

/// Edits of a team's Team.bin / Coach.bin / Derby.bin rows (written to a copy of the tables in our livecpk root).
#[derive(Default, Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TeamEdit {
    pub name: Option<String>,
    pub abbr: Option<String>,
    /// an existing coach of Coach.bin (its key)
    pub coach_key: Option<u32>,
    /// a coach made here: new Coach.bin row with key CUSTOM_COACH + team id, optional photo
    pub coach_name: Option<String>,
    pub coach_photo: bool,
    pub rivals: Option<Vec<u32>>,
    /// a club crest chosen here (written as the game's e_<id>_r*.png variants)
    pub emblem: bool,
    /// the two team colours (hex): the first two colours of the main kit's row in UniformParameter.bin
    pub color1: Option<String>,
    pub color2: Option<String>,
}
impl TeamEdit { fn is_empty(&self) -> bool { *self == TeamEdit::default() } }
pub const CUSTOM_COACH: u32 = 200_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompRow {
    /// the Sider competition code (SleeveBadge folder of the game), when the table knows it
    pub code: Option<String>,
    /// Competition.bin id (the logo `emb_<id>` and the teams belong to it)
    pub id: u32, pub name: String, pub file_name: String, pub teams: Vec<u32>,
    /// sidebar group (a country, or one of the two international ones) and the order inside it
    pub group: String, pub order: u32,
    /// Sider tournament ids it plays under (the maps use these, not the Competition.bin id); empty when the Sider has no equivalent
    pub sider_ids: Vec<u32>,
    /// what the game uses now for it: stadium, scoreboard, ball (the game's own rows)
    #[serde(default)]
    pub now: [String; 3],
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StadiumRow { pub id: String, pub name: String, pub folder: String, pub group: String }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreboardRow { pub folder: String, pub name: String, pub group: String, pub preview: bool }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BallRow { pub id: String, pub name: String, pub folder: String, pub preview: bool, pub group: String }
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Current { pub stadiums: BTreeMap<u32, String>, pub scoreboards: BTreeMap<u32, String>, pub balls: BTreeMap<u32, String>, pub team_stadiums: BTreeMap<u32, String>, pub team_stadium_folders: BTreeMap<u32, String> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub comps: Vec<CompRow>, pub stadiums: Vec<StadiumRow>, pub balls: Vec<BallRow>, pub scoreboards: Vec<ScoreboardRow>,
    pub state: CompState, pub current: Current,
    /// which Sider modules are present (their maps exist)
    pub has: Vec<String>,
    /// Coach.bin (key, name) and, per team, its coach key and rivals as the game will read them
    pub coaches: Vec<(u32, String)>,
    pub team_coach: BTreeMap<u32, u32>,
    pub rivals: BTreeMap<u32, Vec<u32>>,
    /// per team, its two colours as the game will read them (home kit row of UniformParameter.bin)
    pub team_colors: BTreeMap<u32, [String; 2]>,
}

fn png_url(png: &[u8]) -> String { format!("data:image/png;base64,{}", b64(png)) }

fn thumb_png(rgba: Vec<u8>, w: u32, h: u32, max: u32) -> Result<Vec<u8>> {
    let img = image::RgbaImage::from_raw(w, h, rgba).ok_or_else(|| anyhow!("bad image"))?;
    let img = if w > max { image::imageops::resize(&img, max, (h * max / w).max(1), image::imageops::FilterType::Triangle) } else { img };
    encode_png(img.as_raw(), img.width(), img.height())
}

/// Image file → square RGBA of `n` px (contain, transparent borders).
fn fit_square(path: &Path, n: u32) -> Result<Vec<u8>> {
    let img = image::open(path)?.to_rgba8();
    let (w, h) = (img.width().max(1), img.height().max(1));
    let k = (n as f32 / w as f32).min(n as f32 / h as f32);
    let (nw, nh) = (((w as f32 * k).round() as u32).max(1), ((h as f32 * k).round() as u32).max(1));
    let r = image::imageops::resize(&img, nw, nh, image::imageops::FilterType::Lanczos3);
    let mut out = image::RgbaImage::new(n, n);
    image::imageops::overlay(&mut out, &r, ((n - nw) / 2) as i64, ((n - nh) / 2) as i64);
    Ok(out.into_raw())
}

impl Store {
    fn comps_dir(&self) -> PathBuf { self.data_dir.join("competitions") }
    pub fn comp_state(&self) -> CompState {
        fs::read(self.data_dir.join("competitions.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    fn save_comp_state(&self, s: &CompState) -> Result<()> {
        fs::write(self.data_dir.join("competitions.json"), serde_json::to_vec_pretty(s)?)?;
        Ok(())
    }
    pub(crate) fn content_dir(&self) -> Result<PathBuf> {
        let kr = self.kits_root()?;
        Ok(kr.parent().unwrap_or(&kr).to_path_buf())
    }


    /// Competitions of the game with the Sider ids they play under. The Sider's tournament ids are not Competition.bin's ids (Premier League is
    /// 9 there and 17 in the Sider maps), so each one is matched through its Competition.bin name to the table of game/competitions.rs.
    pub fn comp_table(&self, team_ids: &BTreeSet<u32>) -> Result<Vec<CompRow>> {
        use crate::game::competitions as cm;
        let content = self.content_dir()?;
        let gi = self.gi.read().unwrap();
        let countries = gi.read("common/etc/pesdb/Country.bin").map(|d| crate::game::teams::parse_countries(&d)).unwrap_or_default();
        let known = crate::game::kitserver::comp_groups_known(&content);
        let static_ids: std::collections::HashSet<u32> = known.values().flatten().copied().collect();
        let entries = cm::entries(&gi.paths.livecpk_roots, &countries, &static_ids);
        let re = regex::Regex::new(r"^([A-Z]+)_D(\d)_(LEAGUE|CUP)$").unwrap();
        let sc = regex::Regex::new(r"^([A-Z]+)_SUPER_CUP$").unwrap();
        let cup1 = regex::Regex::new(r"^([A-Z]+)_CUP$").unwrap();
        let mut taken: BTreeSet<String> = BTreeSet::new();
        let mut out: Vec<CompRow> = vec![];
        for m in crate::game::teams::competition_members(&gi) {
            let by_country = |k: &str, kind: u8, tier: Option<u8>| {
                let g = crate::game::teams::country_name(k)?;
                // table entries only: the world ones are a letter and digits (w11, c3…)
                let table = |kind: u8| entries.iter().find(|e| e.group == g && e.kind == kind && tier.map_or(true, |t| e.tier == t) && !e.code.chars().skip(1).all(|c| c.is_ascii_digit()));
                // the table files some national cups under "league cup" (chlc = Copa Chile): take it when the country has no plain cup
                table(kind).or_else(|| if kind == 1 { table(2) } else { None })
            };
            let entry = if let Some(n) = m.world_n { cm::find_entry(&entries, &format!("w{n}")) } else {
                let f = m.file.as_str();
                let fixed = match f {
                    "UEFA_CHAMPIONS_LEAGUE" => Some("UCL"), "UEFA_EUROPE_LEAGUE" => Some("UEL"), "UEFA_SUPER_CUP" => Some("USC"), "COPA_LIBERTADORES" => Some("lib"),
                    "AFC_CHAMPIONS_LEAGUE" => Some("ACL"), "FIFA_CLUB_WORLD_CUP" => Some("FCWC"), "EURO" => Some("Euro"), "COPA_AMERICA" => Some("CopaAmerica"),
                    "AFC_ASIA_CUP" => Some("AFC"), "AFRICA_NATIONS_CUP" => Some("CAF"), "FIFA_WORLD_CUP" => Some("FWC"), "SPE_FRIENDLY_MATCH" => Some("FP"),
                    // the confederations' qualifying rounds all play under the Sider's one qualifiers entry
                    "FIFA_WORLD_CUP_EUROPE" | "FIFA_WORLD_CUP_ASIA" | "FIFA_WORLD_CUP_AFRICA" | "FIFA_WORLD_CUP_NCAMERICA" | "FIFA_WORLD_CUP_SAMERICA" => Some("FWCq"), _ => None,
                };
                if let Some(c) = fixed { cm::find_entry(&entries, c) }
                else if let Some(c) = re.captures(f) { if &c[3] == "LEAGUE" { by_country(&c[1], 0, c[2].parse().ok()) } else { by_country(&c[1], 1, None) } }
                else if let Some(c) = sc.captures(f) { by_country(&c[1], 3, None) }
                else if let Some(c) = cup1.captures(f) { by_country(&c[1], 1, None) }
                else { None }
            };
            let (name, group, order, mut ids) = match entry {
                Some(e) => {
                    let mut ids = cm::find(&e.code).map(|c| crate::game::kitserver::comp_ids(&known, c.code)).unwrap_or_default();
                    for x in &e.extra_ids { if !ids.contains(x) { ids.push(*x); } }
                    (e.name.clone(), e.group.clone(), e.order(), ids)
                }
                None if m.world_n.is_some() => {
                    let g = m.world_country.and_then(|c| countries.get(&c)).map(|c| match c.as_str() { "Holanda" => "Países Baixos".to_string(), "Estados Unidos" => "EUA".to_string(), c => c.to_string() }).unwrap_or_else(|| "Outras competições".into());
                    (m.world_name.clone().unwrap_or_else(|| pretty(&m.file)), g, m.world_tier, vec![m.world_n.unwrap()])
                }
                None => {
                    // a country's competition the Sider table does not know: named after its country
                    let f = m.file.as_str();
                    let (key, kind, tier) = if let Some(c) = re.captures(f) { (c[1].to_string(), if &c[3] == "LEAGUE" { 0 } else { 1 }, c[2].parse::<u32>().unwrap_or(1)) }
                        else if let Some(c) = sc.captures(f) { (c[1].to_string(), 3, 1) } else if let Some(c) = cup1.captures(f) { (c[1].to_string(), 1, 1) } else { (String::new(), 9, 1) };
                    // a promotion play-off belongs to its country too, after the divisions
                    let playoff = f.split_once("_D").filter(|(_, rest)| rest.ends_with("_PLAYOFF")).and_then(|(k, _)| crate::game::teams::country_name(k));
                    if let Some(g) = playoff { (pretty(&m.file), g.to_string(), 5, vec![]) } else {
                    match crate::game::teams::country_name(&key) {
                        Some(g) if kind < 9 => {
                            let name = match (kind, tier) { (0, 1) => format!("Liga ({g})"), (0, t) => format!("Liga ({g}) - {t}ª divisão"), (1, _) => format!("Taça ({g})"), _ => format!("Supertaça ({g})") };
                            (name, g.to_string(), kind as u32 * 10 + tier, vec![])
                        }
                        _ => (pretty(&m.file), "Outras competições".to_string(), 900, vec![]),
                    }
                    }
                }
            };
            // international competitions are named after their confederation and sorted FIFA (national teams), UEFA, AFC, CONMEBOL, CONCACAF, CAF; the Champions Cups are preseason tournaments, without one
            let intl: Option<(&str, &str, u32, &str)> = match m.file.as_str() {
                "UEFA_CHAMPIONS_LEAGUE" => Some(("UEFA", "Liga dos Campeões", 0, cm::INTL_CLUBS)),
                "UEFA_EUROPE_LEAGUE" => Some(("UEFA", "Liga Europa", 1, cm::INTL_CLUBS)),
                "FL_UECL" => Some(("UEFA", "Conference League", 2, cm::INTL_CLUBS)),
                "UEFA_SUPER_CUP" => Some(("UEFA", "Supertaça Europeia", 3, cm::INTL_CLUBS)),
                "EURO" => Some(("UEFA", "Campeonato da Europa", 4, cm::INTL_NATIONAL)),
                "FIFA_WORLD_CUP_EUROPE" => Some(("UEFA", "Qualificação Mundial", 5, cm::INTL_NATIONAL)),
                "AFC_CHAMPIONS_LEAGUE" => Some(("AFC", "Liga dos Campeões da Ásia", 10, cm::INTL_CLUBS)),
                "CHAMPIONS_CUP_ASIA" => Some(("", "Champions Cup - Asia", 61, cm::INTL_CLUBS)),
                "AFC_ASIA_CUP" => Some(("AFC", "Taça da Ásia", 12, cm::INTL_NATIONAL)),
                "FIFA_WORLD_CUP_ASIA" => Some(("AFC", "Qualificação Mundial", 13, cm::INTL_NATIONAL)),
                "COPA_LIBERTADORES" => Some(("CONMEBOL", "Copa Libertadores", 20, cm::INTL_CLUBS)),
                "CHAMPIONS_CUP_SA" => Some(("", "Champions Cup - SA", 62, cm::INTL_CLUBS)),
                "COPA_AMERICA" => Some(("CONMEBOL", "Copa América", 22, cm::INTL_NATIONAL)),
                "FIFA_WORLD_CUP_SAMERICA" => Some(("CONMEBOL", "Qualificação Mundial", 23, cm::INTL_NATIONAL)),
                "CHAMPIONS_CUP_NA" => Some(("", "Champions Cup - NA", 60, cm::INTL_CLUBS)),
                "FIFA_WORLD_CUP_NCAMERICA" => Some(("CONCACAF", "Qualificação Mundial", 31, cm::INTL_NATIONAL)),
                "AFRICA_NATIONS_CUP" => Some(("CAF", "Taça das Nações Africanas", 40, cm::INTL_NATIONAL)),
                "FIFA_WORLD_CUP_AFRICA" => Some(("CAF", "Qualificação Mundial", 41, cm::INTL_NATIONAL)),
                "FIFA_CLUB_WORLD_CUP" => Some(("FIFA", "Mundial de Clubes", 50, cm::INTL_CLUBS)),
                "FIFA_WORLD_CUP" => Some(("FIFA", "Campeonato do Mundo", 0, cm::INTL_NATIONAL)),
                "SPE_FRIENDLY_MATCH" => Some(("", "Jogos de preparação", 90, cm::INTL_NATIONAL)),
                _ => None,
            };
            let (name, group, order) = match intl { Some((c, n, o, g)) => (if c.is_empty() { n.to_string() } else { format!("{c} {n}") }, g.to_string(), o), None => (name, group, order) };
            let code = entry.map(|e| e.code.clone());
            // a competition that already owns the ids (several Competition.bin rows can map to the same Sider code) leaves them alone
            if let Some(c) = &code { if !taken.insert(c.clone()) { ids.clear(); } }
            out.push(CompRow { code, id: m.id, name, file_name: m.file, teams: m.teams.into_iter().filter(|t| team_ids.contains(t)).collect(), group, order, sider_ids: ids, now: Default::default() });
        }
        out.push(CompRow { code: None, id: EXHIBITION, name: "Exibição (jogos amigáveis)".into(), file_name: "EXHIBITION".into(), teams: vec![], group: cm::INTL_NATIONAL.into(), order: 99, sider_ids: vec![EXHIBITION], now: Default::default() });
        Ok(out)
    }

    // ------------------------------------------------------------ catalog
    pub fn comp_catalog(&self, team_ids: &BTreeSet<u32>, team_country: &BTreeMap<u32, String>) -> Result<Catalog> {
        let content = self.content_dir()?;
        let mut comps = self.comp_table(team_ids)?;
        let gi = self.gi.read().unwrap();
        // a stadium belongs to the country most of its teams (map_teams.txt) are from; the shared ones and the rest are grouped apart
        let st_teams = sm::stadium_teams(&content);
        let stadiums = sm::list_stadiums(&content).into_iter().map(|s| {
            let mut n: BTreeMap<&str, usize> = BTreeMap::new();
            for t in st_teams.get(&s.folder).into_iter().flatten() { if let Some(c) = team_country.get(t).filter(|c| c.as_str() != "Outras equipas") { *n.entry(if c == "Internacional" { "Seleções" } else { c.as_str() }).or_default() += 1; } }
            let group = n.into_iter().max_by_key(|(_, k)| *k).map(|(c, _)| c.to_string()).unwrap_or_else(|| if s.folder.starts_with("common\\") { "Estádios comuns".into() } else { "Sem país".into() });
            StadiumRow { id: s.id, name: s.name, folder: s.folder, group }
        }).collect();
        let balls = sm::list_balls(&content).into_iter().map(|b| BallRow { id: b.id, name: b.name, folder: b.folder, preview: b.preview.is_some(), group: b.group }).collect();
        let scoreboards = sm::list_scoreboards(&content).into_iter().map(|s| ScoreboardRow { folder: s.folder, name: s.name, group: s.group, preview: s.preview.is_some() }).collect();
        let mut current = Current::default();
        let mut has = vec![];
        let mut cur = |name: &str, f: &str, put: &mut dyn FnMut(u32, Vec<String>)| {
            let p = content.join(name).join(f);
            if !p.exists() { return; }
            has.push(format!("{name}/{f}"));
            for (id, rows) in sm::foreign_rows(&sm::read_or_empty(&p)) { put(id, rows); }
        };
        cur("stadiums", "map_competitions.txt", &mut |id, rows| { current.stadiums.insert(id, rows.iter().map(|r| r.split('|').nth(2).unwrap_or("").to_string()).collect::<Vec<_>>().join(" / ")); });
        cur("scoreboards", "map_competitions.txt", &mut |id, rows| { current.scoreboards.insert(id, rows.iter().map(|r| r.split('|').nth(1).unwrap_or("").to_string()).collect::<Vec<_>>().join(" / ")); });
        cur("omb", "map_competitions.txt", &mut |id, rows| { current.balls.insert(id, rows.iter().map(|r| r.split('|').nth(2).unwrap_or("").to_string()).collect::<Vec<_>>().join(" / ")); });
        cur("stadiums", "map_teams.txt", &mut |id, rows| { current.team_stadium_folders.insert(id, rows.first().map(|r| r.split('|').nth(3).unwrap_or("").trim().to_string()).unwrap_or_default()); current.team_stadiums.insert(id, rows.iter().map(|r| r.split('|').nth(2).unwrap_or("").to_string()).collect::<Vec<_>>().join(" / ")); });
        for c in comps.iter_mut() {
            let t = c.sider_ids.first().copied();
            let get = |m: &BTreeMap<u32, String>| t.and_then(|t| m.get(&t).cloned()).unwrap_or_default();
            c.now = [get(&current.stadiums), get(&current.scoreboards), get(&current.balls)];
        }
        let coaches = gi.read("common/etc/pesdb/Coach.bin").map(|b| crate::game::pesdb::coach_rows(&b).into_iter().map(|c| (c.key, c.name)).collect()).unwrap_or_default();
        let team_coach: BTreeMap<u32, u32> = gi.read("common/etc/pesdb/Team.bin").map(|b| crate::game::pesdb::team_rows(&b).into_iter().map(|t| (t.id, t.coach)).collect()).unwrap_or_default();
        let rivals = gi.read("common/etc/pesdb/Derby.bin").map(|b| { let mut m: BTreeMap<u32, Vec<u32>> = BTreeMap::new(); for (a, c, _) in crate::game::pesdb::derby_pairs(&b) { m.entry(a).or_default().push(c); m.entry(c).or_default().push(a); } m }).unwrap_or_default();
        let team_colors = gi.read("common/character0/model/character/uniform/team/UniformParameter.bin").map(|b| {
            team_coach.keys().filter_map(|id| crate::game::pesdb::uniform_colors(&b, &crate::game::teams::kit_tex_name(*id, "p1")).map(|(a, c)| (*id, [crate::game::pesdb::rgb_hex(a), crate::game::pesdb::rgb_hex(c)]))).collect()
        }).unwrap_or_default();
        Ok(Catalog { comps, stadiums, balls, scoreboards, state: self.comp_state(), current, has, coaches, team_coach, rivals, team_colors })
    }

    // ------------------------------------------------------------ previews (data URLs)
    pub fn comp_preview(&self, kind: &str, key: &str) -> Result<Option<String>> {
        let content = self.content_dir()?;
        Ok(match kind {
            "stadium" => match sm::list_stadiums(&content).into_iter().find(|s| s.folder.eq_ignore_ascii_case(key)) {
                Some(s) => { let d = sm::read_dds(&s.preview).ok_or_else(|| anyhow!("preview inválida"))?; Some(png_url(&thumb_png(d.data, d.width, d.height, 480)?)) }
                None => None,
            },
            "scoreboard" => match sm::list_scoreboards(&content).into_iter().find(|s| s.folder.eq_ignore_ascii_case(key)).and_then(|s| s.preview) {
                Some(p) => { let d = sm::read_dds(&p).ok_or_else(|| anyhow!("preview inválida"))?; Some(png_url(&thumb_png(d.data, d.width, d.height, 480)?)) }
                None => None,
            },
            "ball" => match sm::list_balls(&content).into_iter().find(|b| b.folder.eq_ignore_ascii_case(key)).and_then(|b| b.preview) {
                Some(p) => { let d = sm::read_dds(&p).ok_or_else(|| anyhow!("preview inválida"))?; Some(png_url(&thumb_png(d.data, d.width, d.height, 256)?)) }
                None => None,
            },
            "emblem" if self.comps_dir().join(format!("emblem_{}.png", key.parse::<u32>()?)).exists() => Some(png_url(&fs::read(self.comps_dir().join(format!("emblem_{}.png", key.parse::<u32>()?)))?)),
            "coach" if key.parse::<u32>()? >= CUSTOM_COACH && self.comps_dir().join(format!("coach_{}.png", key.parse::<u32>()? - CUSTOM_COACH)).exists() => Some(png_url(&fs::read(self.comps_dir().join(format!("coach_{}.png", key.parse::<u32>()? - CUSTOM_COACH)))?)),
            "emblem" => { let id: u32 = key.parse()?; let g = self.gi.read().unwrap(); let b = crate::game::teams::EMBLEM_SUFFIXES.iter().find_map(|s| g.read(&crate::game::teams::emblem_path(id, s))); b.map(|b| png_url(&b)) }
            "coach" => self.gi.read().unwrap().read(&format!("common/render/symbol/coach/coach_{}.png", key.parse::<u32>()?)).map(|b| png_url(&b)),
            "logo" => {
                let id: u32 = key.parse()?;
                let ours = self.comps_dir().join(format!("logo_{id}.png"));
                if ours.exists() { Some(png_url(&fs::read(ours)?)) } else {
                    let g = self.gi.read().unwrap();
                    ["_ll", "_l", "_b_ll", "_b_l", "_w_ll", "_w_l"].iter().find_map(|s| g.read(&format!("common/render/symbol/emblemLc/emb_{id:04}{s}.png"))).map(|b| png_url(&b))
                }
            }
            "badge" => {
                let id: u32 = key.parse()?;
                let ours = self.comps_dir().join(format!("badge_{id}.png"));
                if ours.exists() { return Ok(Some(png_url(&fs::read(ours)?))); }
                let table = self.comp_table(&BTreeSet::new())?;
                let Some(row) = table.iter().find(|r| r.id == id) else { return Ok(None) };
                let file = row.sider_ids.iter().find_map(|t| sm::badge_folder(&content, *t).and_then(|f| sm::badge_file(&content.join("SleeveBadge").join(f))));
                match file.and_then(|f| fs::read(f).ok()) {
                    Some(b) => { let d = decode_ftex(&b, 0)?; Some(png_url(&thumb_png(d.data, d.width, d.height, 256)?)) }
                    None => None,
                }
            }
            _ => None,
        })
    }

    // ------------------------------------------------------------ edits
    /// `patch`: keys present are applied (null clears): stadium, scoreboard, ball, logoPath, badgePath, reset.
    pub fn comp_set(&self, id: u32, patch: &serde_json::Value) -> Result<CompState> {
        let mut st = self.comp_state();
        st.touch();
        let a = st.comps.entry(id).or_default();
        if patch["reset"].as_bool().unwrap_or(false) { *a = CompAssign::default(); }
        if let Some(v) = patch.get("stadium") { a.stadium = serde_json::from_value(v.clone()).ok(); }
        if let Some(v) = patch.get("scoreboard") { a.scoreboard = v.as_str().map(String::from); }
        if let Some(v) = patch.get("ball") { a.ball = serde_json::from_value(v.clone()).ok(); }
        fs::create_dir_all(self.comps_dir())?;
        for (key, file, size) in [("logoPath", format!("logo_{id}.png"), 512u32), ("badgePath", format!("badge_{id}.png"), 256)] {
            let Some(v) = patch.get(key) else { continue };
            let dest = self.comps_dir().join(&file);
            match v.as_str() {
                Some(p) => { let rgba = fit_square(Path::new(p), size)?; fs::write(&dest, encode_png(&rgba, size, size)?)?; }
                None => { let _ = fs::remove_file(&dest); }
            }
            if key == "logoPath" { a.logo = v.is_string(); } else { a.badge = v.is_string(); }
        }
        if patch["reset"].as_bool().unwrap_or(false) { for f in [format!("logo_{id}.png"), format!("badge_{id}.png")] { let _ = fs::remove_file(self.comps_dir().join(f)); } }
        if st.comps.get(&id).map(|a| a.is_empty()).unwrap_or(false) { st.comps.remove(&id); }
        self.save_comp_state(&st)?;
        Ok(st)
    }

    pub fn comp_team_stadium(&self, team_id: u32, pick: Option<StadiumPick>) -> Result<CompState> {
        let mut st = self.comp_state();
        st.touch();
        match pick { Some(p) => { st.team_stadiums.insert(team_id, p); } None => { st.team_stadiums.remove(&team_id); } }
        self.save_comp_state(&st)?;
        Ok(st)
    }

    /// `patch` keys present are applied (null clears): name, abbr, coachKey, coachName, coachPhotoPath, rivals, reset.
    pub fn comp_team_set(&self, team_id: u32, patch: &serde_json::Value) -> Result<CompState> {
        let mut st = self.comp_state();
        st.touch();
        let e = st.teams.entry(team_id).or_default();
        let reset = patch["reset"].as_bool().unwrap_or(false);
        if reset { *e = TeamEdit::default(); let _ = fs::remove_file(self.comps_dir().join(format!("coach_{team_id}.png"))); }
        let txt = |k: &str| patch.get(k).map(|v| v.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()));
        if let Some(v) = txt("name") { e.name = v; }
        if let Some(v) = txt("abbr") { e.abbr = v.map(|a| a.to_uppercase()); }
        if let Some(v) = patch.get("coachKey") { e.coach_key = v.as_u64().map(|k| k as u32); if e.coach_key.is_some() { e.coach_name = None; e.coach_photo = false; } }
        if let Some(v) = txt("coachName") { e.coach_name = v; if e.coach_name.is_some() { e.coach_key = None; } }
        if let Some(v) = patch.get("coachPhotoPath") {
            fs::create_dir_all(self.comps_dir())?;
            let dest = self.comps_dir().join(format!("coach_{team_id}.png"));
            match v.as_str() {
                Some(p) => { let img = image::open(p)?.to_rgba8(); let r = image::imageops::resize(&img, 256, 256, image::imageops::FilterType::Lanczos3); fs::write(&dest, encode_png(r.as_raw(), 256, 256)?)?; e.coach_photo = true; }
                None => { let _ = fs::remove_file(&dest); e.coach_photo = false; }
            }
        }
        if let Some(v) = patch.get("emblemPath") {
            fs::create_dir_all(self.comps_dir())?;
            let dest = self.comps_dir().join(format!("emblem_{team_id}.png"));
            match v.as_str() {
                Some(p) => { let rgba = fit_square(Path::new(p), 512)?; fs::write(&dest, encode_png(&rgba, 512, 512)?)?; e.emblem = true; }
                None => { let _ = fs::remove_file(&dest); e.emblem = false; }
            }
        }
        if patch["reset"].as_bool().unwrap_or(false) { let _ = fs::remove_file(self.comps_dir().join(format!("emblem_{team_id}.png"))); }
        if let Some(v) = txt("color1") { e.color1 = v; }
        if let Some(v) = txt("color2") { e.color2 = v; }
        if let Some(v) = patch.get("rivals") { e.rivals = v.as_array().map(|a| a.iter().filter_map(|x| x.as_u64().map(|x| x as u32)).take(3).collect()); }
        if e.coach_photo && e.coach_name.is_none() { e.coach_photo = false; }
        if e.is_empty() { st.teams.remove(&team_id); }
        self.save_comp_state(&st)?;
        Ok(st)
    }

    /// Writes the team colours (the first two colours of the main kit's row in UniformParameter.bin) into a copy of the table in our livecpk root,
    /// regenerated from the game's current table.
    fn apply_uniform(&self, st: &CompState) -> Result<()> {
        use crate::game::pesdb as db;
        let dst = self.our_livecpk()?.join("common/character0/model/character/uniform/team/UniformParameter.bin");
        let any = st.teams.values().any(|e| e.color1.is_some() || e.color2.is_some());
        if !any { let _ = fs::remove_file(&dst); return Ok(()); }
        let ours = self.our_livecpk()?;
        let mut b = self.gi.read().unwrap().read_opts("common/character0/model/character/uniform/team/UniformParameter.bin", &[ours]).ok_or_else(|| anyhow!("UniformParameter.bin não encontrado"))?;
        for (id, e) in &st.teams {
            if e.color1.is_none() && e.color2.is_none() { continue; }
            let kit = crate::game::teams::kit_tex_name(*id, "p1");
            if !db::set_uniform_colors(&mut b, &kit, e.color1.as_deref().and_then(db::hex_rgb), e.color2.as_deref().and_then(db::hex_rgb)) {
                return Err(anyhow!("O jogo não tem o kit principal desta equipa: não há cores para alterar"));
            }
        }
        self.ensure_livecpk_root()?;
        fs::create_dir_all(dst.parent().unwrap())?;
        fs::write(dst, db::pack_wesys(&b))?;
        Ok(())
    }

    fn remove_emblem_files(&self, team_id: u32) {
        if let Ok(lc) = self.our_livecpk() {
            for (suf, _) in crate::store::EMBLEM_VARIANTS { let _ = fs::remove_file(lc.join(format!("common/render/symbol/flag/e_{team_id:06}_r{suf}.png"))); }
        }
    }

    /// Writes the crests chosen here (sized PNGs, then the same writer the kit export uses).
    fn apply_emblems(&self, st: &CompState) -> Result<()> {
        for (id, e) in st.teams.iter().filter(|(_, e)| e.emblem) {
            let src = image::open(self.comps_dir().join(format!("emblem_{id}.png")))?.to_rgba8();
            let dir = self.comps_dir().join(format!("emblem_{id}_out"));
            fs::create_dir_all(&dir)?;
            for n in [128u32, 256, 512] {
                let r = image::imageops::resize(&src, n, n, image::imageops::FilterType::Lanczos3);
                fs::write(dir.join(format!("emblem_{n}.png")), encode_png(r.as_raw(), n, n)?)?;
            }
            let _ = e;
            self.write_emblem(*id, &dir)?;
        }
        Ok(())
    }

    /// Source (never our copy) of a pesdb table.
    fn pesdb_src(&self, name: &str) -> Option<Vec<u8>> {
        let ours = self.our_livecpk().ok()?;
        self.gi.read().unwrap().read_opts(&format!("common/etc/pesdb/{name}"), &[ours])
    }

    /// Regenerates our copies of Team.bin / Coach.bin / Derby.bin from the game's current tables (so a rebuilt world is never hidden by a stale copy).
    fn apply_pesdb(&self, st: &CompState) -> Result<()> {
        use crate::game::pesdb as db;
        let lc = self.our_livecpk()?;
        let dir = lc.join("common/etc/pesdb");
        let photos = lc.join("common/render/symbol/coach");
        let want_photos: BTreeSet<u32> = st.teams.iter().filter(|(_, e)| e.coach_photo && e.coach_name.is_some()).map(|(t, _)| CUSTOM_COACH + t).collect();
        if let Ok(rd) = fs::read_dir(&photos) {
            for e in rd.flatten() {
                let k = e.file_name().to_string_lossy().strip_prefix("coach_").and_then(|x| x.strip_suffix(".png")).and_then(|x| x.parse::<u32>().ok());
                if k.map(|k| k >= CUSTOM_COACH && !want_photos.contains(&k)).unwrap_or(false) { let _ = fs::remove_file(e.path()); }
            }
        }
        let any_team = st.teams.values().any(|e| e.name.is_some() || e.abbr.is_some() || e.coach_key.is_some() || e.coach_name.is_some());
        let any_coach = st.teams.values().any(|e| e.coach_name.is_some());
        let any_rival = st.teams.values().any(|e| e.rivals.is_some());
        for (name, keep) in [("Team.bin", any_team), ("Coach.bin", any_coach), ("Derby.bin", any_rival)] { if !keep { let _ = fs::remove_file(dir.join(name)); } }
        if !(any_team || any_coach || any_rival) { return Ok(()); }
        self.ensure_livecpk_root()?;
        fs::create_dir_all(&dir)?;
        if any_team {
            let mut t = self.pesdb_src("Team.bin").ok_or_else(|| anyhow!("Team.bin não encontrado"))?;
            let coach_tpl: std::collections::HashMap<u32, u32> = db::team_rows(&t).into_iter().map(|r| (r.id, r.coach)).collect();
            for (id, e) in &st.teams {
                let coach = if e.coach_name.is_some() { Some(CUSTOM_COACH + id) } else { e.coach_key };
                db::set_team(&mut t, *id, e.name.as_deref(), e.abbr.as_deref(), coach);
            }
            fs::write(dir.join("Team.bin"), db::pack_wesys(&t))?;
            if any_coach {
                let mut c = self.pesdb_src("Coach.bin").ok_or_else(|| anyhow!("Coach.bin não encontrado"))?;
                for (id, e) in &st.teams { if let Some(n) = &e.coach_name { db::set_coach(&mut c, CUSTOM_COACH + id, coach_tpl.get(id).copied().unwrap_or(0), n); } }
                fs::write(dir.join("Coach.bin"), db::pack_wesys(&c))?;
            }
        }
        if any_rival {
            let mut d = self.pesdb_src("Derby.bin").ok_or_else(|| anyhow!("Derby.bin não encontrado"))?;
            for (id, e) in &st.teams { if let Some(r) = &e.rivals { db::set_rivals(&mut d, *id, r); } }
            fs::write(dir.join("Derby.bin"), db::pack_wesys(&d))?;
        }
        if !want_photos.is_empty() {
            fs::create_dir_all(&photos)?;
            for (id, e) in &st.teams { if e.coach_photo && e.coach_name.is_some() { fs::copy(self.comps_dir().join(format!("coach_{id}.png")), photos.join(format!("coach_{}.png", CUSTOM_COACH + id)))?; } }
        }
        Ok(())
    }

    // ------------------------------------------------------------ writing
    fn write_map(&self, path: &Path, label: &str, variants: bool, want: &BTreeSet<u32>, line: &dyn Fn(u32, u32) -> String) -> Result<()> {
        if !path.exists() { return Ok(()); }
        let text = sm::read_or_empty(path);
        let ids = if variants { sm::expand_ids(&text, want) } else { want.clone() };
        let lines: Vec<String> = ids.iter().map(|&i| line(i, if want.contains(&i) { i } else { i % 1024 })).collect();
        let out = sm::apply(&text, &ids, &lines);
        if out.replace("\r\n", "\n") != text.replace("\r\n", "\n") {
            self.backup_once(path, label)?;
            fs::write(path, out)?;
        }
        Ok(())
    }

    /// Rewrites every map section and file of ours from the saved choices.
    pub fn comps_apply(&self, st: &CompState) -> Result<()> {
        self.apply_pesdb(st)?;
        self.apply_uniform(st)?;
        for id in st.applied_emblems.difference(&st.emblem_teams()) { self.remove_emblem_files(*id); }
        self.apply_emblems(st)?;
        let content = self.content_dir()?;
        let ids = |f: &dyn Fn(&CompAssign) -> bool| -> BTreeSet<u32> { st.comps.iter().filter(|(_, a)| f(a)).map(|(i, _)| *i).collect() };
        // the Sider maps use tournament ids: the ones of the competitions picked, and which Competition.bin id each belongs to
        let table = self.comp_table(&BTreeSet::new())?;
        let cid_of: BTreeMap<u32, u32> = table.iter().flat_map(|c| c.sider_ids.iter().map(move |t| (*t, c.id))).collect();
        let sids = |f: &dyn Fn(&CompAssign) -> bool| -> BTreeSet<u32> { ids(f).iter().flat_map(|c| table.iter().find(|r| r.id == *c).map(|r| r.sider_ids.clone()).unwrap_or_default()).collect() };
        // stadiums (competitions + teams)
        let want = sids(&|a| a.stadium.is_some());
        self.write_map(&content.join("stadiums").join("map_competitions.txt"), "stadiums_map_competitions.txt", true, &want, &|id, base| {
            let s = st.comps[&cid_of[&base]].stadium.as_ref().unwrap();
            format!("{id}, {}, {}, {}, , , ", s.id, sm::clean(&s.name), s.folder)
        })?;
        let want: BTreeSet<u32> = st.team_stadiums.keys().copied().collect();
        self.write_map(&content.join("stadiums").join("map_teams.txt"), "stadiums_map_teams.txt", false, &want, &|id, _| {
            let s = &st.team_stadiums[&id];
            format!("{id}, {}, {}, {}", s.id, sm::clean(&s.name), s.folder)
        })?;
        // scoreboards, balls
        let want = sids(&|a| a.scoreboard.is_some());
        self.write_map(&content.join("scoreboards").join("map_competitions.txt"), "scoreboards_map_competitions.txt", true, &want, &|id, base| {
            format!("{id}, {}", st.comps[&cid_of[&base]].scoreboard.as_ref().unwrap())
        })?;
        let want = sids(&|a| a.ball.is_some());
        self.write_map(&content.join("omb").join("map_competitions.txt"), "omb_map_competitions.txt", true, &want, &|id, base| {
            let b = st.comps[&cid_of[&base]].ball.as_ref().unwrap();
            format!("{id}, {}, {}, , , , ", b.id, b.folder)
        })?;
        // sleeve badges: content\SleeveBadge\KitCreator_<id>\badge\badge.ftex
        let want_c = ids(&|a| a.badge);
        let want = sids(&|a| a.badge);
        let sb = content.join("SleeveBadge");
        if sb.join("map.txt").exists() {
            self.write_map(&sb.join("map.txt"), "SleeveBadge_map.txt", true, &want, &|id, base| format!("{id}, \"KitCreator_{}\"", cid_of[&base]))?;
            if let Ok(rd) = fs::read_dir(&sb) {
                for e in rd.flatten() {
                    let n = e.file_name().to_string_lossy().into_owned();
                    if let Some(i) = n.strip_prefix("KitCreator_").and_then(|x| x.parse::<u32>().ok()) { if !want_c.contains(&i) { let _ = fs::remove_dir_all(e.path()); } }
                }
            }
            let fmt_dims = ["UCL", "eng1"].iter().find_map(|c| fs::read(sb.join(c).join("badge").join("badge.ftex")).ok().and_then(|b| ftex_info(&b).ok()));
            for id in &want_c {
                let src = fs::read(self.comps_dir().join(format!("badge_{id}.png")))?;
                let img = image::load_from_memory(&src)?.to_rgba8();
                let (fmt, w, h) = fmt_dims.as_ref().map(|i| (i.format, i.width, i.height)).unwrap_or((TexFormat::Dxt5, 256, 256));
                let r = image::imageops::resize(&img, w, h, image::imageops::FilterType::Lanczos3);
                let d = sb.join(format!("KitCreator_{id}")).join("badge");
                fs::create_dir_all(&d)?;
                fs::write(d.join("badge.ftex"), encode_ftex(r.as_raw(), w, h, fmt))?;
            }
        }
        // logos in our livecpk root
        let lc = self.our_livecpk()?.join("common/render/symbol/emblemLc");
        let logos = ids(&|a| a.logo);
        if let Ok(rd) = fs::read_dir(&lc) {
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().into_owned();
                let id = n.strip_prefix("emb_").and_then(|x| x.get(..4)).and_then(|x| x.parse::<u32>().ok());
                if id.map(|i| !logos.contains(&i)).unwrap_or(false) { let _ = fs::remove_file(e.path()); }
            }
        }
        if !logos.is_empty() {
            self.ensure_livecpk_root()?;
            fs::create_dir_all(&lc)?;
            for id in &logos {
                let img = image::open(self.comps_dir().join(format!("logo_{id}.png")))?.to_rgba8();
                for (suf, n) in LOGO_VARIANTS {
                    let r = image::imageops::resize(&img, n, n, image::imageops::FilterType::Lanczos3);
                    fs::write(lc.join(format!("emb_{id:04}{suf}.png")), encode_png(r.as_raw(), n, n)?)?;
                }
            }
        }
        Ok(())
    }

    /// Writes the saved choices into the game.
    pub fn comps_import(&self) -> Result<()> {
        let mut st = self.comp_state();
        self.comps_apply(&st)?;
        st.pending = false;
        st.applied_emblems.clear();
        self.save_comp_state(&st)
    }

    /// The badges chosen here: (code the editor asks for, png, competition). A competition without a Sider code goes by the folder it gets in the game.
    pub fn app_badges(&self, team_ids: &BTreeSet<u32>) -> Vec<(String, PathBuf, CompRow)> {
        let st = self.comp_state();
        if !st.comps.values().any(|a| a.badge) { return vec![]; }
        let Ok(table) = self.comp_table(team_ids) else { return vec![] };
        table.into_iter().filter(|r| st.comps.get(&r.id).map_or(false, |a| a.badge)).filter_map(|r| {
            let png = self.comps_dir().join(format!("badge_{}.png", r.id));
            let code = r.code.clone().unwrap_or_else(|| format!("KitCreator_{}", r.id));
            png.exists().then_some((code, png, r))
        }).collect()
    }

    /// Puts everything back as the game had it.
    pub fn comps_reset_all(&self) -> Result<()> {
        self.ab_reset_assign()?;
        let old = self.comp_state();
        let mine = if old.pending { old.applied_emblems.clone() } else { old.emblem_teams() };
        let st = CompState { applied_emblems: mine, ..Default::default() };
        self.comps_apply(&st)?;
        let st = CompState::default();
        self.save_comp_state(&st)?;
        let _ = fs::remove_dir_all(self.comps_dir());
        Ok(())
    }

    // ------------------------------------------------------------ share pack (.kcpack = zip)
    pub fn comp_pack(&self) -> Result<Vec<u8>> {
        let st = self.comp_state();
        let mut files = vec![("manifest.json".to_string(), serde_json::to_vec_pretty(&serde_json::json!({ "kind": "kcpack", "version": 1, "state": st }))?)];
        for (id, a) in &st.comps {
            if a.logo { if let Ok(b) = fs::read(self.comps_dir().join(format!("logo_{id}.png"))) { files.push((format!("logo_{id}.png"), b)); } }
            if a.badge { if let Ok(b) = fs::read(self.comps_dir().join(format!("badge_{id}.png"))) { files.push((format!("badge_{id}.png"), b)); } }
        }
        for (id, e) in &st.teams {
            if e.coach_photo { if let Ok(b) = fs::read(self.comps_dir().join(format!("coach_{id}.png"))) { files.push((format!("coach_{id}.png"), b)); } }
            if e.emblem { if let Ok(b) = fs::read(self.comps_dir().join(format!("emblem_{id}.png"))) { files.push((format!("emblem_{id}.png"), b)); } }
        }
        write_zip(&files)
    }

    /// Merges a pack into our choices; returns the warnings (stadium / ball / scoreboard folders this game does not have).
    pub fn comp_unpack(&self, data: &[u8]) -> Result<Vec<String>> {
        use std::io::Read;
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(data))?;
        let mut manifest = String::new();
        z.by_name("manifest.json").map_err(|_| anyhow!("Ficheiro inválido (sem manifest.json)"))?.take(4 << 20).read_to_string(&mut manifest)?;
        let m: serde_json::Value = serde_json::from_str(&manifest)?;
        if m["kind"] != "kcpack" { return Err(anyhow!("Não é um pacote de competições")); }
        let inc: CompState = serde_json::from_value(m["state"].clone())?;
        fs::create_dir_all(self.comps_dir())?;
        for (id, a) in &inc.comps {
            for (flag, f) in [(a.logo, format!("logo_{id}.png")), (a.badge, format!("badge_{id}.png"))] {
                if !flag { continue; }
                let mut b = vec![];
                if let Ok(e) = z.by_name(&f) { e.take(16 << 20).read_to_end(&mut b)?; fs::write(self.comps_dir().join(&f), b)?; }
            }
        }
        for (id, e) in &inc.teams {
            for (flag, f) in [(e.coach_photo, format!("coach_{id}.png")), (e.emblem, format!("emblem_{id}.png"))] {
                if !flag { continue; }
                let mut b = vec![];
                if let Ok(mut zf) = z.by_name(&f) { zf.by_ref().take(16 << 20).read_to_end(&mut b)?; fs::write(self.comps_dir().join(&f), b)?; }
            }
        }
        let content = self.content_dir()?;
        let have_st: BTreeSet<String> = sm::list_stadiums(&content).into_iter().map(|s| s.folder).collect();
        let have_ball: BTreeSet<String> = sm::list_balls(&content).into_iter().map(|b| b.folder).collect();
        let have_sb: BTreeSet<String> = sm::list_scoreboards(&content).into_iter().map(|s| s.folder).collect();
        let mut warn = BTreeSet::new();
        let mut st = self.comp_state();
        st.touch();
        for (id, a) in inc.comps {
            if let Some(s) = &a.stadium { if !have_st.contains(&s.folder) { warn.insert(format!("Estádio em falta: {}", s.folder)); } }
            if let Some(b) = &a.ball { if !have_ball.contains(&b.folder) { warn.insert(format!("Bola em falta: {}", b.folder)); } }
            if let Some(s) = &a.scoreboard { if !have_sb.contains(s) { warn.insert(format!("Scoreboard em falta: {s}")); } }
            st.comps.insert(id, a);
        }
        for (id, e) in inc.teams { st.teams.insert(id, e); }
        for (id, s) in inc.team_stadiums {
            if !have_st.contains(&s.folder) { warn.insert(format!("Estádio em falta: {}", s.folder)); }
            st.team_stadiums.insert(id, s);
        }
        self.save_comp_state(&st)?;
        Ok(warn.into_iter().collect())
    }
}

fn pretty(file: &str) -> String {
    file.split('_').filter(|w| !w.is_empty()).map(|w| { let l = w.to_lowercase(); let mut c = l.chars(); c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default() }).collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pretty_names() { assert_eq!(pretty("ENGLAND_D1_LEAGUE"), "England D1 League"); }
}
