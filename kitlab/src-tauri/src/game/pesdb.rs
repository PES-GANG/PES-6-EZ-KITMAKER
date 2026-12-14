//! Edits of the game database tables (common/etc/pesdb) the Competitions tab touches. Layouts (checked on the game's files):
//! Team.bin = 1532-byte rows (coach key u32 @0, team id u32 @8, name 70 bytes @368, abbreviation @882);
//! Coach.bin = 100-byte rows (key u32 @0, id u32 @4, name 46 bytes @8 and again @54; the key names the photo `coach_<key>.png`);
//! Derby.bin = 12-byte rows (team, rival, running number). The tables are edited in a copy, never in place.
use flate2::{write::ZlibEncoder, Compression};
use std::io::Write;

pub const TEAM_REC: usize = 1532;
pub const COACH_REC: usize = 100;
pub const DERBY_REC: usize = 12;
const NAME_OFF: usize = 368;
const NAME_LEN: usize = 70;
const ABBR_OFF: usize = 882;
const ABBR_LEN: usize = 4;
const COACH_NAME: [(usize, usize); 2] = [(8, 46), (54, 46)];

/// WESYS wrapper (00 01 01 'WESYS', zlib size, raw size, zlib stream) as the game's own files have it.
pub fn pack_wesys(raw: &[u8]) -> Vec<u8> {
    let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
    z.write_all(raw).unwrap();
    let c = z.finish().unwrap();
    let mut out = vec![0, 1, 1];
    out.extend_from_slice(b"WESYS");
    out.extend_from_slice(&(c.len() as u32).to_le_bytes());
    out.extend_from_slice(&(raw.len() as u32).to_le_bytes());
    out.extend(c);
    out
}

fn u32at(b: &[u8], o: usize) -> u32 { u32::from_le_bytes(b[o..o + 4].try_into().unwrap()) }
fn cstr(b: &[u8]) -> String { let z = b.iter().position(|&c| c == 0).unwrap_or(b.len()); String::from_utf8_lossy(&b[..z]).into_owned() }
/// Writes `s` as a zero-padded C string of `len` bytes (cut on a character boundary, always keeps a final 0).
fn put_str(dst: &mut [u8], s: &str) {
    dst.fill(0);
    let mut n = 0;
    for c in s.chars() {
        if n + c.len_utf8() >= dst.len() { break; }
        c.encode_utf8(&mut dst[n..]);
        n += c.len_utf8();
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct TeamRow { pub id: u32, pub name: String, pub abbr: String, pub coach: u32 }
pub fn team_rows(raw: &[u8]) -> Vec<TeamRow> {
    raw.chunks_exact(TEAM_REC).map(|r| TeamRow { id: u32at(r, 8), name: cstr(&r[NAME_OFF..NAME_OFF + NAME_LEN]), abbr: cstr(&r[ABBR_OFF..ABBR_OFF + ABBR_LEN]), coach: u32at(r, 0) }).collect()
}

/// Changes the team's row; false when the team is not in the table.
pub fn set_team(raw: &mut [u8], id: u32, name: Option<&str>, abbr: Option<&str>, coach: Option<u32>) -> bool {
    let Some(r) = raw.chunks_exact_mut(TEAM_REC).find(|r| u32at(r, 8) == id) else { return false };
    if let Some(n) = name.filter(|n| !n.trim().is_empty()) { put_str(&mut r[NAME_OFF..NAME_OFF + NAME_LEN], n.trim()); }
    if let Some(a) = abbr.filter(|a| !a.trim().is_empty()) { put_str(&mut r[ABBR_OFF..ABBR_OFF + ABBR_LEN], &a.trim().chars().take(ABBR_LEN - 1).collect::<String>()); }
    if let Some(k) = coach { r[0..4].copy_from_slice(&k.to_le_bytes()); }
    true
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoachRow { pub key: u32, pub id: u32, pub name: String }
pub fn coach_rows(raw: &[u8]) -> Vec<CoachRow> {
    raw.chunks_exact(COACH_REC).map(|r| CoachRow { key: u32at(r, 0), id: u32at(r, 4), name: cstr(&r[COACH_NAME[0].0..COACH_NAME[0].0 + COACH_NAME[0].1]) }).collect()
}

/// Adds (or renames) the coach with this key; the other fields of the new row are copied from `template_key` (or the first row).
pub fn set_coach(raw: &mut Vec<u8>, key: u32, template_key: u32, name: &str) {
    if let Some(r) = raw.chunks_exact_mut(COACH_REC).find(|r| u32at(r, 0) == key) {
        for (o, l) in COACH_NAME { put_str(&mut r[o..o + l], name); }
        return;
    }
    let mut row: Vec<u8> = raw.chunks_exact(COACH_REC).find(|r| u32at(r, 0) == template_key).or_else(|| raw.chunks_exact(COACH_REC).next()).map(|r| r.to_vec()).unwrap_or_else(|| vec![0; COACH_REC]);
    row[0..4].copy_from_slice(&key.to_le_bytes());
    row[4..8].copy_from_slice(&key.to_le_bytes());
    for (o, l) in COACH_NAME { put_str(&mut row[o..o + l], name); }
    raw.extend(row);
}

pub fn derby_pairs(raw: &[u8]) -> Vec<(u32, u32, u32)> {
    raw.chunks_exact(DERBY_REC).map(|r| (u32at(r, 0), u32at(r, 4), u32at(r, 8))).collect()
}
/// Rivals of a team in either direction.
pub fn rivals_of(raw: &[u8], team: u32) -> Vec<u32> {
    let mut v: Vec<u32> = derby_pairs(raw).into_iter().filter_map(|(a, b, _)| if a == team { Some(b) } else if b == team { Some(a) } else { None }).collect();
    v.sort(); v.dedup(); v
}
/// Replaces every rivalry of `team` by (team, rival) rows.
pub fn set_rivals(raw: &mut Vec<u8>, team: u32, rivals: &[u32]) {
    let pairs = derby_pairs(raw);
    let mut next = pairs.iter().map(|p| p.2).max().unwrap_or(0) + 1;
    let mut out: Vec<u8> = vec![];
    for (a, b, n) in pairs.into_iter().filter(|p| p.0 != team && p.1 != team) { for v in [a, b, n] { out.extend(v.to_le_bytes()); } }
    let mut seen = std::collections::BTreeSet::new();
    for &r in rivals.iter().filter(|&&r| r != team) {
        if !seen.insert(r) { continue; }
        for v in [team, r, next] { out.extend(v.to_le_bytes()); }
        next += 1;
    }
    *raw = out;
}

/// UniformParameter.bin: a table of (offset, size, id) triples from byte 8 lists the kit rows; a row has the kit name (`u0193p1`) at byte 40
/// and the kit's colours as RGB bytes from byte 4: the first two are the team's two colours in the game's team editor (checked on
/// Benfica red/white, Sporting green/white, Juventus white/black, Barcelona garnet/blue).
fn uniform_rows(b: &[u8]) -> Vec<(usize, usize)> {
    let rd = |o: usize| b.get(o..o + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap()) as usize);
    let (mut i, mut start, mut out) = (0, b.len(), vec![]);
    while 8 + i * 12 + 12 <= start {
        let (Some(o), Some(s)) = (rd(8 + i * 12), rd(12 + i * 12)) else { break };
        if s == 0 || s > 200 || o + s > b.len() { break; }
        start = start.min(o);
        out.push((o, s));
        i += 1;
    }
    out
}
fn uniform_row(b: &[u8], kit: &str) -> Option<(usize, usize)> {
    uniform_rows(b).into_iter().find(|&(o, s)| s > 48 && b[o + 40..o + s.min(56)].split(|&c| c == 0).next().map(|n| n == kit.as_bytes()).unwrap_or(false))
}
pub fn uniform_colors(b: &[u8], kit: &str) -> Option<([u8; 3], [u8; 3])> {
    let (o, _) = uniform_row(b, kit)?;
    Some((b[o + 4..o + 7].try_into().ok()?, b[o + 7..o + 10].try_into().ok()?))
}
pub fn set_uniform_colors(b: &mut [u8], kit: &str, c1: Option<[u8; 3]>, c2: Option<[u8; 3]>) -> bool {
    let Some((o, _)) = uniform_row(b, kit) else { return false };
    if let Some(c) = c1 { b[o + 4..o + 7].copy_from_slice(&c); }
    if let Some(c) = c2 { b[o + 7..o + 10].copy_from_slice(&c); }
    true
}
pub fn hex_rgb(h: &str) -> Option<[u8; 3]> {
    let h = h.trim().trim_start_matches('#');
    if h.len() != 6 { return None; }
    Some([u8::from_str_radix(&h[0..2], 16).ok()?, u8::from_str_radix(&h[2..4], 16).ok()?, u8::from_str_radix(&h[4..6], 16).ok()?])
}
pub fn rgb_hex(c: [u8; 3]) -> String { format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]) }

#[cfg(test)]
mod tests {
    use super::*;
    fn team(id: u32, name: &str, coach: u32) -> Vec<u8> {
        let mut r = vec![0u8; TEAM_REC];
        r[0..4].copy_from_slice(&coach.to_le_bytes());
        r[8..12].copy_from_slice(&id.to_le_bytes());
        put_str(&mut r[NAME_OFF..NAME_OFF + NAME_LEN], name);
        put_str(&mut r[ABBR_OFF..ABBR_OFF + ABBR_LEN], "AAA");
        r
    }
    #[test]
    fn team_edit_keeps_the_rest() {
        let mut raw = [team(1, "One", 5), team(2, "Two", 6)].concat();
        let before = raw.clone();
        assert!(set_team(&mut raw, 2, Some("Équipa Dois"), Some("dois"), Some(9)));
        assert!(!set_team(&mut raw, 3, Some("x"), None, None));
        let rows = team_rows(&raw);
        assert_eq!(rows[0], team_rows(&before)[0]);
        assert_eq!((rows[1].name.as_str(), rows[1].abbr.as_str(), rows[1].coach), ("Équipa Dois", "doi", 9));
        assert_eq!(raw.len(), before.len());
        let long = "é".repeat(60);
        set_team(&mut raw, 1, Some(&long), None, None);
        assert!(team_rows(&raw)[0].name.chars().all(|c| c == 'é') && raw[NAME_OFF + NAME_LEN - 1] == 0);
    }
    #[test]
    fn uniform_colours() {
        let mut b = vec![0u8; 8 + 12 + 120];
        let (o, sz) = (20usize, 120usize);
        b[8..12].copy_from_slice(&(o as u32).to_le_bytes());
        b[12..16].copy_from_slice(&(sz as u32).to_le_bytes());
        b[o + 4..o + 10].copy_from_slice(&[1, 2, 3, 4, 5, 6]);
        b[o + 40..o + 47].copy_from_slice(b"u0193p1");
        assert_eq!(uniform_colors(&b, "u0193p1"), Some(([1, 2, 3], [4, 5, 6])));
        assert!(set_uniform_colors(&mut b, "u0193p1", hex_rgb("#ff0000"), None) && !set_uniform_colors(&mut b, "u0001p1", None, None));
        assert_eq!(uniform_colors(&b, "u0193p1"), Some(([255, 0, 0], [4, 5, 6])));
        assert_eq!(rgb_hex([255, 0, 16]), "#ff0010");
    }
    #[test]
    fn wesys_roundtrip() {
        let raw: Vec<u8> = (0..5000u32).flat_map(|i| i.to_le_bytes()).collect();
        assert_eq!(crate::game::wesys::unwesys(pack_wesys(&raw)), raw);
    }
    #[test]
    fn coaches_and_derbies() {
        let mut c = vec![0u8; COACH_REC];
        c[0..4].copy_from_slice(&7u32.to_le_bytes());
        put_str(&mut c[8..54], "Old");
        set_coach(&mut c, 200001, 7, "Novo Treinador");
        set_coach(&mut c, 7, 7, "Renamed");
        let rows = coach_rows(&c);
        assert_eq!((rows.len(), rows[0].name.as_str(), rows[1].key, rows[1].name.as_str()), (2, "Renamed", 200001, "Novo Treinador"));
        let mut d: Vec<u8> = [(1u32, 2u32, 1u32), (3, 1, 2), (4, 5, 3)].iter().flat_map(|t| [t.0, t.1, t.2]).flat_map(|v| v.to_le_bytes()).collect();
        assert_eq!(rivals_of(&d, 1), vec![2, 3]);
        set_rivals(&mut d, 1, &[9, 9, 4, 1]);
        assert_eq!(rivals_of(&d, 1), vec![4, 9]);
        assert_eq!(derby_pairs(&d).len(), 3);
        assert_eq!(derby_pairs(&d)[0], (4, 5, 3));
    }
}
