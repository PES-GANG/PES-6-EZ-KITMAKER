//! Export, snapshots and restore.
//!
//! KitCreator never edits files written by the game or other mods. It only:
//!  - writes its own team folders under <kitsRoot>\KitCreator\<League>\<Team>\
//!  - keeps its own section at the end of map.txt (last entry wins in kits.lua)
//!  - writes emblems into its own livecpk root (<sider>\livecpk\KitCreator), listed first in sider.ini
//! so "restore original" = remove KitCreator's files/entries for that team.
//! Every export becomes a snapshot in KitCreatorData\teams\<id>\snapshots\<snapId>\ (files + project + thumbnail).
use crate::game::index::GameIndex;
use crate::game::kitserver::{write_our_lines, check_kits, comp_groups_known, comp_ids, default_kit_config, order_groups, parse_map, write_our_section_with, read_team_folder, read_text, write_our_section_exclusive, KitConfig};
use crate::game::tex::{downscale, encode_dds_dxt5, encode_ftex, TexFormat};
use crate::game::teams::{kit_tex_name, number_file, KIT_TEX_DIR, REFEREE_BASE};

/// Clubs whose number / name textures are lent to a club that has none (tried first, then any club 101..=400).
const NUMBER_DONORS: [u32; 1] = [101];
use anyhow::{anyhow, Context, Result};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

const OUR_ROOT_NAME: &str = "KitCreator";
pub const REF_TEX: &str = "Asset\\model\\character\\uniform\\texture\\#windx11";
pub(crate) const EMBLEM_VARIANTS: [(&str, u32); 9] = [("", 128), ("_l", 256), ("_ll", 512), ("_b", 128), ("_b_l", 256), ("_b_ll", 512), ("_w", 128), ("_w_l", 256), ("_w_ll", 512)];

pub fn safe_name(s: &str) -> String {
    let r: String = s.chars().map(|c| if "<>:\"/\\|?*#".contains(c) || (c as u32) < 0x20 { '_' } else { c }).collect();
    let r = r.trim_end().trim_end_matches('.').to_string();
    if r.is_empty() { "_".into() } else { r }
}

#[derive(Deserialize, Clone, Copy)]
pub struct ImgRef { pub width: u32, pub height: u32, pub blob: usize }

#[derive(Deserialize)]
pub struct KitExport {
    pub slot: String,
    pub kit: ImgRef,
    pub back: Option<ImgRef>,
    pub leg: Option<ImgRef>,
    pub name: Option<ImgRef>,
    pub chest: Option<ImgRef>,
    pub config: BTreeMap<String, serde_json::Value>,
    pub format: Option<String>,
    /// order.ini `[GROUP]` (competition) this kit is listed under; None = the team's default kits.
    pub competition: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamExport { pub team_id: u32, pub team_name: String, pub league: String, pub kits: Vec<KitExport>, pub emblem: Option<ImgRef> }

/// Sort key of a kit slot: every main kit first (p1, p2, p3), then the versions (p1x1, p1x2, p2x1)
pub fn slot_num(slot: &str) -> (bool, u32, u32) {
    let mut it = slot.get(1..).unwrap_or("").split('x');
    let n = it.next().and_then(|n| n.parse().ok()).unwrap_or(0);
    let v = it.next().and_then(|n| n.parse().ok()).unwrap_or(0);
    (v > 0, n, v)
}

#[cfg(test)]
mod slot_order_tests {
    #[test]
    fn versions_come_after_every_main_kit() {
        let mut s = ["p2x1", "p3", "p1x2", "p1", "p1x1", "p2"];
        s.sort_by_key(|x| super::slot_num(x));
        assert_eq!(s, ["p1", "p2", "p3", "p1x1", "p1x2", "p2x1"]);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub ok: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot_id: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub id: String,
    pub team_id: u32,
    pub name: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fixed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumb: Option<String>,
    pub active: bool,
}

#[derive(Serialize, Deserialize, Default)]
struct TeamState { active: Option<String>, folder: Option<String>, #[serde(default)] groups: Vec<String> }

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapMeta { id: String, team_id: u32, team_name: String, league: String, name: String, created_at: String }

fn copy_dir(src: &Path, dst: &Path) -> Result<()> {
    fs::create_dir_all(dst)?;
    for e in fs::read_dir(src)?.flatten() {
        let (s, d) = (e.path(), dst.join(e.file_name()));
        if s.is_dir() { copy_dir(&s, &d)?; } else { fs::copy(&s, &d)?; }
    }
    Ok(())
}

fn list_files_rec(dir: &Path) -> Vec<PathBuf> {
    let mut out = vec![];
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { out.extend(list_files_rec(&p)); } else { out.push(p); }
        }
    }
    out
}

pub fn write_zip(files: &[(String, Vec<u8>)]) -> Result<Vec<u8>> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opt = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in files {
            z.start_file(name.replace('\\', "/"), opt)?;
            z.write_all(data)?;
        }
        z.finish()?;
    }
    Ok(buf.into_inner())
}

pub fn encode_png(rgba: &[u8], w: u32, h: u32) -> Result<Vec<u8>> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbaImage::from_raw(w, h, rgba.to_vec()).ok_or_else(|| anyhow!("bad image size"))?.write_to(&mut out, image::ImageFormat::Png)?;
    Ok(out.into_inner())
}

fn resize(rgba: &[u8], w: u32, h: u32, nw: u32, nh: u32) -> Vec<u8> {
    let img = image::RgbaImage::from_raw(w, h, rgba.to_vec()).unwrap();
    image::imageops::resize(&img, nw, nh, image::imageops::FilterType::Lanczos3).into_raw()
}

fn now_id() -> String {
    let t = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%3fZ").to_string();
    format!("{t}_{:06x}", rand::random::<u32>() & 0xffffff)
}

pub struct Store {
    pub data_dir: PathBuf,
    pub gi: std::sync::Arc<RwLock<GameIndex>>,
}

/// A numbers / name file key of config.txt. kits.lua lays config.txt over the game's own kit settings, so an empty
/// value takes the numbers and names away in game: without a file of ours, keep the original kit's name for it or
/// leave the key out (the game then uses its own).
fn set_part_file(cfg: &mut KitConfig, original: Option<&KitConfig>, key: &str, file: Option<String>) {
    match file.or_else(|| original.and_then(|o| o.get(key)).filter(|v| !v.is_empty()).map(str::to_string)) {
        Some(v) => cfg.set(key, &v),
        None => cfg.remove(key),
    }
}

#[cfg(test)]
mod part_file_tests {
    use super::*;
    #[test]
    fn missing_part_never_writes_an_empty_name() {
        let orig = KitConfig::parse("BackNumbersFile=u0100p1_back\nNameFontFile=");
        let mut cfg = default_kit_config("u0101p1", false);
        for key in ["BackNumbersFile", "NameFontFile"] { set_part_file(&mut cfg, Some(&orig), key, None); }
        set_part_file(&mut cfg, None, "LegNumbersFile", Some("x_leg".into()));
        assert_eq!(cfg.get("BackNumbersFile"), Some("u0100p1_back"));
        assert_eq!(cfg.get("NameFontFile"), None);
        assert_eq!(cfg.get("LegNumbersFile"), Some("x_leg"));
    }
}

impl Store {
    fn team_dir(&self, id: u32) -> PathBuf { self.data_dir.join("teams").join(id.to_string()) }
    fn snap_dir(&self, id: u32, snap: &str) -> PathBuf { self.team_dir(id).join("snapshots").join(snap) }
    fn state(&self, id: u32) -> TeamState {
        fs::read(self.team_dir(id).join("state.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    fn set_state(&self, id: u32, s: &TeamState) -> Result<()> {
        fs::create_dir_all(self.team_dir(id))?;
        fs::write(self.team_dir(id).join("state.json"), serde_json::to_vec_pretty(s)?)?;
        Ok(())
    }
    pub(crate) fn kits_root(&self) -> Result<PathBuf> {
        self.gi.read().unwrap().paths.kits_root.clone().ok_or_else(|| anyhow!("Kitserver GDB\\uni não encontrado na pasta do jogo"))
    }
    pub(crate) fn sider_dir(&self) -> Option<PathBuf> { self.gi.read().unwrap().paths.sider_dir.clone() }
    /// A club made by an FL26 Mod Studio pack built with "Kits you can edit in the game" (editable_kits) borrows no
    /// kit of the game: the Sider Kit Server then treats it as unlicensed and switches its kit-server kits off
    /// ("team is unlicensed. Disabling kits."). Our files are right, but the game won't show them: say so.
    pub fn unlicensed_hint(&self, team_id: u32) -> Option<String> {
        use std::io::{Read, Seek, SeekFrom};
        let live = self.sider_dir()?.join("livecpk");
        let id = team_id.to_string();
        for e in fs::read_dir(&live).ok()?.flatten() {
            let d = e.path();
            let Ok(world) = fs::read_to_string(d.join("fl26world.txt")) else { continue };
            if !world.split_whitespace().any(|w| w == id) { continue }
            let Ok(mut f) = fs::File::open(d.join("leaguebuilder-plan.json")) else { continue };
            let len = f.metadata().ok()?.len();
            let _ = f.seek(SeekFrom::Start(len.saturating_sub(8 << 20)));
            let mut tail = String::new();
            let mut buf = vec![];
            if f.read_to_end(&mut buf).is_err() { continue }
            tail.push_str(&String::from_utf8_lossy(&buf));
            if regex::Regex::new(r#""editable_kits"\s*:\s*true"#).ok()?.is_match(&tail) {
                return Some(format!("Atenção: esta equipa vem do pack {} feito com \"Kits you can edit in the game\"; o Sider desliga os kits do kit-server dessas equipas (sem kit licenciado). Volta a gerar o pack no FL26 Mod Studio sem essa opção para os kits aparecerem.", e.file_name().to_string_lossy()));
            }
        }
        None
    }
    /// The Sider kit-server (kits.lua, init_*_team_kits) only applies kit-server kit N when the game itself defines
    /// kit N for that team (`ctx.kits.get(team, N-1)`); anything beyond is skipped silently (sider.log: "org_cfg=nil").
    /// Say so when we export player kits past what the game has for the team.
    pub fn extra_kits_hint(&self, _t: &TeamExport) -> Option<String> {
        None
    }
    pub(crate) fn our_livecpk(&self) -> Result<PathBuf> {
        Ok(self.sider_dir().ok_or_else(|| anyhow!("Sider não encontrado"))?.join("livecpk").join(OUR_ROOT_NAME))
    }

    // ------------------------------------------------------------ original sources
    fn original_kit_folder(&self, team_id: u32) -> Option<PathBuf> {
        let kr = self.kits_root().ok()?;
        let txt = read_text(&kr.join("map.txt"))?;
        let last = parse_map(&txt).into_iter().filter(|e| !e.ours && e.id == team_id).last()?;
        Some(kr.join(last.folder))
    }

    fn original_part(&self, team_id: u32, slot: &str, part: &str) -> Option<Vec<u8>> {
        let order = [slot.to_string(), if slot.starts_with('g') { "g1".into() } else { "p1".into() }];
        if let Some(folder) = self.original_kit_folder(team_id) {
            let tf = read_team_folder(&folder);
            for s in &order {
                let Some(sl) = tf.iter().find(|x| &x.slot == s) else { continue };
                let f = match part { "back" => &sl.back_file, "leg" => &sl.leg_file, "name" => &sl.name_file, _ => &sl.chest_file };
                if let Some(f) = f { if let Ok(b) = fs::read(f) { return Some(b); } }
            }
        }
        let gi = self.gi.read().unwrap();
        order.iter().find_map(|s| {
            let kit = kit_tex_name(team_id, s);
            gi.read(&format!("{KIT_TEX_DIR}{}.ftex", number_file(&kit, part))).or_else(|| gi.read(&format!("{KIT_TEX_DIR}{kit}_{part}.ftex")))
        })
    }

    /// Number / name textures lent by another club of the game, for a club that has none of its own: the game's fake
    /// (unlicensed) clubs such as Ceres Negros have no `_back` / `_leg` / `_name` textures, so a kit made for them came out
    /// with no name and no number on the back. Returns `parts` (all of them, from one donor club so the set matches).
    fn donor_parts(&self, slot: &str, parts: &[&'static str]) -> Option<(u32, Vec<(&'static str, Vec<u8>)>)> {
        let ds = if slot.starts_with('g') { "g1" } else { "p1" };
        let gi = self.gi.read().unwrap();
        NUMBER_DONORS.iter().copied().chain(101..=400).find_map(|id| {
            let kit = kit_tex_name(id, ds);
            let got: Vec<(&'static str, Vec<u8>)> = parts.iter().filter_map(|&part| {
                gi.read(&format!("{KIT_TEX_DIR}{}.ftex", number_file(&kit, part)))
                    .or_else(|| gi.read(&format!("{KIT_TEX_DIR}{kit}_{part}.ftex")))
                    .map(|b| (part, b))
            }).collect();
            (got.len() == parts.len()).then_some((id, got))
        })
    }

    fn original_config(&self, team_id: u32, slot: &str) -> Option<KitConfig> {
        let folder = self.original_kit_folder(team_id)?;
        read_text(&folder.join(slot).join("config.txt")).map(|t| KitConfig::parse(&t))
    }

    // ------------------------------------------------------------ export (PES 6 Kitserver 6 GDB)
    /// Writes PES 6 Kitserver 6 GDB layout (`pa/`, `pb/`, `ga/`… each with 32-bit RGBA `all.png`,
    /// 4-bit indexed `font.png`, `num_back.png`, `num_shorts.png`, and `windows-1252` `config.txt`).
    pub fn write_kits(&self, t: &TeamExport, blobs: &[&[u8]], _default_format: &str, progress: &(dyn Fn(&str) + Sync), kits_dir: &Path) -> Result<()> {
        use crate::pes6::fonts_4bit::{
            generate_pes6_config_txt, kitlab_digits_to_pes6_4bit, kitlab_name_to_pes6_4bit,
        };
        use crate::pes6::gdb::{child_file, kitlab_slot_to_pes6, read_pes6_team_folder};
        use crate::pes6::uv_conv::{detect_pes6_kit_colors, kit21_to_pes6_rgba};

        fs::create_dir_all(kits_dir)?;
        let orig_folder = self.original_kit_folder(t.team_id);
        let orig_slots = orig_folder.as_deref().map(read_pes6_team_folder).unwrap_or_default();
        let is_national = t.team_id < 64;

        let mut written_pes6_slots = Vec::new();
        for (idx, k) in t.kits.iter().enumerate() {
            let pes6_slot = kitlab_slot_to_pes6(&k.slot);
            progress(&format!("A gerar kit PES 6 {} ({}/{})…", pes6_slot, idx + 1, t.kits.len()));
            let kd = kits_dir.join(&pes6_slot);
            fs::create_dir_all(&kd)?;

            let kit_rgba = blobs.get(k.kit.blob).ok_or_else(|| anyhow!("textura em falta ({})", k.slot))?;
            let out_sz = if k.kit.width <= 512 { 512 } else { 1024 };
            let all_rgba = kit21_to_pes6_rgba(kit_rgba, k.kit.width, k.kit.height, out_sz);
            fs::write(kd.join("all.png"), encode_png(&all_rgba, out_sz, out_sz)?)?;

            let (shirt_rgb, shorts_rgb, back_rgb) = detect_pes6_kit_colors(&all_rgba, out_sz, out_sz);
            let orig_slot = orig_slots.iter().find(|s| s.kitlab_slot == k.slot || s.pes6_folder.eq_ignore_ascii_case(&pes6_slot));
            let donor_slot = orig_slot.or_else(|| orig_slots.iter().find(|s| s.pes6_folder.starts_with(pes6_slot.chars().next().unwrap_or('p'))));

            // 1. font.png (256x64 4-bit indexed)
            if let Some(name_ref) = k.name {
                if let Some(b) = blobs.get(name_ref.blob) {
                    let png4 = kitlab_name_to_pes6_4bit(b, name_ref.width, name_ref.height, back_rgb);
                    fs::write(kd.join("font.png"), png4)?;
                }
            } else if let Some(src_font) = donor_slot.and_then(|s| s.name_font.as_ref()) {
                let _ = fs::copy(src_font, kd.join("font.png"));
            }

            // 2. num_back.png (256x128 4-bit indexed)
            let mut has_numbers = false;
            if let Some(back_ref) = k.back {
                if let Some(b) = blobs.get(back_ref.blob) {
                    let png4 = kitlab_digits_to_pes6_4bit(b, back_ref.width, back_ref.height, back_rgb, false);
                    fs::write(kd.join("num_back.png"), png4)?;
                    has_numbers = true;
                }
            } else if let Some(src_back) = donor_slot.and_then(|s| s.back_numbers.as_ref()) {
                if fs::copy(src_back, kd.join("num_back.png")).is_ok() {
                    has_numbers = true;
                }
            }

            // 3. num_shorts.png (256x128 4-bit indexed)
            if let Some(leg_ref) = k.leg.or(k.back) {
                if let Some(b) = blobs.get(leg_ref.blob) {
                    let png4 = kitlab_digits_to_pes6_4bit(b, leg_ref.width, leg_ref.height, shorts_rgb, true);
                    fs::write(kd.join("num_shorts.png"), png4)?;
                }
            } else if let Some(src_sh) = donor_slot.and_then(|s| s.shorts_numbers.as_ref()) {
                let _ = fs::copy(src_sh, kd.join("num_shorts.png"));
            } else if child_file(&kd, "num_back.png").is_some() {
                let _ = fs::copy(kd.join("num_back.png"), kd.join("num_shorts.png"));
            }

            let existing_model = orig_slot
                .and_then(|s| s.config.get("model"))
                .and_then(|m| m.parse::<u32>().ok());
            let desc = format!("{} ({})", t.team_name, pes6_slot.to_uppercase());
            let cfg_bytes = generate_pes6_config_txt(
                &desc,
                &pes6_slot,
                is_national,
                &k.config,
                shirt_rgb,
                shorts_rgb,
                has_numbers,
                existing_model,
            );
            fs::write(kd.join("config.txt"), cfg_bytes)?;
            written_pes6_slots.push(pes6_slot.to_lowercase());
        }

        // Preserve any untouched slots (`pa`, `pb`, `pc`, `ga`, `gb`...) from the team's original GDB folder
        for os in &orig_slots {
            if !written_pes6_slots.contains(&os.pes6_folder.to_lowercase()) {
                let dst = kits_dir.join(&os.pes6_folder);
                if !dst.exists() {
                    let _ = copy_dir(&os.dir, &dst);
                }
            }
        }
        Ok(())
    }

    /// p1..p3 not made in the app: the team's kit-server kit from before ours, else (the game has no kit of its own there)
    /// a copy of our first player kit. A third kit the game has no texture for is always that copy: the old kit-server one
    /// there is a generated filler the user does not want. No p3 is written when a version kit (p1x1) can be the third.
    /// Returns the slots written.
    fn fill_player_slots(&self, t: &TeamExport, kits_dir: &Path) -> Result<Vec<String>> {
        let Some(first) = t.kits.iter().filter(|k| k.slot.starts_with('p')).min_by_key(|k| slot_num(&k.slot)) else { return Ok(vec![]) };
        let original = self.original_kit_folder(t.team_id);
        let mut out = vec![];
        // a version kit of the default group is listed right after the main ones, so it takes the free third place
        let version = t.kits.iter().any(|k| k.slot.starts_with('p') && slot_num(&k.slot).0 && k.competition.as_deref().map_or(true, |c| c.trim().is_empty()));
        for slot in ["p1", "p2", "p3"] {
            if t.kits.iter().any(|k| k.slot == slot) || (slot == "p3" && version) { continue; }
            let in_game = self.gi.read().unwrap().exists(&format!("{KIT_TEX_DIR}{}.ftex", kit_tex_name(t.team_id, slot)));
            let src = match original.as_ref().map(|f| f.join(slot)).filter(|d| (in_game || slot != "p3") && d.join("config.txt").exists()) {
                Some(d) => d,
                None if !in_game => kits_dir.join(&first.slot),
                None => continue,
            };
            copy_dir(&src, &kits_dir.join(slot))?;
            out.push(slot.to_string());
        }
        Ok(out)
    }

    /// `keep` = only store the version (named `name`), without writing it to the game (imported .kitlab kits).
    pub fn export_team(&self, t: &TeamExport, blobs: &[&[u8]], project_json: &str, thumb_png: Option<&[u8]>, default_format: &str, progress: &(dyn Fn(&str) + Sync), keep: Option<&str>) -> Result<ExportResult> {
        let snap_id = now_id();
        let dir = self.snap_dir(t.team_id, &snap_id);
        fs::create_dir_all(&dir)?;
        let r = (|| -> Result<()> {
            self.write_kits(t, blobs, default_format, progress, &dir.join("kits"))?;
            if let Some(e) = t.emblem {
                let data = blobs.get(e.blob).ok_or_else(|| anyhow!("emblema em falta"))?;
                let ed = dir.join("emblem");
                fs::create_dir_all(&ed)?;
                fs::write(ed.join("emblem.png"), encode_png(data, e.width, e.height)?)?;
                for size in [128u32, 256, 512] {
                    fs::write(ed.join(format!("emblem_{size}.png")), encode_png(&resize(data, e.width, e.height, size, size), size, size)?)?;
                }
            }
            fs::write(dir.join("project.json"), project_json)?;
            if let Some(th) = thumb_png { fs::write(dir.join("thumb.png"), th)?; }
            let meta = SnapMeta {
                id: snap_id.clone(), team_id: t.team_id, team_name: t.team_name.clone(), league: t.league.clone(),
                name: keep.map(str::to_string).unwrap_or_else(|| format!("Versão {}", chrono::Local::now().format("%d/%m/%Y, %H:%M:%S"))),
                created_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            };
            fs::write(dir.join("meta.json"), serde_json::to_vec_pretty(&meta)?)?;
            Ok(())
        })();
        if let Err(e) = r {
            let _ = fs::remove_dir_all(&dir);
            return Err(e);
        }
        if keep.is_some() { return Ok(ExportResult { ok: true, message: format!("Versão de {} guardada", t.team_name), folder: None, snapshot_id: Some(snap_id) }); }
        let mut r = self.activate_snapshot(t.team_id, &snap_id)?;
        r.snapshot_id = Some(snap_id);
        if t.team_id < REFEREE_BASE { if let Some(h) = self.unlicensed_hint(t.team_id) { r.message = format!("{} · {}", r.message, h); } }
        if t.team_id < REFEREE_BASE { if let Some(h) = self.extra_kits_hint(t) { r.message = format!("{} · {}", r.message, h); } }
        if t.team_id > REFEREE_BASE {
            // a competition without an id in the Sider maps is never asked for: say so
            let entries = self.comp_entries();
            let known = self.kits_root().map(|kr| comp_groups_known(kr.parent().unwrap_or(&kr))).unwrap_or_default();
            if let Some(e) = entries.iter().find(|e| e.id == t.team_id) {
                if Self::entry_ids(&known, &entries, &e.code).is_empty() { r.message = format!("{} · Atenção: esta competição não tem id nos mapas do Sider; o jogo não vai usar este conjunto", r.message); }
            }
        }
        Ok(r)
    }

    // ------------------------------------------------------------ activation / restore
    pub fn activate_snapshot(&self, team_id: u32, snap_id: &str) -> Result<ExportResult> {
        let dir = self.snap_dir(team_id, snap_id);
        let meta: SnapMeta = serde_json::from_slice(&fs::read(dir.join("meta.json")).context("versão não encontrada")?)?;
        if team_id >= REFEREE_BASE { return self.activate_referee(team_id, &dir, &meta); }
        let league = if meta.league.is_empty() { "Equipas".to_string() } else { meta.league.clone() };
        let team = if meta.team_name.is_empty() { team_id.to_string() } else { meta.team_name.clone() };
        let rel = format!("{OUR_ROOT_NAME}\\{}\\{}", safe_name(&league), safe_name(&team));
        let dest = self.kits_root()?.join(&rel);
        self.remove_our_files(team_id)?;
        if dir.join("kits").exists() {
            copy_dir(&dir.join("kits"), &dest)?;
            self.set_map_entry(team_id, Some(&rel))?;
        }
        if dir.join("emblem").join("emblem.png").exists() {
            let _ = self.write_emblem(team_id, &dir.join("emblem"));
        }
        self.set_state(team_id, &TeamState { active: Some(snap_id.into()), folder: Some(rel), groups: vec![] })?;
        Ok(ExportResult { ok: true, message: format!("Kits de {} ativos no jogo", meta.team_name), folder: Some(dest.to_string_lossy().into()), snapshot_id: None })
    }

    pub fn restore_original(&self, team_id: u32) -> Result<ExportResult> {
        self.remove_our_files(team_id)?;
        self.set_state(team_id, &TeamState::default())?;
        Ok(ExportResult { ok: true, message: "Equipa reposta com os kits originais".into(), folder: None, snapshot_id: None })
    }

    fn remove_our_files(&self, team_id: u32) -> Result<()> {
        let st = self.state(team_id);
        if team_id >= REFEREE_BASE {
            if let (Some(f), Ok(root)) = (st.folder, self.referee_root()) {
                let p = root.join(&f);
                if f.starts_with("KitCreator_") && p.exists() { fs::remove_dir_all(&p)?; }
            }
            return Ok(());
        }
        let kr = self.kits_root()?;
        if let Some(f) = st.folder {
            let p = kr.join(&f);
            if p.starts_with(kr.join(OUR_ROOT_NAME)) && p.exists() { fs::remove_dir_all(&p)?; }
        }
        self.set_map_entry(team_id, None)?;
        if let Ok(lc) = self.our_livecpk() {
            for (suf, _) in EMBLEM_VARIANTS {
                let p = lc.join(format!("common/render/symbol/flag/e_{team_id:06}_r{suf}.png"));
                if p.exists() { fs::remove_file(p)?; }
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ referee kits (content\referee, referee.lua)
    fn referee_root(&self) -> Result<PathBuf> {
        let kr = self.kits_root()?;
        Ok(kr.parent().unwrap_or(&kr).join("referee"))
    }

    /// Every competition with a referee set (game/competitions.rs): the table plus the world files' leagues and cups.
    pub fn comp_entries(&self) -> Vec<crate::game::competitions::Entry> {
        let Ok(kr) = self.kits_root() else { return vec![] };
        let content = kr.parent().unwrap_or(&kr).to_path_buf();
        let gi = self.gi.read().unwrap();
        let countries = gi.read("common/etc/pesdb/Country.bin").map(|b| crate::game::teams::parse_countries(&b)).unwrap_or_default();
        let known = comp_groups_known(&content);
        let static_ids: std::collections::HashSet<u32> = crate::game::competitions::COMPS.iter().flat_map(|c| comp_ids(&known, c.code)).collect();
        crate::game::competitions::entries(&gi.paths.livecpk_roots, &countries, &static_ids)
    }

    /// The referee sets as teams, for the Teams list.
    /// The game's own kits of a set (`content\referee\<FOLDER>\…\referee_N.ftex`, folder matched by competition code or alias) show up
    /// as the existing kits, like the kitserver kits of a team.
    pub fn referee_teams(&self) -> Vec<crate::game::teams::TeamInfo> {
        let mut teams = crate::game::teams::referee_teams(&self.comp_entries());
        let Ok(root) = self.referee_root() else { return teams };
        let folders: Vec<(String, PathBuf)> = fs::read_dir(&root).into_iter().flatten().flatten()
            .filter_map(|e| { let n = e.file_name().to_string_lossy().into_owned(); (e.path().is_dir() && !n.starts_with("KitCreator_") && !n.starts_with('_')).then(|| (n, e.path())) })
            .collect();
        for t in &mut teams {
            let canon = |n: &str| crate::game::competitions::find(n).map(|c| c.code.to_string()).unwrap_or_else(|| n.to_string());
            let Some((_, dir)) = folders.iter().find(|(n, _)| canon(n).eq_ignore_ascii_case(&t.abbr)) else { continue };
            t.slots.clear();
            // the collar the folder ships (`nocloth\#Win\referee_collar_007.fmdl` = collar 7), like the Collar of a player kit's config
            let collar = fs::read_dir(dir.join("Asset").join("model").join("character").join("uniform").join("nocloth").join("#Win")).into_iter().flatten().flatten()
                .find_map(|e| e.file_name().to_string_lossy().to_lowercase().strip_prefix("referee_collar_")?.strip_suffix(".fmdl")?.parse::<u32>().ok())
                .map(|c| BTreeMap::from([("Collar".to_string(), c.to_string()), ("WinterCollar".to_string(), c.to_string())]));
            for k in 1..=5 {
                let f = dir.join(REF_TEX).join(format!("referee_{k}.ftex"));
                if f.is_file() { t.slots.push(crate::game::teams::KitSlotInfo { slot: format!("p{k}"), source: "kitserver".into(), file: Some(f.to_string_lossy().into_owned()), config: collar.clone() }); }
            }
        }
        teams
    }

    /// Competition ids of a group code or alias: the Sider maps' ids plus the ones the world files add.
    fn entry_ids(known: &BTreeMap<String, Vec<u32>>, entries: &[crate::game::competitions::Entry], group: &str) -> Vec<u32> {
        match crate::game::competitions::find_entry(entries, group) {
            Some(e) => { let mut v = comp_ids(known, &e.code); for x in &e.extra_ids { if !v.contains(x) { v.push(*x); } } v }
            None => comp_ids(known, group),
        }
    }

    /// A file of any referee kit that is not ours (referee_N_srm.ftex, referee_ACL_1.bin…): the game falls back to its own when it is
    /// missing, but a real one is safer.
    fn referee_donor(&self, file: &str) -> Option<Vec<u8>> {
        let rd = fs::read_dir(self.referee_root().ok()?).ok()?;
        rd.flatten().filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with("KitCreator_"))
            .find_map(|e| fs::read(e.path().join(REF_TEX).join(file)).ok())
    }

    /// Snapshot layout of a referee set: the textures (referee_N.ftex, + srm / bin) and competitions.txt (the competition code).
    /// `p1`..`p5` are referee_1..5; `p6`..`p9` are the game's variant textures of the competition (referee_EU_1..4, referee_ACL_1..4) and
    /// are skipped where it has none.
    fn write_referee_kits(&self, t: &TeamExport, blobs: &[&[u8]], default_format: &str, progress: &(dyn Fn(&str) + Sync), dir: &Path) -> Result<()> {
        fs::create_dir_all(dir)?;
        progress("A codificar as texturas do árbitro…");
        let comp = self.comp_entries().into_iter().find(|e| e.id == t.team_id);
        let mut wrote_preview = false;
        for k in &t.kits {
            let Some(n) = k.slot.strip_prefix('p').and_then(|s| s.parse::<u32>().ok()).filter(|n| (1..=9).contains(n)) else { continue };
            let stem = if n <= 5 { format!("referee_{n}") } else {
                let Some(v) = comp.as_ref().and_then(|c| c.variant) else { continue };
                format!("referee_{v}_{}", n - 5)
            };
            let data = blobs.get(k.kit.blob).ok_or_else(|| anyhow!("textura em falta ({})", k.slot))?;
            let fmt = match k.format.as_deref().unwrap_or(default_format) { "BC7" => TexFormat::Bc7, _ => TexFormat::Dxt5 };
            fs::write(dir.join(format!("{stem}.ftex")), encode_ftex(data, k.kit.width, k.kit.height, fmt))?;
            for extra in [format!("{stem}_srm.ftex"), format!("{stem}.bin")] {
                if let Some(b) = self.referee_donor(&extra) { fs::write(dir.join(&extra), b)?; }
            }
            if !wrote_preview && n == 1 {
                // referee.lua shows preview.dds when a kit is picked by hand: the first kit at 512 px
                let (mut d, mut pw, mut ph) = (data.to_vec(), k.kit.width as usize, k.kit.height as usize);
                while pw > 512 && ph > 512 { let r = downscale(&d, pw, ph); d = r.0; pw = r.1; ph = r.2; }
                if pw % 4 == 0 && ph % 4 == 0 { fs::write(dir.join("preview.dds"), encode_dds_dxt5(&d, pw, ph))?; wrote_preview = true; }
            }
        }
        fs::write(dir.join("competitions.txt"), comp.map(|c| c.code).unwrap_or_default() + "\r\n")?;
        Ok(())
    }

    fn activate_referee(&self, team_id: u32, dir: &Path, meta: &SnapMeta) -> Result<ExportResult> {
        let name = format!("{OUR_ROOT_NAME}_{}", safe_name(&if meta.team_name.is_empty() { team_id.to_string() } else { meta.team_name.clone() }));
        let dest = self.referee_root()?.join(&name).join(REF_TEX);
        self.remove_our_files(team_id)?;
        fs::create_dir_all(&dest)?;
        for e in fs::read_dir(dir.join("kits"))?.flatten() {
            let p = e.path();
            if p.extension().map(|x| x == "ftex" || x == "bin").unwrap_or(false) { fs::copy(&p, dest.join(e.file_name()))?; }
        }
        if let Ok(b) = fs::read(dir.join("kits").join("preview.dds")) { fs::write(self.referee_root()?.join(&name).join("preview.dds"), b)?; }
        let groups = read_text(&dir.join("kits").join("competitions.txt")).unwrap_or_default().lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
        self.set_state(team_id, &TeamState { active: Some(meta.id.clone()), folder: Some(name), groups })?;
        self.rebuild_referee_section()?;
        Ok(ExportResult { ok: true, message: format!("Kits de árbitro {} ativos no jogo", meta.team_name), folder: Some(dest.to_string_lossy().into()), snapshot_id: None })
    }

    /// Our section of content\referee\map_competitions.txt: `compId, KitCreator_<set>` for every active referee set
    /// (several lines per id = the game draws one). "default" means id 65535 (any competition without its own kits).
    fn rebuild_referee_section(&self) -> Result<()> {
        let root = self.referee_root()?;
        let mp = root.join("map_competitions.txt");
        let known = comp_groups_known(root.parent().unwrap_or(&root));
        let entries = self.comp_entries();
        let mut sets: Vec<(u32, TeamState)> = vec![];
        if let Ok(rd) = fs::read_dir(self.teams_dir()) {
            for e in rd.flatten() {
                let Some(id) = e.file_name().to_string_lossy().parse::<u32>().ok().filter(|id| *id >= REFEREE_BASE) else { continue };
                if let Some(s) = fs::read(e.path().join("state.json")).ok().and_then(|b| serde_json::from_slice::<TeamState>(&b).ok()) { sets.push((id, s)); }
            }
        }
        sets.sort_by_key(|(id, _)| *id);
        let mut lines: Vec<String> = vec![];
        for (_, s) in sets {
            let Some(folder) = s.folder.filter(|f| f.starts_with("KitCreator_")) else { continue };
            for g in s.groups {
                let ids: Vec<u32> = Self::entry_ids(&known, &entries, &g);
                for id in ids { lines.push(format!("{id}, {folder}")); }
            }
        }
        if lines.is_empty() && !mp.exists() { return Ok(()); }
        let text = read_text(&mp).unwrap_or_else(|| "# referee kit map\r\n".into());
        if lines.is_empty() && !text.contains(crate::game::kitserver::KC_BEGIN) { return Ok(()); }
        self.backup_once(&mp, "map_competitions.txt")?;
        let new = write_our_lines(&text, &lines);
        if new != text { fs::write(&mp, new)?; }
        Ok(())
    }

    /// Rewrites our section of content\kits\map_comp.txt (`compId, GROUP`) from the groups of every team's active export.
    /// One id maps to one group (kits.lua: last line wins), so two groups that claim the same id keep the later one.
    fn rebuild_comp_section(&self) -> Result<()> {
        let kr = self.kits_root()?;
        let mp = kr.join("map_comp.txt");
        let content = kr.parent().map(Path::to_path_buf).unwrap_or_else(|| kr.clone());
        let known = comp_groups_known(&content);
        let entries = self.comp_entries();
        let mut ours = BTreeMap::new();
        if let Ok(rd) = fs::read_dir(self.teams_dir()) {
            for e in rd.flatten() {
                let Ok(b) = fs::read(e.path().join("state.json")) else { continue };
                let Ok(st) = serde_json::from_slice::<TeamState>(&b) else { continue };
                for g in st.groups { for id in Self::entry_ids(&known, &entries, &g) { ours.insert(id, g.clone()); } }
            }
        }
        if ours.is_empty() && !mp.exists() { return Ok(()); }
        let text = read_text(&mp).unwrap_or_else(|| "# competitions map\r\n".into());
        if ours.is_empty() && !text.contains(crate::game::kitserver::KC_BEGIN) { return Ok(()); } // nothing of ours there: leave the file byte for byte
        self.backup_once(&mp, "map_comp.txt")?;
        let new = write_our_section_with(&text, &ours, false);
        if new != text { fs::write(&mp, new)?; }
        Ok(())
    }

    /// Competitions with ids (name = group code, label = readable name), for the kit's competition picker: the catalogue in its order,
    /// then names the Sider maps have that the catalogue does not know.
    pub fn comp_groups(&self) -> Vec<CompGroup> {
        let Ok(kr) = self.kits_root() else { return vec![] };
        let known = comp_groups_known(kr.parent().unwrap_or(&kr));
        let entries = self.comp_entries();
        let mut v: Vec<CompGroup> = entries.iter().map(|e| CompGroup { name: e.code.clone(), label: e.label(), ids: Self::entry_ids(&known, &entries, &e.code) }).filter(|g| !g.ids.is_empty()).collect();
        for (name, ids) in &known {
            if crate::game::competitions::find_entry(&entries, name).is_none() { v.push(CompGroup { label: name.clone(), name: name.clone(), ids: ids.clone() }); }
        }
        v
    }

    fn set_map_entry(&self, team_id: u32, folder: Option<&str>) -> Result<()> {
        use crate::pes6::gdb::{decode_pes6_text, encode_pes6_text};
        let mp = self.kits_root()?.join("map.txt");
        let (text, was_utf8, had_bom) = match fs::read(&mp) {
            Ok(raw) => decode_pes6_text(&raw),
            Err(_) => ("# PES 6 GDB uni map\r\n".to_string(), false, false),
        };
        self.backup_once(&mp, "map.txt")?;
        let mut ours = BTreeMap::new();
        for e in parse_map(&text) { if e.ours { ours.insert(e.id, e.folder); } }
        match folder { Some(f) => { ours.insert(team_id, f.to_string()); } None => { ours.remove(&team_id); } }
        let new = write_our_section_exclusive(&text, &ours);
        if new != text {
            fs::write(&mp, encode_pes6_text(&new, was_utf8, had_bom))?;
        }
        Ok(())
    }

    /// Keep one pristine copy of a user file before KitCreator first touches it.
    pub(crate) fn backup_once(&self, path: &Path, label: &str) -> Result<()> {
        let b = self.data_dir.join("backups").join(format!("{label}.original"));
        if b.exists() || !path.exists() { return Ok(()); }
        fs::create_dir_all(b.parent().unwrap())?;
        fs::copy(path, b)?;
        Ok(())
    }

    pub(crate) fn ensure_livecpk_root(&self) -> Result<()> {
        let sider = self.sider_dir().ok_or_else(|| anyhow!("Sider não encontrado"))?;
        let ini = sider.join("sider.ini");
        let txt = read_text(&ini).unwrap_or_default();
        let lc = self.our_livecpk()?;
        fs::create_dir_all(&lc)?;
        if !txt.contains(&format!("livecpk\\{OUR_ROOT_NAME}\"")) {
            self.backup_once(&ini, "sider.ini")?;
            let line = format!("cpk.root = \".\\livecpk\\{OUR_ROOT_NAME}\"");
            let mut lines: Vec<String> = txt.split('\n').map(|l| l.trim_end_matches('\r').to_string()).collect();
            let re = regex::Regex::new(r"^\s*cpk\.root\s*=").unwrap();
            match lines.iter().position(|l| re.is_match(l)) { Some(i) => lines.insert(i, line), None => lines.push(line) }
            fs::write(&ini, lines.join("\r\n"))?;
        }
        let mut gi = self.gi.write().unwrap();
        if !gi.paths.livecpk_roots.contains(&lc) { gi.paths.livecpk_roots.insert(0, lc); }
        Ok(())
    }

    pub(crate) fn write_emblem(&self, team_id: u32, emblem_dir: &Path) -> Result<()> {
        let Some(gdb) = self.gi.read().unwrap().paths.gdb_dir.clone() else { return Ok(()) };
        if team_id >= 296 {
            let dst_dir = gdb.join("PESLab6").join("emblems");
            fs::create_dir_all(&dst_dir)?;
            let src = emblem_dir.join("emblem.png");
            if let Ok(img) = image::open(&src) {
                let small = img.resize_exact(64, 64, image::imageops::FilterType::Lanczos3);
                small.save(dst_dir.join(format!("{team_id}.png")))?;
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ snapshots
    pub fn list_snapshots(&self, team_id: u32) -> Vec<SnapshotInfo> {
        let st = self.state(team_id);
        let mut out = vec![SnapshotInfo { id: "original".into(), team_id, name: "Original (jogo)".into(), created_at: String::new(), fixed: Some(true), thumb: None, active: st.active.is_none() }];
        let base = self.team_dir(team_id).join("snapshots");
        let Ok(rd) = fs::read_dir(&base) else { return out };
        let mut ids: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        ids.sort();
        ids.reverse();
        for id in ids {
            let Some(meta) = fs::read(base.join(&id).join("meta.json")).ok().and_then(|b| serde_json::from_slice::<SnapMeta>(&b).ok()) else { continue };
            let thumb = fs::read(base.join(&id).join("thumb.png")).ok().map(|b| format!("data:image/png;base64,{}", b64(&b)));
            out.push(SnapshotInfo { active: st.active.as_deref() == Some(&id), id, team_id, name: meta.name, created_at: meta.created_at, fixed: None, thumb });
        }
        out
    }

    pub fn rename_snapshot(&self, team_id: u32, id: &str, name: &str) -> Result<()> {
        let p = self.snap_dir(team_id, id).join("meta.json");
        let mut meta: SnapMeta = serde_json::from_slice(&fs::read(&p)?)?;
        meta.name = name.into();
        fs::write(p, serde_json::to_vec_pretty(&meta)?)?;
        Ok(())
    }

    pub fn duplicate_snapshot(&self, team_id: u32, id: &str, name: &str) -> Result<SnapshotInfo> {
        let nid = now_id();
        copy_dir(&self.snap_dir(team_id, id), &self.snap_dir(team_id, &nid))?;
        let p = self.snap_dir(team_id, &nid).join("meta.json");
        let mut meta: SnapMeta = serde_json::from_slice(&fs::read(&p)?)?;
        meta.id = nid.clone();
        meta.name = name.into();
        fs::write(p, serde_json::to_vec_pretty(&meta)?)?;
        self.list_snapshots(team_id).into_iter().find(|s| s.id == nid).ok_or_else(|| anyhow!("falhou a cópia"))
    }

    pub fn delete_snapshot(&self, team_id: u32, id: &str) -> Result<()> {
        if self.state(team_id).active.as_deref() == Some(id) { self.restore_original(team_id)?; }
        let d = self.snap_dir(team_id, id);
        if d.exists() { fs::remove_dir_all(d)?; }
        Ok(())
    }

    pub fn snapshot_project(&self, team_id: u32, id: &str) -> Option<String> {
        read_text(&self.snap_dir(team_id, id).join("project.json"))
    }

    pub fn snapshot_zip(&self, team_id: u32, id: &str) -> Result<Vec<u8>> {
        let dir = self.snap_dir(team_id, id);
        let files: Vec<(String, Vec<u8>)> = list_files_rec(&dir).into_iter().filter_map(|f| Some((f.strip_prefix(&dir).ok()?.to_string_lossy().into_owned(), fs::read(&f).ok()?))).collect();
        write_zip(&files)
    }

    /// Zip with the team's original files as the game currently uses them (kit-server folder or CPK textures).
    pub fn original_zip(&self, team_id: u32) -> Result<Vec<u8>> {
        let mut files = vec![];
        let skip: Vec<PathBuf> = self.our_livecpk().ok().into_iter().collect();
        match self.original_kit_folder(team_id).filter(|f| f.exists()) {
            Some(folder) => {
                for f in list_files_rec(&folder) {
                    if let (Ok(rel), Ok(b)) = (f.strip_prefix(&folder), fs::read(&f)) { files.push((format!("kit-server/{}", rel.to_string_lossy()), b)); }
                }
            }
            None => {
                let gi = self.gi.read().unwrap();
                for s in (1..=12).map(|i| format!("p{i}")).chain((1..=4).map(|i| format!("g{i}"))) {
                    let s = s.as_str();
                    for suf in ["", "_back", "_leg", "_name", "_chest"] {
                        let inner = format!("{KIT_TEX_DIR}{}{suf}.ftex", kit_tex_name(team_id, s));
                        if let Some(b) = gi.read_opts(&inner, &skip) { files.push((inner, b)); }
                    }
                }
            }
        }
        let emb = format!("common/render/symbol/flag/e_{team_id:06}_r.png");
        if let Some(b) = self.gi.read().unwrap().read_opts(&emb, &skip) { files.push((emb, b)); }
        write_zip(&files)
    }
}

pub fn b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

// ---------------------------------------------------------------- world mismatch (team ids changed by a world update)
/// A team that has kits of ours in KitCreatorData\teams (its active version, else the newest one).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTeam {
    pub id: u32, pub name: String, pub league: String, pub snapshot: String, pub active: bool, pub slots: Vec<String>,
    /// only a draft (KitCreatorDatadrafts) exists, no exported version: `thumbs` holds its kit thumbnails (data URLs)
    pub draft_only: bool, pub thumbs: BTreeMap<String, String>,
}

/// Move the kits stored for team `from` to team `to` (the team's name / league in the game now).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Remap { pub from: u32, pub to: u32, pub name: String, pub league: String }

fn set_json_keys(path: &Path, kvs: &[(&str, serde_json::Value)], only_existing: bool, pretty: bool) -> Result<()> {
    let Some(txt) = read_text(path) else { return Ok(()) };
    let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&txt) else { return Ok(()) };
    if let Some(o) = v.as_object_mut() {
        for (k, val) in kvs { if !only_existing || o.contains_key(*k) { o.insert((*k).into(), val.clone()); } }
    }
    fs::write(path, if pretty { serde_json::to_vec_pretty(&v)? } else { serde_json::to_vec(&v)? })?;
    Ok(())
}

impl Store {
    fn teams_dir(&self) -> PathBuf { self.data_dir.join("teams") }

    /// The version shown for a stored team: the active one, else the newest with a meta.json.
    fn shown_snapshot(&self, id: u32) -> Option<(String, bool)> {
        let ok = |s: &str| self.snap_dir(id, s).join("meta.json").exists();
        if let Some(a) = self.state(id).active.filter(|a| ok(a)) { return Some((a, true)); }
        let mut ids: Vec<String> = fs::read_dir(self.team_dir(id).join("snapshots")).ok()?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|s| ok(s)).collect();
        ids.sort();
        ids.pop().map(|s| (s, false))
    }

    pub fn list_stored_teams(&self) -> Vec<StoredTeam> {
        let Ok(rd) = fs::read_dir(self.teams_dir()) else { return vec![] };
        let mut out: Vec<StoredTeam> = rd.flatten().filter_map(|e| {
            let id: u32 = e.file_name().to_string_lossy().parse().ok()?;
            let (snapshot, active) = self.shown_snapshot(id)?;
            let meta: SnapMeta = serde_json::from_slice(&fs::read(self.snap_dir(id, &snapshot).join("meta.json")).ok()?).ok()?;
            let mut slots: Vec<String> = fs::read_dir(self.snap_dir(id, &snapshot).join("kits")).ok()?.flatten().filter(|d| d.path().is_dir()).map(|d| d.file_name().to_string_lossy().into_owned()).collect();
            slots.sort_by_key(|s| (s.starts_with('g'), slot_num(s)));
            Some(StoredTeam { id, name: meta.team_name, league: meta.league, snapshot, active, slots, draft_only: false, thumbs: BTreeMap::new() })
        }).collect();
        // drafts of teams that were never exported
        if let Ok(rd) = fs::read_dir(self.data_dir.join("drafts")) {
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().into_owned();
                let Some(id) = n.strip_suffix(".json").and_then(|x| x.parse::<u32>().ok()) else { continue };
                if out.iter().any(|t| t.id == id) { continue }
                let Some(p) = read_text(&e.path()).and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()) else { continue };
                let s = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
                let mut slots: Vec<String> = p.get("kits").and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|k| k.get("slot").and_then(|v| v.as_str()).map(String::from)).collect()).unwrap_or_default();
                slots.sort_by_key(|s| (s.starts_with('g'), slot_num(s)));
                let thumbs = read_text(&self.data_dir.join("drafts").join(format!("{id}.meta.json"))).and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                    .and_then(|m| serde_json::from_value(m.get("thumbs")?.clone()).ok()).unwrap_or_default();
                out.push(StoredTeam { id, name: s("teamName"), league: s("league"), snapshot: String::new(), active: false, slots, draft_only: true, thumbs });
            }
        }
        out.sort_by_key(|t| t.id);
        out
    }

    /// Kit texture (`all.png`) of a stored team's shown version.
    pub fn stored_kit(&self, id: u32, slot: &str) -> Option<Vec<u8>> {
        use crate::pes6::gdb::kitlab_slot_to_pes6;
        let (snap, _) = self.shown_snapshot(id)?;
        let kits = self.snap_dir(id, &snap).join("kits");
        let pes6_slot = kitlab_slot_to_pes6(slot);
        fs::read(kits.join(&pes6_slot).join("all.png"))
            .ok()
            .or_else(|| fs::read(kits.join(slot).join("all.png")).ok())
            .or_else(|| fs::read(kits.join(slot).join(format!("{}.ftex", kit_tex_name(id, slot)))).ok())
    }

    /// The draft of the team (KitCreatorDatadrafts<id>.json) follows it, unless the new id already has one.
    fn move_draft(&self, m: &Remap) -> Result<()> {
        let dd = self.data_dir.join("drafts");
        if dd.join(format!("{}.json", m.from)).exists() && !dd.join(format!("{}.json", m.to)).exists() {
            let ids = [("teamId", serde_json::json!(m.to)), ("teamName", serde_json::json!(m.name)), ("league", serde_json::json!(m.league))];
            for suf in ["json", "meta.json"] {
                let (a, b) = (dd.join(format!("{}.{suf}", m.from)), dd.join(format!("{}.{suf}", m.to)));
                if a.exists() { fs::rename(&a, &b)?; set_json_keys(&b, &ids, true, false)?; }
            }
        }
        Ok(())
    }

    /// Rewrites every version of the team folder `dir` (already moved) from id `m.from` to `m.to`.
    fn rewrite_team(&self, dir: &Path, m: &Remap) -> Result<()> {
        let snaps = dir.join("snapshots");
        for s in fs::read_dir(&snaps)?.flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
            if let Ok(slots) = fs::read_dir(s.join("kits")) {
                for sd in slots.flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
                    let slot = sd.file_name().unwrap().to_string_lossy().into_owned();
                    let (old, new) = (kit_tex_name(m.from, &slot), kit_tex_name(m.to, &slot));
                    for f in fs::read_dir(&sd)?.flatten() {
                        let n = f.file_name().to_string_lossy().into_owned();
                        if n.starts_with(&old) { fs::rename(f.path(), sd.join(format!("{new}{}", &n[old.len()..])))?; }
                    }
                    let cfg = sd.join("config.txt");
                    if let Some(t) = read_text(&cfg) { fs::write(&cfg, t.replace(&old, &new))?; }
                }
            }
            let ids = [("teamId", serde_json::json!(m.to)), ("teamName", serde_json::json!(m.name)), ("league", serde_json::json!(m.league))];
            set_json_keys(&s.join("meta.json"), &ids, false, true)?;
            set_json_keys(&s.join("project.json"), &ids, true, false)?;
        }
        self.move_draft(m)?;
        Ok(())
    }

    /// Moves stored kits to other team ids and re-activates them there. All our game files of the old ids are removed
    /// first (so no other team keeps receiving them), then every team is written again: id swaps work. Returns one
    /// message per team that could not be moved.
    pub fn remap_teams(&self, maps: &[Remap]) -> Vec<String> {
        let mut errs = vec![];
        let moving: Vec<u32> = maps.iter().map(|m| m.from).collect();
        let mut todo: Vec<(&Remap, Option<String>)> = vec![];
        for m in maps {
            let who = format!("{} ({} → {})", m.name, m.from, m.to);
            let has_draft = self.data_dir.join("drafts").join(format!("{}.json", m.from)).exists();
            if m.from == m.to || !(self.team_dir(m.from).exists() || has_draft) { errs.push(format!("{who}: nada a mover")); continue }
            if !self.team_dir(m.from).exists() {
                match self.move_draft(m) { Ok(()) => {}, Err(e) => errs.push(format!("{who}: {e}")) }
                continue
            }
            if todo.iter().any(|(o, _)| o.to == m.to) { errs.push(format!("{who}: o destino já recebe outra equipa")); continue }
            if (self.team_dir(m.to).exists() || self.data_dir.join("drafts").join(format!("{}.json", m.to)).exists()) && !moving.contains(&m.to) { errs.push(format!("{who}: o destino já tem kits da app")); continue }
            todo.push((m, self.state(m.from).active));
        }
        let tmp = |id: u32| self.teams_dir().join(format!(".remap_{id}"));
        let mut staged = vec![];
        for (m, active) in todo {
            match self.remove_our_files(m.from).and_then(|_| Ok(fs::rename(self.team_dir(m.from), tmp(m.from))?)) {
                Ok(()) => staged.push((m, active)),
                Err(e) => errs.push(format!("{} ({}): {e}", m.name, m.from)),
            }
        }
        for (m, active) in staged {
            let r = (|| -> Result<()> {
                fs::rename(tmp(m.from), self.team_dir(m.to))?;
                self.rewrite_team(&self.team_dir(m.to), m)?;
                match active {
                    Some(a) => { self.activate_snapshot(m.to, &a)?; }
                    None => self.set_state(m.to, &TeamState::default())?,
                }
                Ok(())
            })();
            if let Err(e) = r { errs.push(format!("{} ({} → {}): {e}", m.name, m.from, m.to)); }
        }
        errs
    }
}

// ---------------------------------------------------------------- kit-server folders vs the game's teams
/// A kit-server team folder (not ours): `<pack>\<league>\<team>` under content\kits with its kit slots.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompGroup { pub name: String, pub label: String, pub ids: Vec<u32> }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitFolder { pub folder: String, pub leaf: String, pub slots: Vec<String> }

/// One line of map.txt (`id, "folder"`), in file order (the last line of an id wins).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapLine { pub id: u32, pub folder: String, pub ours: bool }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderMap { pub to: u32, pub folder: String }

impl Store {
    pub fn map_lines(&self) -> Vec<MapLine> {
        let Ok(kr) = self.kits_root() else { return vec![] };
        read_text(&kr.join("map.txt")).map(|t| parse_map(&t)).unwrap_or_default().into_iter().map(|e| MapLine { id: e.id, folder: e.folder, ours: e.ours }).collect()
    }

    /// Read-only health check of the kit-server folders (see `kitserver::check_kits`).
    pub fn check_kits(&self) -> Vec<crate::game::kitserver::KitIssue> {
        self.kits_root().map(|kr| check_kits(&kr)).unwrap_or_default()
    }

    pub fn list_kit_folders(&self) -> Vec<KitFolder> {
        use crate::pes6::gdb::read_pes6_team_folder;
        let Ok(kr) = self.kits_root() else { return vec![] };
        fn walk(root: &Path, dir: &Path, depth: u32, out: &mut Vec<KitFolder>) {
            let Ok(rd) = fs::read_dir(dir) else { return };
            for e in rd.flatten().filter(|e| e.path().is_dir()) {
                let p = e.path();
                let fname = e.file_name().to_string_lossy().to_string();
                if depth == 0 && (fname.eq_ignore_ascii_case(OUR_ROOT_NAME) || fname.eq_ignore_ascii_case("masks")) {
                    continue;
                }
                let pes6_slots = read_pes6_team_folder(&p);
                if !pes6_slots.is_empty() {
                    let slots = pes6_slots.into_iter().map(|s| s.kitlab_slot).collect();
                    let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy().into_owned();
                    out.push(KitFolder { folder: rel, leaf: fname, slots });
                } else if depth < 3 {
                    walk(root, &p, depth + 1, out);
                }
            }
        }
        let mut out = vec![];
        walk(&kr, &kr, 0, &mut out);
        out.sort_by(|a, b| a.folder.cmp(&b.folder));
        out
    }

    /// Kit texture (`all.png` PNG bytes) of a slot of a PES 6 GDB/uni folder.
    pub fn folder_kit(&self, folder: &str, slot: &str) -> Option<Vec<u8>> {
        use crate::pes6::gdb::{load_pes6_slot_rgba, read_pes6_team_folder};
        let kr = self.kits_root().ok()?;
        let team_dir = kr.join(folder.replace('/', "\\"));
        if !team_dir.starts_with(&kr) || folder.contains("..") {
            return None;
        }
        let slots = read_pes6_team_folder(&team_dir);
        let s = slots.iter().find(|x| x.kitlab_slot == slot || x.pes6_folder.eq_ignore_ascii_case(slot))?;
        let (w, h, rgba) = load_pes6_slot_rgba(s)?;
        encode_png(&rgba, w, h).ok()
    }

    /// Points the team ids at kit-server folders (entries in our own map.txt section: the last entry wins).
    /// Returns one message per entry that could not be written.
    pub fn map_folders(&self, maps: &[FolderMap]) -> Vec<String> {
        let mut errs = vec![];
        let Ok(kr) = self.kits_root() else { return vec!["Sider kit-server não encontrado".into()] };
        let mp = kr.join("map.txt");
        let text = read_text(&mp).unwrap_or_else(|| "# teams map\r\n".into());
        let mut ours = BTreeMap::new();
        for e in parse_map(&text) { if e.ours { ours.insert(e.id, e.folder); } }
        for m in maps {
            if !kr.join(&m.folder).is_dir() || m.folder.contains("..") { errs.push(format!("{}: pasta não encontrada", m.folder)); continue }
            if self.state(m.to).active.is_some() { errs.push(format!("{} → {}: a equipa já tem kits da app ativos", m.folder, m.to)); continue }
            ours.insert(m.to, m.folder.clone());
        }
        let r = self.backup_once(&mp, "map.txt").and_then(|_| { let new = write_our_section_exclusive(&text, &ours); if new != text { fs::write(&mp, new)?; } Ok(()) });
        if let Err(e) = r { errs.push(e.to_string()); }
        errs
    }
}
