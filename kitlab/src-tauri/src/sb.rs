//! Scoreboards tab: looks inside the packs of `content\scoreboards` (AFP files: textures, named UV plates, shapes), previews their
//! textures and replaces them in the app's own copies (`content\scoreboards\KitCreator_*`). The game's packs are never written.
use crate::game::afp::{Afp, Rgba, FMT_A8, FMT_ARGB};
use crate::game::psd;
use crate::game::sidermaps as sm;
use std::sync::{Arc, Mutex};
use crate::game::ap2::{render_scenes, NamedBox, RenderCfg, Scene, SceneRender, Slot, StateGroup};
use crate::store::{b64, encode_png, Store};
use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const OWN_PREFIX: &str = "KitCreator_";
/// The icons of the pause menu buttons, left to right (the game loads each from `general\matchMenuIcon_tex\matchMenuIcon_<name>.bin`).
/// Instances of the scenes where the game draws the crest of the home / away team.
const HOME_EMBLEMS: &[&str] = &["emblem_home", "emblem_left", "emblem", "teamEmblem", "groupTeamEmblem"];
const AWAY_EMBLEMS: &[&str] = &["emblem_away", "emblem_right"];
/// Instances where the game shows a player's face (a 3D render made in game: no 2D photo exists in the data).
const PHOTO_SLOTS: &[&str] = &["playerImage", "avatar"];
const PAUSE_ICONS: [&str; 8] = ["sideSetting", "operationList", "gamePlan", "replay", "cameraSetting", "generalSetting", "toTeamSelect", "toTopmenu"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbFile { pub rel: String, pub textures: usize, pub size: u64 }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbTex { pub index: usize, pub name: String, pub width: u32, pub height: u32, pub format: String, pub editable: bool }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbUv { pub index: usize, pub tex: u16, pub x1: f32, pub y1: f32, pub x2: f32, pub y2: f32, pub name: Option<String> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbShape { pub index: usize, pub name: String, pub vertices: Vec<(f32, f32)> }
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SbVariant { pub path: String, pub kind: String, pub files: usize }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbTeamColor { pub color: String, pub teams: Vec<u32> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbColor { pub rgb: [u8; 3], pub count: u32 }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbInspect { pub textures: Vec<SbTex>, pub uvs: Vec<SbUv>, pub shapes: Vec<SbShape>, pub scenes: Vec<SbScene> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbScene { pub name: String, pub width: i32, pub height: i32 }
/// An image of a pack: its UV name and the rectangle it takes in a texture of a file (rel to common/menu).
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SbImage { pub name: String, pub rel: String, pub tex: usize, pub x: u32, pub y: u32, pub w: u32, pub h: u32 }
fn file_stem(n: &str) -> String { n.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect() }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SbSceneView { pub fps: f32, pub image: String, pub width: u32, pub height: u32, pub origin_x: f32, pub origin_y: f32, pub scale: f32,
    pub missing: Vec<String>, pub groups: Vec<StateGroup>, pub slots: Vec<Slot>, pub boxes: Vec<NamedBox> }

const PSD_LIST: &str = "psd-manifest.json";

/// The pieces of one app layer (or part of it) for the PSD export, with the screen position of the scene's origin.
#[derive(Deserialize)]
pub struct SbPsdGroup { pub name: String, pub x: f32, pub y: f32, pub pieces: Vec<SbPiece> }

#[derive(Serialize, Deserialize)]
struct SbPsdEntry { layer: String, image: SbImage, /** pixels of the image to screen px */ m: [f32; 6], /** left, top, width, height of the layer */ rect: [i32; 4], hash: u64 }

/// Neither scaled nor turned: the pixels go to the screen and back exactly.
fn straight(m: [f32; 6]) -> bool { (m[0] - 1.0).abs() < 0.001 && (m[3] - 1.0).abs() < 0.001 && m[1].abs() < 0.001 && m[2].abs() < 0.001 }

/// An image where the matrix puts it on the screen: left, top, width, height, pixels.
fn place(px: &[u8], w: u32, h: u32, m: [f32; 6]) -> Option<(i32, i32, u32, u32, Vec<u8>)> {
    if straight(m) { return Some((m[4].round() as i32, m[5].round() as i32, w, h, px.to_vec())); }
    let det = m[0] * m[3] - m[1] * m[2];
    if det.abs() < 1e-6 { return None; }
    let c = [(0.0, 0.0), (w as f32, 0.0), (0.0, h as f32), (w as f32, h as f32)].map(|(u, v)| (m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]));
    let (l, t) = (c.iter().map(|p| p.0).fold(f32::MAX, f32::min).floor(), c.iter().map(|p| p.1).fold(f32::MAX, f32::min).floor());
    let (ow, oh) = ((c.iter().map(|p| p.0).fold(f32::MIN, f32::max).ceil() - l) as u32, (c.iter().map(|p| p.1).fold(f32::MIN, f32::max).ceil() - t) as u32);
    if ow == 0 || oh == 0 || ow > 4096 || oh > 4096 { return None; }
    let mut out = vec![0u8; (ow * oh * 4) as usize];
    for y in 0..oh {
        for x in 0..ow {
            let (sx, sy) = (l + x as f32 + 0.5 - m[4], t + y as f32 + 0.5 - m[5]);
            let (u, v) = ((m[3] * sx - m[2] * sy) / det, (m[0] * sy - m[1] * sx) / det);
            if u < 0.0 || v < 0.0 || u >= w as f32 || v >= h as f32 { continue; }
            out[((y * ow + x) * 4) as usize..][..4].copy_from_slice(&px[((v as u32 * w + u as u32) * 4) as usize..][..4]);
        }
    }
    Some((l as i32, t as i32, ow, oh, out))
}

/// FNV-1a of a layer; what is invisible does not count (Photoshop does not keep its colour).
fn hash(rgba: &[u8]) -> u64 {
    rgba.chunks_exact(4).flat_map(|p| if p[3] == 0 { [0; 4] } else { [p[0], p[1], p[2], p[3]] }).fold(0xcbf29ce484222325, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}

struct PackCtx { menu: PathBuf, afp: Afp, others: Vec<Afp>, /** path of `afp`, then of every one of `others` */ rels: Vec<String> }

/// A piece of a pack image a scene draws, with where it goes: `m` maps pixels of the piece to scene px.
#[derive(Serialize, Deserialize, Clone)]
pub struct SbPiece { #[serde(flatten)] pub image: SbImage, pub m: [f32; 6] }

/// `a\b` or `a/b` under `base`, refusing anything that could leave it.
fn safe_join(base: &Path, rel: &str) -> Result<PathBuf> {
    let mut p = base.to_path_buf();
    for part in rel.split(['/', '\\']).filter(|s| !s.is_empty()) {
        if matches!(Path::new(part).components().next(), Some(Component::ParentDir | Component::Prefix(_) | Component::RootDir)) || part.contains(':') { bail!("caminho inválido"); }
        p.push(part);
    }
    Ok(p)
}

fn walk_bins(dir: &Path, base: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    v.sort();
    for p in v {
        if p.is_dir() { walk_bins(&p, base, out) } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("bin")) { out.push(p) }
    }
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)?.flatten() {
        let (p, q) = (e.path(), to.join(e.file_name()));
        if p.is_dir() { copy_tree(&p, &q)? } else { fs::copy(&p, &q)?; }
    }
    Ok(())
}

/// Per-colour / per-team variants the scoreboard server looks for inside a pack (`modules\common\scoreboards.lua`, `make_key`): the game's file
/// `common\menu\…` is served from `<pack>\<kind>\<a>\<b>\…\common\menu\…` when that mirror exists. (kind, number of folders below it)
const VARIANT_KINDS: [(&str, usize); 6] = [("teams_color", 2), ("lineup_color", 1), ("contrast_color", 3), ("contrast_names", 1), ("contrast_names_teams", 3), ("flag_teams", 2)];

/// A variant path (`teams_color/red/blue`) the app may create: a known kind with the right number of simple folder names.
pub fn variant_ok(v: &str) -> bool {
    let parts: Vec<&str> = v.split('/').collect();
    let Some((_, depth)) = VARIANT_KINDS.iter().find(|(k, _)| *k == parts[0]) else { return false };
    parts.len() == depth + 1 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

/// The variants that exist in a pack folder, with the number of AFP files each one has.
pub fn scan_variants(pack: &Path) -> Vec<SbVariant> {
    fn dig(dir: &Path, rel: &str, left: usize, kind: &str, out: &mut Vec<SbVariant>) {
        if left == 0 {
            let menu = dir.join("common").join("menu");
            let mut f = vec![];
            walk_bins(&menu, &menu, &mut f);
            if !f.is_empty() { out.push(SbVariant { path: rel.to_string(), kind: kind.to_string(), files: f.len() }); }
            return;
        }
        let Ok(rd) = fs::read_dir(dir) else { return };
        let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        v.sort();
        for p in v {
            let n = p.file_name().unwrap_or_default().to_string_lossy().to_string();
            if matches!(n.as_str(), "common" | "tvbroadcast" | "movie") { continue; }
            dig(&p, &format!("{rel}/{n}"), left - 1, kind, out);
        }
    }
    let mut out = vec![];
    for (k, depth) in VARIANT_KINDS { dig(&pack.join(k), k, depth, k, &mut out); }
    out
}

/// `team_colors.ini`: `<team id>=<colour name>` per line, `--` starts a comment. Colours with their team ids.
pub fn parse_team_colors(text: &str) -> Vec<SbTeamColor> {
    let mut m: std::collections::BTreeMap<String, Vec<u32>> = Default::default();
    for l in text.lines() {
        let l = l.split("--").next().unwrap_or("").trim();
        let Some((id, c)) = l.split_once('=') else { continue };
        if let Ok(id) = id.trim().parse::<u32>() { let c = c.trim(); if !c.is_empty() { m.entry(c.to_string()).or_default().push(id); } }
    }
    m.into_iter().map(|(color, teams)| SbTeamColor { color, teams }).collect()
}

fn safe_name(s: &str) -> String {
    s.trim().chars().map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_') { c } else { '_' }).collect::<String>().trim().to_string()
}

/// The folder of a pack inside `dir` (itself or up to three levels down): the one with `common\menu\general\game2d.bin`.
pub fn find_pack_root(dir: &Path, depth: u8) -> Option<PathBuf> {
    if dir.join("common").join("menu").join("general").join("game2d.bin").is_file() { return Some(dir.to_path_buf()); }
    if depth == 0 { return None; }
    let mut subs: Vec<PathBuf> = fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    subs.sort();
    subs.into_iter().find_map(|p| find_pack_root(&p, depth - 1))
}

/// Unpacks a zip into `to` (an empty folder), refusing paths that leave it and archives over 1.5 GB.
pub fn extract_zip(zip_file: &Path, to: &Path) -> Result<()> {
    let mut z = zip::ZipArchive::new(fs::File::open(zip_file)?).map_err(|_| anyhow!("não é um ficheiro .zip válido"))?;
    let mut total = 0u64;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        let Some(rel) = f.enclosed_name() else { bail!("o zip tem um caminho inválido") };
        let out = to.join(rel);
        if f.is_dir() { fs::create_dir_all(&out)?; continue; }
        total += f.size();
        if total > 1_500_000_000 { bail!("o zip é demasiado grande"); }
        if let Some(p) = out.parent() { fs::create_dir_all(p)?; }
        std::io::copy(&mut f, &mut fs::File::create(&out)?)?;
    }
    Ok(())
}

/// What an import changed, and the id under which the files as they were before it are kept.
#[derive(Serialize)]
pub struct SbImported { pub changed: usize, pub backup: Option<String> }

fn replace_file(f: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = f.with_extension("bin.tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, f)?;
    Ok(())
}

impl Store {
    fn sb_pack_dir(&self, folder: &str) -> Result<PathBuf> {
        let d = safe_join(&self.content_dir()?.join("scoreboards"), folder)?;
        if folder.trim().is_empty() || !d.is_dir() { bail!("pack não encontrado"); }
        Ok(d)
    }
    fn sb_afp(&self, folder: &str, rel: &str) -> Result<(PathBuf, Afp)> {
        let f = safe_join(&self.sb_pack_dir(folder)?.join("common").join("menu"), rel)?;
        if !f.extension().is_some_and(|x| x.eq_ignore_ascii_case("bin")) { bail!("ficheiro inválido"); }
        let a = Afp::parse(&fs::read(&f).map_err(|e| anyhow!("{}: {e}", f.display()))?)?;
        Ok((f, a))
    }

    pub fn sb_files(&self, folder: &str) -> Result<Vec<SbFile>> {
        let menu = self.sb_pack_dir(folder)?.join("common").join("menu");
        let mut files = vec![];
        walk_bins(&menu, &menu, &mut files);
        Ok(files.into_iter().map(|p| {
            let rel = p.strip_prefix(&menu).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            let textures = fs::read(&p).ok().and_then(|b| Afp::parse(&b).ok()).map(|a| a.texture_count()).unwrap_or(0);
            SbFile { rel, textures, size }
        }).collect())
    }

    pub fn sb_inspect(&self, folder: &str, rel: &str) -> Result<SbInspect> {
        let (_, a) = self.sb_afp(folder, rel)?;
        Ok(SbInspect {
            textures: a.textures()?.into_iter().map(|t| SbTex {
                editable: t.editable(), format: match t.format { FMT_ARGB => "ARGB".into(), FMT_A8 => "A8".into(), f => format!("{f:#x}") },
                index: t.index, name: t.name, width: t.width, height: t.height,
            }).collect(),
            uvs: a.uvs()?.into_iter().map(|u| SbUv { index: u.index, tex: u.tex, x1: u.x1, y1: u.y1, x2: u.x2, y2: u.y2, name: u.name }).collect(),
            shapes: a.shapes()?.into_iter().map(|s| SbShape { index: s.index, name: s.name, vertices: s.vertices }).collect(),
            scenes: a.scenes().unwrap_or_default().into_iter().map(|s| SbScene { width: s.bounds[2] - s.bounds[0], height: s.bounds[3] - s.bounds[1], name: s.name }).collect(),
        })
    }

    /// PNG data URL of a texture, at most `max` px wide (the UV rectangles are drawn over it in percent, so the scale doesn't matter).
    pub fn sb_texture(&self, folder: &str, rel: &str, index: usize, max: u32) -> Result<String> {
        let (_, a) = self.sb_afp(folder, rel)?;
        let t = a.decode_texture(index)?;
        let img = image::RgbaImage::from_raw(t.width, t.height, t.data).ok_or_else(|| anyhow!("imagem inválida"))?;
        let img = if t.width > max { image::imageops::resize(&img, max, (t.height * max / t.width).max(1), image::imageops::FilterType::Triangle) } else { img };
        Ok(format!("data:image/png;base64,{}", b64(&encode_png(img.as_raw(), img.width(), img.height())?)))
    }

    /// A scene (one screen element) drawn from the pack, in the given states (instance name -> frame label), without the `hidden` parts.
    pub fn sb_scene(&self, folder: &str, rel: &str, scene: &str, states: HashMap<String, String>, emblems: Option<(u32, u32)>, icons: Option<Vec<String>>, no_guides: Option<bool>, hidden: Option<Vec<String>>) -> Result<SbSceneView> {
        self.sb_render(&*self.sb_ctx(folder, rel)?, scene, states, emblems, &icons, no_guides, &hidden)
    }

    /// The parsed file and the other files of its pack, kept while none of them changes on disk (the last few files asked for).
    fn sb_ctx(&self, folder: &str, rel: &str) -> Result<Arc<PackCtx>> {
        static CACHE: Mutex<Vec<(String, Arc<PackCtx>)>> = Mutex::new(Vec::new());
        let menu = self.sb_pack_dir(folder)?.join("common").join("menu");
        let path = safe_join(&menu, rel)?;
        // the other files of the pack share their images (logos, pieces named cmn*, hudTexPes_*...)
        let mut files = vec![];
        walk_bins(&menu, &menu, &mut files);
        // a variant holds only the files that differ: the rest of the pack (the base folder) supplies the other images
        if let Some((base, _)) = folder.split_once('/') {
            if let Ok(bm) = self.sb_pack_dir(base).map(|d| d.join("common").join("menu")) {
                let mut bf = vec![];
                walk_bins(&bm, &bm, &mut bf);
                files.extend(bf.into_iter().filter(|p| !menu.join(p.strip_prefix(&bm).unwrap_or(p)).exists()));
            }
        }
        let mut key = path.display().to_string();
        for f in &files { if let Ok(m) = fs::metadata(f) { key.push_str(&format!("|{}:{}:{:?}", f.display(), m.len(), m.modified().ok())); } }
        // the lock is held while reading: the layers of a screen ask for the same file at once
        let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, c)) = cache.iter().find(|(k, _)| *k == key) { return Ok(c.clone()); }
        let (path, afp) = self.sb_afp(folder, rel)?;
        let (names, others): (Vec<PathBuf>, Vec<Afp>) = files.iter().filter(|p| **p != path).filter_map(|p| fs::read(p).ok().and_then(|b| Afp::parse(&b).ok()).filter(|a| a.texture_count() > 0).map(|a| (p.clone(), a))).unzip();
        let rels = std::iter::once(&path).chain(names.iter()).map(|p| { let tail: Vec<String> = p.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect(); let at = tail.iter().rposition(|c| c.eq_ignore_ascii_case("menu")).map_or(0, |i| i + 1); tail[at..].join("/") }).collect();
        let c = Arc::new(PackCtx { menu, afp, others, rels });
        if cache.len() >= 4 { cache.remove(0); }
        cache.push((key, c.clone()));
        Ok(c)
    }

    /// What a scene draws of the pack's images, each piece once per place it is drawn in.
    pub fn sb_pieces(&self, folder: &str, rel: &str, scene: &str, states: HashMap<String, String>, hidden: Option<Vec<String>>) -> Result<Vec<SbPiece>> {
        let ctx = self.sb_ctx(folder, rel)?;
        let r = self.sb_draw(&ctx, scene, states, None, &None, Some(true), &hidden)?;
        let mut count: HashMap<String, usize> = HashMap::new();
        let mut seen: HashMap<(usize, usize, [u32; 4]), String> = HashMap::new();
        Ok(r.used.iter().map(|u| {
            // two halves of one image share its name: the second gets a number
            let name = seen.entry((u.file, u.tex, u.rect)).or_insert_with(|| { let n = count.entry(u.name.clone()).or_default(); *n += 1; if *n == 1 { u.name.clone() } else { format!("{}_{n}", u.name) } }).clone();
            SbPiece { image: SbImage { name, rel: ctx.rels[u.file].clone(), tex: u.tex, x: u.rect[0], y: u.rect[1], w: u.rect[2], h: u.rect[3] }, m: u.m }
        }).collect())
    }

    fn sb_render(&self, ctx: &PackCtx, scene: &str, states: HashMap<String, String>, emblems: Option<(u32, u32)>, icons: &Option<Vec<String>>, no_guides: Option<bool>, hidden: &Option<Vec<String>>) -> Result<SbSceneView> {
        let r = self.sb_draw(ctx, scene, states, emblems, icons, no_guides, hidden)?;
        let png = encode_png(&r.image.data, r.image.width, r.image.height)?;
        Ok(SbSceneView { fps: r.fps, image: format!("data:image/png;base64,{}", b64(&png)), width: r.image.width, height: r.image.height, origin_x: r.origin.0, origin_y: r.origin.1, scale: r.scale,
                         missing: r.missing, groups: r.groups, slots: r.slots, boxes: r.boxes })
    }

    fn sb_draw(&self, ctx: &PackCtx, scene: &str, states: HashMap<String, String>, emblems: Option<(u32, u32)>, icons: &Option<Vec<String>>, no_guides: Option<bool>, hidden: &Option<Vec<String>>) -> Result<SceneRender> {
        let refs: Vec<&Afp> = ctx.others.iter().collect();
        // `a+b+c`: several scenes of the file stacked (the game composes some screens that way)
        let all = ctx.afp.scenes()?;
        let mut sel: Vec<&Scene> = vec![];
        for n in scene.split('+') { sel.push(all.iter().find(|s| s.name == n).ok_or_else(|| anyhow!("cena {n} não existe"))?); }
        let w = (sel[0].bounds[2] - sel[0].bounds[0]).max(1) as f32;
        let mut cfg = RenderCfg { states, scale: (1400.0 / w).clamp(1.0, 3.0), no_guides: no_guides.unwrap_or(false), hidden: hidden.iter().flatten().cloned().collect(), ..Default::default() };
        if sel.iter().any(|s| s.name.starts_with("pauseMenuSelect")) {
            cfg.margin = Some(1000.0); // the row of buttons runs far past the screen edges
            let names: Vec<String> = icons.clone().unwrap_or_else(|| PAUSE_ICONS.iter().map(|s| s.to_string()).collect());
            let imgs: Vec<Arc<Rgba>> = names.iter().filter_map(|n| self.menu_icon(&ctx.menu, n)).collect();
            cfg.fills.insert("loaderTex".into(), imgs);
        }
        // the TV logo of the live scoreboard hangs far to the right of the clock
        if sel.iter().any(|s| s.name == "game2d_score") {
            cfg.margin = Some(1750.0);
            cfg.scale = 1.0;
            // the game writes the clock itself (its digit mask does not decode cleanly): the slots only mark where, for the sample text
            for n in ["numbers", "losstime_min", "losstime_sec", "aggregate_numbers_home", "aggregate_numbers_away"] { cfg.marks.insert(n.into(), (25.0, 35.0)); }
            cfg.hidden.extend(["MatchPlate_texFont_colon", "MatchPlate_texFont_digit8"].map(String::from));
        }
        // the notices of the live scoreboard are drawn around, and often far from, their stage
        if sel.iter().any(|s| ["game2d_card", "game2d_goal", "game2d_memberChange", "game2d_stats"].contains(&s.name.as_str())) {
            // every pack puts them somewhere else (under the scoreboard, at the bottom of the screen...): a canvas that covers it all
            cfg.area = Some([-100.0, -140.0, 960.0, 960.0]);
            cfg.scale = 1.0;
        }
        // the referee card is placed from far outside its stage: the canvas is the whole screen, whose top left corner is at (-1165, -765)
        if sel.iter().any(|s| s.name == "game2d_commentary") {
            cfg.area = Some([-1165.0, -765.0, 755.0, 315.0]);
            cfg.scale = 1.0;
        }
        // sample crests of two teams of the game in the boxes where the game puts the teams' crests
        if emblems.is_some() {
            let sil = Self::silhouette();
            for n in PHOTO_SLOTS { cfg.fills.insert((*n).to_string(), vec![sil.clone(); 24]); }
        }
        if let Some((home, away)) = emblems {
            for (names, id) in [(HOME_EMBLEMS, home), (AWAY_EMBLEMS, away)] {
                if let Some(c) = self.crest(id) { for n in names { cfg.fills.insert((*n).to_string(), vec![c.clone(); 24]); } }
            }
        }
        render_scenes(&ctx.afp, &sel, &cfg, &refs)
    }

    /// The frames of an animation of one state group (`target`) of a scene, from the first frame of label `from` to the frame before
    /// the next label (or the end), at most `max` of them evenly spread; positions and size are the same in every frame.
    pub fn sb_anim(&self, folder: &str, rel: &str, scene: &str, states: HashMap<String, String>, emblems: Option<(u32, u32)>, icons: Option<Vec<String>>, target: &str, from: &str, max: usize, hidden: Option<Vec<String>>) -> Result<Vec<SbSceneView>> {
        let ctx = self.sb_ctx(folder, rel)?;
        let first = self.sb_render(&ctx, scene, states.clone(), emblems, &icons, Some(true), &hidden)?;
        let g = first.groups.iter().find(|g| g.target == target).ok_or_else(|| anyhow!("grupo {target} não existe"))?;
        let k = g.labels.iter().position(|l| l == from).ok_or_else(|| anyhow!("estado {from} não existe"))?;
        let (a, b) = (g.frames[k], g.frames.iter().copied().filter(|f| *f > g.frames[k]).min().map_or(g.count, |f| f).saturating_sub(1).max(g.frames[k]));
        let n = (b - a + 1).min(max.max(1));
        // the frames are independent of each other: drawn at the same time
        std::thread::scope(|s| {
            let threads: Vec<_> = (0..n).map(|i| {
                let f = if n == 1 { a } else { a + (b - a) * i / (n - 1) };
                let mut st = states.clone();
                st.insert(target.to_string(), format!("#{f}"));
                let (ctx, icons, hidden) = (&ctx, &icons, &hidden);
                s.spawn(move || self.sb_render(ctx, scene, st, emblems, icons, Some(true), hidden))
            }).collect();
            threads.into_iter().map(|t| t.join().map_err(|_| anyhow!("animação interrompida"))?).collect()
        })
    }

    /// Writes every image of the scenes as a loose PNG (the exact crop of its texture) plus `manifest.json`, to edit them elsewhere.
    pub fn sb_export_images(&self, folder: &str, images: &[SbImage], dir: &Path) -> Result<usize> {
        fs::create_dir_all(dir)?;
        let mut done: Vec<SbImage> = vec![];
        for (mut im, px) in self.sb_crops(folder, images)? {
            let base = im.name.clone();
            let mut n = 1;
            while done.iter().any(|d| file_stem(&d.name) == file_stem(&im.name)) { n += 1; im.name = format!("{base}_{n}"); }
            fs::write(dir.join(format!("{}.png", file_stem(&im.name))), encode_png(&px, im.w, im.h)?)?;
            done.push(im);
        }
        fs::write(dir.join("manifest.json"), serde_json::to_vec_pretty(&done)?)?;
        let _ = fs::remove_file(dir.join(PSD_LIST));
        Ok(done.len())
    }

    /// The pixels of each image (once), from the pack or, for a variant, from its base pack.
    fn sb_crops(&self, folder: &str, images: &[SbImage]) -> Result<Vec<(SbImage, Vec<u8>)>> {
        let menu = self.sb_pack_dir(folder)?.join("common").join("menu");
        let base_menu = self.sb_pack_dir(folder.split('/').next().unwrap_or(folder)).map(|d| d.join("common").join("menu")).unwrap_or_else(|_| menu.clone());
        let mut cache: HashMap<(String, usize), Rgba> = HashMap::new();
        let mut seen = std::collections::HashSet::new();
        let mut out = vec![];
        for im in images {
            if !seen.insert((im.rel.clone(), im.tex, im.x, im.y, im.w, im.h)) { continue; }
            if !cache.contains_key(&(im.rel.clone(), im.tex)) {
                let (own, from_base) = (safe_join(&menu, &im.rel)?, safe_join(&base_menu, &im.rel)?);
                let Ok(bytes) = fs::read(own).or_else(|_| fs::read(from_base)) else { continue };
                let Ok(a) = Afp::parse(&bytes) else { continue };
                let Ok(t) = a.decode_texture(im.tex) else { continue };
                cache.insert((im.rel.clone(), im.tex), t);
            }
            let t = &cache[&(im.rel.clone(), im.tex)];
            if im.x + im.w > t.width || im.y + im.h > t.height { continue; }
            let mut buf = Vec::with_capacity((im.w * im.h * 4) as usize);
            for y in im.y..im.y + im.h { let o = ((y * t.width + im.x) * 4) as usize; buf.extend_from_slice(&t.data[o..o + (im.w * 4) as usize]); }
            out.push((im.clone(), buf));
        }
        Ok(out)
    }

    /// The screen as a PSD: one layer per piece of image, where the screen shows it, in one folder per app layer. The pixels are the
    /// texture's own (without the tint the scene gives them), so that they can go back.
    pub fn sb_export_psd(&self, folder: &str, groups: &[SbPsdGroup], background: Option<&[u8]>, dir: &Path) -> Result<usize> {
        fs::create_dir_all(dir)?;
        let mut layers = vec![];
        if let Some(png) = background {
            let b = image::load_from_memory(png)?.to_rgba8();
            layers.push(psd::Layer { name: "Fundo".into(), group: String::new(), left: 0, top: 0, width: b.width(), height: b.height(), rgba: b.into_raw() });
        }
        let mut list: Vec<SbPsdEntry> = vec![];
        for g in groups {
            let images: Vec<SbImage> = g.pieces.iter().map(|p| p.image.clone()).collect();
            let crops = self.sb_crops(folder, &images)?;
            for p in &g.pieces {
                let im = &p.image;
                let Some((_, px)) = crops.iter().find(|(c, _)| (c.rel.as_str(), c.tex, c.x, c.y, c.w, c.h) == (im.rel.as_str(), im.tex, im.x, im.y, im.w, im.h)) else { continue };
                let m = [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4] + g.x, p.m[5] + g.y];
                let Some((left, top, w, h, rgba)) = place(px, im.w, im.h, m) else { continue };
                let name = format!("{} - {}", list.len() + 1, im.name);
                list.push(SbPsdEntry { layer: name.clone(), image: im.clone(), m, rect: [left, top, w as i32, h as i32], hash: hash(&rgba) });
                layers.push(psd::Layer { name, group: g.name.clone(), left, top, width: w, height: h, rgba });
            }
        }
        if list.is_empty() { bail!("não há nada para exportar"); }
        fs::write(dir.join("screen.psd"), psd::write(1920, 1080, &layers))?;
        fs::write(dir.join(PSD_LIST), serde_json::to_vec_pretty(&list)?)?;
        Ok(list.len())
    }

    /// Puts the layers of `screen.psd` that were changed back into the textures.
    fn sb_import_psd(&self, folder: &str, dir: &Path) -> Result<SbImported> {
        let list: Vec<SbPsdEntry> = serde_json::from_slice(&fs::read(dir.join(PSD_LIST))?)?;
        let layers = psd::read(&fs::read(dir.join("screen.psd")).or_else(|_| fs::read(dir.join("ecra.psd"))).map_err(|_| anyhow!("a pasta não tem screen.psd"))?)?;
        let mut changed = vec![];
        for e in &list {
            let Some(l) = layers.iter().find(|l| l.name == e.layer) else { continue };
            // Photoshop trims empty borders: back onto the rectangle that was written
            let [left, top, w, h] = e.rect;
            if w <= 0 || h <= 0 || w as i64 * h as i64 > 64_000_000 { continue; }
            let mut buf = vec![0u8; (w * h * 4) as usize];
            for y in 0..h {
                for x in 0..w {
                    let (lx, ly) = (left + x - l.left, top + y - l.top);
                    if lx < 0 || ly < 0 || lx >= l.width as i32 || ly >= l.height as i32 { continue; }
                    let o = ((ly * l.width as i32 + lx) * 4) as usize;
                    buf[((y * w + x) * 4) as usize..][..4].copy_from_slice(&l.rgba[o..o + 4]);
                }
            }
            if hash(&buf) == e.hash { continue; }
            let im = &e.image;
            let m = e.m;
            let mut px = vec![0u8; (im.w * im.h * 4) as usize];
            for v in 0..im.h {
                for u in 0..im.w {
                    let (cu, cv) = (u as f32 + 0.5, v as f32 + 0.5);
                    let (x, y) = if straight(m) { (u as i32, v as i32) } else { ((m[0] * cu + m[2] * cv + m[4]).floor() as i32 - left, (m[1] * cu + m[3] * cv + m[5]).floor() as i32 - top) };
                    if x < 0 || y < 0 || x >= w || y >= h { continue; }
                    px[((v * im.w + u) * 4) as usize..][..4].copy_from_slice(&buf[((y * w + x) * 4) as usize..][..4]);
                }
            }
            changed.push((im.clone(), px));
        }
        self.sb_paste(folder, &changed)
    }

    /// Pastes back into the textures of an own pack the PNGs of a folder written by `sb_export_images`, or the layers of the PSD of
    /// one written by `sb_export_psd`; unchanged images are skipped.
    pub fn sb_import_images(&self, folder: &str, dir: &Path) -> Result<SbImported> {
        if !folder.starts_with(OWN_PREFIX) { bail!("só os packs criados pela app (KitCreator_…) se podem alterar; cria uma cópia primeiro"); }
        if dir.join(PSD_LIST).exists() { return self.sb_import_psd(folder, dir); }
        let list: Vec<SbImage> = serde_json::from_slice(&fs::read(dir.join("manifest.json")).map_err(|_| anyhow!("a pasta não tem manifest.json (exporta primeiro as imagens da camada)"))?)?;
        let mut images = vec![];
        for im in list {
            let png = dir.join(format!("{}.png", file_stem(&im.name)));
            if !png.exists() { continue; }
            let new = image::open(&png)?.to_rgba8();
            if (new.width(), new.height()) != (im.w, im.h) { bail!("{}: a imagem tem de ter {}×{} px (tem {}×{})", im.name, im.w, im.h, new.width(), new.height()); }
            images.push((im, new.into_raw()));
        }
        self.sb_paste(folder, &images)
    }

    fn sb_paste(&self, folder: &str, images: &[(SbImage, Vec<u8>)]) -> Result<SbImported> {
        if !folder.starts_with(OWN_PREFIX) { bail!("só os packs criados pela app (KitCreator_…) se podem alterar; cria uma cópia primeiro"); }
        let menu = self.sb_pack_dir(folder)?.join("common").join("menu");
        let mut files: HashMap<String, Afp> = HashMap::new();
        let mut changed = 0;
        for (im, new) in images {
            if !files.contains_key(&im.rel) { files.insert(im.rel.clone(), Afp::parse(&fs::read(safe_join(&menu, &im.rel)?).map_err(|_| anyhow!("{} não existe no pack (a imagem vem do pack base?)", im.rel))?)?); }
            let a = files.get_mut(&im.rel).unwrap();
            let mut t = a.decode_texture(im.tex)?;
            if im.x + im.w > t.width || im.y + im.h > t.height { continue; }
            let mut same = true;
            for (row, src) in new.chunks_exact((im.w * 4) as usize).enumerate() {
                let o = (((im.y + row as u32) * t.width + im.x) * 4) as usize;
                if t.data[o..o + src.len()] != *src { same = false; t.data[o..o + src.len()].copy_from_slice(src); }
            }
            if same { continue; }
            a.replace_texture(im.tex, &t.data)?;
            changed += 1;
        }
        if changed == 0 { return Ok(SbImported { changed, backup: None }); }
        // the files as they were, so that the editor can undo the import
        let history = self.data_dir.join("sb-history");
        let id = chrono::Utc::now().timestamp_millis().to_string();
        for rel in files.keys() {
            let keep = safe_join(&history.join(&id), rel)?;
            fs::create_dir_all(keep.parent().unwrap_or(&history))?;
            fs::copy(safe_join(&menu, rel)?, keep)?;
        }
        let mut old: Vec<PathBuf> = fs::read_dir(&history)?.flatten().map(|e| e.path()).collect();
        old.sort();
        // shortcut: only the last 20 imports can be undone (each keeps whole pack files); raise it if anyone misses an older one
        for d in old.iter().rev().skip(20) { let _ = fs::remove_dir_all(d); }
        for (rel, a) in &files { replace_file(&safe_join(&menu, rel)?, &a.to_file()?)?; }
        Ok(SbImported { changed, backup: Some(id) })
    }

    /// Swaps the files an import changed with the copies kept from before it: once undoes it, again redoes it.
    pub fn sb_swap_images(&self, folder: &str, id: &str) -> Result<()> {
        if !folder.starts_with(OWN_PREFIX) { bail!("só os packs criados pela app (KitCreator_…) se podem alterar; cria uma cópia primeiro"); }
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) { bail!("passo inválido"); }
        let menu = self.sb_pack_dir(folder)?.join("common").join("menu");
        let keep = self.data_dir.join("sb-history").join(id);
        let mut kept = vec![];
        walk_bins(&keep, &keep, &mut kept);
        if kept.is_empty() { bail!("já não há cópia deste passo para voltar atrás"); }
        for k in kept {
            let target = menu.join(k.strip_prefix(&keep)?);
            let (now, before) = (fs::read(&target)?, fs::read(&k)?);
            replace_file(&target, &before)?;
            fs::write(&k, now)?;
        }
        Ok(())
    }

    /// Images of the pack (every named UV of every file) that none of the given scenes can draw.
    pub fn sb_image_usage(&self, folder: &str, scenes: &[(String, String)]) -> Result<Vec<SbImage>> {
        let menu = self.sb_pack_dir(folder)?.join("common").join("menu");
        let mut files = vec![];
        walk_bins(&menu, &menu, &mut files);
        let mut used: std::collections::HashSet<String> = Default::default();
        let mut by_file: HashMap<String, Vec<String>> = HashMap::new();
        for (rel, sc) in scenes { by_file.entry(rel.clone()).or_default().push(sc.clone()); }
        for (rel, list) in &by_file {
            let Ok((_, a)) = self.sb_afp(folder, rel) else { continue };
            let all = a.scenes()?;
            for n in list.iter().flat_map(|s| s.split('+')) { if let Some(sc) = all.iter().find(|x| x.name == n) { used.extend(sc.image_names().into_iter().map(|n| n.replace('-', "_"))); } }
        }
        let mut out = vec![];
        for p in files {
            let Ok(a) = fs::read(&p).map_err(anyhow::Error::from).and_then(|b| Afp::parse(&b)) else { continue };
            let rel = p.strip_prefix(&menu).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
            for u in a.uvs().unwrap_or_default() {
                if let Some(n) = u.name { if !used.contains(&n.replace('-', "_")) { out.push(SbImage { name: n, rel: rel.clone(), tex: u.tex as usize, x: u.x1.round() as u32, y: u.y1.round() as u32, w: (u.x2 - u.x1).round().max(0.0) as u32, h: (u.y2 - u.y1).round().max(0.0) as u32 }); } }
            }
        }
        Ok(out)
    }

    /// A neutral head-and-shoulders silhouette on a rounded square, for the slots of player photos.
    pub fn silhouette() -> Arc<Rgba> {
        let n = 96usize;
        let mut data = vec![0u8; n * n * 4];
        let cover = |d: f32| (0.5 - d).clamp(0.0, 1.0); // 1 px anti-aliasing from a signed distance
        for y in 0..n {
            for x in 0..n {
                let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
                // rounded square (radius 14)
                let (dx, dy) = ((px - 48.0).abs() - (48.0 - 14.0), (py - 48.0).abs() - (48.0 - 14.0));
                let sq = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt() + dx.max(dy).min(0.0) - 14.0;
                let head = ((px - 48.0).powi(2) + (py - 38.0).powi(2)).sqrt() - 17.0;
                let body = (((px - 48.0) / 34.0).powi(2) + ((py - 98.0) / 32.0).powi(2)).sqrt() * 32.0 - 32.0;
                let (a_sq, a_fig) = (cover(sq), cover(head).max(cover(body)) * cover(sq));
                let (bg, fg) = ([52.0, 64.0, 78.0], [150.0, 164.0, 178.0]);
                let al = a_sq * 0.92;
                let o = (y * n + x) * 4;
                for k in 0..3 { data[o + k] = (bg[k] * (1.0 - a_fig) + fg[k] * a_fig) as u8; }
                data[o + 3] = (255.0 * al.max(a_fig)) as u8;
            }
        }
        Arc::new(Rgba { width: n as u32, height: n as u32, data })
    }

    /// The crest of a team of the game (its biggest emblem file), decoded.
    fn crest(&self, id: u32) -> Option<Arc<Rgba>> {
        let g = self.gi.read().ok()?;
        let b = crate::game::teams::EMBLEM_SUFFIXES.iter().find_map(|s| g.read(&crate::game::teams::emblem_path(id, s)))?;
        let img = image::load_from_memory(&b).ok()?.to_rgba8();
        Some(Arc::new(Rgba { width: img.width(), height: img.height(), data: img.into_raw() }))
    }

    /// A menu icon: the pack's own file, else the same icon of another pack (a pack without it makes the game use its default one).
    fn menu_icon(&self, menu: &Path, name: &str) -> Option<Arc<Rgba>> {
        let rel = format!("general/matchMenuIcon_tex/matchMenuIcon_{name}.bin");
        let own = menu.join(&rel);
        let mut cands = vec![own];
        if let Ok(content) = self.content_dir() {
            for sb in sm::list_scoreboards(&content) { cands.push(content.join("scoreboards").join(&sb.folder).join("common").join("menu").join(&rel)); }
        }
        let path = cands.into_iter().find(|p| p.is_file())?;
        let a = Afp::parse(&fs::read(path).ok()?).ok()?;
        a.decode_texture(0).ok().map(Arc::new)
    }

    /// Copies a pack to `KitCreator_<name>` (all its files) so it can be edited; returns the new folder.
    pub fn sb_make_copy(&self, src: &str, name: &str) -> Result<String> {
        let from = self.sb_pack_dir(src)?;
        let n = safe_name(name);
        if n.is_empty() { bail!("dá um nome ao pack"); }
        let folder = format!("{OWN_PREFIX}{n}");
        let to = self.content_dir()?.join("scoreboards").join(&folder);
        if to.exists() { bail!("já existe um pack com esse nome"); }
        copy_tree(&from, &to)?;
        Ok(folder)
    }

    /// Imports a scoreboard pack (a folder or a .zip with `common\menu\general\game2d.bin` inside) as `KitCreator_<name>`; returns the new folder.
    pub fn sb_import(&self, path: &str, name: &str) -> Result<String> {
        let n = safe_name(name);
        if n.is_empty() { bail!("dá um nome ao pack"); }
        let folder = format!("{OWN_PREFIX}{n}");
        let to = self.content_dir()?.join("scoreboards").join(&folder);
        if to.exists() { bail!("já existe um pack com esse nome"); }
        let src = PathBuf::from(path);
        let tmp = std::env::temp_dir().join(format!("kc_sb_import_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let r = (|| -> Result<()> {
            let root = if src.is_dir() { find_pack_root(&src, 3) } else { fs::create_dir_all(&tmp)?; extract_zip(&src, &tmp)?; find_pack_root(&tmp, 3) };
            let root = root.ok_or_else(|| anyhow!("isto não é um scoreboard: falta common/menu/general/game2d.bin"))?;
            copy_tree(&root, &to)
        })();
        let _ = fs::remove_dir_all(&tmp);
        if r.is_err() { let _ = fs::remove_dir_all(&to); }
        r?;
        Ok(folder)
    }

    /// The variants inside a pack (a variant folder given instead of the pack is read as its pack).
    pub fn sb_variants(&self, folder: &str) -> Result<Vec<SbVariant>> {
        Ok(scan_variants(&self.sb_pack_dir(folder.split('/').next().unwrap_or(folder))?))
    }

    /// Colours of `team_colors.ini` (what the server calls each team's colour) with their team ids.
    pub fn sb_team_colors(&self) -> Result<Vec<SbTeamColor>> {
        let f = self.content_dir()?.join("scoreboards").join("team_colors.ini");
        Ok(parse_team_colors(&fs::read_to_string(f).unwrap_or_default()))
    }

    /// Makes the variant `variant` of an own pack hold a copy of the pack's file `rel` (the server then plays that copy for the matching teams).
    pub fn sb_add_variant_file(&self, folder: &str, variant: &str, rel: &str) -> Result<()> {
        let pack = folder.split('/').next().unwrap_or(folder);
        if !pack.starts_with(OWN_PREFIX) { bail!("só os packs criados pela app (KitCreator_…) se podem alterar; cria uma cópia primeiro"); }
        if !variant_ok(variant) { bail!("variante inválida"); }
        let base = self.sb_pack_dir(pack)?;
        let from = safe_join(&base.join("common").join("menu"), rel)?;
        if !from.is_file() { bail!("o ficheiro não existe no pack"); }
        let to = safe_join(&safe_join(&base, variant)?.join("common").join("menu"), rel)?;
        if to.exists() { return Ok(()); }
        if let Some(p) = to.parent() { fs::create_dir_all(p)?; }
        fs::copy(&from, &to)?;
        Ok(())
    }

    /// Loads a file of one of the app's own packs, lets `f` change it and writes it back (atomically). The game's packs are refused.
    fn sb_edit<T>(&self, folder: &str, rel: &str, f: impl FnOnce(&mut Afp) -> Result<T>) -> Result<T> {
        if !folder.starts_with(OWN_PREFIX) { bail!("só os packs criados pela app (KitCreator_…) se podem alterar; cria uma cópia primeiro"); }
        let (path, mut a) = self.sb_afp(folder, rel)?;
        let r = f(&mut a)?;
        let tmp = path.with_extension("bin.tmp");
        fs::write(&tmp, a.to_file()?)?;
        fs::rename(&tmp, &path)?;
        Ok(r)
    }

    /// The main colours of a plate (a UV rectangle of its texture), most frequent first.
    pub fn sb_plate_colors(&self, folder: &str, rel: &str, uv: usize) -> Result<Vec<SbColor>> {
        let (_, a) = self.sb_afp(folder, rel)?;
        let u = a.uvs()?.into_iter().find(|u| u.index == uv).ok_or_else(|| anyhow!("placa {uv} não existe"))?;
        let t = a.decode_texture(u.tex as usize)?;
        Ok(t.colors_in((u.x1, u.y1, u.x2, u.y2), 8).into_iter().map(|(rgb, count)| SbColor { rgb, count }).collect())
    }

    /// Paints one colour of a plate with another (alpha kept). Returns the number of pixels changed.
    pub fn sb_recolor(&self, folder: &str, rel: &str, uv: usize, from: [u8; 3], to: [u8; 3], tol: u8) -> Result<u32> {
        self.sb_edit(folder, rel, |a| {
            let u = a.uvs()?.into_iter().find(|u| u.index == uv).ok_or_else(|| anyhow!("placa {uv} não existe"))?;
            let i = u.tex as usize;
            if !a.textures()?.get(i).is_some_and(|t| t.format == FMT_ARGB) { bail!("as cores só se alteram em texturas de 32 bits (esta é uma máscara de 8 bits)"); }
            let mut t = a.decode_texture(i)?;
            let n = t.recolor((u.x1, u.y1, u.x2, u.y2), from, to, tol);
            if n > 0 { a.replace_texture(i, &t.data)?; }
            Ok(n)
        })
    }

    /// Moves / resizes a plate: its rectangle in texture pixels.
    pub fn sb_set_uv(&self, folder: &str, rel: &str, uv: usize, r: [f32; 4]) -> Result<()> {
        self.sb_edit(folder, rel, |a| a.set_uv(uv, r[0], r[1], r[2], r[3]))
    }

    /// New vertices for a shape (same number as it has).
    pub fn sb_set_shape(&self, folder: &str, rel: &str, index: usize, v: Vec<(f32, f32)>) -> Result<()> {
        self.sb_edit(folder, rel, |a| a.set_shape_vertices(index, &v))
    }

    /// Replaces one texture with a PNG of the same size. Only the app's own copies (`KitCreator_*`) can be written.
    pub fn sb_replace_texture(&self, folder: &str, rel: &str, index: usize, png: &Path) -> Result<()> {
        if !folder.starts_with(OWN_PREFIX) { bail!("só os packs criados pela app (KitCreator_…) se podem alterar; cria uma cópia primeiro"); }
        let (f, mut a) = self.sb_afp(folder, rel)?;
        let t = a.textures()?.into_iter().find(|t| t.index == index).ok_or_else(|| anyhow!("textura {index} não existe"))?;
        if !t.editable() { bail!("formato de textura não suportado"); }
        let img = image::open(png)?.to_rgba8();
        if (img.width(), img.height()) != (t.width, t.height) { bail!("a imagem tem de ter {}×{} px (tem {}×{})", t.width, t.height, img.width(), img.height()); }
        a.replace_texture(index, img.as_raw())?;
        let out = a.to_file()?;
        let tmp = f.with_extension("bin.tmp");
        fs::write(&tmp, out)?;
        fs::rename(&tmp, &f)?;
        Ok(())
    }

    /// The texture as a PNG file (to edit it elsewhere and bring it back with `sb_replace_texture`).
    pub fn sb_export_texture(&self, folder: &str, rel: &str, index: usize, to: &Path) -> Result<()> {
        let (_, a) = self.sb_afp(folder, rel)?;
        let t = a.decode_texture(index)?;
        fs::write(to, encode_png(&t.data, t.width, t.height)?)?;
        Ok(())
    }
}
