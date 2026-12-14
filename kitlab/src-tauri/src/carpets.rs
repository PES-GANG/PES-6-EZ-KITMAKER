//! The carpets on the grass beside each goal: flat meshes (`myclub_90sys_left/right.fmdl`) with one texture each
//! (`90systemAd_face_NN_*`). New pictures go to a texture folder of our own and the model is pointed at it.
use super::{fpk_entries, Store, BILL, MODELS};
use crate::game::{fmdl::parse_fmdl, tex};
use anyhow::{anyhow, bail, Result};
use serde::Serialize;
use serde_json::Value;
use std::{collections::{BTreeMap, HashMap}, fs};

const ASSETS: &str = "/Assets/pes16/";
const FACE: &str = "90systemAd_face_";

#[derive(Serialize, Debug)]
pub struct Place { pub points: Vec<[f32; 4]>, pub tris: Vec<u16> }

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Carpet {
    /// texture name without extension; one editable picture each
    pub face: String,
    pub side: &'static str,
    /// size of the texture, and the part of it the carpet shows (x, y, w, h) in pixels
    pub width: u32,
    pub height: u32,
    pub rect: [u32; 4],
    /// that part, as it is now (PNG data URL)
    pub image: Option<String>,
    /// where it lies: points [x, z, u, v] and triangles
    pub places: Vec<Place>,
}

/// A texture a model asks for: file name and folder, and where the folder string sits in the file.
struct Tex { name: String, path: String, path_at: usize }

/// (every texture of the model, the face texture of each mesh by the offset of its mesh entry)
fn textures(d: &[u8]) -> Result<(Vec<Tex>, HashMap<usize, usize>)> {
    let meshes = parse_fmdl(d)?;
    let u16_ = |p: usize| -> usize { d.get(p..p + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]) as usize) };
    let u32_ = |p: usize| -> usize { d.get(p..p + 4).map_or(0, |b| u32::from_le_bytes(b.try_into().unwrap()) as usize) };
    let info = u32_(8);
    let (s0n, s1n, s0o, s1o) = (u32_(0x20), u32_(0x24), u32_(0x28), u32_(0x30));
    let s0: HashMap<usize, (usize, usize)> = (0..s0n).map(|i| info + i * 8).map(|p| (u16_(p), (u16_(p + 2), s0o + u32_(p + 4)))).collect();
    let s1: HashMap<usize, usize> = (0..s1n).map(|i| info + s0n * 8 + i * 12).map(|p| (u32_(p), s1o + u32_(p + 4))).collect();
    let row = |id: usize, size: usize, i: usize| -> Option<usize> { s0.get(&id).filter(|&&(n, _)| i < n).map(|&(_, o)| o + i * size) };
    let string = |i: usize| -> Option<(String, usize)> {
        let r = row(12, 8, i)?;
        let at = s1.get(&u16_(r))? + u32_(r + 4);
        Some((String::from_utf8_lossy(d.get(at..at + u16_(r + 2))?).into_owned(), at))
    };
    let mut all = vec![];
    for i in 0.. {
        let Some(r) = row(6, 4, i) else { break };
        let (Some((name, _)), Some((path, path_at))) = (string(u16_(r)), string(u16_(r + 2))) else { bail!("modelo de tapetes com uma textura que não se lê") };
        all.push(Tex { name, path, path_at });
    }
    let mut faces = HashMap::new();
    for m in &meshes {
        let Some(mat) = row(4, 16, u16_(m.info_at + 4)) else { continue };
        for k in 0..d.get(mat + 6).copied().unwrap_or(0) as usize {
            let Some(p) = row(7, 4, u16_(mat + 8) + k) else { break };
            let t = u16_(p + 2);
            if all.get(t).is_some_and(|x| x.name.starts_with(FACE)) { faces.insert(m.info_at, t); break; }
        }
    }
    Ok((all, faces))
}

fn stem(name: &str) -> &str { name.rsplit_once('.').map_or(name, |x| x.0) }

/// The file of a texture inside a pack, for the folder string `path`.
fn file_of(path: &str, name: &str) -> String { format!("Asset/{}#windx11/{}.ftex", path.trim_start_matches(ASSETS), stem(name)) }

/// A folder name of our own as long as `old`, so the model's string can be written over it.
fn own_folder(design: &str, old: &str) -> String {
    let h = format!("{design}/{old}").bytes().fold(0xcbf29ce484222325u64, |a, b| (a ^ b as u64).wrapping_mul(0x100000001b3));
    std::iter::once('k').chain(format!("{h:016x}").chars().cycle()).take(old.len()).collect()
}

/// The pattern folder inside a texture path ("…/bill/<folder>/sourceimages/").
fn folder_of(path: &str) -> Option<(usize, &str)> {
    let from = path.find("/bill/")? + 6;
    let len = path[from..].find('/')?;
    Some((from, &path[from..from + len]))
}

/// A full mip chain of a PNG, as a game texture.
fn ftex_of(png: &[u8]) -> Result<Vec<u8>> {
    let img = image::load_from_memory(png)?.to_rgba8();
    let (mut w, mut h) = (img.width() as usize, img.height() as usize);
    if w > 4096 || h > 4096 || w < 4 || h < 4 { bail!("imagem de tapete com um tamanho inválido"); }
    let (full_w, full_h) = (w as u32, h as u32);
    let mut pixels = img.into_raw();
    let mut mips = vec![];
    loop {
        mips.push(tex::encode_texture(tex::TexFormat::Dxt5, &pixels, w, h, false));
        if w <= 4 && h <= 4 { break; }
        (pixels, w, h) = tex::downscale(&pixels, w, h);
    }
    Ok(tex::build_ftex(tex::TexFormat::Dxt5, full_w, full_h, &mips))
}

impl Store {
    /// The carpets of a pattern's model, the left goal first.
    pub fn ab_carpets(&self, name: &str) -> Result<Vec<Carpet>> {
        let cpk = self.ab_cpk();
        let Some(fpk) = self.ab_read(&format!("{MODELS}/{name}/#Win/{name}.fpk"), cpk.as_ref()) else { return Ok(vec![]) };
        // face → (folder, file name, meshes)
        let mut found: BTreeMap<String, (String, String, Vec<Place>)> = BTreeMap::new();
        for (file, data) in fpk_entries(&fpk) {
            if !file.starts_with("myclub_90sys_") { continue; }
            let (all, faces) = textures(data)?;
            for m in parse_fmdl(data)? {
                let Some(t) = faces.get(&m.info_at).map(|&i| &all[i]) else { continue };
                let points = (0..m.positions.len() / 3).map(|n| [m.positions[n * 3], m.positions[n * 3 + 2], m.uvs[n * 2], m.uvs[n * 2 + 1]]).collect();
                found.entry(stem(&t.name).to_string()).or_insert_with(|| (t.path.clone(), t.name.clone(), vec![])).2.push(Place { points, tris: m.indices.clone() });
            }
        }
        found.into_iter().map(|(face, (path, file, places))| {
            let image = self.ab_read(&file_of(&path, &file), cpk.as_ref()).and_then(|b| tex::decode_ftex(&b, 0).ok());
            let (width, height) = image.as_ref().map_or((1024, 1024), |t| (t.width, t.height));
            let all = || places.iter().flat_map(|p| &p.points);
            let span = |i: usize, size: u32| {
                let (a, b) = all().fold((1.0f32, 0.0f32), |s, p| (s.0.min(p[i]), s.1.max(p[i])));
                let from = (a.max(0.0) * size as f32).round() as u32;
                (from, ((b.min(1.0) * size as f32).round() as u32).saturating_sub(from).max(1))
            };
            let ((x, w), (y, h)) = (span(2, width), span(3, height));
            let image = image.map(|t| -> Result<String> {
                let full = image::RgbaImage::from_raw(t.width, t.height, t.data).ok_or_else(|| anyhow!("textura inválida"))?;
                let mut out = std::io::Cursor::new(vec![]);
                image::imageops::crop_imm(&full, x, y, w, h).to_image().write_to(&mut out, image::ImageFormat::Png)?;
                Ok(format!("data:image/png;base64,{}", crate::b64(out.get_ref())))
            }).transpose()?;
            let side = if all().next().is_some_and(|p| p[0] < 0.0) { "left" } else { "right" };
            Ok(Carpet { face, side, width, height, rect: [x, y, w, h], image, places })
        }).collect()
    }

    /// Writes the design's carpet pictures (`[{face, png}]`) and points the carpet models in `fpk` at our own folder,
    /// where the textures that were not changed are copied too. Returns the folders used.
    pub(super) fn ab_write_carpets(&self, design: &str, fpk: &mut [u8], carpets: &[Value]) -> Result<Vec<String>> {
        let ours = self.our_livecpk()?;
        let cpk = self.ab_cpk();
        let mut edited: HashMap<&str, Vec<u8>> = HashMap::new();
        for c in carpets {
            let face = c["face"].as_str().unwrap_or_default();
            let png = c["png"].as_str().and_then(|u| u.split_once(',')).ok_or_else(|| anyhow!("falta a imagem de um tapete"))?.1;
            edited.insert(face, ftex_of(&crate::kitlab::b64_decode(png).ok_or_else(|| anyhow!("imagem de tapete inválida"))?)?);
        }
        let mut writes: Vec<(usize, String)> = vec![];
        let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
        let mut dirs: Vec<String> = vec![];
        for (file, data) in fpk_entries(fpk) {
            if !file.starts_with("myclub_90sys_") { continue; }
            let start = data.as_ptr() as usize - fpk.as_ptr() as usize;
            let (all, _) = textures(data)?;
            // the folders the face textures are in; anything else in them moves along
            let paths: Vec<&str> = all.iter().filter(|t| t.name.starts_with(FACE)).map(|t| t.path.as_str()).collect();
            for t in all.iter().filter(|t| paths.contains(&t.path.as_str())) {
                let Some((from, old)) = folder_of(&t.path) else { bail!("o modelo de tapetes usa um caminho desconhecido") };
                let new = own_folder(design, old);
                let path = format!("{}{new}{}", &t.path[..from], &t.path[from + old.len()..]);
                let face = t.name.starts_with(FACE);
                let body = edited.get(stem(&t.name)).cloned()
                    .or_else(|| self.ab_read(&file_of(&t.path, &t.name), cpk.as_ref()))
                    .or_else(|| face.then(|| ftex_of(include_bytes!("clear.png")).ok()).flatten());
                if let Some(b) = body { files.insert(file_of(&path, &t.name), b); }
                if !writes.iter().any(|w| w.0 == start + t.path_at) { writes.push((start + t.path_at, path)); }
                if !dirs.contains(&new) { dirs.push(new); }
            }
        }
        if writes.is_empty() { bail!("este modelo não tem tapetes"); }
        for (at, path) in writes { fpk[at..at + path.len()].copy_from_slice(path.as_bytes()); }
        for (rel, body) in files {
            let p = ours.join(rel);
            fs::create_dir_all(p.parent().ok_or_else(|| anyhow!("caminho inválido"))?)?;
            fs::write(p, body)?;
        }
        Ok(dirs)
    }

    /// Removes the texture folders a saved design made.
    pub(super) fn ab_drop_carpets(&self, design: &str, keep: &[String]) -> Result<()> {
        let ours = self.our_livecpk()?;
        for d in self.ab_load(design).iter().flat_map(|d| d["carpetDirs"].as_array().into_iter().flatten()).filter_map(Value::as_str) {
            // only the folders this module names: "k" and hex digits
            if keep.iter().any(|k| k == d) || !d.starts_with('k') || !d[1..].chars().all(|c| c.is_ascii_hexdigit()) { continue; }
            let p = ours.join(MODELS).join(d);
            if p.is_dir() && !ours.join(BILL).join(d).exists() { fs::remove_dir_all(p)?; }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn our_folder_is_as_long_as_the_one_it_replaces() {
        for old in ["como", "common", "bra_seriea", "p_uefaconference_and_more_than_16"] {
            let new = own_folder("kc_teste", old);
            assert_eq!(new.len(), old.len());
            assert!(new.starts_with('k') && new[1..].chars().all(|c| c.is_ascii_hexdigit()));
        }
        assert_ne!(own_folder("kc_a", "common"), own_folder("kc_b", "common"));
        assert_eq!(folder_of("/Assets/pes16/model/bg/common/bill/common/sourceimages/"), Some((35, "common")));
    }

    #[test]
    fn the_blank_carpet_is_transparent() {
        let img = image::load_from_memory(include_bytes!("clear.png")).unwrap().to_rgba8();
        assert!(img.pixels().all(|p| p.0[3] == 0));
    }

    #[test]
    fn the_carpet_models_of_the_pack_are_read() {
        let pack = r"D:\Games\SP Football Life 2027\SiderAddons\livecpk\Adboard_FL26\Asset\model\bg\common\bill";
        let Ok(fpk) = fs::read(format!(r"{pack}\bra_seriea\#Win\bra_seriea.fpk")) else { return };
        let mut faces = vec![];
        for (file, data) in fpk_entries(&fpk) {
            if !file.starts_with("myclub_90sys_") { continue; }
            let (all, by_mesh) = textures(data).unwrap();
            assert_eq!(by_mesh.len(), parse_fmdl(data).unwrap().len(), "{file}");
            faces.extend(by_mesh.values().map(|&i| stem(&all[i].name).to_string()));
            assert!(by_mesh.values().all(|&i| all[i].path.ends_with("/bill/bra_seriea/sourceimages/")), "{file}");
        }
        faces.sort();
        faces.dedup();
        assert_eq!(faces.len(), 7, "{faces:?}");
    }
}
