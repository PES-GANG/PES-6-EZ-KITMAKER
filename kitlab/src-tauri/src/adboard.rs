//! Adboards (LED boards round the pitch). A *pattern* is a folder `common/bg/model/bg/bill/<name>` with four XML files
//! (day/night, dry/rain) and the video `movie/*.usm`; `config/config.xml` picks a pattern by competition / home team.
//! Patterns of a pack also bring the board models (`Asset/…/bill/<name>`) and the ball collision. Ours are called
//! `kc_*` and live in `livecpk\KitCreator`, with a copy of the config that has our rules in it.

use crate::game::cpk::Cpk;
use crate::game::index::read_sider_roots;
use crate::game::usm;
#[path = "carpets.rs"]
mod carpets;
pub use carpets::Carpet;
use crate::store::{b64, safe_name, Store};
use anyhow::{anyhow, bail, Context, Result};
use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const BILL: &str = "common/bg/model/bg/bill";
const MODELS: &str = "Asset/model/bg/common/bill";
const HIT: &str = "common/render/model/bg/hit/bill";
pub const PREFIX: &str = "kc_";
static TEXTURE_DIR: std::sync::LazyLock<regex::bytes::Regex> = std::sync::LazyLock::new(|| regex::bytes::Regex::new(r"common/bill/([A-Za-z0-9_\-]+)/").unwrap());
const BEGIN: &str = "// KitCreator begin";
const END: &str = "// KitCreator end";

static COND: Lazy<Regex> = Lazy::new(|| Regex::new(r"<condition\s[^>]*?/>").unwrap());
static ATTR: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(\w+)="([^"]*)""#).unwrap());
static MOVIE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"<movie\s+path="([^"]*)""#).unwrap());

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AbCond { pub compeid: i64, pub hometeamid: i64, pub pattern: String }

#[derive(Serialize)]
pub struct AbPattern { pub name: String, /// "pack" | "game" | "own"
    pub source: &'static str, pub conds: Vec<AbCond>, /// own patterns: the saved design (None for the rest)
    pub label: Option<String> }

#[derive(Serialize)]
pub struct AbList { pub patterns: Vec<AbPattern>, pub ffmpeg: Option<String> }

#[derive(Serialize)]
pub struct AbPreview { /// data URL: one frame per second, stacked
    pub url: String, pub count: u32, pub width: u32, pub height: u32 }

/// Conditions in file order; `//` and `###` lines are comments.
pub fn parse_config(xml: &str) -> Vec<AbCond> {
    let mut out = vec![];
    for line in xml.lines() {
        let l = line.trim_start();
        if l.starts_with("//") || l.starts_with("###") { continue; }
        for m in COND.find_iter(l) {
            let a: BTreeMap<&str, &str> = ATTR.captures_iter(m.as_str()).map(|c| (c.get(1).unwrap().as_str(), c.get(2).unwrap().as_str())).collect();
            let n = |k: &str| a.get(k).and_then(|v| v.parse().ok()).unwrap_or(-1);
            if let Some(p) = a.get("pattern") { out.push(AbCond { compeid: n("compeid"), hometeamid: n("hometeamid"), pattern: p.to_string() }); }
        }
    }
    out
}

/// The base config with our rules both first and last, so they win whichever way the game reads the list.
/// A club's rule must beat its competition's generic one: whenever we add a competition rule, the base club rules are
/// repeated on the club side of each block. `generic` are clubs sent back to the competition: their rules are dropped.
pub fn merge_config(base: &str, rules: &[AbCond], generic: &[i64]) -> Result<String> {
    let line = |r: &AbCond| {
        let excl = if r.hometeamid >= 0 { 0 } else { -1 };
        format!(r#"  <condition stid="-1" compeid="{}" hometeamid="{}" teamexclusion="{excl}" language="-1" region="-1" title="-1" pattern="{}" />"#, r.compeid, r.hometeamid, r.pattern)
    };
    let club = |l: &str| parse_config(l).first().map(|c| c.hometeamid).filter(|&t| t >= 0);
    let base: String = base.split_inclusive('\n').filter(|l| !club(l).is_some_and(|t| generic.contains(&t))).collect();
    let mut clubs: Vec<String> = rules.iter().filter(|r| r.hometeamid >= 0).map(line).collect();
    let comps: Vec<String> = rules.iter().filter(|r| r.hometeamid < 0).map(line).collect();
    if !comps.is_empty() {
        let ours: Vec<i64> = rules.iter().map(|r| r.hometeamid).collect();
        clubs.extend(base.lines().filter(|l| club(l).is_some_and(|t| !ours.contains(&t))).map(str::to_string));
    }
    let block = |a: &[String], b: &[String]| [BEGIN.to_string()].into_iter().chain(a.iter().cloned()).chain(b.iter().cloned()).chain([END.to_string()]).collect::<Vec<_>>().join("\r\n");
    let open = base.find("<bill>").ok_or_else(|| anyhow!("config.xml sem <bill>"))? + "<bill>".len();
    let close = base.rfind("</bill>").ok_or_else(|| anyhow!("config.xml sem </bill>"))?;
    Ok(format!("{}\r\n{}{}\r\n{}\r\n{}", &base[..open], block(&clubs, &comps), &base[open..close].trim_end(), block(&comps, &clubs), &base[close..]))
}

/// What the user picked in the Competitions tab: pattern per competition and per club ("" = the competition's one).
#[derive(Serialize, serde::Deserialize, Default, Clone)]
pub struct AbAssign { #[serde(default)] pub comps: BTreeMap<i64, String>, #[serde(default)] pub teams: BTreeMap<i64, String> }

#[derive(Serialize)]
pub struct AbAssigned { /// what each competition and club shows now
    pub now: AbAssign, /// what was picked here
    pub mine: AbAssign }

/// The `ffmpeg` of the settings, else the one on the PATH.
pub fn find_ffmpeg(setting: Option<&str>) -> Option<String> {
    let works = |p: &str| command(p).arg("-version").output().map(|o| o.status.success()).unwrap_or(false);
    setting.into_iter().chain(["ffmpeg"]).find(|p| !p.is_empty() && works(p)).map(str::to_string)
}

fn command(exe: &str) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}

fn run(exe: &str, args: &[String]) -> Result<()> {
    let o = command(exe).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).output().with_context(|| format!("não foi possível correr {exe}"))?;
    if !o.status.success() { bail!("ffmpeg: {}", String::from_utf8_lossy(&o.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("falhou")); }
    Ok(())
}

fn s(p: &Path) -> String { p.to_string_lossy().into_owned() }

fn head(path: &Path, max: u64) -> Result<Vec<u8>> {
    let mut v = vec![];
    fs::File::open(path)?.take(max).read_to_end(&mut v)?;
    Ok(v)
}

/// One picture of a panel: how long it stays, how it comes in, and its pixels (RGB, the panel's cell size).
struct Shot { secs: f64, trans: String, rgb: Vec<u8> }
/// A panel drawn at one width, with its pictures.
struct Source { w: usize, h: usize, shots: Vec<Shot> }
/// `w` columns of a source from `sx`, put at (x, y) of the video frame.
struct Copy { src: usize, sx: usize, x: usize, y: usize, w: usize, h: usize }

/// The video is as long as the longest panel; the others start over when they end.
fn duration(sources: &[Source]) -> f64 { sources.iter().map(|c| c.shots.iter().map(|s| s.secs).sum::<f64>()).fold(1.0, f64::max) }

/// Draws a source at time `t` into `out` (RGB, the source's size).
fn blit(out: &mut [u8], c: &Source, t: f64, slide: f64) {
    let total: f64 = c.shots.iter().map(|s| s.secs).sum();
    let mut left = t % total.max(0.1);
    let mut i = 0;
    while i + 1 < c.shots.len() && left >= c.shots[i].secs { left -= c.shots[i].secs; i += 1; }
    let cur = &c.shots[i];
    let prev = &c.shots[(i + c.shots.len() - 1) % c.shots.len()];
    let slide = slide.min(cur.secs);
    let moving = c.shots.len() > 1 && cur.trans != "none" && left < slide && t >= slide;
    let p = if moving { left / slide } else { 1.0 };
    // offset of the new picture; the old one is one cell further along, on the side it leaves by
    let (mut dx, mut dy) = (0i64, 0i64);
    let (w, h) = (c.w as i64, c.h as i64);
    if moving {
        match cur.trans.as_str() {
            "left" => dx = ((1.0 - p) * w as f64).round() as i64,
            "right" => dx = -((1.0 - p) * w as f64).round() as i64,
            "up" => dy = ((1.0 - p) * h as f64).round() as i64,
            _ => dy = -((1.0 - p) * h as f64).round() as i64,
        }
    }
    for y in 0..h {
        for x in 0..w {
            let (nx, ny) = (x - dx, y - dy);
            let inside = nx >= 0 && nx < w && ny >= 0 && ny < h;
            let (src, sx, sy) = if inside { (cur, nx, ny) } else { (prev, (nx + w) % w, (ny + h) % h) };
            let from = (sy * w + sx) as usize * 3;
            let to = (y * w + x) as usize * 3;
            out[to..to + 3].copy_from_slice(&src.rgb[from..from + 3]);
        }
    }
}

fn compose(frame: &mut [u8], fw: usize, sources: &[Source], copies: &[Copy], work: &mut [Vec<u8>], t: f64, slide: f64) {
    for (c, out) in sources.iter().zip(work.iter_mut()) { blit(out, c, t, slide); }
    for k in copies {
        let sw = sources[k.src].w;
        for y in 0..k.h {
            let from = (y * sw + k.sx) * 3;
            let to = ((k.y + y) * fw + k.x) * 3;
            frame[to..to + k.w * 3].copy_from_slice(&work[k.src][from..from + k.w * 3]);
        }
    }
}

/// Where one board shows the video: its place on the pitch and `uv` = [u, v, width, height] of its piece.
struct Target { x: f32, z: f32, uv: [f32; 4] }

/// Points every board of a repeating-layout model package at its own piece of the video (only the UVs change).
fn patch_boards(fpk: &mut [u8], targets: &[Target]) -> Result<usize> {
    let mut writes: Vec<(usize, [f32; 2])> = vec![];
    for (name, data) in fpk_entries(fpk) {
        if !["myclub_bill_back.fmdl", "myclub_bill_left.fmdl", "myclub_bill_right.fmdl"].contains(&name.as_str()) { continue; }
        let start = data.as_ptr() as usize - fpk.as_ptr() as usize;
        let Some(m) = crate::game::fmdl::parse_fmdl(data)?.into_iter().next() else { continue };
        for q in 0..m.uv_at.len() / 4 {
            let v = q * 4..q * 4 + 4;
            let mid = |a: &[f32], step: usize, off: usize| v.clone().map(|n| a[n * step + off]).sum::<f32>() / 4.0;
            let (x, z) = (mid(&m.positions, 3, 0), mid(&m.positions, 3, 2));
            let t = targets.iter().min_by(|a, b| ((a.x - x).powi(2) + (a.z - z).powi(2)).total_cmp(&((b.x - x).powi(2) + (b.z - z).powi(2)))).ok_or_else(|| anyhow!("sem placards"))?;
            // the model's frame is 4×2 panels: keep each corner's place inside its old panel
            let slot = (mid(&m.uvs, 2, 0) * 4.0).floor() / 4.0;
            let row = (mid(&m.uvs, 2, 1) * 2.0).floor() / 2.0;
            for n in v {
                let ru = ((m.uvs[n * 2] - slot) * 4.0).clamp(0.0, 1.0);
                let rv = ((m.uvs[n * 2 + 1] - row) * 2.0).clamp(0.0, 1.0);
                writes.push((start + m.uv_at[n], [t.uv[0] + ru * t.uv[2], t.uv[1] + rv * t.uv[3]]));
            }
        }
    }
    write_uvs(fpk, &writes)?;
    Ok(writes.len() / 4)
}

fn targets_of(design: &Value) -> Vec<Target> {
    let n = |v: &Value| v.as_f64().unwrap_or(0.0) as f32;
    design["targets"].as_array().into_iter().flatten().map(|t| Target { x: n(&t["x"]), z: n(&t["z"]), uv: [n(&t["uv"][0]), n(&t["uv"][1]), n(&t["uv"][2]), n(&t["uv"][3])] }).collect()
}

/// Points only the boards at `targets` at a new piece of the video: each is a connected piece of mesh `mesh` of the far side,
/// keeping every corner's place inside the rectangle it showed.
fn patch_some(fpk: &mut [u8], mesh: usize, targets: &[Target]) -> Result<usize> {
    let mut writes: Vec<(usize, [f32; 2])> = vec![];
    let mut done = 0;
    for (name, data) in fpk_entries(fpk) {
        if name != "myclub_bill_back.fmdl" { continue; }
        let start = data.as_ptr() as usize - fpk.as_ptr() as usize;
        let Some(m) = crate::game::fmdl::parse_fmdl(data)?.into_iter().nth(mesh) else { continue };
        fn root(g: &mut [usize], mut i: usize) -> usize { while g[i] != i { g[i] = g[g[i]]; i = g[i]; } i }
        let mut g: Vec<usize> = (0..m.uv_at.len()).collect();
        for t in m.indices.chunks_exact(3) {
            for &k in &t[1..] { let (a, b) = (root(&mut g, t[0] as usize), root(&mut g, k as usize)); g[a] = b; }
        }
        let mut pieces: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for i in 0..g.len() { let r = root(&mut g, i); pieces.entry(r).or_default().push(i); }
        for p in pieces.values() {
            let span = |a: &[f32], step: usize, off: usize| p.iter().map(|&n| a[n * step + off]).fold((f32::MAX, f32::MIN), |s, v| (s.0.min(v), s.1.max(v)));
            let (x, y, z) = (span(&m.positions, 3, 0), span(&m.positions, 3, 1), span(&m.positions, 3, 2));
            let (u, v) = (span(&m.uvs, 2, 0), span(&m.uvs, 2, 1));
            let (cx, cz) = ((x.0 + x.1) / 2.0, (z.0 + z.1) / 2.0);
            if (y.0 + y.1) / 2.0 > 1.5 || y.1 - y.0 < 0.5 || u.0 < -0.01 || u.1 > 1.01 || v.0 < -0.01 || v.1 > 1.01 { continue; }
            let Some(t) = targets.iter().find(|t| (t.x - cx).abs() < 1.0 && (t.z - cz).abs() < 1.0) else { continue };
            for &n in p {
                let ru = ((m.uvs[n * 2] - u.0) / (u.1 - u.0).max(1e-6)).clamp(0.0, 1.0);
                let rv = ((m.uvs[n * 2 + 1] - v.0) / (v.1 - v.0).max(1e-6)).clamp(0.0, 1.0);
                writes.push((start + m.uv_at[n], [t.uv[0] + ru * t.uv[2], t.uv[1] + rv * t.uv[3]]));
            }
            done += 1;
        }
    }
    if done < targets.len() { bail!("o modelo não tem um painel central reconhecido"); }
    write_uvs(fpk, &writes)?;
    Ok(done)
}

/// The Botafogo model: the central board (first mesh of the far side, its own picture) takes the material of the
/// video and is pointed at `centre` (one rectangle per half); the boards already on the video keep their place in
/// a frame `scale` times as tall as it was.
fn patch_centre(fpk: &mut [u8], centre: [[f32; 4]; 2], scale: f32) -> Result<()> {
    let mut uvs: Vec<(usize, [f32; 2])> = vec![];
    let mut material = None;
    for (name, data) in fpk_entries(fpk) {
        let start = data.as_ptr() as usize - fpk.as_ptr() as usize;
        let video = match name.as_str() { "myclub_bill_back.fmdl" => 1, "myclub_bill_left.fmdl" | "myclub_bill_right.fmdl" => 0, _ => continue };
        let meshes = crate::game::fmdl::parse_fmdl(data)?;
        let m = meshes.get(video).ok_or_else(|| anyhow!("modelo inválido"))?;
        for n in 0..m.uv_at.len() { uvs.push((start + m.uv_at[n], [m.uvs[n * 2], m.uvs[n * 2 + 1] * scale])); }
        if video == 0 { continue; }
        let c = &meshes[0];
        if c.uv_at.len() != 8 { bail!("o modelo não tem um painel central reconhecido"); }
        let at = |m: &crate::game::fmdl::MeshData| start + m.info_at + 4;
        material = Some((at(c), [fpk[at(m)], fpk[at(m) + 1]]));
        for q in 0..2 {
            let v = q * 4..q * 4 + 4;
            let mid = v.clone().map(|n| c.uvs[n * 2]).sum::<f32>() / 4.0;
            let half = (mid * 2.0).floor().clamp(0.0, 1.0);
            let x = v.clone().map(|n| c.positions[n * 3]).sum::<f32>() / 4.0;
            let [u, t, w, h] = centre[usize::from(x > 0.0)];
            for n in v {
                let ru = ((c.uvs[n * 2] - half / 2.0) * 2.0).clamp(0.0, 1.0);
                uvs.push((start + c.uv_at[n], [u + ru * w, t + c.uvs[n * 2 + 1].clamp(0.0, 1.0) * h]));
            }
        }
    }
    let (to, from) = material.ok_or_else(|| anyhow!("o modelo não tem um painel central reconhecido"))?;
    fpk[to..to + 2].copy_from_slice(&from);
    write_uvs(fpk, &uvs)
}

fn write_uvs(fpk: &mut [u8], writes: &[(usize, [f32; 2])]) -> Result<()> {
    for &(at, uv) in writes {
        for (k, c) in uv.iter().enumerate() {
            fpk.get_mut(at + k * 2..at + k * 2 + 2).ok_or_else(|| anyhow!("modelo inválido"))?.copy_from_slice(&crate::game::fmdl::to_half(*c).to_le_bytes());
        }
    }
    Ok(())
}

fn frame_plan(design: &Value, pngs: &[Vec<u8>], fw: usize, fh: usize) -> Result<(Vec<Source>, Vec<Copy>)> {
    let n = |v: &Value| v.as_u64().unwrap_or(0).min(16384) as usize;
    let mut next = pngs.iter();
    let sources = design["sources"].as_array().into_iter().flatten().map(|c| {
        let (w, h) = (n(&c["w"]), n(&c["h"]));
        if w == 0 || h == 0 { bail!("painel sem tamanho"); }
        let shots = c["shots"].as_array().into_iter().flatten().map(|s| {
            let png = next.next().ok_or_else(|| anyhow!("faltam imagens dos painéis"))?;
            let img = image::load_from_memory(png)?.to_rgb8();
            if (img.width() as usize, img.height() as usize) != (w, h) { bail!("imagem de painel com o tamanho errado"); }
            Ok(Shot { secs: s["secs"].as_f64().unwrap_or(5.0).clamp(0.5, 120.0), trans: s["trans"].as_str().unwrap_or("none").to_string(), rgb: img.into_raw() })
        }).collect::<Result<Vec<_>>>()?;
        if shots.is_empty() { bail!("painel sem imagens"); }
        Ok(Source { w, h, shots })
    }).collect::<Result<Vec<_>>>()?;
    let copies = design["copies"].as_array().into_iter().flatten().map(|c| {
        let k = Copy { src: n(&c["src"]), sx: n(&c["sx"]), x: n(&c["x"]), y: n(&c["y"]), w: n(&c["w"]), h: n(&c["h"]) };
        let Some(s) = sources.get(k.src) else { bail!("painel desconhecido") };
        if k.sx + k.w > s.w || k.h > s.h || k.x + k.w > fw || k.y + k.h > fh { bail!("painel fora do vídeo"); }
        Ok(k)
    }).collect::<Result<Vec<_>>>()?;
    if copies.is_empty() { bail!("o adboard não tem painéis"); }
    Ok((sources, copies))
}

/// Feeds the composed frames to ffmpeg as raw video.
fn encode_panels(exe: &str, sources: &[Source], copies: &[Copy], w: usize, h: usize, slide: f64, out: &Path) -> Result<()> {
    let mut child = command(exe)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", &format!("{w}x{h}"), "-r", "30", "-i", "-"])
        .args(ENCODE).arg(out)
        .stdin(Stdio::piped()).stderr(Stdio::piped()).spawn().with_context(|| format!("não foi possível correr {exe}"))?;
    let mut pipe = child.stdin.take().context("ffmpeg sem entrada")?;
    let mut frame = vec![0u8; w * h * 3];
    let mut fed = Ok(());
    let mut work: Vec<Vec<u8>> = sources.iter().map(|s| vec![0u8; s.w * s.h * 3]).collect();
    for f in 0..(duration(sources) * 30.0).round() as usize {
        frame.fill(0);
        compose(&mut frame, w, sources, copies, &mut work, f as f64 / 30.0, slide);
        fed = pipe.write_all(&frame);
        if fed.is_err() { break; }
    }
    drop(pipe);
    let o = child.wait_with_output()?;
    if !o.status.success() { bail!("ffmpeg: {}", String::from_utf8_lossy(&o.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("falhou")); }
    Ok(fed?)
}

/// (file name, data) of the entries of an FPK.
fn fpk_entries(d: &[u8]) -> Vec<(String, &[u8])> {
    let u = |o: usize| d.get(o..o + 8).map(|b| u64::from_le_bytes(b.try_into().unwrap()) as usize).unwrap_or(0);
    let n = d.get(0x24..0x28).map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize).unwrap_or(0);
    (0..n.min(256)).filter_map(|i| {
        let e = 0x30 + i * 48;
        let name = String::from_utf8_lossy(d.get(u(e + 16)..u(e + 16) + u(e + 24))?).rsplit('/').next()?.to_string();
        Some((name, d.get(u(e)..u(e) + u(e + 8))?))
    }).collect()
}

/// Which of the editor's three layouts a board package uses: "sides" (a row of the video for each side of the
/// pitch), "centre" (the repeating panels plus a fixed one in the middle of the far side) or "loop".
pub fn layout_of(fpk: &[u8]) -> &'static str {
    let mut out = "loop";
    for (name, data) in fpk_entries(fpk) {
        let Some(m) = crate::game::fmdl::parse_fmdl(data).ok().and_then(|m| m.into_iter().next()) else { continue };
        for q in 0..m.positions.len() / 12 {
            let at = q * 4..q * 4 + 4;
            let (x, u, v) = at.clone().fold((0.0, 0.0, 0.0), |a, n| (a.0 + m.positions[n * 3] / 4.0, a.1 + m.uvs[n * 2] / 4.0, a.2 + m.uvs[n * 2 + 1] / 4.0));
            let tall = at.fold((9.0f32, -9.0f32), |a, n| (a.0.min(m.uvs[n * 2 + 1]), a.1.max(m.uvs[n * 2 + 1])));
            if name == "myclub_bill_left.fmdl" && u <= 1.0 && (tall.1 - tall.0 - 0.25).abs() < 0.02 { return "sides"; }
            if name == "myclub_bill_back.fmdl" && x.abs() < 5.0 && u > 0.5 && u <= 1.0 && v > 0.5 && v <= 1.0 { out = "centre"; }
        }
    }
    out
}

const ENCODE: [&str; 15] = ["-an", "-r", "30", "-c:v", "mpeg1video", "-g", "13", "-bf", "2", "-q:v", "2", "-pix_fmt", "yuv420p", "-f", "mpeg1video"];

impl Store {
    fn ab_dir(&self) -> PathBuf { self.data_dir.join("adboards") }

    /// (name in sider.ini order, root) without ours.
    fn ab_roots(&self) -> Vec<PathBuf> {
        let ours = self.our_livecpk().ok();
        self.sider_dir().map(|d| read_sider_roots(&d)).unwrap_or_default().into_iter().filter(|r| Some(r) != ours.as_ref()).collect()
    }

    fn ab_cpk(&self) -> Option<Cpk> { Cpk::open(&self.gi.read().unwrap().paths.root.join("Data").join("dt90_x64.cpk")).ok() }

    /// Our copy of the pack patterns that new adboards are built from, so deleting the pack's takes nothing away.
    fn ab_models_dir(&self) -> PathBuf { self.data_dir.join("ab_models") }

    /// Copies the ones not copied yet. Videos are cut to their first second.
    fn ab_cache_models(&self) -> Result<()> {
        let (cache, roots) = (self.ab_models_dir(), self.ab_roots());
        for n in MODEL_PATTERNS {
            let movies = format!("{BILL}/{n}/movie");
            // the video is written last: with it there, the copy is whole
            if cache.join(&movies).is_dir() { continue; }
            let Some(root) = roots.iter().find(|r| r.join(&movies).is_dir()) else { continue };
            for dir in [format!("{BILL}/{n}"), format!("{MODELS}/{n}"), format!("{HIT}/{n}")] { copy_tree(&root.join(&dir), &cache.join(&dir), "movie")?; }
            // the textures its boards ask for in other patterns' folders
            let fpk = fs::read(root.join(format!("{MODELS}/{n}/#Win/{n}.fpk"))).unwrap_or_default();
            for c in TEXTURE_DIR.captures_iter(&fpk) {
                let dir = format!("{MODELS}/{}/sourceimages", String::from_utf8_lossy(&c[1]));
                if let Some(r) = roots.iter().find(|r| r.join(&dir).is_dir()) { copy_tree(&r.join(&dir), &cache.join(&dir), "")?; }
            }
            let mut cut = vec![];
            for e in fs::read_dir(root.join(&movies))?.flatten() {
                use std::io::{Read, Seek, SeekFrom};
                let start = head(&e.path(), 16 << 20)?;
                let mut f = fs::File::open(e.path())?;
                f.seek(SeekFrom::End(-(f.metadata()?.len().min(4096) as i64)))?;
                let mut tail = vec![];
                f.read_to_end(&mut tail)?;
                cut.push((e.file_name(), usm::short(&start, &tail)?));
            }
            fs::create_dir_all(cache.join(&movies))?;
            for (file, data) in cut { fs::write(cache.join(&movies).join(file), data)?; }
        }
        Ok(())
    }

    /// Puts back, in our root, the textures of the copied models that nothing installed has any more.
    fn ab_restore_textures(&self) -> Result<()> {
        let (cache, ours, cpk) = (self.ab_models_dir(), self.our_livecpk()?, self.ab_cpk());
        for d in fs::read_dir(cache.join(MODELS)).into_iter().flatten().flatten() {
            let dir = format!("{MODELS}/{}/sourceimages", d.file_name().to_string_lossy());
            for f in walk(&cache.join(&dir)) {
                let rel = format!("{dir}/{}", f.strip_prefix(cache.join(&dir))?.to_string_lossy().replace('\\', "/"));
                if self.ab_roots().iter().chain([&ours]).any(|r| r.join(&rel).is_file()) || cpk.as_ref().is_some_and(|c| c.files.contains_key(&rel)) { continue; }
                let to = ours.join(&rel);
                if let Some(p) = to.parent() { fs::create_dir_all(p)?; }
                fs::copy(&f, to)?;
            }
        }
        Ok(())
    }

    /// A file of a pattern: ours first, then the packs, then our copy of the models, then the game.
    fn ab_read(&self, rel: &str, cpk: Option<&Cpk>) -> Option<Vec<u8>> {
        let ours = self.our_livecpk().ok();
        ours.into_iter().chain(self.ab_roots()).chain([self.ab_models_dir()]).find_map(|r| fs::read(r.join(rel)).ok()).or_else(|| cpk?.read(rel).ok())
    }

    /// The highest priority config that is not ours.
    fn ab_config(&self) -> Result<String> {
        let rel = format!("{BILL}/config/config.xml");
        let b = self.ab_roots().into_iter().find_map(|r| fs::read(r.join(&rel)).ok())
            .or_else(|| self.ab_cpk()?.read(&rel).ok())
            .ok_or_else(|| anyhow!("config.xml dos adboards não encontrado"))?;
        Ok(String::from_utf8_lossy(&b).into_owned())
    }

    pub fn ab_load(&self, name: &str) -> Option<Value> {
        fs::read(self.ab_dir().join(format!("{}.json", safe_name(name)))).ok().and_then(|b| serde_json::from_slice(&b).ok())
    }

    fn ab_designs(&self) -> Vec<Value> {
        let Ok(rd) = fs::read_dir(self.ab_dir()) else { return vec![] };
        let mut v: Vec<Value> = rd.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| fs::read(e.path()).ok().and_then(|b| serde_json::from_slice(&b).ok())).collect();
        v.sort_by_key(|d| d["name"].as_str().unwrap_or("").to_string());
        v
    }

    pub fn ab_list(&self, ffmpeg: Option<&str>) -> Result<AbList> {
        // best effort here; deleting insists on it
        let _ = self.ab_cache_models();
        let conds = parse_config(&self.ab_config().unwrap_or_default());
        let mut found: BTreeMap<String, &'static str> = BTreeMap::new();
        if let Some(c) = self.ab_cpk() {
            for k in c.files.keys() {
                if let Some(rest) = k.strip_prefix(&format!("{BILL}/")) {
                    if rest.ends_with(".usm") { if let Some((n, _)) = rest.split_once('/') { found.insert(n.to_string(), "game"); } }
                }
            }
        }
        for root in self.ab_roots() {
            for e in fs::read_dir(root.join(BILL)).into_iter().flatten().flatten() {
                let n = e.file_name().to_string_lossy().into_owned();
                if n != "config" && e.path().join("movie").is_dir() { found.insert(n, "pack"); }
            }
        }
        let designs = self.ab_designs();
        let mut patterns: Vec<AbPattern> = designs.iter().filter_map(|d| {
            let name = d["name"].as_str()?.to_string();
            let conds = design_conds(d);
            Some(AbPattern { conds, label: d["label"].as_str().map(str::to_string), source: "own", name })
        }).collect();
        patterns.extend(found.into_iter().filter(|(n, _)| !n.starts_with(PREFIX)).map(|(name, source)| AbPattern {
            conds: conds.iter().filter(|c| c.pattern.eq_ignore_ascii_case(&name)).cloned().collect(),
            name, source, label: None
        }));
        Ok(AbList { patterns, ffmpeg: find_ffmpeg(ffmpeg) })
    }

    /// The video of a pattern, at most `max` bytes of its start.
    fn ab_movie(&self, name: &str, max: u64) -> Result<Vec<u8>> {
        let cpk = self.ab_cpk();
        let xml = self.ab_read(&format!("{BILL}/{name}/{name}_df.xml"), cpk.as_ref()).ok_or_else(|| anyhow!("{name}: sem ficheiros XML"))?;
        let xml = String::from_utf8_lossy(&xml);
        let rel = MOVIE.captures(&xml).map(|c| c[1].trim_start_matches("./").to_string()).ok_or_else(|| anyhow!("{name} não tem vídeo"))?;
        let rel = format!("{BILL}/{name}/{rel}");
        for r in self.our_livecpk().ok().into_iter().chain(self.ab_roots()).chain([self.ab_models_dir()]) {
            let p = r.join(&rel);
            if p.is_file() { return head(&p, max); }
        }
        cpk.and_then(|c| c.read(&rel).ok()).ok_or_else(|| anyhow!("{name}: vídeo não encontrado"))
    }

    pub fn ab_layout(&self, name: &str) -> &'static str {
        // two formats are told apart by the size of their video
        match self.ab_movie(name, 3 << 20).and_then(|d| usm::info(&d)) {
            Ok((1920, 504, _)) => return "rows",
            Ok((2304, 216, _)) => return "tiers",
            _ => {}
        }
        self.ab_read(&format!("{MODELS}/{name}/#Win/{name}.fpk"), None).map(|b| layout_of(&b)).unwrap_or("loop")
    }

    /// One frame per second of the first `secs` seconds, stacked in one picture (cached).
    pub fn ab_preview(&self, name: &str, secs: u32, ffmpeg: &str) -> Result<AbPreview> {
        let data = self.ab_movie(name, if secs <= 1 { 3 << 20 } else { 100 << 20 })?;
        let (width, height, frames) = usm::info(&data)?;
        let count = frames.div_ceil(30).clamp(1, secs.max(1));
        let cache = self.ab_dir().join("cache");
        fs::create_dir_all(&cache)?;
        let stamp: u64 = data.len() as u64 ^ data.iter().skip(4096).step_by(4096).fold(0u64, |a, &b| a.wrapping_mul(31).wrapping_add(b as u64));
        let png = cache.join(format!("{}-{count}-{stamp:x}.png", safe_name(name)));
        if !png.is_file() {
            let m1v = cache.join(format!("{}-{count}.m1v", safe_name(name)));
            fs::write(&m1v, usm::demux(&data))?;
            let r = run(ffmpeg, &["-i".into(), s(&m1v), "-vf".into(), format!("select='not(mod(n\\,30))',tile=1x{count}"), "-frames:v".into(), "1".into(), s(&png)]);
            let _ = fs::remove_file(&m1v);
            r?;
        }
        Ok(AbPreview { url: format!("data:image/png;base64,{}", b64(&fs::read(&png)?)), count, width, height })
    }

    /// `.usm` and `.m1v` are copied as they are; anything else goes through ffmpeg.
    pub fn ab_export_video(&self, name: &str, dest: &Path, ffmpeg: Option<&str>) -> Result<()> {
        let data = self.ab_movie(name, u64::MAX)?;
        let ext = dest.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        match ext.as_str() {
            "usm" => fs::write(dest, data)?,
            "m1v" => fs::write(dest, usm::demux(&data))?,
            _ => {
                let exe = find_ffmpeg(ffmpeg).ok_or_else(|| anyhow!("Falta o ffmpeg (Definições)"))?;
                let m1v = dest.with_extension("tmp.m1v");
                fs::write(&m1v, usm::demux(&data))?;
                let r = run(&exe, &["-framerate".into(), "30".into(), "-i".into(), s(&m1v), "-c:v".into(), "mpeg4".into(), "-q:v".into(), "2".into(), s(dest)]);
                let _ = fs::remove_file(&m1v);
                r?;
            }
        }
        Ok(())
    }

    /// The whole video of a pattern or of a file of the user's as WebM, for the editor's player.
    pub fn ab_player(&self, source: &str, ffmpeg: &str) -> Result<Vec<u8>> {
        let tmp = self.ab_dir().join("cache");
        fs::create_dir_all(&tmp)?;
        // long videos take a while to convert: each call has its own working files
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (out, own) = (tmp.join(format!("player-{n}.webm")), tmp.join(format!("player-{n}.m1v")));
        let input = if Path::new(source).is_file() { PathBuf::from(source) } else {
            fs::write(&own, usm::demux(&self.ab_movie(source, u64::MAX)?))?;
            own.clone()
        };
        run(ffmpeg, &["-i".into(), s(&input), "-an".into(), "-c:v".into(), "libvpx".into(), "-b:v".into(), "1500k".into(), "-threads".into(), "8".into(), "-deadline".into(), "realtime".into(), "-cpu-used".into(), "4".into(), "-pix_fmt".into(), "yuv420p".into(), s(&out)])?;
        let video = fs::read(&out)?;
        let _ = fs::remove_file(&out);
        let _ = fs::remove_file(&own);
        Ok(video)
    }

    /// Writes our pattern `design.name`. Its board models and ball collision come from `design.source`; the video is
    /// `design.video` (a file of the user's), the source's own video, or the panels in `design.sources`/`design.copies` (one PNG in
    /// `pngs` per picture) with every board pointed at its panel (`design.targets`).
    pub fn ab_save(&self, design: &Value, pngs: &[Vec<u8>], ffmpeg: Option<&str>) -> Result<String> {
        let name = design["name"].as_str().filter(|n| n.starts_with(PREFIX) && *n == safe_name(n)).ok_or_else(|| anyhow!("nome de adboard inválido"))?.to_string();
        let source = design["source"].as_str().filter(|b| !b.is_empty() && *b == safe_name(b)).ok_or_else(|| anyhow!("falta o modelo dos painéis"))?.to_string();
        let fpk_at = format!("{MODELS}/{source}/#Win/{source}.fpk");
        let exe = find_ffmpeg(ffmpeg).ok_or_else(|| anyhow!("Falta o ffmpeg (Definições)"))?;
        let template = self.ab_movie(&source, u64::MAX)?;
        // our copy of a model has one second of its video: not one to keep as the adboard's own
        if !design["sources"].is_array() && design["video"].as_str().is_none_or(str::is_empty)
            && !self.our_livecpk()?.join(BILL).join(&source).is_dir() && self.ab_roots().iter().all(|r| !r.join(BILL).join(&source).is_dir())
            && self.ab_models_dir().join(BILL).join(&source).is_dir() {
            bail!("o vídeo do modelo {source} foi apagado; escolhe um vídeo");
        }

        fs::create_dir_all(self.ab_dir())?;
        let tmp = self.ab_dir().join("tmp");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp)?;
        let m1v = tmp.join("out.m1v");
        let video = design["video"].as_str().filter(|v| !v.is_empty());
        let mut fpk = None;
        let (w, h) = if design["sources"].is_array() {
            let side = |i: usize| design["frame"][i].as_u64().filter(|n| (16..=2048).contains(n) && n % 2 == 0).map(|n| n as usize).ok_or_else(|| anyhow!("tamanho de vídeo inválido"));
            let (w, h) = (side(0)?, side(1)?);
            let mut b = self.ab_read(&fpk_at, None).ok_or_else(|| anyhow!("falta o pack de adboards com o modelo {source}"))?;
            if patch_boards(&mut b, &targets_of(design))? == 0 { bail!("o modelo {source} não tem placards reconhecidos"); }
            fpk = Some(b);
            let (sources, copies) = frame_plan(design, pngs, w, h)?;
            encode_panels(&exe, &sources, &copies, w, h, design["transSecs"].as_f64().unwrap_or(0.5).clamp(0.05, 10.0), &m1v)?;
            (w as u32, h as u32)
        } else {
            // the video as it is, converted from the user's file, or with the central board's file under it
            let centre = design["centre"].as_str().filter(|c| !c.is_empty());
            let centre_uv = design["centreUv"].is_array();
            let (tw, th, _) = usm::info(&template)?;
            let side = |i: usize| design["frame"][i].as_u64().filter(|n| (16..=4096).contains(n) && n % 2 == 0).map(|n| n as u32).ok_or_else(|| anyhow!("tamanho de vídeo inválido"));
            let (w, h) = if video.is_some() || centre.is_some() { (side(0)?, side(1)?) } else { (tw, th) };
            let main = if centre.is_some() { design["mainHeight"].as_u64().filter(|n| (16..h as u64).contains(n) && n % 2 == 0).ok_or_else(|| anyhow!("tamanho de vídeo inválido"))? as u32 } else { h };
            let own = tmp.join("in.m1v");
            if video.is_none() { fs::write(&own, usm::demux(&template))?; }
            let input = video.map(str::to_string).unwrap_or_else(|| s(&own));
            if let Some(c) = centre {
                // under the main video: the Botafogo file says its size, the others are half the width
                let size = |i: usize, or: u32| design["centreSize"][i].as_u64().filter(|n| (16..=4096).contains(n)).map(|n| n as u32).unwrap_or(or);
                let still = ["png", "jpg", "jpeg", "webp", "bmp"].iter().any(|x| c.to_ascii_lowercase().ends_with(&format!(".{x}")));
                let mut args: Vec<String> = vec!["-i".into(), input];
                args.extend(if still { ["-loop", "1"] } else { ["-stream_loop", "-1"] }.map(String::from));
                args.extend(["-i".into(), c.to_string(), "-filter_complex".into(),
                    format!("[0:v]scale={w}:{main},pad={w}:{h}[a];[1:v]scale={}:{}[b];[a][b]overlay=0:{main}:shortest=1,setsar=1", size(0, w / 2), size(1, h - main))]);
                args.extend(ENCODE.iter().map(|a| a.to_string()));
                args.push(s(&m1v));
                run(&exe, &args)?;
            } else if video.is_some() {
                let mut args: Vec<String> = vec!["-i".into(), input, "-vf".into(), format!("scale={w}:{h},setsar=1")];
                args.extend(ENCODE.iter().map(|a| a.to_string()));
                args.push(s(&m1v));
                run(&exe, &args)?;
            } else {
                fs::rename(&own, &m1v)?;
            }
            if centre_uv || centre.is_some() || design["targets"].is_array() {
                let mut b = self.ab_read(&fpk_at, None).ok_or_else(|| anyhow!("falta o pack de adboards com o modelo {source}"))?;
                if centre_uv {
                    let uv = |k: usize| std::array::from_fn(|i| design["centreUv"][k][i].as_f64().unwrap_or(0.0) as f32);
                    patch_centre(&mut b, [uv(0), uv(1)], main as f32 / h as f32)?;
                } else if let Some(mesh) = design["mesh"].as_u64() {
                    patch_some(&mut b, mesh as usize, &targets_of(design))?;
                } else if patch_boards(&mut b, &targets_of(design))? == 0 {
                    bail!("o modelo {source} não tem placards reconhecidos");
                }
                fpk = Some(b);
            }
            (w, h)
        };
        let movie = usm::mux(&template, &fs::read(&m1v)?, w, h)?;
        let _ = fs::remove_dir_all(&tmp);

        let carpets = design["carpetPngs"].as_array().cloned().unwrap_or_default();
        let mut dirs = vec![];
        if !carpets.is_empty() {
            let mut b = match fpk.take() { Some(b) => b, None => self.ab_read(&fpk_at, None).ok_or_else(|| anyhow!("falta o pack de adboards com o modelo {source}"))? };
            dirs = self.ab_write_carpets(&name, &mut b, &carpets)?;
            fpk = Some(b);
        }
        // after the new ones are written: the source may be reading from the folders of the last save
        self.ab_drop_carpets(&name, &dirs)?;

        self.ab_write_pattern(&name, &source, &movie, fpk)?;
        self.ab_restore_textures()?;
        fs::write(self.ab_dir().join(format!("{name}.json")), serde_json::to_vec(&{
            let mut d = design.clone();
            if let Some(o) = d.as_object_mut() { for k in ["sources", "copies", "targets", "source", "frame", "carpetPngs", "carpetDirs", "mainHeight", "mesh", "centreSize", "centreUv"] { o.remove(k); } }
            if !dirs.is_empty() { d["carpetDirs"] = dirs.into(); }
            d
        })?)?;
        self.ab_write_config()?;
        Ok(name)
    }

    fn ab_write_pattern(&self, name: &str, base: &str, movie: &[u8], fpk: Option<Vec<u8>>) -> Result<()> {
        let ours = self.our_livecpk()?;
        let cpk = self.ab_cpk();
        let df = self.ab_read(&format!("{BILL}/{base}/{base}_df.xml"), cpk.as_ref()).ok_or_else(|| anyhow!("{base}: sem ficheiros XML"))?;
        let dir = ours.join(BILL).join(name);
        fs::create_dir_all(dir.join("movie"))?;
        for v in ["df", "dr", "nf", "nr"] {
            let xml = self.ab_read(&format!("{BILL}/{base}/{base}_{v}.xml"), cpk.as_ref()).unwrap_or_else(|| df.clone());
            let xml = MOVIE.replace(&String::from_utf8_lossy(&xml), r#"<movie path="./movie/bill.usm""#).into_owned();
            fs::write(dir.join(format!("{name}_{v}.xml")), xml)?;
        }
        fs::write(dir.join("movie").join("bill.usm"), movie)?;
        // board models and ball collision of the base (the models keep pointing at the base's carpet textures)
        for ext in ["fpk", "fpkd"] {
            if let Some(b) = fpk.clone().filter(|_| ext == "fpk").or_else(|| self.ab_read(&format!("{MODELS}/{base}/#Win/{base}.{ext}"), None)) {
                let d = ours.join(MODELS).join(name).join("#Win");
                fs::create_dir_all(&d)?;
                fs::write(d.join(format!("{name}.{ext}")), b)?;
            }
        }
        for f in ["hit_billboard.geom", "hit_billboard.hkx"] {
            if let Some(b) = self.ab_read(&format!("{HIT}/{base}/{f}"), cpk.as_ref()) {
                let d = ours.join(HIT).join(name);
                fs::create_dir_all(&d)?;
                fs::write(d.join(f), b)?;
            }
        }
        self.ensure_livecpk_root()
    }

    fn ab_assign_file(&self) -> PathBuf { self.ab_dir().join("assign.rules") }

    fn ab_picks(&self) -> AbAssign {
        fs::read(self.ab_assign_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    /// Our rules: the saved designs', with the picks of the Competitions tab over them.
    fn ab_rules(&self) -> (Vec<AbCond>, Vec<i64>) {
        let picks = self.ab_picks();
        let mut rules: Vec<AbCond> = self.ab_designs().iter().flat_map(design_conds)
            .filter(|c| if c.hometeamid >= 0 { !picks.teams.contains_key(&c.hometeamid) } else { !picks.comps.contains_key(&c.compeid) }).collect();
        rules.extend(picks.comps.iter().map(|(&compeid, p)| AbCond { compeid, hometeamid: -1, pattern: p.clone() }));
        rules.extend(picks.teams.iter().filter(|(_, p)| !p.is_empty()).map(|(&hometeamid, p)| AbCond { compeid: -1, hometeamid, pattern: p.clone() }));
        let generic = picks.teams.iter().filter(|(_, p)| p.is_empty()).map(|(&t, _)| t).collect();
        (rules, generic)
    }

    pub fn ab_assigned(&self) -> Result<AbAssigned> {
        let mut now = AbAssign::default();
        // the last rule of the list wins here: the packs put their real choice after the fallbacks
        for c in parse_config(&self.ab_config().unwrap_or_default()) {
            if c.hometeamid >= 0 { now.teams.insert(c.hometeamid, c.pattern); } else if c.compeid >= 0 { now.comps.insert(c.compeid, c.pattern); }
        }
        let (rules, generic) = self.ab_rules();
        for t in generic { now.teams.remove(&t); }
        for c in rules { if c.hometeamid >= 0 { now.teams.insert(c.hometeamid, c.pattern); } else { now.comps.insert(c.compeid, c.pattern); } }
        Ok(AbAssigned { now, mine: self.ab_picks() })
    }

    /// `kind` "comp" or "team"; `pattern` None forgets the pick, "" (clubs) goes back to the competition's adboard.
    pub fn ab_assign(&self, kind: &str, id: i64, pattern: Option<String>) -> Result<()> {
        let mut picks = self.ab_picks();
        let map = match kind { "comp" => &mut picks.comps, "team" => &mut picks.teams, _ => bail!("tipo de regra inválido") };
        match pattern {
            Some(p) if valid_pick(kind, &p) => { map.insert(id, p); }
            Some(_) => bail!("nome de adboard inválido"),
            None => { map.remove(&id); }
        }
        fs::create_dir_all(self.ab_dir())?;
        fs::write(self.ab_assign_file(), serde_json::to_vec(&picks)?)?;
        self.ab_write_config()?;
        self.ensure_livecpk_root()
    }

    pub(crate) fn ab_reset_assign(&self) -> Result<()> {
        if !self.ab_assign_file().is_file() { return Ok(()); }
        fs::remove_file(self.ab_assign_file())?;
        self.ab_write_config()
    }

    /// Our copy of config.xml: present only while we have a rule of our own or one to take out.
    fn ab_write_config(&self) -> Result<()> {
        let path = self.our_livecpk()?.join(BILL).join("config").join("config.xml");
        let (rules, generic) = self.ab_rules();
        if rules.is_empty() && generic.is_empty() {
            if path.is_file() { fs::remove_file(path)?; }
            return Ok(());
        }
        fs::create_dir_all(path.parent().unwrap())?;
        fs::write(path, merge_config(&self.ab_config()?, &rules, &generic)?)?;
        Ok(())
    }

    /// Deletes an adboard: one of ours, or one a pack installed. There is no way back.
    pub fn ab_delete(&self, name: &str) -> Result<()> {
        if name != safe_name(name) || name.eq_ignore_ascii_case("config") || name == "_" { bail!("nome de adboard inválido"); }
        let ours = self.our_livecpk()?;
        self.ab_cache_models()?;
        if name.starts_with(PREFIX) {
            self.ab_drop_carpets(name, &[])?;
            remove_pattern(&[ours.clone()], &self.ab_roots(), name)?;
            let _ = fs::remove_file(self.ab_dir().join(format!("{name}.json")));
            return self.ab_write_config();
        }
        let roots = self.ab_roots();
        let mine: Vec<PathBuf> = roots.iter().filter(|r| r.join(BILL).join(name).join("movie").is_dir()).cloned().collect();
        if mine.is_empty() { bail!("só dá para apagar adboards instalados fora do jogo ou criados na app"); }
        let others: Vec<PathBuf> = roots.iter().chain([&ours]).cloned().collect();
        remove_pattern(&mine, &others, name)?;
        // one of the game's own under the same name shows up again: its rules stay
        if self.ab_cpk().is_some_and(|c| c.files.keys().any(|k| k.starts_with(&format!("{BILL}/{name}/")))) { return Ok(()); }
        for (i, r) in roots.iter().enumerate() {
            let p = r.join(BILL).join("config").join("config.xml");
            let Ok(b) = fs::read(&p) else { continue };
            let out = without_rules(&b, name);
            if out != b {
                self.backup_once(&p, &format!("adboard-config-{i}.xml"))?;
                fs::write(&p, out)?;
            }
        }
        let mut picks = self.ab_picks();
        picks.comps.retain(|_, p| !p.eq_ignore_ascii_case(name));
        picks.teams.retain(|_, p| !p.eq_ignore_ascii_case(name));
        if self.ab_assign_file().is_file() { fs::write(self.ab_assign_file(), serde_json::to_vec(&picks)?)?; }
        self.ab_write_config()
    }
}

/// The pack patterns new adboards are built from (abModel.ts `SOURCE`).
const MODEL_PATTERNS: [&str; 4] = ["ger_bayern", "bra_botafogo", "bra_seriea", "fifa_worldcup"];

fn walk(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir).into_iter().flatten().flatten().flat_map(|e| if e.path().is_dir() { walk(&e.path()) } else { vec![e.path()] }).collect()
}

/// Every file under `from` to the same place under `to`, leaving out the folder `skip`.
fn copy_tree(from: &Path, to: &Path, skip: &str) -> Result<()> {
    for f in walk(from) {
        let rel = f.strip_prefix(from)?;
        if !skip.is_empty() && rel.starts_with(skip) { continue; }
        let p = to.join(rel);
        if let Some(d) = p.parent() { fs::create_dir_all(d)?; }
        fs::copy(&f, p)?;
    }
    Ok(())
}

/// config.xml without the rules of this pattern (every other byte stays).
fn without_rules(config: &[u8], name: &str) -> Vec<u8> {
    config.split_inclusive(|&c| c == b'\n').filter(|l| !parse_config(&String::from_utf8_lossy(l)).iter().any(|c| c.pattern.eq_ignore_ascii_case(name))).flatten().copied().collect()
}

/// Whether a pattern other than `name`, in any of these roots, asks for a file under `…bill/<name>/`: its XML
/// (`dir` = BILL, `ext` = "xml") or its board models (`dir` = MODELS, textures).
fn used_by_others(roots: &[PathBuf], dir: &str, name: &str) -> bool {
    let needle = format!("bill/{name}/").into_bytes();
    let asks = |p: &Path| fs::read(p).is_ok_and(|b| b.windows(needle.len()).any(|w| w.eq_ignore_ascii_case(&needle)));
    roots.iter().flat_map(|r| fs::read_dir(r.join(dir)).into_iter().flatten().flatten())
        .filter(|e| !e.file_name().to_string_lossy().eq_ignore_ascii_case(name))
        .any(|e| {
            let p = if dir == MODELS { e.path().join("#Win") } else { e.path() };
            fs::read_dir(p).into_iter().flatten().flatten().any(|f| {
                let ext = f.path().extension().map(|x| x.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
                matches!(ext.as_str(), "xml" | "fpk" | "fpkd") && asks(&f.path())
            })
        })
}

/// Removes the folders of a pattern from `from`. What another pattern (looked for in `others`) still uses stays:
/// packs share textures and small XML files between patterns.
fn remove_pattern(from: &[PathBuf], others: &[PathBuf], name: &str) -> Result<()> {
    let shared_xml = used_by_others(others, BILL, name);
    let shared_tex = used_by_others(others, MODELS, name);
    let drop = |p: &Path| -> Result<()> {
        if p.is_dir() { fs::remove_dir_all(p)?; } else if p.is_file() { fs::remove_file(p)?; }
        Ok(())
    };
    for r in from {
        let (bill, model) = (r.join(BILL).join(name), r.join(MODELS).join(name));
        if shared_xml {
            // without its video and its four XML files it is no longer an adboard; the rest may be asked for
            drop(&bill.join("movie"))?;
            for v in ["df", "dr", "nf", "nr"] { drop(&bill.join(format!("{name}_{v}.xml")))?; }
        } else { drop(&bill)?; }
        if shared_tex { drop(&model.join("#Win"))?; } else { drop(&model)?; }
        drop(&r.join(HIT).join(name))?;
    }
    Ok(())
}

/// A pattern folder name; "" only for a club (back to the competition's adboard).
fn valid_pick(kind: &str, p: &str) -> bool { if p.is_empty() { kind == "team" } else { p == safe_name(p) } }

fn design_conds(d: &Value) -> Vec<AbCond> {
    let Some(name) = d["name"].as_str() else { return vec![] };
    d["conds"].as_array().into_iter().flatten().filter_map(|c| {
        let (compeid, hometeamid) = (c["compeid"].as_i64().unwrap_or(-1), c["hometeamid"].as_i64().unwrap_or(-1));
        (compeid >= 0 || hometeamid >= 0).then(|| AbCond { compeid, hometeamid, pattern: name.to_string() })
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn our_rules_go_first_and_last() {
        let base = "<bill>\r\n//x\r\n  <condition compeid=\"9\" hometeamid=\"-1\" pattern=\"a\" />\r\n</bill>\r\n";
        let out = merge_config(base, &[AbCond { compeid: -1, hometeamid: 101, pattern: "kc_a".into() }], &[]).unwrap();
        let p: Vec<String> = parse_config(&out).into_iter().map(|c| c.pattern).collect();
        assert_eq!(p, ["kc_a", "a", "kc_a"]);
    }

    #[test]
    fn the_central_boards_of_the_row_models_can_be_repointed() {
        for (name, mesh, xs) in [("bra_seriea", 0, &[-2.55f32, 2.55][..]), ("fifa_worldcup", 1, &[-5.12, 0.0, 5.12][..])] {
            let at = format!(r"D:\Games\SP Football Life 2027\SiderAddons\livecpk\Adboard_FL26\Asset\model\bg\common\bill\{name}\#Win\{name}.fpk");
            let Ok(mut fpk) = fs::read(at) else { return };
            let before = fpk.clone();
            let targets: Vec<Target> = xs.iter().map(|&x| Target { x, z: -37.9, uv: [0.0, 0.0, 0.2, 0.1] }).collect();
            assert_eq!(patch_some(&mut fpk, mesh, &targets).unwrap(), xs.len(), "{name}");
            let changed = fpk.iter().zip(&before).filter(|(a, b)| a != b).count();
            assert!(changed > 0 && changed <= xs.len() * 4 * 4, "{name}: {changed}");
        }
    }

    #[test]
    fn only_a_club_can_go_back_to_the_competitions_adboard() {
        assert!(valid_pick("team", "") && valid_pick("comp", "eng_premierleague"));
        assert!(!valid_pick("comp", "") && !valid_pick("team", "../x"));
    }

    #[test]
    fn a_clubs_adboard_beats_the_competitions() {
        let base = "<bill>\r\n  <condition compeid=\"-1\" hometeamid=\"101\" pattern=\"ars\" />\r\n  <condition compeid=\"-1\" hometeamid=\"102\" pattern=\"che\" />\r\n</bill>\r\n";
        let pick = AbCond { compeid: 9, hometeamid: -1, pattern: "kc_league".into() };
        let out = merge_config(base, &[pick], &[102]).unwrap();
        let p: Vec<String> = parse_config(&out).into_iter().map(|c| c.pattern).collect();
        // first-wins and last-wins readers both see the club before the league; club 102 lost its rule
        assert_eq!(p, ["ars", "kc_league", "ars", "kc_league", "ars"]);
    }

    #[test]
    fn panels_slide_in_and_loop() {
        let shot = |v: u8, trans: &str| Shot { secs: 1.0, trans: trans.into(), rgb: vec![v; 4 * 3] };
        let c = [Source { w: 4, h: 1, shots: vec![shot(1, "left"), shot(2, "left")] }];
        assert_eq!(duration(&c), 2.0);
        let mut work = vec![vec![0u8; 12]];
        // the right half of the panel goes first in the frame
        let copies = [Copy { src: 0, sx: 2, x: 0, y: 0, w: 2, h: 1 }, Copy { src: 0, sx: 0, x: 2, y: 0, w: 2, h: 1 }];
        let mut at = |t: f64| { let mut f = vec![0; 12]; compose(&mut f, 4, &c, &copies, &mut work, t, 0.5); [f[0], f[3], f[6], f[9]] };
        assert_eq!(at(0.0), [1, 1, 1, 1]);
        assert_eq!(at(1.25), [2, 2, 1, 1]);
        assert_eq!(at(2.25), [1, 1, 2, 2]);
    }

    /// against the pack's real model (skipped without the game)
    #[test]
    fn botafogo_central_board_joins_the_video() {
        let path = r"D:\Games\SP Football Life 2027\SiderAddons\livecpk\Adboard_FL26\Asset\model\bg\common\bill\bra_botafogo\#Win\bra_botafogo.fpk";
        let Ok(mut b) = fs::read(path) else { return };
        patch_centre(&mut b, [[0.0, 0.5, 0.25, 0.25], [0.25, 0.5, 0.25, 0.25]], 1.0).unwrap();
        let (_, data) = fpk_entries(&b).into_iter().find(|(n, _)| n == "myclub_bill_back.fmdl").unwrap();
        let m = crate::game::fmdl::parse_fmdl(data).unwrap();
        assert_eq!(data[m[0].info_at + 4..m[0].info_at + 6], data[m[1].info_at + 4..m[1].info_at + 6]);
        let u = |i: usize| m[0].uvs.chunks(2).map(|c| c[i]).fold((9.0f32, -9.0f32), |a, v| (a.0.min(v), a.1.max(v)));
        assert_eq!((u(0), u(1)), ((0.0, 0.5), (0.5, 0.75)));
    }

    #[test]
    fn deleting_keeps_what_others_use() {
        let root = std::env::temp_dir().join(format!("kc-abdel-{}", std::process::id()));
        let put = |rel: String, body: &str| { let p = root.join(rel); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, body).unwrap(); };
        for n in ["a", "b"] {
            put(format!("{BILL}/{n}/movie/{n}.usm"), "v");
            put(format!("{MODELS}/{n}/#Win/{n}.fpk"), "/Assets/pes16/model/bg/common/bill/a/sourceimages/");
            put(format!("{MODELS}/{n}/sourceimages/t.ftex"), "t");
        }
        let roots = [root.clone()];
        remove_pattern(&roots, &roots, "a").unwrap();
        assert!(!root.join(BILL).join("a").exists() && !root.join(MODELS).join("a/#Win").exists());
        assert!(root.join(MODELS).join("a/sourceimages/t.ftex").is_file(), "b still shows a's texture");
        remove_pattern(&roots, &roots, "b").unwrap();
        assert!(!root.join(MODELS).join("b").exists() && !root.join(BILL).join("b").exists());
        fs::remove_dir_all(&root).unwrap();
        let config = b"<bill>\r\n//\xff pattern=\"a\"\r\n  <condition compeid=\"9\" pattern=\"a\" />\r\n  <condition compeid=\"2\" pattern=\"b\" />\r\n</bill>";
        assert_eq!(without_rules(config, "A"), b"<bill>\r\n//\xff pattern=\"a\"\r\n  <condition compeid=\"2\" pattern=\"b\" />\r\n</bill>".to_vec());
    }

    #[test]
    fn half_floats_round_trip() {
        assert_eq!([0.0, 0.5, 1.0, 0.25].map(crate::game::fmdl::to_half), [0, 0x3800, 0x3c00, 0x3400]);
    }
}
