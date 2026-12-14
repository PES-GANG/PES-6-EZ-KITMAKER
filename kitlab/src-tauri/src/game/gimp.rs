//! GIMP's own command line, to read `.xcf` files: GIMP saves its tiles RLE or zlib packed in several precisions, so
//! rather than decode them here, GIMP 3 hides the guide layer, merges what is visible and exports a PNG.
use anyhow::{anyhow, bail, Result};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The `gimp-console` of the newest GIMP 3 found (override: the `GIMP_CONSOLE` variable).
pub fn find() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("GIMP_CONSOLE").map(PathBuf::from).filter(|p| p.is_file()) { return Some(p); }
    let mut roots: Vec<PathBuf> = vec![];
    for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] { if let Some(d) = std::env::var_os(var) { roots.push(PathBuf::from(d)); } }
    if let Some(d) = std::env::var_os("LOCALAPPDATA") { roots.push(Path::new(&d).join("Programs")); }
    let mut found: Vec<PathBuf> = vec![];
    for root in roots {
        let Ok(rd) = std::fs::read_dir(&root) else { continue };
        for e in rd.flatten() {
            if !e.file_name().to_string_lossy().to_ascii_uppercase().starts_with("GIMP") { continue; }
            let Ok(bin) = std::fs::read_dir(e.path().join("bin")) else { continue };
            for f in bin.flatten() {
                let n = f.file_name().to_string_lossy().to_ascii_lowercase();
                if n.starts_with("gimp-console-3") && n.ends_with(".exe") { found.push(f.path()); }
            }
        }
    }
    found.sort();
    found.pop()
}

/// Opens `xcf`, hides the layer(s) called `skip`, merges the visible ones and writes them to `png`.
pub fn xcf_to_png(xcf: &Path, skip: &str, png: &Path) -> Result<()> {
    let exe = find().ok_or_else(|| anyhow!("Não encontrei o GIMP 3 neste PC (é preciso para ler .xcf). Exporta a camada visível como PNG ou PSD."))?;
    let dir = std::env::temp_dir().join(format!("kitlab-xcf-{}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    let q = |p: &Path| p.to_string_lossy().replace('\\', "/").replace('"', "");
    let (src, script) = (dir.join("in.xcf"), dir.join("run.scm"));
    std::fs::copy(xcf, &src)?;
    let _ = std::fs::remove_file(png);
    std::fs::write(&script, format!(
        "(define image (car (gimp-file-load RUN-NONINTERACTIVE \"{}\")))\n\
         (for-each (lambda (l) (if (string-ci=? (car (gimp-item-get-name l)) \"{}\") (gimp-item-set-visible l FALSE)))\n\
           (vector->list (car (gimp-image-get-layers image))))\n\
         (gimp-image-merge-visible-layers image CLIP-TO-IMAGE)\n\
         (gimp-file-save RUN-NONINTERACTIVE image \"{}\")\n",
        q(&src), skip.replace('\\', "").replace('"', ""), q(png)))?;
    let mut cmd = Command::new(&exe);
    cmd.args(["-i", "--batch-interpreter=plug-in-script-fu-eval", "-b"])
        .arg(format!("(load \"{}\")", q(&script)))
        .args(["-b", "(gimp-quit 0)"])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
    let mut child = cmd.spawn()?;
    let start = Instant::now();
    let done = loop {
        if child.try_wait()?.is_some() { break true; }
        if start.elapsed() > Duration::from_secs(180) { let _ = child.kill(); let _ = child.wait(); break false; }
        std::thread::sleep(Duration::from_millis(150));
    };
    let _ = std::fs::remove_dir_all(&dir);
    if !done { bail!("O GIMP demorou demasiado a abrir o ficheiro"); }
    if !png.is_file() { bail!("O GIMP não conseguiu abrir o .xcf (há alguma camada visível?)"); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::{psd::Layer, xcf};

    /// Needs GIMP 3 on the machine; skipped where there is none.
    #[test]
    fn reads_back_what_we_write() {
        if find().is_none() { eprintln!("no GIMP 3 here: skipped"); return; }
        let mut shirt = vec![0u8; 2048 * 2048 * 4];
        for (i, p) in shirt.chunks_mut(4).enumerate() { p.copy_from_slice(&if (i % 2048) < 1000 { [200, 30, 30, 255] } else { [10, 20, 220, 128] }); }
        let guide = [255u8, 255, 0, 255].repeat(2048 * 2048);
        let l = |name: &str, rgba: Vec<u8>| Layer { name: name.into(), group: String::new(), left: 0, top: 0, width: 2048, height: 2048, rgba };
        let dir = std::env::temp_dir().join("kitlab-gimp-test");
        std::fs::create_dir_all(&dir).unwrap();
        let (x, p) = (dir.join("a.xcf"), dir.join("a.png"));
        std::fs::write(&x, xcf::write(2048, 2048, &[l("shirt", shirt), l("Edge guide", guide)])).unwrap();
        xtp(&x, &p);
        let img = image::open(&p).unwrap().to_rgba8();
        assert_eq!((img.width(), img.height()), (2048, 2048));
        assert_eq!(img.get_pixel(500, 700).0, [200, 30, 30, 255], "guide layer hidden, garment kept");
        assert_eq!(img.get_pixel(1500, 1900).0, [10, 20, 220, 128], "transparency kept");
        let _ = std::fs::remove_dir_all(&dir);
    }
    fn xtp(x: &Path, p: &Path) { xcf_to_png(x, "edge guide", p).unwrap(); }
}
