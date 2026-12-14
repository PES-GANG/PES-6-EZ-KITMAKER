//! The competitions of the game as the Sider names them. `SleeveBadge\map.txt` and `referee\map_competitions.txt` give each one a folder
//! name (`eng1` / `ENG1`, `lib` / `Libertadores`, `FWC` / `WC`…): this table joins the spellings and gives readable names. It also
//! fixes the referee kit sets: one set per competition, team id `REFEREE_BASE + 1 + index`.

pub const INTL_NATIONAL: &str = "Competições internacionais (seleções)";
pub const INTL_CLUBS: &str = "Competições internacionais (clubes)";

pub struct Comp {
    /// Folder name in `SleeveBadge` (also the order.ini group of a kit).
    pub code: &'static str,
    /// Other spellings used by the referee map.
    pub alias: &'static [&'static str],
    pub name: &'static str,
    /// Category of the referee sets list: the two international ones, then the countries.
    pub group: &'static str,
    /// The game has its own referee textures for this competition (`referee_EU_1`…`4`, `referee_ACL_1`…`4`): four more kits.
    pub variant: Option<&'static str>,
}

const fn c(code: &'static str, alias: &'static [&'static str], name: &'static str, group: &'static str) -> Comp { Comp { code, alias, name, group, variant: None } }

pub const COMPS: &[Comp] = &[
    c("FWC", &["WC"], "Campeonato do Mundo", INTL_NATIONAL),
    c("FWCq", &[], "Qualificação para o Mundial", INTL_NATIONAL),
    Comp { code: "Euro", alias: &["EURO"], name: "Campeonato da Europa", group: INTL_NATIONAL, variant: Some("EU") },
    c("Euroq", &[], "Qualificação para o Europeu", INTL_NATIONAL),
    c("CopaAmerica", &[], "Copa América", INTL_NATIONAL),
    c("AFC", &[], "Taça da Ásia (AFC)", INTL_NATIONAL),
    c("CAF", &[], "Taça das Nações Africanas", INTL_NATIONAL),
    c("FP", &[], "Jogos de preparação", INTL_NATIONAL),
    c("UCL", &[], "Liga dos Campeões", INTL_CLUBS),
    c("UEL", &[], "Liga Europa", INTL_CLUBS),
    c("USC", &[], "Supertaça Europeia", INTL_CLUBS),
    c("FCWC", &["CWC"], "Mundial de Clubes", INTL_CLUBS),
    c("lib", &["Libertadores"], "Copa Libertadores", INTL_CLUBS),
    Comp { code: "ACL", alias: &[], name: "Liga dos Campeões da Ásia", group: INTL_CLUBS, variant: Some("ACL") },
    c("eng1", &[], "Premier League", "Inglaterra"),
    c("eng2", &[], "Championship", "Inglaterra"),
    c("engc", &[], "FA Cup", "Inglaterra"),
    c("engsc", &["ENGS"], "Community Shield", "Inglaterra"),
    c("spa1", &["SPA"], "La Liga", "Espanha"),
    c("spa2", &[], "Segunda División", "Espanha"),
    c("spac", &[], "Copa del Rey", "Espanha"),
    c("spasc", &["SPAS"], "Supercopa de España", "Espanha"),
    c("ita1", &["ITA"], "Serie A", "Itália"),
    c("ita2", &[], "Serie B", "Itália"),
    c("itac", &[], "Coppa Italia", "Itália"),
    c("itasc", &["ITAS"], "Supercoppa Italiana", "Itália"),
    c("ger", &["GER"], "Bundesliga", "Alemanha"),
    c("ger2", &[], "2. Bundesliga", "Alemanha"),
    c("gerc", &[], "DFB-Pokal", "Alemanha"),
    c("gersc", &[], "DFL-Supercup", "Alemanha"),
    c("fra1", &["FRA"], "Ligue 1", "França"),
    c("fra2", &[], "Ligue 2", "França"),
    c("frac", &[], "Coupe de France", "França"),
    c("frasc", &[], "Trophée des Champions", "França"),
    c("ned", &[], "Eredivisie", "Países Baixos"),
    c("nedc", &[], "KNVB Beker", "Países Baixos"),
    c("nedsc", &[], "Johan Cruyff Schaal", "Países Baixos"),
    c("por", &[], "Liga Portugal", "Portugal"),
    c("porc", &[], "Taça de Portugal", "Portugal"),
    c("porsc", &[], "Supertaça de Portugal", "Portugal"),
    c("bel", &[], "Jupiler Pro League", "Bélgica"),
    c("belc", &[], "Taça da Bélgica", "Bélgica"),
    c("belsc", &[], "Supertaça da Bélgica", "Bélgica"),
    c("rus", &["RUS"], "Liga Premier da Rússia", "Rússia"),
    c("rusc", &[], "Taça da Rússia", "Rússia"),
    c("russc", &[], "Supertaça da Rússia", "Rússia"),
    c("sco", &[], "Scottish Premiership", "Escócia"),
    c("Scoc", &[], "Scottish Cup", "Escócia"),
    c("den", &[], "Superliga Dinamarquesa", "Dinamarca"),
    c("denc", &[], "Taça da Dinamarca", "Dinamarca"),
    c("gre", &["GRE"], "Super League da Grécia", "Grécia"),
    c("grec", &[], "Taça da Grécia", "Grécia"),
    c("tur", &["TUR"], "Süper Lig", "Turquia"),
    c("turc", &[], "Taça da Turquia", "Turquia"),
    c("chl", &[], "Primera División do Chile", "Chile"),
    c("chlc", &[], "Copa Chile", "Chile"),
    c("mls", &[], "MLS", "EUA"),
    c("arg", &["ARG"], "Liga Profesional", "Argentina"),
    c("argc", &[], "Copa Argentina", "Argentina"),
    c("argsc", &[], "Supercopa Argentina", "Argentina"),
    c("bra1", &["BRA"], "Brasileirão Série A", "Brasil"),
    c("bra2", &[], "Brasileirão Série B", "Brasil"),
    c("brac", &[], "Copa do Brasil", "Brasil"),
    c("col", &[], "Liga BetPlay", "Colômbia"),
    c("colc", &[], "Copa Colômbia", "Colômbia"),
    c("colsc", &[], "Superliga Colombiana", "Colômbia"),
    c("jap", &["JAP"], "J1 League", "Japão"),
    c("japc", &[], "Copa do Imperador", "Japão"),
    c("japsc", &[], "Supercopa do Japão", "Japão"),
    c("KSA", &[], "Saudi Pro League", "Arábia Saudita"),
    c("KSAc", &[], "Taça do Rei (Arábia Saudita)", "Arábia Saudita"),
    c("KSAsc", &[], "Supertaça Saudita", "Arábia Saudita"),
    // not in the game (no id in the Sider maps): listed so the set exists, the game never asks for it
    c("porlc", &[], "Taça da Liga", "Portugal"),
];

/// First referee set id is `REFEREE_BASE + 1`.
pub const REFEREE_BASE: u32 = 990000;

/// The competition of a code or alias, whatever the case.
pub fn find(name: &str) -> Option<&'static Comp> {
    COMPS.iter().find(|x| x.code.eq_ignore_ascii_case(name) || x.alias.iter().any(|a| a.eq_ignore_ascii_case(name)))
}

/// A competition that has a referee set: the ones of the table above plus those the world files (`fl26world.txt` of a livecpk root,
/// FL26 Mod Studio) add: leagues, cups, super cups and league cups that the table does not know. `id` is the team id of its set.
#[derive(Clone, Debug)]
pub struct Entry {
    pub id: u32,
    /// Group code of a kit (order.ini `[GROUP]`, map_comp.txt): the table code, or `w<n>` / `c<n>` / `s<n>` / `l<n>` for the world ones.
    pub code: String,
    pub alias: &'static [&'static str],
    pub name: String,
    pub group: String,
    /// 0 league, 1 cup, 2 league cup, 3 super cup: the order inside a country.
    pub kind: u8,
    pub tier: u8,
    pub variant: Option<&'static str>,
    /// Competition ids the world files add to the ones of the Sider maps.
    pub extra_ids: Vec<u32>,
}

impl Entry {
    /// Readable label for the pickers: "Inglaterra · Premier League", "Liga dos Campeões".
    pub fn label(&self) -> String {
        if self.group == INTL_NATIONAL || self.group == INTL_CLUBS { self.name.clone() } else { format!("{} · {}", self.group, self.name) }
    }
    /// Sort key inside the list of a group (league tiers, then cup, league cup, super cup).
    pub fn order(&self) -> u32 { self.kind as u32 * 10 + self.tier.min(9) as u32 }
}

/// The entry of a group code (or alias) of a kit.
pub fn find_entry<'a>(entries: &'a [Entry], name: &str) -> Option<&'a Entry> {
    entries.iter().find(|e| e.code.eq_ignore_ascii_case(name) || e.alias.iter().any(|a| a.eq_ignore_ascii_case(name)))
}

fn kind_tier(group: &str, code: &str, order: usize) -> (u8, u8) {
    if group == INTL_NATIONAL || group == INTL_CLUBS { return (0, order.min(99) as u8); }
    let l = code.to_lowercase();
    if l.ends_with("lc") { (2, 0) } else if l.ends_with("sc") && l.len() >= 5 { (3, 0) } else if l.ends_with('c') { (1, 0) } else { (0, l.chars().last().and_then(|c| c.to_digit(10)).map(|d| d as u8).unwrap_or(1)) }
}

/// Group name of a country of Country.bin as the table spells it ("Holanda" → "Países Baixos").
fn canon_group(name: &str) -> String {
    match name { "Holanda" => "Países Baixos", "Estados Unidos" => "EUA", n => n }.to_string()
}

fn norm(s: &str) -> String { s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect() }

static NAME_RE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| regex::Regex::new(r"\bname=(.+?)\s*$").unwrap());
fn num(line: &str, key: &str) -> Option<u32> {
    let re = regex::Regex::new(&format!(r"\b{key}=(\d+)")).ok()?;
    re.captures(line).and_then(|c| c[1].parse().ok())
}

/// Every competition with a referee set. `static_ids` are the ids the Sider maps give to the table's competitions (a world league or cup
/// with one of them is already there); `countries` is Country.bin (id → name).
pub fn entries(roots: &[std::path::PathBuf], countries: &std::collections::HashMap<u32, String>, static_ids: &std::collections::HashSet<u32>) -> Vec<Entry> {
    let mut out: Vec<Entry> = COMPS.iter().enumerate().map(|(i, c)| {
        let (kind, tier) = kind_tier(c.group, c.code, i);
        Entry { id: REFEREE_BASE + 1 + i as u32, code: c.code.into(), alias: c.alias, name: c.name.into(), group: c.group.into(), kind, tier, variant: c.variant, extra_ids: vec![] }
    }).collect();
    let by_name: std::collections::HashMap<String, usize> = out.iter().enumerate().map(|(i, e)| (norm(&e.name), i)).collect();
    let mut seen: std::collections::HashSet<(char, u32)> = Default::default();
    for r in roots {
        let Ok(txt) = std::fs::read_to_string(r.join("fl26world.txt")) else { continue };
        for line in txt.lines().filter(|l| l.starts_with("league ")) {
            let Some(n) = line["league ".len()..].split_whitespace().next().and_then(|x| x.parse::<u32>().ok()) else { continue };
            let Some(name) = NAME_RE.captures(line).map(|c| c[1].to_string()) else { continue };
            let Some(group) = num(line, "country").and_then(|c| countries.get(&c)).map(|c| canon_group(c)) else { continue };
            let tier = num(line, "tier").unwrap_or(1).clamp(1, 9) as u8;
            if let Some(&i) = by_name.get(&norm(&name)) {
                if !out[i].extra_ids.contains(&n) { out[i].extra_ids.push(n); }
            } else if !static_ids.contains(&n) && seen.insert(('w', n)) {
                out.push(Entry { id: REFEREE_BASE + 1000 + n, code: format!("w{n}"), alias: &[], name, group: group.clone(), kind: 0, tier, variant: None, extra_ids: vec![n] });
            }
            for (key, prefix, off, kind) in [("cup", 'c', 2000u32, 1u8), ("lcup", 'l', 4000, 2), ("scup", 's', 3000, 3)] {
                let Some(x) = num(line, key) else { continue };
                if static_ids.contains(&x) || !seen.insert((prefix, x)) { continue; }
                let name = match kind {
                    1 => format!("Taça ({group})"),
                    3 => format!("Supertaça ({group})"),
                    _ if group == "Portugal" => "Taça da Liga".to_string(),
                    _ => format!("Taça da Liga ({group})"),
                };
                out.push(Entry { id: REFEREE_BASE + off + x, code: format!("{prefix}{x}"), alias: &[], name, group: group.clone(), kind, tier: 0, variant: None, extra_ids: vec![x] });
            }
        }
    }
    out
}

/// Readable label of a group code for the pickers: "Inglaterra · Premier League", "Liga dos Campeões".
pub fn label(code: &str) -> String {
    match find(code) {
        Some(x) if x.group == INTL_NATIONAL || x.group == INTL_CLUBS => x.name.to_string(),
        Some(x) => format!("{} · {}", x.group, x.name),
        None => code.to_string(),
    }
}

/// Position in the list (the order of the pickers): known competitions first, in table order.
pub fn rank(code: &str) -> usize {
    COMPS.iter().position(|x| x.code.eq_ignore_ascii_case(code) || x.alias.iter().any(|a| a.eq_ignore_ascii_case(code))).unwrap_or(COMPS.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_are_unique_and_aliases_resolve() {
        let mut names: Vec<&str> = COMPS.iter().map(|x| x.name).collect();
        names.sort();
        let n = names.len();
        names.dedup();
        assert_eq!(n, names.len(), "two competitions share a name");
        assert_eq!(find("ENG1").map(|x| x.name), Some("Premier League"));
        assert_eq!(find("Libertadores").map(|x| x.code), Some("lib"));
        assert_eq!(find("wc").map(|x| x.code), Some("FWC"));
        assert_eq!(label("UCL"), "Liga dos Campeões");
        assert_eq!(label("por"), "Portugal · Liga Portugal");
    }

    #[test]
    fn world_files_add_competitions() {
        let root = std::env::temp_dir().join(format!("kc_world_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("fl26world.txt"), "world X\nleague 11 cid=130 country=228 tier=3 lcup=261 name=Liga 3 Placard\nleague 204 cid=151 country=228 tier=2 cup=28 scup=91 name=Liga Portugal 2 Meu Super\nleague 201 cid=135 country=210 tier=2 name=2. Bundesliga\nleague 74 cid=178 country=124 tier=1 name=Liga MX\n").unwrap();
        let countries: std::collections::HashMap<u32, String> = [(228, "Portugal".to_string()), (210, "Alemanha".to_string()), (124, "México".to_string())].into_iter().collect();
        let static_ids: std::collections::HashSet<u32> = [28, 91].into_iter().collect();
        let e = entries(&[root.clone()], &countries, &static_ids);
        let by = |n: &str| e.iter().find(|x| x.name == n).unwrap_or_else(|| panic!("missing {n}"));
        assert_eq!(by("Liga 3 Placard").group, "Portugal");
        assert_eq!(by("Liga Portugal 2 Meu Super").tier, 2);
        assert_eq!(by("Taça da Liga").kind, 2);
        assert!(!e.iter().any(|x| x.code == "c28" || x.code == "s91"), "the cup and super cup of the table are not repeated");
        assert_eq!(by("2. Bundesliga").extra_ids, vec![201], "a world league named like a table one adds its id to it");
        assert_eq!(by("2. Bundesliga").code, "ger2");
        assert_eq!(by("Liga MX").group, "México");
        assert_eq!(e.iter().filter(|x| x.group == "Portugal" && x.kind == 0).map(|x| x.tier).max(), Some(3));
        let _ = std::fs::remove_dir_all(&root);
    }
}
