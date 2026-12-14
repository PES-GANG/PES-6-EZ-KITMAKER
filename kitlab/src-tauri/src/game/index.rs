//! Locates the game, Sider and its livecpk roots, and indexes the interesting files inside the CPKs (kit textures,
//! kit models, team database, emblems). Resolution order mirrors the game: Sider livecpk roots (sider.ini order) >
//! download/*.cpk > Data/*.cpk (higher dt number wins).
use super::cpk::Cpk;
use super::wesys::unwesys;
use crate::pes6::gdb::{child_file, find_gdb_dir, find_kitserver_dir, find_uni_dir};
use crate::pes6::option_file::{discover_option_file, DecryptedOptionFile};
use anyhow::Result;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, Default)]
pub struct GamePaths {
    pub root: PathBuf,
    pub exe: Option<PathBuf>,
    pub sider_dir: Option<PathBuf>,
    pub kits_root: Option<PathBuf>,
    pub gdb_dir: Option<PathBuf>,
    pub option_file: Option<PathBuf>,
    pub livecpk_roots: Vec<PathBuf>,
}

static INTERESTING: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"^Asset/model/character/uniform/",
        r"^common/character0/model/character/uniform/team/(UniColor|UniformParameter)\.bin$",
        r"^common/etc/pesdb/[^/]+\.bin$",
        r"^common/render/symbol/(flag|emblemLc|coach)/",
        r"character/common/(socks_\w+|arm\w*)\.fmdl$",
        r"^Asset/model/character/parts/(naked|torso)/.*\.fmdl$",
    ]
    .iter()
    .map(|r| Regex::new(r).unwrap())
    .collect()
});

pub fn detect_game(root: &Path) -> GamePaths {
    detect_game_with_of(root, None)
}

pub fn detect_game_with_of(root: &Path, explicit_of: Option<&str>) -> GamePaths {
    let root = root.to_path_buf();
    let exe = ["PES6.exe", "pes6.exe", "PESLab6 Play.exe", "PESLab6_Play.exe", "WE10.exe"]
        .iter()
        .find_map(|e| child_file(&root, e));
    let sider_dir = find_kitserver_dir(&root);
    let gdb_dir = find_gdb_dir(&root);
    let mut kits_root = find_uni_dir(&root);
    if kits_root.is_none() {
        if let Some(ks) = &sider_dir {
            let uni = ks.join("GDB").join("uni");
            let _ = fs::create_dir_all(&uni);
            kits_root = Some(uni);
        }
    }
    let option_file = discover_option_file(&root, explicit_of);
    GamePaths { root, exe, sider_dir, kits_root, gdb_dir, option_file, livecpk_roots: vec![] }
}

pub fn read_sider_roots(sider_dir: &Path) -> Vec<PathBuf> {
    let re = Regex::new(r#"^cpk\.root\s*=\s*"?([^"]+)"?"#).unwrap();
    let Ok(txt) = fs::read(sider_dir.join("sider.ini")) else { return vec![] };
    let txt = String::from_utf8_lossy(&txt);
    let mut out = vec![];
    for raw in txt.lines() {
        let line = raw.split(';').next().unwrap_or("").trim();
        if let Some(c) = re.captures(line) {
            let rel = c[1].trim().replace('\\', "/");
            let p = sider_dir.join(rel.trim_start_matches("./"));
            if p.exists() { out.push(p); }
        }
    }
    out
}

#[derive(Serialize, Deserialize)]
struct IndexEntry { path: String, size: u64, mtime: u64, files: Vec<String> }
#[derive(Serialize, Deserialize)]
struct IndexFile { version: u32, cpks: Vec<IndexEntry> }
const VERSION: u32 = 4;

pub struct GameIndex {
    pub paths: GamePaths,
    pub pes6_of: Option<Arc<DecryptedOptionFile>>,
    cpk_files: HashMap<String, (PathBuf, String)>, // lower-case inner path → (cpk, real name)
    cpks: Mutex<HashMap<PathBuf, std::sync::Arc<Cpk>>>,
}

fn dt_order(p: &Path) -> i64 {
    let s = p.to_string_lossy().to_lowercase();
    let n = Regex::new(r"dt(\d+)").unwrap().captures(&p.file_name().unwrap_or_default().to_string_lossy().to_lowercase()).and_then(|c| c[1].parse::<i64>().ok()).unwrap_or(0);
    (if s.contains("download") { 1000 } else { 0 }) + n
}

impl GameIndex {
    pub fn build(root: &Path, cache_file: &Path, progress: &dyn Fn(&str)) -> Result<GameIndex> {
        Self::build_with_of(root, cache_file, None, progress)
    }

    pub fn build_with_of(root: &Path, _cache_file: &Path, explicit_of: Option<&str>, progress: &dyn Fn(&str)) -> Result<GameIndex> {
        progress("A abrir PES 6 e Kitserver GDB…");
        let paths = detect_game_with_of(root, explicit_of);
        if paths.exe.is_none() && paths.sider_dir.is_none() {
            return Err(anyhow::anyhow!(
                "Pasta PES 6 inválida: não foi encontrado PES6.exe nem a pasta Kitserver em {}",
                root.display()
            ));
        }
        let pes6_of = paths
            .option_file
            .as_deref()
            .and_then(|p| DecryptedOptionFile::open(p).ok())
            .map(Arc::new);
        Ok(GameIndex {
            paths,
            pes6_of,
            cpk_files: HashMap::new(),
            cpks: Mutex::new(HashMap::new()),
        })
    }

    /// Inner CPK paths matching a regex.
    pub fn list_cpk(&self, re: &Regex) -> Vec<String> {
        self.cpk_files.values().map(|v| v.1.clone()).filter(|k| re.is_match(k)).collect()
    }

    fn cpk(&self, p: &Path) -> Result<std::sync::Arc<Cpk>> {
        if let Some(c) = self.cpks.lock().unwrap().get(p) { return Ok(c.clone()); }
        let c = std::sync::Arc::new(Cpk::open(p)?);
        self.cpks.lock().unwrap().insert(p.to_path_buf(), c.clone());
        Ok(c)
    }

    /// Read a game file, honouring livecpk overrides. WESYS wrappers are removed.
    pub fn read(&self, inner: &str) -> Option<Vec<u8>> { self.read_opts(inner, &[]) }

    pub fn read_opts(&self, inner: &str, skip_roots: &[PathBuf]) -> Option<Vec<u8>> {
        for r in &self.paths.livecpk_roots {
            if skip_roots.contains(r) { continue; }
            let p = r.join(inner);
            if p.exists() { return fs::read(p).ok().map(unwesys); }
        }
        let (cpk, name) = self.cpk_files.get(&inner.to_lowercase())?;
        self.cpk(cpk).ok()?.read(name).ok().map(unwesys)
    }

    /// Identifies where the game gets `inner` from (a livecpk file or the CPK that holds it: size + modified time); changes when the game or a mod replaces it.
    pub fn origin_stamp(&self, inner: &str) -> String {
        let meta = |p: &Path| fs::metadata(p).ok().map(|m| format!("{}:{}", m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0))).unwrap_or_default();
        for r in &self.paths.livecpk_roots {
            let p = r.join(inner);
            if p.exists() { return format!("l{}", meta(&p)); }
        }
        match self.cpk_files.get(&inner.to_lowercase()) { Some((c, _)) => format!("c{}", meta(c)), None => String::new() }
    }

    pub fn exists(&self, inner: &str) -> bool {
        self.paths.livecpk_roots.iter().any(|r| r.join(inner).exists()) || self.cpk_files.contains_key(&inner.to_lowercase())
    }
}
