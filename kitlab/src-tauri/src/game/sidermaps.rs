//! Sider content maps edited by the Competitions tab: stadiums, scoreboards and balls (`content\stadiums|scoreboards|omb`).
//! Only KitCreator's own section is written; foreign rows of an overridden id are switched off with a reversible `#KC-off ` prefix.
use crate::game::kitserver::{read_text, KC_BEGIN, KC_END};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const OFF: &str = "#KC-off ";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StadiumPick { pub id: String, pub name: String, pub folder: String }
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BallPick { pub id: String, pub name: String, pub folder: String }

/// First comma field of a map row as a number (comment and blank rows give None).
fn row_id(line: &str) -> Option<u32> {
    let l = line.trim_start_matches('\u{feff}').trim_start();
    if l.starts_with('#') { return None; }
    l.split(',').next()?.trim().parse().ok()
}

/// Rows of the map that are not ours and not switched off, with their id.
pub fn foreign_ids(text: &str) -> BTreeSet<u32> {
    let mut ours = false;
    let mut out = BTreeSet::new();
    for raw in text.replace('\r', "").split('\n') {
        if raw.starts_with(KC_BEGIN) { ours = true; continue; }
        if raw.starts_with(KC_END) { ours = false; continue; }
        if !ours { if let Some(id) = row_id(raw) { out.insert(id); } }
    }
    out
}

/// The ids of `want` plus every foreign id of the same competition (the game adds 1024 per season-phase variant: 2, 1026, 2050 …).
pub fn expand_ids(text: &str, want: &BTreeSet<u32>) -> BTreeSet<u32> {
    let mut out = want.clone();
    for id in foreign_ids(text) { if id >= 1024 && id != 65535 && want.contains(&(id % 1024)) { out.insert(id); } }
    out
}

/// Rewrites a map: restores every `#KC-off ` row, switches off the foreign rows of `ids`, then writes `lines` as our section.
/// Line endings and the final newline are kept byte for byte, so with nothing to apply the file comes back exactly as it was.
pub fn apply(text: &str, ids: &BTreeSet<u32>, lines: &[String]) -> String {
    let crlf = text.contains("\r\n");
    let mut parts: Vec<&str> = text.split('\n').collect();
    let trailing_nl = parts.len() > 1 && parts.last() == Some(&"");
    if trailing_nl { parts.pop(); }
    let mut kept: Vec<String> = vec![];
    let mut skip = false;
    for raw in parts {
        if raw.starts_with(KC_BEGIN) {
            skip = true;
            if kept.last().map(|l| l.trim().is_empty()).unwrap_or(false) { kept.pop(); }
            continue;
        }
        if raw.starts_with(KC_END) { skip = false; continue; }
        if skip { continue; }
        kept.push(raw.strip_prefix(OFF).unwrap_or(raw).to_string());
    }
    for l in kept.iter_mut() {
        if let Some(id) = row_id(l) { if ids.contains(&id) { *l = format!("{OFF}{l}"); } }
    }
    let cr = if crlf { "\r" } else { "" };
    if !lines.is_empty() {
        kept.push(cr.to_string());
        kept.push(format!("{KC_BEGIN}{cr}"));
        kept.extend(lines.iter().map(|l| format!("{l}{cr}")));
        kept.push(format!("{KC_END}{cr}"));
    }
    kept.join("\n") + if trailing_nl { "\n" } else { "" }
}

/// Id → raw text of the foreign rows of the map (for "what the game uses now").
pub fn foreign_rows(text: &str) -> Vec<(u32, Vec<String>)> {
    let mut ours = false;
    let mut out: Vec<(u32, Vec<String>)> = vec![];
    for raw in text.replace('\r', "").split('\n') {
        if raw.starts_with(KC_BEGIN) { ours = true; continue; }
        if raw.starts_with(KC_END) { ours = false; continue; }
        if ours { continue; }
        let l = raw.strip_prefix(OFF).unwrap_or(raw);
        if let Some(id) = row_id(l) {
            let f: Vec<String> = l.split('#').next().unwrap_or("").split(',').map(|s| s.trim().to_string()).collect();
            match out.iter_mut().find(|(i, _)| *i == id) { Some((_, v)) => v.push(f.join("|")), None => out.push((id, vec![f.join("|")])) }
        }
    }
    out
}

/// Row-field safe text: no commas, no line breaks.
pub fn clean(s: &str) -> String { s.replace([',', '\r', '\n', '#'], " ").trim().to_string() }

fn rel(base: &Path, p: &Path) -> String { p.strip_prefix(base).unwrap_or(p).to_string_lossy().replace('/', "\\") }

fn walk(base: &Path, dir: &Path, depth: u32, f: &mut dyn FnMut(&Path) -> bool) {
    if depth > 3 { return; }
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    v.sort();
    for p in v {
        if f(&p) { continue; }
        walk(base, &p, depth + 1, f);
    }
}

pub struct StadiumFound { pub id: String, pub name: String, pub folder: String, pub preview: PathBuf }

/// Stadium folders of content\stadiums: those with `common\render\thumbnail\stadium\stNNN.dds`.
pub fn list_stadiums(content: &Path) -> Vec<StadiumFound> {
    let base = content.join("stadiums");
    let mut out = vec![];
    walk(&base, &base, 0, &mut |d| {
        let th = d.join("common").join("render").join("thumbnail").join("stadium");
        let Ok(rd) = fs::read_dir(&th) else { return false };
        let Some(f) = rd.flatten().map(|e| e.path()).find(|p| p.extension().map(|x| x.eq_ignore_ascii_case("dds")).unwrap_or(false)) else { return false };
        let id: String = f.file_stem().unwrap_or_default().to_string_lossy().trim_start_matches(|c: char| c.is_alphabetic()).to_string();
        if id.is_empty() { return false; }
        out.push(StadiumFound { id, name: d.file_name().unwrap_or_default().to_string_lossy().into_owned(), folder: rel(&base, d), preview: f });
        true
    });
    out
}

pub struct BallFound { pub id: String, pub name: String, pub group: String, pub folder: String, pub preview: Option<PathBuf> }

/// Ball folders of content\omb: those with `Asset\model\ball\ballNNN`.
pub fn list_balls(content: &Path) -> Vec<BallFound> {
    let base = content.join("omb");
    let mut out = vec![];
    walk(&base, &base, 0, &mut |d| {
        let bd = d.join("Asset").join("model").join("ball");
        let Ok(rd) = fs::read_dir(&bd) else { return false };
        let Some(id) = rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().into_owned()).find_map(|n| n.strip_prefix("ball").filter(|x| !x.is_empty() && x.chars().all(|c| c.is_ascii_digit())).map(String::from)) else { return false };
        let preview = Some(d.join("common").join("render").join("thumbnail").join("ball").join(format!("ball_{id}.dds"))).filter(|p| p.exists());
        let folder = rel(&base, d);
        let (name, group) = ball_label(&folder);
        out.push(BallFound { name, group, folder, id, preview });
        true
    });
    out.sort_by(|a, b| a.group.cmp(&b.group).then(a.name.cmp(&b.name)));
    out
}

/// Scoreboard folders of content\scoreboards: those with `common\menu\general\game2d.bin`.

/// Readable (name, group) of a ball folder: `ENG\ENG EPLw` -> ("Premier League (inverno)", "Inglaterra"). The ball folders are named
/// `<country or confederation>\<competition>`; a trailing `w` is the winter ball and `f` the final's.
pub fn ball_label(folder: &str) -> (String, String) {
    use crate::game::competitions::{INTL_CLUBS, INTL_NATIONAL};
    let (pre, rest) = match folder.split_once('\\') { Some((a, b)) => (a, b), None => (folder, "") };
    let country = match pre {
        "ARG" => "Argentina", "BEL" => "Bélgica", "BRA" => "Brasil", "CHI" => "China", "CHL" => "Chile", "COL" => "Colômbia", "DEN" => "Dinamarca",
        "DUT" => "Países Baixos", "ENG" => "Inglaterra", "FRA" => "França", "GER" => "Alemanha", "GRE" => "Grécia", "ITA" => "Itália", "JAP" => "Japão",
        "KSA" => "Arábia Saudita", "POR" => "Portugal", "RUS" => "Rússia", "SCO" => "Escócia", "SPA" => "Espanha", "TUR" => "Turquia", "USA" => "EUA", _ => "",
    };
    // the competition part, without the country prefix repeated in it ("ENG EPLw" -> "EPLw")
    let tok = rest.strip_prefix(pre).map(|t| t.trim()).unwrap_or(rest);
    let (base, kind) = match tok.strip_suffix('w').filter(|b| !b.is_empty() && b.len() > 1 && !b.ends_with(' ')) { Some(b) if tok != "super" => (b, " (inverno)"), _ => (tok, "") };
    let (base, kind) = if kind.is_empty() { match base.strip_suffix('f').filter(|b| b.len() > 1) { Some(b) => (b, " (final)"), None => (base, "") } } else { (base, kind) };
    let word = |b: &str| -> String {
        match b {
            "cup" => "Taça", "super" => "Supertaça", "league" => "Liga", "prom" => "Play-offs", "EPL" => "Premier League", "EFL" => "EFL Championship",
            "Bundesliga" => "Bundesliga", "Ligue1" => "Ligue 1", "Ligue2" => "Ligue 2", "SerieA" => "Serie A", "SerieB" => "Serie B", "serieA" => "Série A", "serieB" => "Série B",
            "Liga1" => "La Liga", "Liga2" => "Segunda División", "Jupiler" => "Jupiler Pro League", "Eredivisie" => "Eredivisie", "CSL" => "Super Liga Chinesa",
            "AFP" => "Primera División", "RPL" => "Premier League Russa", "SL" => "Süper Lig", "SPFL" => "Premiership Escocesa", "Superliga" => "Superliga", "MLS" => "MLS",
            "Asian Cup" => "Taça da Ásia", "CL" => "Liga dos Campeões da Ásia", "WC" => "Campeonato do Mundo", "WCQ" => "Qualificação Mundial", "CWC" => "Mundial de Clubes",
            "EL" => "Liga Europa", "UCL" => "Liga dos Campeões", "UCLg" => "Liga dos Campeões (fase de grupos)", "SC" => "Supertaça Europeia", "EURO" => "Campeonato da Europa",
            "WCF" => "Campeonato do Mundo (final)", "" => "",
            o => return o.to_string(),
        }.to_string()
    };
    let named = |n: &str, g: &str| (n.to_string(), g.to_string());
    match folder {
        "CAF" => return named("Taça das Nações Africanas", INTL_NATIONAL),
        "CopaAmerica" => return named("Copa América", INTL_NATIONAL),
        "CopaAmericaf" => return named("Copa América (final)", INTL_NATIONAL),
        "GRE" => return named("Superliga", "Grécia"),
        "KSA" => return named("Liga Saudita", "Arábia Saudita"),
        "LIB" => return named("Copa Libertadores", INTL_CLUBS),
        "Exhibition" => return named("Exibição", "Outros"),
        _ => {}
    }
    if !country.is_empty() { return (format!("{}{kind}", word(base)), country.to_string()); }
    match pre {
        "UEFA" => (format!("{}{kind}", word(base)), if matches!(base, "EURO") { INTL_NATIONAL } else { INTL_CLUBS }.to_string()),
        "AFC" => (format!("{}{kind}", word(base)), if base == "CL" { INTL_CLUBS } else { INTL_NATIONAL }.to_string()),
        "FIFA" => (format!("{}{kind}", word(base)), if base == "CWC" { INTL_CLUBS } else { INTL_NATIONAL }.to_string()),
        _ => (folder.to_string(), "Outros".to_string()),
    }
}

pub struct ScoreboardFound { pub folder: String, pub name: String, pub group: String, pub preview: Option<PathBuf> }

pub fn list_scoreboards(content: &Path) -> Vec<ScoreboardFound> {
    let base = content.join("scoreboards");
    let mut out = vec![];
    walk(&base, &base, 0, &mut |d| {
        if !d.join("common").join("menu").join("general").join("game2d.bin").exists() { return false; }
        let folder = rel(&base, d);
        let (name, group) = scoreboard_label(&folder);
        out.push(ScoreboardFound { preview: Some(d.join("preview.dds")).filter(|p| p.exists()), folder, name, group });
        true
    });
    out.sort_by(|a, b| a.group.cmp(&b.group).then(a.name.cmp(&b.name)));
    out
}

/// Three-letter folder prefixes of the scoreboard packs (ALB, POL1…) → country.
const SB_COUNTRIES: &[(&str, &str)] = &[
    ("ALB", "Albânia"), ("AND", "Andorra"), ("ARM", "Arménia"), ("AUT", "Áustria"), ("AZE", "Azerbaijão"), ("BEL", "Bélgica"), ("BIH", "Bósnia e Herzegovina"),
    ("BLR", "Bielorrússia"), ("BOL", "Bolívia"), ("BUL", "Bulgária"), ("CYP", "Chipre"), ("CZE", "Chéquia"), ("DEN", "Dinamarca"), ("ECU", "Equador"),
    ("ENG", "Inglaterra"), ("ESP", "Espanha"), ("EST", "Estónia"), ("FIN", "Finlândia"), ("FRA", "França"), ("FRO", "Ilhas Faroé"), ("GEO", "Geórgia"),
    ("GER", "Alemanha"), ("GIB", "Gibraltar"), ("GRE", "Grécia"), ("HNL", "Honduras"), ("HUN", "Hungria"), ("IRL", "Irlanda"), ("ISL", "Islândia"),
    ("ISR", "Israel"), ("ITA", "Itália"), ("KAZ", "Cazaquistão"), ("KOS", "Kosovo"), ("LTU", "Lituânia"), ("LUX", "Luxemburgo"), ("LVA", "Letónia"),
    ("MDA", "Moldávia"), ("MEX", "México"), ("MKD", "Macedónia do Norte"), ("MLT", "Malta"), ("MNE", "Montenegro"), ("NED", "Países Baixos"),
    ("NIR", "Irlanda do Norte"), ("NOR", "Noruega"), ("PAR", "Paraguai"), ("PER", "Peru"), ("POL", "Polónia"), ("POR", "Portugal"), ("ROU", "Roménia"),
    ("RUS", "Rússia"), ("SCO", "Escócia"), ("SMR", "São Marinho"), ("SRB", "Sérvia"), ("SUI", "Suíça"), ("SVK", "Eslováquia"), ("SVN", "Eslovénia"),
    ("SWE", "Suécia"), ("TUR", "Turquia"), ("UKR", "Ucrânia"), ("URU", "Uruguai"), ("VEN", "Venezuela"), ("WAL", "País de Gales"), ("COL", "Colômbia"), ("HR", "Croácia"),
];

/// Readable (name, group) of a scoreboard folder: the Sider's codes (`ENG1`, `UCL`), country packs (`Modpack\POL2`), mod folders.
pub fn scoreboard_label(folder: &str) -> (String, String) {
    use crate::game::competitions as cm;
    let parts: Vec<&str> = folder.split('\\').collect();
    let last = *parts.last().unwrap_or(&folder);
    if let Some(c) = cm::find(folder) { return (c.name.to_string(), c.group.to_string()); }
    if folder.eq_ignore_ascii_case("GERS") { return ("DFL-Supercup".into(), "Alemanha".into()); }
    if folder.eq_ignore_ascii_case("CHN") { return ("Super Liga Chinesa".into(), "China".into()); }
    if folder.eq_ignore_ascii_case("CA") { return ("Copa América".into(), cm::INTL_NATIONAL.into()); }
    if folder.eq_ignore_ascii_case("default") { return ("Predefinido".into(), "Outros".into()); }
    let country = |code: &str| -> Option<(String, Option<char>)> {
        let head = code.trim_end_matches(|c: char| c.is_ascii_digit());
        let name = SB_COUNTRIES.iter().find(|(c, _)| c.eq_ignore_ascii_case(head)).map(|(_, n)| n.to_string())?;
        Some((name, code[head.len()..].chars().next()))
    };
    // COL\Liga Betplay I → Colômbia · Liga Betplay I
    if parts.len() == 2 { if let Some((c, _)) = country(parts[0]) { return (last.to_string(), c); } }
    if parts.first() == Some(&"_FL26M2400E") || parts.first() == Some(&"_FL26MyWorld2") {
        if parts.get(2) == Some(&"Modpack") { if let Some((c, d)) = country(last) { return (match d { Some(d) => format!("{c} · divisão {d}"), None => c.clone() }, c); } }
        // Croatian packs: Prva NL / Druga NL (checked on their previews)
        if parts.get(2) == Some(&"Modpack") && last == "PNL" { return ("Prva NL".into(), "Croácia".into()); }
        if parts.get(2) == Some(&"Modpack") && last == "DNL" { return ("Druga NL".into(), "Croácia".into()); }
        if parts.get(2) == Some(&"Modpack") { return (last.to_string(), "Outros".into()); }
        if parts.get(1) == Some(&"_packs") && parts.len() > 3 { let g = match parts[2] { "France" => "França", "Russia" => "Rússia", "Scotland" => "Escócia", "Turkey" => "Turquia", "England" => "Inglaterra", "Germany" => "Alemanha", "Spain" => "Espanha", "Italy" => "Itália", "Netherlands" => "Países Baixos", "Brazil" => "Brasil", "Belgium" => "Bélgica", "Greece" => "Grécia", "Denmark" => "Dinamarca", "Poland" => "Polónia", "Ukraine" => "Ucrânia", o => o }; return (parts[3..].join(" · "), g.to_string()); }
        // mod folders named after their country ("Liga Portugal 2 Meu Super")
        let g = SB_COUNTRIES.iter().find(|(_, n)| last.contains(n)).map(|(_, n)| n.to_string()).unwrap_or_else(|| "Outros".into());
        return (last.to_string(), g);
    }
    if let Some((c, d)) = country(last) { return (match d { Some(d) => format!("{c} · divisão {d}"), None => c.clone() }, c); }
    (last.to_string(), "Outros".into())
}

/// Stadium folder → the teams `map_teams.txt` gives it (the game's own rows).
pub fn stadium_teams(content: &Path) -> std::collections::HashMap<String, Vec<u32>> {
    let mut out: std::collections::HashMap<String, Vec<u32>> = Default::default();
    for (team, rows) in foreign_rows(&read_or_empty(&content.join("stadiums").join("map_teams.txt"))) {
        for r in rows { if let Some(f) = r.split('|').nth(3) { out.entry(f.trim().to_string()).or_default().push(team); } }
    }
    out
}

/// The badge file of a SleeveBadge folder: most hold `badge.ftex`, some (mls, bel, tur, KSA) only `badge-left.ftex` / `badge-right.ftex`.
pub fn badge_file(folder: &Path) -> Option<PathBuf> {
    ["badge.ftex", "badge-left.ftex", "badge-right.ftex"].iter().map(|n| folder.join("badge").join(n)).find(|p| p.exists())
}

/// SleeveBadge folder of a Sider tournament id (map.txt, last row wins).
pub fn badge_folder(content: &Path, tid: u32) -> Option<String> {
    let text = read_or_empty(&content.join("SleeveBadge").join("map.txt"));
    text.lines().filter_map(|l| {
        let l = l.split('#').next()?;
        let (a, b) = l.split_once(',')?;
        (a.trim().trim_start_matches('\u{feff}').parse::<u32>().ok()? == tid).then(|| b.trim().trim_matches('"').to_string())
    }).last()
}

/// A preview .dds of the Sider folders: several (balls) are WESYS-wrapped.
pub fn read_dds(p: &Path) -> Option<crate::game::tex::Rgba> {
    let b = crate::game::wesys::unwesys(fs::read(p).ok()?);
    crate::game::tex::decode_dds(&b).ok()
}

pub fn read_or_empty(p: &Path) -> String { read_text(p).unwrap_or_default() }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn apply_roundtrip_keeps_foreign_rows() {
        let orig = "# head\r\n\t2,\t\tUCL\r\n1026,\tUCL\r\n17, EPL\r\n";
        let want: BTreeSet<u32> = [2].into();
        let ids = expand_ids(orig, &want);
        assert!(ids.contains(&1026) && !ids.contains(&17));
        let a = apply(orig, &ids, &["2, X".into()]);
        assert!(a.contains("#KC-off \t2,") && a.contains("#KC-off 1026,") && a.contains("17, EPL") && a.contains(KC_BEGIN) && a.contains("2, X"));
        let b = apply(&a, &BTreeSet::new(), &[]);
        assert_eq!(b.replace("\r\n", "\n").trim_end(), orig.replace("\r\n", "\n").trim_end());
    }
}
