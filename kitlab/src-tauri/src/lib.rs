//! PES Kit Creator – Tauri core. Commands mirror `src/shared/ipc.ts` (window.kc); the JS shim in `src/kc.ts`
//! maps each camelCase method to the snake_case command here. Large binary payloads travel as raw IPC bodies.
pub mod fonts;
pub mod game;
pub mod kitlab;
pub mod pes6;
pub mod store;
mod ffmpeg;
pub mod comps;
pub mod sb;
pub mod adboard;

use game::fmdl::{parse_fmdl, MeshData};
use game::index::GameIndex;
use game::kitserver::read_text;
use game::tex::{decode_dds, decode_ftex};
use game::teams::{emblem_path, kit_tex_name, load_teams, TeamInfo, KIT_TEX_DIR};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use store::{b64, ExportResult, FolderMap, KitFolder, MapLine, Remap, SnapshotInfo, StoredTeam, Store, TeamExport};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

type R<T> = Result<T, String>;
fn e2s<E: std::fmt::Display>(e: E) -> String { e.to_string() }

pub struct AppState {
    data_dir: PathBuf,
    settings: Mutex<Value>,
    gi: Mutex<Option<Arc<RwLock<GameIndex>>>>,
    teams: Mutex<Vec<TeamInfo>>,
}

impl AppState {
    fn gi(&self) -> R<Arc<RwLock<GameIndex>>> {
        self.gi.lock().unwrap().clone().ok_or_else(|| "Escolhe primeiro a pasta do jogo".to_string())
    }
    fn store(&self) -> R<Store> { Ok(Store { data_dir: self.data_dir.clone(), gi: self.gi()? }) }
    fn save_settings(&self) -> R<()> {
        let s = self.settings.lock().unwrap().clone();
        fs::write(self.data_dir.join("settings.json"), serde_json::to_vec_pretty(&s).map_err(e2s)?).map_err(e2s)
    }
}

fn data_dir() -> PathBuf {
    let base = std::env::var_os("KC_DATA").map(PathBuf::from).unwrap_or_else(|| {
        if cfg!(debug_assertions) {
            return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        }
        let exe = std::env::current_exe().unwrap_or_default();
        let exe_dir = exe.parent().map(Path::to_path_buf).unwrap_or_default();
        if exe_dir.join("KitCreatorData").is_dir() {
            return exe_dir;
        }
        std::env::var_os("APPDATA")
            .map(|a| PathBuf::from(a).join("PES6EZKitmaker"))
            .unwrap_or(exe_dir)
    });
    let d = base.join("KitCreatorData");
    let _ = fs::create_dir_all(&d);
    d
}

fn auto_discover_pes6_root() -> Option<PathBuf> {
    for drive in ['D', 'C', 'E', 'F', 'G'] {
        for sub in ["", "Games", "Juegos", "KONAMI", "Program Files (x86)\\KONAMI"] {
            let base = if sub.is_empty() {
                PathBuf::from(format!("{drive}:\\"))
            } else {
                PathBuf::from(format!("{drive}:\\{sub}"))
            };
            let Ok(rd) = fs::read_dir(&base) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir()
                    && pes6::gdb::child_file(&p, "PES6.exe").is_some()
                    && pes6::gdb::find_gdb_dir(&p).is_some()
                {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Standard logo library folders (KitCreatorData/library/…).
const LOGO_DIRS: [&str; 4] = ["Logos", "Brands", "Badges", "Sponsors"];

fn load_settings(dir: &Path) -> Value {
    let mut s: Value = fs::read(dir.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({}));
    let o = s.as_object_mut().unwrap();
    o.entry("logoFolders").or_insert(json!([]));
    o.entry("defaultFormat").or_insert(json!("DXT5"));
    o.entry("exportSize").or_insert(json!(1024));
    o.entry("lang").or_insert(json!("en"));
    o.entry("autoUpdateCheck").or_insert(json!(false));
    if o.get("gameRoot").and_then(|v| v.as_str()).map(|s| s.is_empty()).unwrap_or(true) {
        if let Some(found) = auto_discover_pes6_root() {
            o.insert("gameRoot".into(), json!(found.to_string_lossy()));
            let _ = fs::write(dir.join("settings.json"), serde_json::to_vec_pretty(&Value::Object(o.clone())).unwrap_or_default());
        }
    }
    if o["logoFolders"].as_array().map(|a| a.is_empty()).unwrap_or(true) {
        let mut f = vec![];
        for p in ["C:/AI Projects/FLLeagueMOD/LOGOS", "C:/AI Projects/FLLeagueMOD/MARCAS"] { if Path::new(p).exists() { f.push(json!(p)); } }
        for n in LOGO_DIRS {
            let p = dir.join("library").join(n);
            let _ = fs::create_dir_all(&p);
            f.push(json!(p.to_string_lossy()));
        }
        o.insert("logoFolders".into(), json!(f));
    }
    // library folders of another KitCreatorData (e.g. copied settings from the old app): bring their files into ours
    let lib = dir.join("library");
    let mut changed = false;
    let fixed: Vec<Value> = o["logoFolders"].as_array().cloned().unwrap_or_default().into_iter().map(|v| {
        let Some(p) = v.as_str() else { return v };
        let path = PathBuf::from(p);
        let norm = p.replace('/', "\\").to_lowercase();
        let ours = lib.to_string_lossy().replace('/', "\\").to_lowercase();
        if !norm.contains("\\kitcreatordata\\library\\") || norm.starts_with(&ours) { return v }
        let Some(name) = path.file_name() else { return v };
        let dest = lib.join(name);
        fn copy_dir(a: &Path, b: &Path) {
            let _ = fs::create_dir_all(b);
            if let Ok(rd) = fs::read_dir(a) {
                for e in rd.flatten() {
                    let (s, t) = (e.path(), b.join(e.file_name()));
                    if s.is_dir() { copy_dir(&s, &t) } else if !t.exists() { let _ = fs::copy(&s, &t); }
                }
            }
        }
        copy_dir(&path, &dest);
        changed = true;
        json!(dest.to_string_lossy())
    }).collect();
    // library folders renamed (2026-11-14): Marcas → Brands, Patrocinadores → Sponsors, plus Badges; folders that no
    // longer exist are dropped and the standard ones that exist are always listed
    let mut fixed: Vec<Value> = fixed.into_iter().filter_map(|v| {
        let p = PathBuf::from(v.as_str()?);
        let renamed = match p.file_name().and_then(|n| n.to_str()) { Some("Marcas") => Some("Brands"), Some("Patrocinadores") => Some("Sponsors"), _ => None };
        let p = match renamed { Some(n) if p.parent().map(|d| d.join(n).exists()).unwrap_or(false) => { changed = true; p.parent().unwrap().join(n) } _ => p };
        if !p.exists() { changed = true; return None }
        Some(json!(p.to_string_lossy()))
    }).collect();
    for n in LOGO_DIRS {
        let p = lib.join(n);
        let listed = fixed.iter().any(|v| v.as_str().map(|x| PathBuf::from(x) == p).unwrap_or(false));
        if p.exists() && !listed { fixed.push(json!(p.to_string_lossy())); changed = true }
    }
    if changed {
        o.insert("logoFolders".into(), json!(fixed));
        let _ = fs::write(dir.join("settings.json"), serde_json::to_vec_pretty(&s).unwrap_or_default());
    }
    s
}

fn progress(app: &AppHandle, m: &str) { let _ = app.emit("kc:progress", m.to_string()); }

/// [u32 width][u32 height][rgba…]; empty = null
fn rgba_response(w: u32, h: u32, data: Vec<u8>) -> Response {
    let mut out = Vec::with_capacity(8 + data.len());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend(data);
    Response::new(out)
}

/// Raw request body: [u32 headerLen][header JSON][blob…]; header.blobs = lengths.
fn unpack(body: &[u8]) -> R<(Value, Vec<&[u8]>)> {
    if body.len() < 4 { return Err("pedido vazio".into()); }
    let hl = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    let header: Value = serde_json::from_slice(&body[4..4 + hl]).map_err(e2s)?;
    let mut blobs = vec![];
    let mut p = 4 + hl;
    for l in header["blobs"].as_array().cloned().unwrap_or_default() {
        let l = l.as_u64().unwrap_or(0) as usize;
        blobs.push(&body[p..p + l]);
        p += l;
    }
    Ok((header, blobs))
}
fn raw_body<'a>(req: &'a Request<'_>) -> R<&'a [u8]> {
    match req.body() { InvokeBody::Raw(b) => Ok(b), _ => Err("corpo binário em falta".into()) }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(e2s)?
}

// ---------------------------------------------------------------- settings / dialogs
#[tauri::command]
fn get_settings(st: State<AppState>) -> Value { st.settings.lock().unwrap().clone() }

#[tauri::command]
fn get_version(app: AppHandle) -> String { app.package_info().version.to_string() }

#[tauri::command]
fn save_settings(st: State<AppState>, s: Value) -> R<Value> {
    {
        let mut cur = st.settings.lock().unwrap();
        if let (Some(c), Some(n)) = (cur.as_object_mut(), s.as_object()) { for (k, v) in n { c.insert(k.clone(), v.clone()); } }
    }
    st.save_settings()?;
    Ok(st.settings.lock().unwrap().clone())
}

#[tauri::command]
async fn pick_folder(app: AppHandle, title: Option<String>) -> R<Option<String>> {
    blocking(move || {
        if let Some(p) = std::env::var_os("KC_PICK_FOLDER") { let _ = fs::create_dir_all(&p); return Ok(Some(p.to_string_lossy().into_owned())); }
        let mut d = app.dialog().file();
        if let Some(t) = title { d = d.set_title(t); }
        Ok(d.blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
    }).await
}

#[derive(serde::Deserialize)]
struct Filter { name: String, extensions: Vec<String> }

#[tauri::command]
async fn pick_files(app: AppHandle, filters: Vec<Filter>, multi: Option<bool>) -> R<Vec<String>> {
    blocking(move || {
        if let Some(p) = std::env::var_os("KC_PICK_FILE") { return Ok(vec![p.to_string_lossy().into_owned()]); }
        let mut d = app.dialog().file();
        for f in &filters { let ex: Vec<&str> = f.extensions.iter().map(String::as_str).collect(); d = d.add_filter(&f.name, &ex); }
        let paths = if multi.unwrap_or(false) { d.blocking_pick_files().unwrap_or_default() } else { d.blocking_pick_file().into_iter().collect() };
        Ok(paths.into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect())
    }).await
}

/// Automated UI runs (see scripts/ui-verify): KC_SAVE_DIR makes every "save as" write into that folder without the dialog,
/// KC_PICK_FILE makes every "open file" pick that one file, KC_PICK_FOLDER every "pick a folder".
fn save_dialog(app: &AppHandle, name: &str) -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("KC_SAVE_DIR") { return Some(PathBuf::from(d).join(name)); }
    app.dialog().file().set_file_name(name).blocking_save_file().and_then(|p| p.into_path().ok())
}

#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> R<Option<String>> {
    let (h, blobs) = unpack(raw_body(&request)?)?;
    let name = h["name"].as_str().unwrap_or("file").to_string();
    let data = blobs.first().map(|b| b.to_vec()).unwrap_or_default();
    blocking(move || {
        let Some(mut p) = save_dialog(&app, &name) else { return Ok(None) };
        // the user may type a name without extension: keep the one of the suggested name (.png, .csv, ...)
        if p.extension().is_none() { if let Some(x) = std::path::Path::new(&name).extension() { p.set_extension(x); } }
        fs::write(&p, data).map_err(e2s)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}

// ---------------------------------------------------------------- layered PSD of one garment (guides on their own layer)
/// Writes a 2048 × 2048 PSD from the layers of the request: header { name, layers: [{ name, blob }] }, bottom one first.
#[tauri::command]
async fn save_psd(app: AppHandle, request: Request<'_>) -> R<Option<String>> {
    let (h, blobs) = unpack(raw_body(&request)?)?;
    let name = h["name"].as_str().unwrap_or("file.psd").to_string();
    let mut layers = vec![];
    for l in h["layers"].as_array().cloned().unwrap_or_default() {
        let blob = blobs.get(l["blob"].as_u64().unwrap_or(0) as usize).ok_or("camada em falta")?;
        if blob.len() != 2048 * 2048 * 4 { return Err("camada com tamanho errado".into()); }
        layers.push(game::psd::Layer { name: l["name"].as_str().unwrap_or("Layer").to_string(), group: String::new(), left: 0, top: 0, width: 2048, height: 2048, rgba: blob.to_vec() });
    }
    blocking(move || {
        let Some(mut p) = save_dialog(&app, &name) else { return Ok(None) };
        let xcf = p.extension().map_or(name.to_ascii_lowercase().ends_with(".xcf"), |x| x.eq_ignore_ascii_case("xcf"));
        if p.extension().is_none() { p.set_extension(if xcf { "xcf" } else { "psd" }); }
        fs::write(&p, if xcf { game::xcf::write(2048, 2048, &layers) } else { game::psd::write(2048, 2048, &layers) }).map_err(e2s)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}

/// A GIMP file flattened onto 2048 × 2048 (GIMP does the reading), without the layer called `skip` and without hidden layers.
#[tauri::command]
async fn read_xcf_flat(path: String, skip: String) -> R<Response> {
    blocking(move || {
        let png = std::env::temp_dir().join(format!("kitlab-xcf-{}.png", std::process::id()));
        game::gimp::xcf_to_png(Path::new(&path), &skip, &png).map_err(e2s)?;
        let img = image::open(&png).map_err(e2s)?;
        let _ = fs::remove_file(&png);
        let img = if img.width() == 2048 && img.height() == 2048 { img } else { img.resize_exact(2048, 2048, image::imageops::FilterType::Lanczos3) };
        Ok(rgba_response(2048, 2048, img.to_rgba8().into_raw()))
    }).await
}

/// A PSD flattened onto 2048 × 2048: the layers that are visible, bottom to top, except the one called `skip` (the guides).
#[tauri::command]
async fn read_psd_flat(path: String, skip: String) -> R<Response> {
    blocking(move || {
        let len = fs::metadata(&path).map_err(e2s)?.len();
        if len > 400_000_000 { return Err("Ficheiro demasiado grande".into()); }
        let layers = game::psd::read_visible(&fs::read(&path).map_err(e2s)?).map_err(e2s)?;
        let mut out = vec![0u8; 2048 * 2048 * 4];
        for (l, visible) in layers {
            if !visible || l.name.trim().eq_ignore_ascii_case(skip.trim()) { continue; }
            for y in 0..l.height as i64 {
                let ty = y + l.top as i64;
                if !(0..2048).contains(&ty) { continue; }
                for x in 0..l.width as i64 {
                    let tx = x + l.left as i64;
                    if !(0..2048).contains(&tx) { continue; }
                    let s = ((y as usize) * l.width as usize + x as usize) * 4;
                    let d = ((ty as usize) * 2048 + tx as usize) * 4;
                    let sa = l.rgba[s + 3] as f32 / 255.0;
                    if sa <= 0.0 { continue; }
                    let da = out[d + 3] as f32 / 255.0;
                    let oa = sa + da * (1.0 - sa);
                    for k in 0..3 { out[d + k] = ((l.rgba[s + k] as f32 * sa + out[d + k] as f32 * da * (1.0 - sa)) / oa).round() as u8; }
                    out[d + 3] = (oa * 255.0).round() as u8;
                }
            }
        }
        Ok(rgba_response(2048, 2048, out))
    }).await
}

// ---------------------------------------------------------------- texture analyser (split a kit texture into colour layers)
#[tauri::command]
async fn analyze_texture(data_url: String, opts: Option<game::analyze::Opts>) -> R<Value> {
    blocking(move || {
        let (_, body) = data_url.split_once(',').ok_or("Imagem inválida")?;
        let bytes = kitlab::b64_decode(body).ok_or("Imagem corrompida")?;
        let img = image::load_from_memory(&bytes).map_err(e2s)?.to_rgba8();
        let (w, h) = (img.width() as usize, img.height() as usize);
        let a = game::analyze::analyze(img.as_raw(), w, h, &opts.unwrap_or_default())?;
        serde_json::to_value(a).map_err(e2s)
    }).await
}

#[tauri::command]
async fn vectorize_mask(data_url: String, opts: Option<game::vectorize::VOpts>) -> R<Value> {
    blocking(move || {
        let (_, body) = data_url.split_once(',').ok_or("Imagem inválida")?;
        let bytes = kitlab::b64_decode(body).ok_or("Imagem corrompida")?;
        let img = image::load_from_memory(&bytes).map_err(e2s)?.to_rgba8();
        let (w, h) = (img.width() as usize, img.height() as usize);
        let mask: Vec<bool> = img.as_raw().chunks_exact(4).map(|p| p[3] >= 128).collect();
        let paths = game::vectorize::vectorize(&mask, w, h, &opts.unwrap_or_default());
        Ok(json!({ "width": w, "paths": paths }))
    }).await
}

// ---------------------------------------------------------------- .kitlab (shareable kit file)
#[tauri::command]
async fn export_kitlab(app: AppHandle, name: String, manifest: String, assets: Vec<kitlab::AssetIn>, previews: Vec<kitlab::AssetIn>) -> R<Option<String>> {
    blocking(move || {
        let zip = kitlab::build(&manifest, &assets)?;
        let Some(mut p) = (match std::env::var_os("KC_SAVE_DIR") { Some(d) => Some(PathBuf::from(d).join(&name)), None => app.dialog().file().set_file_name(&name).add_filter("PES KitLab", &["kitlab"]).blocking_save_file().and_then(|p| p.into_path().ok()) }) else { return Ok(None) };
        if p.extension().is_none() { p.set_extension("kitlab"); }
        if !previews.is_empty() { p = kitlab::in_team_folder(&p, &manifest)?; }
        fs::write(&p, zip).map_err(e2s)?;
        kitlab::write_previews(&p, &previews)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}

#[tauri::command]
async fn read_kitlab(path: String) -> R<Value> {
    blocking(move || {
        let len = fs::metadata(&path).map_err(e2s)?.len();
        if len > kitlab::MAX_TOTAL { return Err("Ficheiro demasiado grande".into()); }
        kitlab::read(&fs::read(&path).map_err(e2s)?)
    }).await
}

/// A `.kitlab` dropped on the window (its bytes; the webview gives no path).
#[tauri::command]
async fn read_kitlab_bytes(request: Request<'_>) -> R<Value> {
    let body = raw_body(&request)?.to_vec();
    blocking(move || kitlab::read(&body)).await
}

// ---------------------------------------------------------------- game
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameStatus {
    root: String,
    exe: Option<String>,
    sider_dir: Option<String>,
    kits_root: Option<String>,
    option_file: Option<String>,
    livecpk_roots: Vec<String>,
    team_count: usize,
}

#[tauri::command]
async fn open_game(app: AppHandle, root: String) -> R<GameStatus> {
    let a2 = app.clone();
    blocking(move || {
        let st = a2.state::<AppState>();
        progress(&a2, "A abrir o jogo…");
        let p = |m: &str| progress(&a2, m);
        let explicit_of = st.settings.lock().unwrap()["optionFile"].as_str().map(String::from);
        let gi = GameIndex::build_with_of(Path::new(&root), &st.data_dir.join("index.json"), explicit_of.as_deref(), &p).map_err(e2s)?;
        progress(&a2, "A ler equipas…");
        let teams = load_teams(&gi).map_err(e2s)?;
        let s = |p: &Option<PathBuf>| p.as_ref().map(|x| x.to_string_lossy().into_owned());
        let status = GameStatus {
            root: gi.paths.root.to_string_lossy().into(),
            exe: s(&gi.paths.exe),
            sider_dir: s(&gi.paths.sider_dir),
            kits_root: s(&gi.paths.kits_root),
            option_file: s(&gi.paths.option_file),
            livecpk_roots: gi.paths.livecpk_roots.iter().map(|x| x.to_string_lossy().into_owned()).collect(),
            team_count: teams.len(),
        };
        *st.gi.lock().unwrap() = Some(Arc::new(RwLock::new(gi)));
        *st.teams.lock().unwrap() = teams;
        st.settings.lock().unwrap()["gameRoot"] = json!(root);
        st.save_settings()?;
        progress(&a2, "");
        Ok(status)
    }).await
}

#[tauri::command]
async fn list_teams(app: AppHandle) -> R<Vec<TeamInfo>> {
    blocking(move || {
        let st = app.state::<AppState>();
        let cached = st.teams.lock().unwrap().clone();
        if !cached.is_empty() {
            return Ok(cached);
        }
        if let Ok(gi) = st.gi() {
            let t = load_teams(&gi.read().unwrap()).map_err(e2s)?;
            *st.teams.lock().unwrap() = t.clone();
            return Ok(t);
        }
        Ok(vec![])
    }).await
}

fn find_pes6_team_slot(st: &AppState, team_id: u32, slot: &str) -> Option<pes6::gdb::Pes6SlotDisk> {
    let gi = st.gi().ok()?;
    let kr = gi.read().unwrap().paths.kits_root.clone()?;
    let folder = st.teams.lock().unwrap().iter().find(|t| t.id == team_id).and_then(|t| t.kit_folder.clone())?;
    let team_dir = kr.join(folder.replace('/', "\\"));
    let slots = pes6::gdb::read_pes6_team_folder(&team_dir);
    slots.into_iter().find(|s| s.kitlab_slot == slot || s.pes6_folder.eq_ignore_ascii_case(slot))
}

fn read_kit_file(st: &AppState, team_id: u32, slot: &str, part: &str) -> R<Option<Vec<u8>>> {
    let Some(sd) = find_pes6_team_slot(st, team_id, slot) else { return Ok(None) };
    let path = match part {
        "kit" => sd.kit_image,
        "back" => sd.back_numbers,
        "leg" => sd.shorts_numbers,
        "name" => sd.name_font,
        _ => None,
    };
    Ok(path.and_then(|p| fs::read(p).ok()))
}

// ---------------------------------------------------------------- thumbnail cache (KitCreatorData\thumbs\<name>.png + <name>.stamp)
fn thumb_path(st: &AppState, name: &str, ext: &str) -> PathBuf {
    let safe: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
    st.data_dir.join("thumbs").join(format!("{safe}.{ext}"))
}

/// What the kit texture of a team slot comes from (kit-server file or game CPK) and when it last changed: the cached thumbnail is valid while it stays the same.
#[tauri::command]
fn thumb_stamp(st: State<AppState>, team_id: u32, slot: String) -> String {
    let s = st.teams.lock().unwrap().iter().find(|t| t.id == team_id).and_then(|t| t.slots.iter().find(|x| x.slot == slot)).cloned();
    if let Some(s) = s.filter(|s| s.source == "kitserver") {
        if let Some(m) = s.file.as_ref().and_then(|f| fs::metadata(f).ok()) {
            return format!("k{}:{}", m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0));
        }
    }
    match st.gi() { Ok(gi) => gi.read().unwrap().origin_stamp(&format!("{KIT_TEX_DIR}{}.ftex", kit_tex_name(team_id, &slot))), Err(_) => String::new() }
}

#[tauri::command]
fn thumb_get(st: State<AppState>, name: String, stamp: String) -> Response {
    let ok = fs::read_to_string(thumb_path(&st, &name, "stamp")).map(|s| s == stamp).unwrap_or(false);
    Response::new(if ok { fs::read(thumb_path(&st, &name, "webp")).unwrap_or_default() } else { vec![] })
}

#[tauri::command]
fn thumb_put(st: State<AppState>, request: Request<'_>) -> R<()> {
    let (h, blobs) = unpack(raw_body(&request)?)?;
    let (name, stamp) = (h["name"].as_str().unwrap_or(""), h["stamp"].as_str().unwrap_or(""));
    let Some(png) = blobs.first() else { return Ok(()) };
    if name.is_empty() { return Ok(()); }
    let dir = st.data_dir.join("thumbs");
    fs::create_dir_all(&dir).map_err(e2s)?;
    // once per run: the first cache files were named .png (the bytes were already WebP, or 512 px PNG from an earlier build): they are drawn again as .webp
    static CLEANED: std::sync::Once = std::sync::Once::new();
    CLEANED.call_once(|| { if let Ok(rd) = fs::read_dir(&dir) { for e in rd.flatten() { if e.path().extension().map_or(false, |x| x == "png") { let _ = fs::remove_file(e.path()); } } } });
    fs::write(thumb_path(&st, &name, "webp"), png).map_err(e2s)?;
    fs::write(thumb_path(&st, &name, "stamp"), stamp).map_err(e2s)
}

/// Teams grouped by identical number textures (back, chest, leg, name of the first kit): the picker shows one entry per group.
#[tauri::command]
async fn list_number_groups(app: AppHandle) -> R<Vec<Vec<u32>>> {
    blocking(move || {
        use std::hash::{Hash, Hasher};
        let st = app.state::<AppState>();
        let ids: Vec<u32> = st.teams.lock().unwrap().iter().filter(|t| t.slots.iter().any(|s| s.slot == "p1")).map(|t| t.id).collect();
        let mut by_hash: HashMap<u64, usize> = HashMap::new();
        let mut groups: Vec<Vec<u32>> = vec![];
        for id in ids {
            let mut h = std::collections::hash_map::DefaultHasher::new();
            let mut any = false;
            for part in ["back", "chest", "leg", "name"] {
                let b = read_kit_file(&st, id, "p1", part)?;
                any |= b.is_some();
                b.hash(&mut h);
            }
            if !any { continue; }
            match by_hash.get(&h.finish()) { Some(&g) => groups[g].push(id), None => { by_hash.insert(h.finish(), groups.len()); groups.push(vec![id]); } }
        }
        Ok(groups)
    }).await
}

fn downscale_mip(mut rgba: Vec<u8>, mut w: u32, mut h: u32, mip: u32) -> (u32, u32, Vec<u8>) {
    for _ in 0..mip {
        if w <= 64 || h <= 64 {
            break;
        }
        let (d, nw, nh) = game::tex::downscale(&rgba, w as usize, h as usize);
        rgba = d;
        w = nw as u32;
        h = nh as u32;
    }
    (w, h, rgba)
}

#[tauri::command]
async fn read_kit_texture(app: AppHandle, team_id: u32, slot: String, part: String, mip: u32) -> R<Response> {
    blocking(move || {
        let st = app.state::<AppState>();
        let Some(sd) = find_pes6_team_slot(&st, team_id, &slot) else {
            return Ok(Response::new(vec![]));
        };
        if part == "kit" {
            let Some((w, h, pes6_rgba)) = pes6::gdb::load_pes6_slot_rgba(&sd) else {
                return Ok(Response::new(vec![]));
            };
            let target_sz = (2048u32 >> mip.min(4)).max(128);
            let kit21 = pes6::uv_conv::pes6_to_kit21_rgba_sized(&pes6_rgba, w, h, target_sz);
            return Ok(rgba_response(target_sz, target_sz, kit21));
        }
        let file = match part.as_str() {
            "back" => sd.back_numbers,
            "leg" => sd.shorts_numbers,
            "name" => sd.name_font,
            _ => None,
        };
        let Some(p) = file else { return Ok(Response::new(vec![])) };
        let Ok(img) = image::open(&p).map(|i| i.to_rgba8()) else {
            return Ok(Response::new(vec![]));
        };
        if part == "name" {
            let out = pes6::fonts_4bit::pes6_font_to_kitlab_rgba(img.as_raw(), img.width(), img.height());
            Ok(rgba_response(2048, 512, out))
        } else {
            let out = pes6::fonts_4bit::pes6_numbers_to_kitlab_rgba(img.as_raw(), img.width(), img.height());
            Ok(rgba_response(2048, 256, out))
        }
    }).await
}

#[tauri::command]
async fn read_emblem(app: AppHandle, team_id: u32) -> R<Response> {
    blocking(move || {
        let gi = app.state::<AppState>().gi()?;
        let g = gi.read().unwrap();
        if let Some(gdb) = &g.paths.gdb_dir {
            for p in [
                gdb.join("PESLab6").join("emblems").join(format!("{team_id}.png")),
                gdb.join("emblems").join(format!("{team_id}.png")),
            ] {
                if let Ok(b) = fs::read(&p) {
                    return Ok(Response::new(b));
                }
            }
        }
        if (64..=203).contains(&team_id) {
            if let Some(of) = &g.pes6_of {
                if let Some((w, h, rgba)) = of.club_emblem_rgba((team_id - 64) as usize) {
                    if let Ok(png) = store::encode_png(&rgba, w, h) {
                        return Ok(Response::new(png));
                    }
                }
            }
        }
        Ok(Response::new(vec![]))
    }).await
}

#[tauri::command]
async fn read_model(app: AppHandle, name: String) -> R<Vec<MeshData>> {
    blocking(move || {
        let gi = app.state::<AppState>().gi()?;
        let inner = if name.starts_with("Asset/") { name } else { format!("Asset/model/character/uniform/{name}") };
        let b = gi.read().unwrap().read(&inner);
        Ok(b.and_then(|b| parse_fmdl(&b).ok()).unwrap_or_default())
    }).await
}

#[tauri::command]
fn list_collars(_st: State<AppState>) -> R<Vec<u32>> {
    Ok((1..=133).collect())
}

#[derive(Serialize, Clone, Default)]
struct NumberSet { id: String, label: String, #[serde(skip_serializing_if = "Option::is_none")] back: Option<String>, #[serde(skip_serializing_if = "Option::is_none")] leg: Option<String>, #[serde(skip_serializing_if = "Option::is_none")] name: Option<String> }

#[tauri::command]
async fn list_number_sets(app: AppHandle) -> R<Vec<NumberSet>> {
    blocking(move || {
        let gi = app.state::<AppState>().gi()?;
        let Some(root) = gi.read().unwrap().paths.kits_root.clone() else { return Ok(vec![]) };
        let re = Regex::new(r"(?i)^(.+?)_(back|leg|name)\.ftex$").unwrap();
        let skip = Regex::new(r"(?i)^u\d+[pg]\d+").unwrap();
        let mut sets: BTreeMap<String, NumberSet> = BTreeMap::new();
        fn walk(dir: &Path, depth: u32, f: &mut dyn FnMut(&Path)) {
            if depth > 5 { return; }
            let Ok(rd) = fs::read_dir(dir) else { return };
            for e in rd.flatten() { let p = e.path(); if p.is_dir() { walk(&p, depth + 1, f) } else { f(&p) } }
        }
        walk(&root, 0, &mut |p| {
            let n = p.file_name().unwrap_or_default().to_string_lossy();
            let Some(m) = re.captures(&n) else { return };
            if skip.is_match(&m[1]) { return; }
            let key = m[1].to_lowercase();
            let s = sets.entry(key.clone()).or_insert_with(|| NumberSet { id: key, label: m[1].to_string(), ..Default::default() });
            let ps = Some(p.to_string_lossy().into_owned());
            match m[2].to_lowercase().as_str() { "back" if s.back.is_none() => s.back = ps, "leg" if s.leg.is_none() => s.leg = ps, "name" if s.name.is_none() => s.name = ps, _ => {} }
        });
        let mut v: Vec<NumberSet> = sets.into_values().filter(|s| s.back.is_some() || s.name.is_some()).collect();
        v.sort_by_key(|s| s.label.to_lowercase());
        // sets under different names with the very same files are one
        let mut seen = std::collections::HashSet::new();
        v.retain(|s| {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            for p in [&s.back, &s.leg, &s.name] { p.as_ref().and_then(|p| fs::read(p).ok()).hash(&mut h); }
            seen.insert(h.finish())
        });
        Ok(v)
    }).await
}

// ---------------------------------------------------------------- files / library
/// Font families installed on the PC (system + per-user folders).
#[tauri::command]
async fn list_fonts() -> R<Vec<String>> {
    blocking(|| Ok(fonts::list_fonts())).await
}

#[tauri::command]
async fn user_font_files() -> R<Vec<(String, bool, String)>> {
    blocking(|| Ok(fonts::user_font_files())).await
}

#[tauri::command]
async fn read_file(path: String) -> R<Response> {
    blocking(move || fs::read(&path).map(Response::new).map_err(e2s)).await
}

#[tauri::command]
async fn decode_image_file(path: String) -> R<Response> {
    blocking(move || {
        let b = fs::read(&path).map_err(e2s)?;
        let ext = Path::new(&path).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        let img = match ext.as_str() {
            "ftex" => decode_ftex(&b, 0).ok(),
            "dds" => decode_dds(&b).ok(),
            _ => image::load_from_memory(&b).ok().map(|i| { let i = i.to_rgba8(); game::tex::Rgba { width: i.width(), height: i.height(), data: i.into_raw() } }),
        };
        Ok(img.map(|i| rgba_response(i.width, i.height, i.data)).unwrap_or_else(|| Response::new(vec![])))
    }).await
}

#[tauri::command]
async fn fetch_url(url: String) -> R<Response> {
    blocking(move || {
        if !(url.starts_with("http://") || url.starts_with("https://")) { return Err("URL inválido".into()); }
        let r = ureq::get(&url).set("User-Agent", "KitCreator/0.2").call().map_err(|e| format!("Erro ao descarregar: {e}"))?;
        let mime = r.header("content-type").unwrap_or("").to_string();
        let mut data = vec![];
        use std::io::Read;
        r.into_reader().take(30 * 1024 * 1024 + 1).read_to_end(&mut data).map_err(e2s)?;
        if data.len() > 30 * 1024 * 1024 { return Err("Ficheiro demasiado grande".into()); }
        let mut out = (mime.len() as u32).to_le_bytes().to_vec();
        out.extend_from_slice(mime.as_bytes());
        out.extend(data);
        Ok(Response::new(out))
    }).await
}

// ---------------------------------------------------------------- updates (GitHub releases)
const UPDATE_API: &str = "https://api.github.com/repos/bacoinz/PES-KitLab/releases/latest";
const UPDATE_PREFIX: &str = "https://github.com/bacoinz/PES-KitLab/releases/download/";

#[derive(Serialize)]
struct UpdateInfo { version: String, url: String, notes: String, size: u64 }

fn ver_parts(v: &str) -> Vec<u32> { v.trim().trim_start_matches(['v', 'V']).split('.').map(|p| p.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0)).collect() }
fn ver_newer(a: &str, b: &str) -> bool {
    let (x, y) = (ver_parts(a), ver_parts(b));
    for i in 0..x.len().max(y.len()) {
        let (p, q) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0));
        if p != q { return p > q }
    }
    false
}

/// Newest release with a portable exe, if it is newer than this version. `auto` = the check at start-up
/// (skipped in the automated UI runs).
#[tauri::command]
async fn check_update(app: AppHandle, _auto: Option<bool>) -> R<Option<UpdateInfo>> {
    if std::env::var_os("KC_UPDATE_URL").is_none() {
        return Ok(None);
    }
    let cur = app.package_info().version.to_string();
    blocking(move || {
        let api = std::env::var("KC_UPDATE_URL").unwrap_or_else(|_| UPDATE_API.to_string());
        let agent = ureq::AgentBuilder::new().timeout_connect(std::time::Duration::from_secs(8)).timeout(std::time::Duration::from_secs(20)).build();
        let body = agent.get(&api).set("User-Agent", "PES-KitLab-updater").set("Accept", "application/vnd.github+json").call()
            .map_err(|e| format!("Não foi possível verificar atualizações: {e}"))?.into_string().map_err(e2s)?;
        let rel: Value = serde_json::from_str(&body).map_err(e2s)?;
        let tag = rel["tag_name"].as_str().unwrap_or("").to_string();
        if tag.is_empty() || !ver_newer(&tag, &cur) { return Ok(None) }
        let asset = rel["assets"].as_array().and_then(|a| a.iter().find(|x| x["name"].as_str().map(|n| n.to_lowercase().ends_with("-portable.exe")).unwrap_or(false)));
        let Some(asset) = asset else { return Ok(None) };
        Ok(Some(UpdateInfo {
            version: tag.trim_start_matches(['v', 'V']).to_string(),
            url: asset["browser_download_url"].as_str().unwrap_or("").to_string(),
            notes: rel["body"].as_str().unwrap_or("").to_string(),
            size: asset["size"].as_u64().unwrap_or(0),
        }))
    }).await
}

/// Downloads the new exe next to the running one, then a hidden helper waits for this process to exit,
/// deletes the old exe and starts the new one.
#[tauri::command]
async fn install_update(app: AppHandle, url: String, version: String) -> R<()> {
    let app2 = app.clone();
    blocking(move || {
        let allowed = url.starts_with(UPDATE_PREFIX) || std::env::var_os("KC_UPDATE_URL").is_some();
        if !allowed || version.is_empty() || !version.chars().all(|c| c.is_ascii_digit() || c == '.') { return Err("Atualização inválida".into()) }
        let cur = std::env::current_exe().map_err(e2s)?;
        let dir = cur.parent().ok_or("Pasta do programa desconhecida")?.to_path_buf();
        let new = dir.join(format!("PES-KitLab-{version}-portable.exe"));
        let part = dir.join(format!("PES-KitLab-{version}-portable.exe.part"));
        let r = ureq::AgentBuilder::new().timeout_connect(std::time::Duration::from_secs(10)).timeout_read(std::time::Duration::from_secs(30)).build()
            .get(&url).set("User-Agent", "PES-KitLab-updater").call().map_err(|e| format!("Erro ao descarregar: {e}"))?;
        let total: u64 = r.header("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut rd = r.into_reader();
        let res = (|| -> R<()> {
            use std::io::{Read, Write};
            let mut f = fs::File::create(&part).map_err(|e| format!("Não foi possível escrever na pasta do programa: {e}"))?;
            let (mut buf, mut got, mut last) = (vec![0u8; 256 * 1024], 0u64, -1i64);
            let mut head = [0u8; 2];
            loop {
                let n = rd.read(&mut buf).map_err(e2s)?;
                if n == 0 { break }
                if got == 0 && n >= 2 { head.copy_from_slice(&buf[..2]); }
                f.write_all(&buf[..n]).map_err(e2s)?;
                got += n as u64;
                if total > 0 { let pct = (got * 100 / total) as i64; if pct != last { last = pct; let _ = app2.emit("kc:update-progress", pct); } }
            }
            f.flush().map_err(e2s)?;
            if &head != b"MZ" || got < 1_000_000 || (total > 0 && got != total) { return Err("Download incompleto ou inválido".into()) }
            Ok(())
        })();
        if let Err(e) = res { let _ = fs::remove_file(&part); return Err(e) }
        let esc = |p: &Path| p.to_string_lossy().replace('\'', "''");
        // the helper (hidden PowerShell) waits for this process to exit, deletes the old exe, puts the new one in place and starts it
        let delete_old = if cfg!(debug_assertions) || new == cur { String::new() } else { format!("for($i=0;$i -lt 40;$i++){{ try{{ Remove-Item -LiteralPath '{}' -Force -ErrorAction Stop; break }}catch{{ Start-Sleep -Milliseconds 500 }} }}; ", esc(&cur)) };
        let ps = format!(
            "try{{ Wait-Process -Id {pid} -Timeout 60 -ErrorAction SilentlyContinue }}catch{{}}; {del}for($i=0;$i -lt 40;$i++){{ try{{ Move-Item -LiteralPath '{part}' -Destination '{new}' -Force -ErrorAction Stop; break }}catch{{ Start-Sleep -Milliseconds 500 }} }}; Start-Process -FilePath '{new}' -WorkingDirectory '{dir}'",
            pid = std::process::id(), del = delete_old, part = esc(&part), new = esc(&new), dir = esc(&dir)
        );
        let mut cmd = std::process::Command::new("powershell");
        cmd.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", &ps]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd.spawn().map_err(|e| format!("Não foi possível iniciar a substituição: {e}"))?;
        Ok(())
    }).await?;
    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(400)); app.exit(0); });
    Ok(())
}

#[derive(Serialize)]
struct LibraryItem { path: String, name: String, folder: String }

#[tauri::command]
async fn list_library(app: AppHandle) -> R<Vec<LibraryItem>> {
    blocking(move || {
        let folders: Vec<String> = app.state::<AppState>().settings.lock().unwrap()["logoFolders"].as_array().cloned().unwrap_or_default().iter().filter_map(|v| v.as_str().map(String::from)).collect();
        let re = Regex::new(r"(?i)\.(png|webp|jpe?g|svg|gif|bmp)$").unwrap();
        let mut out = vec![];
        fn walk(dir: &Path, depth: u32, re: &Regex, out: &mut Vec<PathBuf>) {
            if depth > 3 { return; }
            let Ok(rd) = fs::read_dir(dir) else { return };
            for e in rd.flatten() { let p = e.path(); if p.is_dir() { walk(&p, depth + 1, re, out) } else if re.is_match(&p.to_string_lossy()) { out.push(p) } }
        }
        for f in folders {
            let mut v = vec![];
            walk(Path::new(&f), 0, &re, &mut v);
            let folder = Path::new(&f).file_name().unwrap_or_default().to_string_lossy().into_owned();
            for p in v {
                out.push(LibraryItem { name: p.file_stem().unwrap_or_default().to_string_lossy().into(), path: p.to_string_lossy().into(), folder: folder.clone() });
            }
        }
        Ok(out)
    }).await
}

// ---------------------------------------------------------------- pattern / graphic libraries (user textures by category)
const PATTERN_CATS: [&str; 21] = ["Geométrico", "Grunge", "Riscas", "Cultural", "Abstrato", "Natureza", "Zigue-zague", "Multicor", "Xadrez", "Grelha", "Ondas", "Ícones", "Mosaico", "Camuflado", "Pontos", "Chevrons", "Animal", "Tipografia", "Mármore", "Arquitetura", "Mapas"];
const GRAPHIC_CATS: [&str; 17] = ["Riscas", "Listas", "Degradê", "Faixa", "Padrão", "Metades", "Risca única", "Gola", "Mangas", "Lista única", "Chevron", "Xadrez", "Cruz", "Quartos", "Cor inteira", "Multicor", "Auxiliar"];

#[derive(Serialize)]
struct TextureItem { path: String, name: String, category: String }

/// `kind` = "patterns" | "graphics": KitCreatorData/library/<Patterns|Graphics>/<category> (made with the default
/// categories when missing) and the images in it.
#[tauri::command]
async fn list_textures(app: AppHandle, kind: String) -> R<Value> {
    let data_dir = app.state::<AppState>().data_dir.clone();
    blocking(move || {
        let (dir_name, old_name, cats, readme): (&str, &str, &[&str], &str) = if kind == "graphics" {
            ("Graphics", "Gráficos", &GRAPHIC_CATS, "Graphics: PNG images with the complete drawing.\r\n- 2048x2048 (or another square) in the kit layout (like KIT Template.png): applied to the whole texture.\r\n- Other proportions: a front drawing, stretched over the shirt.\r\nTransparent = no drawing. Put each image in its category folder; you can create new folders.\r\n")
        } else {
            ("Patterns", "Padrões", &PATTERN_CATS, "Patterns: images repeated as tiles (PNG, JPG, WEBP).\r\n- Black on white (or a drawing on transparent): the drawing takes the layer's colour.\r\n- The layer can also use the image's original colours.\r\nPut each image in its category folder; you can create new folders.\r\n")
        };
        let base = data_dir.join("library").join(dir_name);
        // the old Portuguese folder becomes the new one; the default categories only go into a brand-new folder
        // (the user's own categories are what is there)
        let old = data_dir.join("library").join(old_name);
        if !base.exists() && old.exists() { let _ = fs::rename(&old, &base); }
        let fresh = !base.exists();
        if fresh { for c in cats { let _ = fs::create_dir_all(base.join(c)); } }
        let rd = base.join("README.txt");
        let _ = fs::remove_file(base.join("LEIA-ME.txt")); // the old Portuguese name of the same note
        if !rd.exists() { let _ = fs::write(&rd, readme.replace("\\r\\n", "\r\n")); }
        let re = Regex::new(r"(?i)\.(png|webp|jpe?g|gif|bmp)$").unwrap();
        let mut items = vec![];
        let mut categories: Vec<String> = vec![];
        if let Ok(rd) = fs::read_dir(&base) {
            for e in rd.flatten() {
                let p = e.path();
                if !p.is_dir() { continue }
                let cat = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
                if !categories.contains(&cat) { categories.push(cat.clone()) }
                if let Ok(files) = fs::read_dir(&p) {
                    for f in files.flatten() {
                        let fp = f.path();
                        if fp.is_file() && re.is_match(&fp.to_string_lossy()) {
                            items.push(TextureItem { name: fp.file_stem().unwrap_or_default().to_string_lossy().into(), path: fp.to_string_lossy().into(), category: cat.clone() });
                        }
                    }
                }
            }
        }
        categories.sort_by_key(|c| c.to_lowercase());
        Ok(json!({ "root": base.to_string_lossy(), "categories": categories, "items": items }))
    }).await
}

// ---------------------------------------------------------------- export / snapshots
#[tauri::command]
async fn export_team(app: AppHandle, request: Request<'_>) -> R<ExportResult> {
    let body = raw_body(&request)?.to_vec();
    blocking(move || {
        let (h, blobs) = unpack(&body)?;
        let t: TeamExport = serde_json::from_value(h["team"].clone()).map_err(e2s)?;
        let project = h["project"].as_str().unwrap_or("{}").to_string();
        let thumb = h["thumb"].as_u64().and_then(|i| blobs.get(i as usize).copied());
        let st = app.state::<AppState>();
        let fmt = st.settings.lock().unwrap()["defaultFormat"].as_str().unwrap_or("DXT5").to_string();
        let a2 = app.clone();
        let p = move |m: &str| progress(&a2, m);
        let keep = h["keepAs"].as_str().map(str::to_string);
        let r = st.store()?.export_team(&t, &blobs, &project, thumb, &fmt, &p, keep.as_deref()).map_err(e2s);
        if r.is_ok() { st.teams.lock().unwrap().clear(); }
        progress(&app, "");
        r
    }).await
}

/// Exports a team's kits in the Sider kit-server layout into `dest` (p1/, g1/…, order.ini, gk_order.ini) without touching the game.
#[tauri::command]
async fn export_kitserver(app: AppHandle, request: Request<'_>) -> R<String> {
    let body = raw_body(&request)?.to_vec();
    blocking(move || {
        let (h, blobs) = unpack(&body)?;
        let t: TeamExport = serde_json::from_value(h["team"].clone()).map_err(e2s)?;
        let dest = std::path::PathBuf::from(h["dest"].as_str().ok_or("pasta em falta")?);
        let st = app.state::<AppState>();
        let fmt = st.settings.lock().unwrap()["defaultFormat"].as_str().unwrap_or("DXT5").to_string();
        let a2 = app.clone();
        let p = move |m: &str| progress(&a2, m);
        fs::create_dir_all(&dest).map_err(e2s)?;
        let r = st.store()?.write_kits(&t, &blobs, &fmt, &p, &dest).map_err(e2s);
        progress(&app, "");
        r?;
        Ok(dest.to_string_lossy().into_owned())
    }).await
}

#[tauri::command]
async fn restore_original(app: AppHandle, team_id: u32) -> R<ExportResult> {
    blocking(move || {
        let st = app.state::<AppState>();
        let r = st.store()?.restore_original(team_id).map_err(e2s);
        if r.is_ok() { st.teams.lock().unwrap().clear(); }
        r
    }).await
}
/// Why the game may not show this team's kits (club of an editable-kits pack), or None.
#[tauri::command]
fn licence_hint(st: State<AppState>, team_id: u32) -> Option<String> { st.store().ok()?.unlicensed_hint(team_id) }
#[tauri::command]
fn list_snapshots(st: State<AppState>, team_id: u32) -> R<Vec<SnapshotInfo>> { Ok(st.store()?.list_snapshots(team_id)) }
#[tauri::command]
fn save_snapshot(st: State<AppState>, team_id: u32, name: String, from_snapshot: Option<String>) -> R<SnapshotInfo> {
    let s = st.store()?;
    let src = from_snapshot.or_else(|| s.list_snapshots(team_id).into_iter().find(|x| x.active && x.fixed.is_none()).map(|x| x.id)).ok_or("Não há nenhuma versão ativa para guardar — exporta primeiro")?;
    s.duplicate_snapshot(team_id, &src, &name).map_err(e2s)
}
#[tauri::command]
fn rename_snapshot(st: State<AppState>, team_id: u32, id: String, name: String) -> R<()> { st.store()?.rename_snapshot(team_id, &id, &name).map_err(e2s) }
#[tauri::command]
fn delete_snapshot(st: State<AppState>, team_id: u32, id: String) -> R<()> { st.store()?.delete_snapshot(team_id, &id).map_err(e2s) }
#[tauri::command]
async fn activate_snapshot(app: AppHandle, team_id: u32, id: String) -> R<ExportResult> {
    blocking(move || {
        let st = app.state::<AppState>();
        let s = st.store()?;
        let r = if id == "original" { s.restore_original(team_id) } else { s.activate_snapshot(team_id, &id) }.map_err(e2s);
        if r.is_ok() { st.teams.lock().unwrap().clear(); }
        r
    }).await
}
#[tauri::command]
fn load_snapshot_project(st: State<AppState>, team_id: u32, id: String) -> R<Option<String>> { Ok(st.store()?.snapshot_project(team_id, &id)) }
// ---------------------------------------------------------------- world mismatch (team ids changed by a world update)
#[tauri::command]
fn list_stored_teams(st: State<AppState>) -> R<Vec<StoredTeam>> { Ok(st.store()?.list_stored_teams()) }
fn decode_stored_or_ftex_kit(b: &[u8], mip: u32) -> R<(u32, u32, Vec<u8>)> {
    if b.starts_with(b"FTEX") {
        let mut img = decode_ftex(b, mip).map_err(e2s)?;
        for a in img.data.iter_mut().skip(3).step_by(4) {
            *a = 255;
        }
        return Ok((img.width, img.height, img.data));
    }
    let img = image::load_from_memory(b).map_err(e2s)?.to_rgba8();
    let target_sz = (2048u32 >> mip.min(4)).max(128);
    let kit21 = pes6::uv_conv::pes6_to_kit21_rgba_sized(img.as_raw(), img.width(), img.height(), target_sz);
    Ok((target_sz, target_sz, kit21))
}

#[tauri::command]
async fn read_stored_kit(app: AppHandle, team_id: u32, slot: String, mip: u32) -> R<Response> {
    blocking(move || {
        let Some(b) = app.state::<AppState>().store()?.stored_kit(team_id, &slot) else { return Ok(Response::new(vec![])) };
        let (w, h, data) = decode_stored_or_ftex_kit(&b, mip)?;
        Ok(rgba_response(w, h, data))
    }).await
}
#[tauri::command]
async fn remap_teams(app: AppHandle, maps: Vec<Remap>) -> R<Vec<String>> {
    blocking(move || Ok(app.state::<AppState>().store()?.remap_teams(&maps))).await
}
#[tauri::command]
fn list_map_lines(st: State<AppState>) -> R<Vec<MapLine>> { Ok(st.store()?.map_lines()) }
#[tauri::command]
fn list_comp_groups(st: State<AppState>) -> R<Vec<crate::store::CompGroup>> { Ok(st.store()?.comp_groups()) }
#[tauri::command]
async fn check_kits(app: AppHandle) -> R<Vec<crate::game::kitserver::KitIssue>> { blocking(move || Ok(app.state::<AppState>().store()?.check_kits())).await }
#[tauri::command]
fn list_kit_folders(st: State<AppState>) -> R<Vec<KitFolder>> { Ok(st.store()?.list_kit_folders()) }
#[tauri::command]
async fn read_folder_kit(app: AppHandle, folder: String, slot: String, mip: u32) -> R<Response> {
    blocking(move || {
        let Some(b) = app.state::<AppState>().store()?.folder_kit(&folder, &slot) else { return Ok(Response::new(vec![])) };
        let (w, h, data) = decode_stored_or_ftex_kit(&b, mip)?;
        Ok(rgba_response(w, h, data))
    }).await
}
/// referee_N.ftex of a referee kit folder anywhere on disk (a RefKitServer pack folder or a game one), alpha forced opaque; empty when missing.
#[tauri::command]
async fn read_referee_folder(folder: String, n: u32, mip: u32) -> R<Response> {
    blocking(move || {
        let d = std::path::PathBuf::from(&folder);
        let Some(b) = [d.join(crate::store::REF_TEX).join(format!("referee_{n}.ftex")), d.join(format!("referee_{n}.ftex"))].iter().find_map(|p| std::fs::read(p).ok()) else { return Ok(Response::new(vec![])) };
        let mut img = decode_ftex(&b, mip).map_err(e2s)?;
        for a in img.data.iter_mut().skip(3).step_by(4) { *a = 255; }
        Ok(rgba_response(img.width, img.height, img.data))
    }).await
}
/// The badge of a competition (SleeveBadge\<code>\badge\badge.ftex) as RGBA; empty when the game has none.
#[tauri::command]
async fn read_comp_badge(app: AppHandle, code: String) -> R<Response> {
    blocking(move || {
        if code.is_empty() || !code.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-') { return Ok(Response::new(vec![])); }
        // a badge chosen in the Competitions tab wins, whether or not it is in the game yet
        let ours = app.state::<AppState>().store().map(|s| s.app_badges(&Default::default())).unwrap_or_default();
        if let Some((_, p, _)) = ours.iter().find(|b| b.0.eq_ignore_ascii_case(&code)) {
            let img = image::open(p).map_err(e2s)?.to_rgba8();
            return Ok(rgba_response(img.width(), img.height(), img.into_raw()));
        }
        let Some(kr) = app.state::<AppState>().gi().ok().and_then(|g| g.read().unwrap().paths.kits_root.clone()) else { return Ok(Response::new(vec![])) };
        let Some(p) = crate::game::sidermaps::badge_file(&kr.parent().unwrap_or(&kr).join("SleeveBadge").join(&code)) else { return Ok(Response::new(vec![])) };
        let Some(b) = std::fs::read(&p).ok() else { return Ok(Response::new(vec![])) };
        let img = decode_ftex(&b, 0).map_err(e2s)?;
        Ok(rgba_response(img.width, img.height, img.data))
    }).await
}
/// The sleeve badge folder of the competition a team plays in: its country's league in the SleeveBadge table (first division = the league entry,
/// second = the one ending in 2), only when there is a badge file. A competition of the team given a badge in the app comes first.
#[tauri::command]
async fn team_badge(app: AppHandle, team_id: u32) -> R<Option<String>> {
    blocking(move || {
        let st = app.state::<AppState>();
        let found = { let g = st.teams.lock().unwrap(); g.iter().find(|t| t.id == team_id).cloned() };
        let Some(t) = found else { return Ok(None) };
        let ours = st.store().map(|s| s.app_badges(&[team_id].into())).unwrap_or_default();
        let intl = |g: &str| g == crate::game::competitions::INTL_CLUBS || g == crate::game::competitions::INTL_NATIONAL;
        if let Some(b) = ours.iter().filter(|b| b.2.teams.contains(&team_id) && !intl(&b.2.group)).min_by_key(|b| b.2.order) { return Ok(Some(b.0.clone())); }
        let Some(tier) = t.tier else { return Ok(None) };
        let comps = || crate::game::competitions::COMPS.iter().filter(|c| c.group == t.country);
        let code = match tier { 1 => comps().next(), 2 => comps().find(|c| c.code.ends_with('2')), _ => None };
        let Some(code) = code.map(|c| c.code) else { return Ok(None) };
        let gi = st.gi().map_err(e2s)?;
        let Some(kr) = gi.read().unwrap().paths.kits_root.clone() else { return Ok(None) };
        let ok = ours.iter().any(|b| b.0 == code) || crate::game::sidermaps::badge_file(&kr.parent().unwrap_or(&kr).join("SleeveBadge").join(code)).is_some();
        Ok(ok.then(|| code.to_string()))
    }).await
}
#[derive(Serialize)]
struct BadgeComp { code: String, label: String }
/// The competitions whose badge can be previewed on a team's sleeves: every national league and cup the game has a badge for, plus the
/// international ones of the team's confederation (national-team ones only for national teams).
#[tauri::command]
async fn list_badge_comps(app: AppHandle, team_id: u32) -> R<Vec<BadgeComp>> {
    blocking(move || {
        use crate::game::competitions::{COMPS, INTL_CLUBS, INTL_NATIONAL};
        let st = app.state::<AppState>();
        let found = { let g = st.teams.lock().unwrap(); g.iter().find(|t| t.id == team_id).cloned() };
        let country = found.map(|t| t.country).unwrap_or_default();
        let national = country == "Seleções";
        let cont = crate::game::continents::continent_of_name(&country);
        let gi = st.gi().map_err(e2s)?;
        let Some(kr) = gi.read().unwrap().paths.kits_root.clone() else { return Ok(vec![]) };
        let base = kr.parent().unwrap_or(&kr).join("SleeveBadge");
        // which confederation each international competition belongs to
        let of = |code: &str| -> Option<&'static str> {
            use crate::game::continents::{EUROPE, SOUTH, ASIA_OCEANIA};
            match code { "UCL" | "UEL" | "USC" => Some(EUROPE), "lib" => Some(SOUTH), "ACL" => Some(ASIA_OCEANIA), _ => None }
        };
        let mut out: Vec<BadgeComp> = COMPS.iter()
            .filter(|c| crate::game::sidermaps::badge_file(&base.join(c.code)).is_some())
            .filter(|c| match c.group {
                g if g == INTL_NATIONAL => national,
                g if g == INTL_CLUBS => of(c.code).map_or(true, |k| cont.map_or(true, |x| x == k)),
                _ => true,
            })
            .map(|c| BadgeComp { code: c.code.to_string(), label: if c.group == INTL_NATIONAL || c.group == INTL_CLUBS { c.name.to_string() } else { format!("{} · {}", c.group, c.name) } })
            .collect();
        // competitions given a badge in the app that the game has none for
        for (code, _, r) in st.store().map(|s| s.app_badges(&Default::default())).unwrap_or_default() {
            if out.iter().any(|c| c.code.eq_ignore_ascii_case(&code)) { continue; }
            let label = if r.group == INTL_NATIONAL || r.group == INTL_CLUBS { r.name } else { format!("{} · {}", r.group, r.name) };
            out.push(BadgeComp { code, label });
        }
        Ok(out)
    }).await
}
// ---------------------------------------------------------------- scoreboards tab (see sb.rs)
#[tauri::command]
async fn sb_files(app: AppHandle, folder: String) -> R<Vec<sb::SbFile>> {
    blocking(move || app.state::<AppState>().store()?.sb_files(&folder).map_err(e2s)).await
}
#[tauri::command]
async fn sb_inspect(app: AppHandle, folder: String, rel: String) -> R<sb::SbInspect> {
    blocking(move || app.state::<AppState>().store()?.sb_inspect(&folder, &rel).map_err(e2s)).await
}
#[tauri::command]
async fn sb_texture(app: AppHandle, folder: String, rel: String, index: usize) -> R<String> {
    blocking(move || app.state::<AppState>().store()?.sb_texture(&folder, &rel, index, 2400).map_err(e2s)).await
}
#[tauri::command]
async fn sb_make_copy(app: AppHandle, src: String, name: String) -> R<String> {
    blocking(move || app.state::<AppState>().store()?.sb_make_copy(&src, &name).map_err(e2s)).await
}
#[tauri::command]
async fn sb_import(app: AppHandle, path: String, name: String) -> R<String> {
    blocking(move || app.state::<AppState>().store()?.sb_import(&path, &name).map_err(e2s)).await
}
#[tauri::command]
async fn sb_variants(app: AppHandle, folder: String) -> R<Vec<sb::SbVariant>> {
    blocking(move || app.state::<AppState>().store()?.sb_variants(&folder).map_err(e2s)).await
}
#[tauri::command]
async fn sb_team_colors(app: AppHandle) -> R<Vec<sb::SbTeamColor>> {
    blocking(move || app.state::<AppState>().store()?.sb_team_colors().map_err(e2s)).await
}
#[tauri::command]
async fn sb_add_variant_file(app: AppHandle, folder: String, variant: String, rel: String) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.sb_add_variant_file(&folder, &variant, &rel).map_err(e2s)).await
}
#[tauri::command]
async fn sb_replace_texture(app: AppHandle, folder: String, rel: String, index: usize, path: String) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.sb_replace_texture(&folder, &rel, index, std::path::Path::new(&path)).map_err(e2s)).await
}
#[tauri::command]
async fn sb_export_texture(app: AppHandle, folder: String, rel: String, index: usize) -> R<Option<String>> {
    blocking(move || {
        let flat = |s: &str| s.replace(['\\', '/'], "_");
        let name = format!("{}_{}_tex{index}.png", flat(&folder), flat(rel.trim_end_matches(".bin")));
        let Some(p) = save_dialog(&app, &name) else { return Ok(None) };
        app.state::<AppState>().store()?.sb_export_texture(&folder, &rel, index, &p).map_err(e2s)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}
#[tauri::command]
async fn sb_export_images(app: AppHandle, folder: String, images: Vec<sb::SbImage>, dir: String) -> R<usize> {
    blocking(move || app.state::<AppState>().store()?.sb_export_images(&folder, &images, std::path::Path::new(&dir)).map_err(e2s)).await
}
#[tauri::command]
async fn sb_pieces(app: AppHandle, folder: String, rel: String, scene: String, states: BTreeMap<String, String>, hidden: Option<Vec<String>>) -> R<Vec<sb::SbPiece>> {
    blocking(move || app.state::<AppState>().store()?.sb_pieces(&folder, &rel, &scene, states.into_iter().collect(), hidden).map_err(e2s)).await
}
#[tauri::command]
async fn sb_export_psd(app: AppHandle, folder: String, groups: Vec<sb::SbPsdGroup>, background: Option<String>, dir: String) -> R<usize> {
    blocking(move || {
        let bg = background.as_deref().and_then(kitlab::b64_decode);
        app.state::<AppState>().store()?.sb_export_psd(&folder, &groups, bg.as_deref(), std::path::Path::new(&dir)).map_err(e2s)
    }).await
}
#[tauri::command]
async fn sb_import_images(app: AppHandle, folder: String, dir: String) -> R<sb::SbImported> {
    blocking(move || app.state::<AppState>().store()?.sb_import_images(&folder, std::path::Path::new(&dir)).map_err(e2s)).await
}
#[tauri::command]
async fn sb_swap_images(app: AppHandle, folder: String, id: String) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.sb_swap_images(&folder, &id).map_err(e2s)).await
}
#[tauri::command]
async fn sb_image_usage(app: AppHandle, folder: String, scenes: Vec<(String, String)>) -> R<Vec<sb::SbImage>> {
    blocking(move || app.state::<AppState>().store()?.sb_image_usage(&folder, &scenes).map_err(e2s)).await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn sb_anim(app: AppHandle, folder: String, rel: String, scene: String, states: BTreeMap<String, String>, emblems: Option<(u32, u32)>, icons: Option<Vec<String>>, target: String, from: String, max: Option<usize>, hidden: Option<Vec<String>>) -> R<Vec<sb::SbSceneView>> {
    blocking(move || app.state::<AppState>().store()?.sb_anim(&folder, &rel, &scene, states.into_iter().collect(), emblems, icons, &target, &from, max.unwrap_or(14), hidden).map_err(e2s)).await
}
#[tauri::command]
async fn sb_scene(app: AppHandle, folder: String, rel: String, scene: String, states: BTreeMap<String, String>, emblems: Option<(u32, u32)>, icons: Option<Vec<String>>, no_guides: Option<bool>, hidden: Option<Vec<String>>) -> R<sb::SbSceneView> {
    blocking(move || app.state::<AppState>().store()?.sb_scene(&folder, &rel, &scene, states.into_iter().collect(), emblems, icons, no_guides, hidden).map_err(e2s)).await
}
#[tauri::command]
async fn sb_plate_colors(app: AppHandle, folder: String, rel: String, uv: usize) -> R<Vec<sb::SbColor>> {
    blocking(move || app.state::<AppState>().store()?.sb_plate_colors(&folder, &rel, uv).map_err(e2s)).await
}
#[tauri::command]
async fn sb_recolor(app: AppHandle, folder: String, rel: String, uv: usize, from: [u8; 3], to: [u8; 3], tol: u8) -> R<u32> {
    blocking(move || app.state::<AppState>().store()?.sb_recolor(&folder, &rel, uv, from, to, tol).map_err(e2s)).await
}
#[tauri::command]
async fn sb_set_uv(app: AppHandle, folder: String, rel: String, uv: usize, rect: [f32; 4]) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.sb_set_uv(&folder, &rel, uv, rect).map_err(e2s)).await
}
#[tauri::command]
async fn sb_set_shape(app: AppHandle, folder: String, rel: String, index: usize, vertices: Vec<(f32, f32)>) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.sb_set_shape(&folder, &rel, index, vertices).map_err(e2s)).await
}
// ---------------------------------------------------------------- competitions tab (see comps.rs)
// ---------------------------------------------------------------- adboards (beta)
/// The chosen ffmpeg.exe; the one the app installed when there is none (or it moved).
fn ffmpeg_setting(app: &AppHandle) -> Option<String> {
    let st = app.state::<AppState>();
    let set = st.settings.lock().unwrap()["ffmpeg"].as_str().map(str::to_string).filter(|p| Path::new(p).is_file());
    set.or_else(|| Some(ffmpeg::exe(&st.data_dir)).filter(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn ffmpeg_info(app: AppHandle) -> R<Value> {
    blocking(move || {
        let found = adboard::find_ffmpeg(ffmpeg_setting(&app).as_deref());
        Ok(serde_json::json!({ "ours": ffmpeg::exe(&app.state::<AppState>().data_dir).is_file(), "found": found, "size": ffmpeg::SIZE }))
    }).await
}

/// Points the setting at the installed copy (or clears it when `path` is None and it pointed there).
fn set_ffmpeg(app: &AppHandle, path: Option<&Path>) -> R<Value> {
    let st = app.state::<AppState>();
    let ours = ffmpeg::exe(&st.data_dir);
    {
        let mut s = st.settings.lock().unwrap();
        match path {
            Some(p) => s["ffmpeg"] = Value::from(p.to_string_lossy().into_owned()),
            None if s["ffmpeg"].as_str().is_some_and(|x| Path::new(x) == ours) => s["ffmpeg"] = Value::from(""),
            None => {}
        }
    }
    st.save_settings()?;
    let s = st.settings.lock().unwrap().clone();
    Ok(s)
}

/// Downloads ffmpeg (only when the user asks) and returns the new settings.
#[tauri::command]
async fn ffmpeg_install(app: AppHandle) -> R<Value> {
    blocking(move || {
        let a = app.clone();
        let exe = ffmpeg::install(&app.state::<AppState>().data_dir, move |p| { let _ = a.emit("kc:ffmpeg-progress", p); }).map_err(|e| format!("{e:#}"))?;
        set_ffmpeg(&app, Some(&exe))
    }).await
}

#[tauri::command]
async fn ffmpeg_remove(app: AppHandle) -> R<Value> {
    blocking(move || {
        ffmpeg::remove(&app.state::<AppState>().data_dir).map_err(e2s)?;
        set_ffmpeg(&app, None)
    }).await
}
#[tauri::command]
async fn ab_list(app: AppHandle) -> R<adboard::AbList> {
    blocking(move || app.state::<AppState>().store()?.ab_list(ffmpeg_setting(&app).as_deref()).map_err(e2s)).await
}
#[tauri::command]
async fn ab_layout(app: AppHandle, name: String) -> R<String> {
    blocking(move || Ok(app.state::<AppState>().store()?.ab_layout(&name).to_string())).await
}
#[tauri::command]
async fn ab_player(app: AppHandle, source: String) -> R<tauri::ipc::Response> {
    blocking(move || {
        let exe = adboard::find_ffmpeg(ffmpeg_setting(&app).as_deref()).ok_or("Falta o ffmpeg (Definições)")?;
        app.state::<AppState>().store()?.ab_player(&source, &exe).map(tauri::ipc::Response::new).map_err(e2s)
    }).await
}
#[tauri::command]
async fn ab_carpets(app: AppHandle, name: String) -> R<Vec<adboard::Carpet>> {
    blocking(move || app.state::<AppState>().store()?.ab_carpets(&name).map_err(e2s)).await
}
#[tauri::command]
async fn ab_preview(app: AppHandle, name: String, secs: u32) -> R<adboard::AbPreview> {
    blocking(move || {
        let exe = adboard::find_ffmpeg(ffmpeg_setting(&app).as_deref()).ok_or("Falta o ffmpeg (Definições)")?;
        app.state::<AppState>().store()?.ab_preview(&name, secs.min(60), &exe).map_err(e2s)
    }).await
}
#[tauri::command]
async fn ab_load(app: AppHandle, name: String) -> R<Option<Value>> {
    blocking(move || Ok(app.state::<AppState>().store()?.ab_load(&name))).await
}
#[tauri::command]
async fn ab_save(app: AppHandle, design: Value, strips: Vec<String>) -> R<String> {
    blocking(move || {
        let pngs: Vec<Vec<u8>> = strips.iter().map(|s| kitlab::b64_decode(s.split(',').next_back().unwrap_or(""))).collect::<Option<_>>().ok_or("imagem inválida")?;
        app.state::<AppState>().store()?.ab_save(&design, &pngs, ffmpeg_setting(&app).as_deref()).map_err(e2s)
    }).await
}
#[tauri::command]
async fn ab_delete(app: AppHandle, name: String) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.ab_delete(&name).map_err(e2s)).await
}
#[tauri::command]
async fn ab_export_video(app: AppHandle, name: String, dest: String) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.ab_export_video(&name, Path::new(&dest), ffmpeg_setting(&app).as_deref()).map_err(e2s)).await
}

#[tauri::command]
async fn comp_list(app: AppHandle) -> R<comps::Catalog> {
    blocking(move || {
        let st = app.state::<AppState>();
        let ids: std::collections::BTreeSet<u32> = st.teams.lock().unwrap().iter().filter(|t| t.id < crate::game::teams::REFEREE_BASE).map(|t| t.id).collect();
        let country: BTreeMap<u32, String> = st.teams.lock().unwrap().iter().filter(|t| t.id < crate::game::teams::REFEREE_BASE).map(|t| (t.id, t.country.clone())).collect();
        st.store()?.comp_catalog(&ids, &country).map_err(e2s)
    }).await
}
#[tauri::command]
async fn comp_preview(app: AppHandle, kind: String, key: String) -> R<Option<String>> {
    blocking(move || app.state::<AppState>().store()?.comp_preview(&kind, &key).map_err(e2s)).await
}
#[tauri::command]
async fn comp_set(app: AppHandle, id: u32, patch: Value) -> R<comps::CompState> {
    blocking(move || app.state::<AppState>().store()?.comp_set(id, &patch).map_err(e2s)).await
}
#[tauri::command]
async fn comp_team_stadium(app: AppHandle, team_id: u32, pick: Option<game::sidermaps::StadiumPick>) -> R<comps::CompState> {
    blocking(move || app.state::<AppState>().store()?.comp_team_stadium(team_id, pick).map_err(e2s)).await
}
#[tauri::command]
async fn comp_team_set(app: AppHandle, team_id: u32, patch: Value) -> R<comps::CompState> {
    blocking(move || app.state::<AppState>().store()?.comp_team_set(team_id, &patch).map_err(e2s)).await
}
#[tauri::command]
async fn ab_assigned(app: AppHandle) -> R<adboard::AbAssigned> {
    blocking(move || app.state::<AppState>().store()?.ab_assigned().map_err(e2s)).await
}
#[tauri::command]
async fn ab_assign(app: AppHandle, kind: String, id: i64, pattern: Option<String>) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.ab_assign(&kind, id, pattern).map_err(e2s)).await
}
#[tauri::command]
async fn comp_reset_all(app: AppHandle) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.comps_reset_all().map_err(e2s)).await
}
#[tauri::command]
async fn comp_pending(app: AppHandle) -> R<bool> {
    blocking(move || Ok(app.state::<AppState>().store()?.comp_state().pending)).await
}
#[tauri::command]
async fn comp_apply(app: AppHandle) -> R<()> {
    blocking(move || app.state::<AppState>().store()?.comps_import().map_err(e2s)).await
}
#[tauri::command]
async fn comp_export(app: AppHandle) -> R<Option<String>> {
    blocking(move || {
        let z = app.state::<AppState>().store()?.comp_pack().map_err(e2s)?;
        let Some(mut p) = save_dialog(&app, "competitions.kcpack") else { return Ok(None) };
        if p.extension().is_none() { p.set_extension("kcpack"); }
        fs::write(&p, z).map_err(e2s)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}
/// Reads a .kcpack picked by the user (KC_PICK_FILE in automated runs); None = cancelled.
#[tauri::command]
async fn comp_import(app: AppHandle) -> R<Option<Vec<String>>> {
    blocking(move || {
        let path = match std::env::var_os("KC_PICK_FILE") {
            Some(p) => Some(PathBuf::from(p)),
            None => app.dialog().file().add_filter("Competition pack", &["kcpack", "zip"]).blocking_pick_file().and_then(|p| p.into_path().ok()),
        };
        let Some(path) = path else { return Ok(None) };
        let data = fs::read(&path).map_err(e2s)?;
        if data.len() > 256 << 20 { return Err("Ficheiro demasiado grande".into()); }
        app.state::<AppState>().store()?.comp_unpack(&data).map(Some).map_err(e2s)
    }).await
}

#[tauri::command]
async fn map_folders(app: AppHandle, maps: Vec<FolderMap>) -> R<Vec<String>> {
    blocking(move || Ok(app.state::<AppState>().store()?.map_folders(&maps))).await
}
#[tauri::command]
async fn export_snapshot_zip(app: AppHandle, team_id: u32, id: String) -> R<Option<String>> {
    blocking(move || {
        let z = app.state::<AppState>().store()?.snapshot_zip(team_id, &id).map_err(e2s)?;
        let Some(p) = save_dialog(&app, &format!("kit_{team_id}_{id}.zip")) else { return Ok(None) };
        fs::write(&p, z).map_err(e2s)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}
#[tauri::command]
async fn backup_original_zip(app: AppHandle, team_id: u32) -> R<Option<String>> {
    blocking(move || {
        let st = app.state::<AppState>();
        let name = st.teams.lock().unwrap().iter().find(|t| t.id == team_id).map(|t| t.name.clone()).unwrap_or_default();
        let z = st.store()?.original_zip(team_id).map_err(e2s)?;
        let safe: String = name.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
        let Some(p) = save_dialog(&app, &format!("original_{team_id}_{safe}.zip")) else { return Ok(None) };
        fs::write(&p, z).map_err(e2s)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    }).await
}
#[tauri::command]
fn open_path(p: String) -> R<String> {
    std::process::Command::new("explorer").arg(&p).spawn().map_err(e2s)?;
    Ok(String::new())
}

// ---------------------------------------------------------------- drafts
fn draft_dir(st: &AppState) -> PathBuf { st.data_dir.join("drafts") }

#[tauri::command]
fn save_draft(st: State<AppState>, team_id: u32, project_json: String, thumbs: Value, exported: Option<bool>) -> R<()> {
    let d = draft_dir(&st);
    fs::create_dir_all(&d).map_err(e2s)?;
    let meta_path = d.join(format!("{team_id}.meta.json"));
    let prev: Value = fs::read(&meta_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({}));
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    fs::write(d.join(format!("{team_id}.json")), project_json).map_err(e2s)?;
    let meta = if exported.unwrap_or(false) {
        json!({ "teamId": team_id, "savedAt": prev.get("savedAt").cloned().unwrap_or(json!(now)), "exportedAt": now, "thumbs": prev.get("thumbs").cloned().unwrap_or(thumbs) })
    } else {
        json!({ "teamId": team_id, "savedAt": now, "thumbs": thumbs })
    };
    fs::write(meta_path, serde_json::to_vec(&meta).map_err(e2s)?).map_err(e2s)
}
#[tauri::command]
fn load_draft(st: State<AppState>, team_id: u32) -> Option<String> { read_text(&draft_dir(&st).join(format!("{team_id}.json"))) }
#[tauri::command]
fn delete_draft(st: State<AppState>, team_id: u32) -> R<()> {
    for f in [format!("{team_id}.json"), format!("{team_id}.meta.json")] { let _ = fs::remove_file(draft_dir(&st).join(f)); }
    Ok(())
}
// ---------------------------------------------------------------- user templates (KitCreatorData/templates/<id>.json)
fn template_dir(st: &State<AppState>) -> PathBuf { let d = st.data_dir.join("templates"); let _ = fs::create_dir_all(&d); d }
fn safe_id(id: &str) -> String { id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect() }
#[tauri::command]
fn save_user_template(st: State<AppState>, id: String, json: String) -> R<()> { fs::write(template_dir(&st).join(format!("{}.json", safe_id(&id))), json).map_err(e2s) }
#[tauri::command]
fn list_user_templates(st: State<AppState>) -> Vec<String> {
    let Ok(rd) = fs::read_dir(template_dir(&st)) else { return vec![] };
    rd.flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".json")).filter_map(|e| read_text(&e.path())).collect()
}
/// Full kit textures (PNG / JPG in the layout of the kit) the user puts in KitCreatorData/templates: path, name,
/// sub-folder (category; '' at the top level).
/// Colour of the screen pixel under the mouse (eyedropper: works anywhere, the 3D view included). "#rrggbb".
#[tauri::command]
fn screen_pixel() -> R<String> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut p = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut p) == 0 { return Err("sem posição do rato".into()); }
        let dc = GetDC(std::ptr::null_mut());
        let c = GetPixel(dc, p.x, p.y);
        ReleaseDC(std::ptr::null_mut(), dc);
        if c == 0xFFFF_FFFF { return Err("pixel fora do ecrã".into()); }
        return Ok(format!("#{:02x}{:02x}{:02x}", c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff));
    }
    #[allow(unreachable_code)]
    Err("só no Windows".into())
}

#[tauri::command]
fn list_template_images(st: State<AppState>) -> Vec<Value> {
    let base = template_dir(&st);
    let re = Regex::new(r"(?i)\.(png|jpe?g|webp)$").unwrap();
    let mut out = vec![];
    fn walk(dir: &Path, cat: &str, depth: u32, re: &Regex, out: &mut Vec<Value>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { if depth < 2 { let c = p.file_name().unwrap_or_default().to_string_lossy().into_owned(); walk(&p, &c, depth + 1, re, out) } }
            else if re.is_match(&p.to_string_lossy()) { out.push(json!({ "path": p.to_string_lossy(), "name": p.file_stem().unwrap_or_default().to_string_lossy(), "category": cat })) }
        }
    }
    walk(&base, "", 0, &re, &mut out);
    out
}
/// A texture of the templates folder (never a file outside it).
fn template_image(dir: &Path, path: &str) -> R<PathBuf> {
    let p = PathBuf::from(path);
    let ok = p.extension().is_some_and(|x| ["png", "jpg", "jpeg", "webp"].iter().any(|e| x.eq_ignore_ascii_case(e)));
    if !ok || !fs::canonicalize(&p).map_err(e2s)?.starts_with(fs::canonicalize(dir).map_err(e2s)?) { return Err("Ficheiro fora da pasta dos templates".into()); }
    Ok(p)
}
/// Renames a texture (same folder, same extension) and returns the new path.
#[tauri::command]
fn rename_template_image(st: State<AppState>, path: String, name: String) -> R<String> {
    let p = template_image(&template_dir(&st), &path)?;
    let name = name.trim();
    if name.is_empty() || name.contains(|c: char| c.is_control() || r#"\/:*?"<>|"#.contains(c)) { return Err("Nome inválido".into()); }
    let ext = p.extension().unwrap_or_default().to_string_lossy().into_owned();
    let to = p.with_file_name(format!("{name}.{ext}"));
    // a change of case only is the same file on Windows
    if to.exists() && to.to_string_lossy().to_lowercase() != p.to_string_lossy().to_lowercase() { return Err("Já existe uma textura com esse nome".into()); }
    fs::rename(&p, &to).map_err(e2s)?;
    Ok(to.to_string_lossy().into_owned())
}
#[tauri::command]
fn delete_template_image(st: State<AppState>, path: String) -> R<()> { fs::remove_file(template_image(&template_dir(&st), &path)?).map_err(e2s) }
#[tauri::command]
fn template_dir_path(st: State<AppState>) -> String { template_dir(&st).to_string_lossy().into_owned() }
#[tauri::command]
fn delete_user_template(st: State<AppState>, id: String) -> R<()> { let _ = fs::remove_file(template_dir(&st).join(format!("{}.json", safe_id(&id)))); Ok(()) }

// ---------------------------------------------------------------- saved layer sets (KitCreatorData/layers/<id>.json)
fn layers_dir(st: &State<AppState>) -> PathBuf { let d = st.data_dir.join("layers"); let _ = fs::create_dir_all(&d); d }
#[tauri::command]
fn save_user_layers(st: State<AppState>, id: String, json: String) -> R<()> { fs::write(layers_dir(&st).join(format!("{}.json", safe_id(&id))), json).map_err(e2s) }
#[tauri::command]
fn list_user_layers(st: State<AppState>) -> Vec<String> {
    let Ok(rd) = fs::read_dir(layers_dir(&st)) else { return vec![] };
    rd.flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".json")).filter_map(|e| read_text(&e.path())).collect()
}
#[tauri::command]
fn delete_user_layers(st: State<AppState>, id: String) -> R<()> { let _ = fs::remove_file(layers_dir(&st).join(format!("{}.json", safe_id(&id)))); Ok(()) }

#[tauri::command]
fn list_drafts(st: State<AppState>) -> Vec<Value> {
    let Ok(rd) = fs::read_dir(draft_dir(&st)) else { return vec![] };
    rd.flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".meta.json")).filter_map(|e| fs::read(e.path()).ok().and_then(|b| serde_json::from_slice(&b).ok())).collect()
}

// ---------------------------------------------------------------- launch game (Sider first)
fn is_running(exe: &str) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("tasklist").args(["/FI", &format!("IMAGENAME eq {exe}"), "/NH"]).creation_flags(0x0800_0000).output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&exe.to_lowercase())).unwrap_or(false)
    }
    #[cfg(not(windows))]
    { let _ = exe; false }
}

#[tauri::command]
async fn launch_game(app: AppHandle) -> R<String> {
    blocking(move || {
        let st = app.state::<AppState>();
        let paths = match st.gi() {
            Ok(g) => g.read().unwrap().paths.clone(),
            Err(_) => {
                let root = st.settings.lock().unwrap()["gameRoot"].as_str().map(String::from).ok_or("Escolhe primeiro a pasta do jogo")?;
                game::index::detect_game(Path::new(&root))
            }
        };
        let exe = paths.exe.clone().ok_or("Executável do jogo não encontrado")?;
        let mut msg = String::new();
        if let Some(sd) = &paths.sider_dir {
            let sider = sd.join("sider.exe");
            if sider.exists() && !is_running("sider.exe") {
                std::process::Command::new(&sider).current_dir(sd).spawn().map_err(|e| format!("Sider: {e}"))?;
                std::thread::sleep(std::time::Duration::from_millis(2500));
                msg.push_str("Sider iniciado. ");
            }
        }
        std::process::Command::new(&exe).current_dir(exe.parent().unwrap()).spawn().map_err(|e| format!("Jogo: {e}"))?;
        msg.push_str("Jogo a arrancar…");
        Ok(msg)
    }).await
}

// ---------------------------------------------------------------- automated UI script (verification): KC_SCRIPT=steps.json
// steps: [{ "wait": ms, "js": "expression (may be async)", "shot": "file.png", "quit": true }]; results → steps.json.log
static SCRIPT_RESULT: Mutex<Option<String>> = Mutex::new(None);

#[tauri::command]
fn script_result(r: String) { *SCRIPT_RESULT.lock().unwrap() = Some(r); }

fn screenshot_window(win: &tauri::WebviewWindow, file: &str) {
    let (Ok(pos), Ok(size)) = (win.inner_position(), win.inner_size()) else { return };
    let ps = format!(
        "Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap {w},{h}; $g = [System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen({x},{y},0,0,$b.Size); $b.Save('{f}', [System.Drawing.Imaging.ImageFormat]::Png)",
        w = size.width, h = size.height, x = pos.x, y = pos.y, f = file.replace('\'', "''")
    );
    let mut cmd = std::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-Command", &ps]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window over the app
    }
    let _ = cmd.status();
}

fn run_script(app: AppHandle, file: String) {
    std::thread::spawn(move || {
        let steps: Vec<Value> = fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let mut log = vec![];
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let Some(win) = app.get_webview_window("main") else { return };
        // KC_MONITOR=2: test window on that monitor (1-based; the screenshots capture that screen)
        if let Some(n) = std::env::var("KC_MONITOR").ok().and_then(|v| v.parse::<usize>().ok()) {
            if let Ok(ms) = win.available_monitors() {
                if let Some(m) = ms.get(n.saturating_sub(1)) {
                    let p = m.position();
                    let _ = win.set_position(tauri::PhysicalPosition::new(p.x + 40, p.y + 40));
                    std::thread::sleep(std::time::Duration::from_millis(600));
                }
            }
        }
        let _ = win.set_focus();
        for s in steps {
            if let Some(ms) = s["wait"].as_u64() { std::thread::sleep(std::time::Duration::from_millis(ms)); }
            if let Some(js) = s["js"].as_str() {
                *SCRIPT_RESULT.lock().unwrap() = None;
                let wrapped = format!(
                    "(async () => {{ let r; try {{ r = JSON.stringify(await ({js})) ?? 'undefined' }} catch (e) {{ r = 'ERR ' + (e && e.stack || e) }} window.__TAURI_INTERNALS__.invoke('script_result', {{ r: String(r) }}) }})()"
                );
                let _ = win.eval(&wrapped);
                let t0 = std::time::Instant::now();
                loop {
                    if let Some(r) = SCRIPT_RESULT.lock().unwrap().take() { log.push(r); break; }
                    if t0.elapsed().as_secs() > 120 { log.push("TIMEOUT".into()); break; }
                    std::thread::sleep(std::time::Duration::from_millis(30));
                }
            }
            if let Some(f) = s["shot"].as_str() { screenshot_window(&win, f); }
            if s["quit"].as_bool().unwrap_or(false) { break; }
        }
        let _ = fs::write(format!("{file}.log"), log.join("\n"));
        app.exit(0);
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dir = data_dir();
    let settings = load_settings(&dir);
    let _ = fs::write(dir.join("settings.json"), serde_json::to_vec_pretty(&settings).unwrap());
    let _ = b64; // used by store
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { data_dir: dir, settings: Mutex::new(settings), gi: Mutex::new(None), teams: Mutex::new(vec![]) })
        .invoke_handler(tauri::generate_handler![
            get_settings, get_version, check_update, install_update, save_settings, pick_folder, export_kitserver, pick_files, save_file, open_game, list_teams, read_kit_texture, thumb_stamp, thumb_get, thumb_put,
            read_emblem, read_model, list_collars, list_number_sets, list_number_groups, read_file, list_fonts, user_font_files, decode_image_file, fetch_url, list_library, list_textures, export_team,
            restore_original, list_snapshots, save_snapshot, rename_snapshot, delete_snapshot, activate_snapshot, load_snapshot_project,
            export_snapshot_zip, list_stored_teams, read_stored_kit, remap_teams, list_map_lines, list_kit_folders, read_comp_badge, team_badge, list_badge_comps, read_referee_folder, list_comp_groups, check_kits, read_folder_kit, map_folders, backup_original_zip, open_path, save_draft, load_draft, delete_draft, list_drafts, launch_game, save_user_template, export_kitlab, save_psd, read_psd_flat, read_xcf_flat, read_kitlab, read_kitlab_bytes, analyze_texture, vectorize_mask, list_user_templates, delete_user_template, save_user_layers, list_user_layers, delete_user_layers, list_template_images, rename_template_image, delete_template_image, template_dir_path, screen_pixel, licence_hint,
            comp_list, comp_preview, comp_set, comp_team_stadium, comp_team_set, comp_reset_all, comp_pending, comp_apply, comp_export, comp_import,
            sb_files, sb_inspect, sb_texture, sb_make_copy, sb_import, sb_variants, sb_team_colors, sb_add_variant_file, sb_replace_texture, sb_export_texture, sb_plate_colors, sb_recolor, sb_set_uv, sb_set_shape, sb_scene, sb_anim, sb_export_images, sb_pieces, sb_export_psd, sb_import_images, sb_swap_images, sb_image_usage,
            ab_list, ab_layout, ab_carpets, ab_player, ab_preview, ab_load, ab_save, ab_delete, ab_export_video, ab_assigned, ab_assign, ffmpeg_info, ffmpeg_install, ffmpeg_remove,
            script_result
        ])
        .setup(|app| {
            if let Ok(f) = std::env::var("KC_SCRIPT") { run_script(app.handle().clone(), f); }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running PES Kit Creator");
}
