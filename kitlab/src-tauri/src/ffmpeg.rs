//! ffmpeg for the adboard videos, downloaded on request into KitCreatorData\ffmpeg. One pinned official build,
//! checked against its published SHA-256 before anything is unpacked.
use anyhow::{anyhow, bail, Context, Result};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const URL: &str = "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip";
const SHA256: &str = "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd";
/// bytes of the download
pub const SIZE: u64 = 119_467_219;

pub fn exe(data_dir: &Path) -> PathBuf { data_dir.join("ffmpeg").join("ffmpeg.exe") }

/// Takes ffmpeg.exe out of `zip` into `dir`, only when the file is the expected one.
fn unpack(zip: &Path, dir: &Path, sha: &str) -> Result<PathBuf> {
    let mut hash = Sha256::new();
    std::io::copy(&mut fs::File::open(zip)?, &mut hash)?;
    if format!("{:x}", hash.finalize()) != sha { bail!("Download incompleto ou inválido"); }
    let mut z = zip::ZipArchive::new(fs::File::open(zip)?)?;
    let name = z.file_names().find(|n| n.ends_with("/bin/ffmpeg.exe")).map(str::to_string).ok_or_else(|| anyhow!("Download incompleto ou inválido"))?;
    let (part, out) = (dir.join("ffmpeg.exe.part"), dir.join("ffmpeg.exe"));
    std::io::copy(&mut z.by_name(&name)?, &mut fs::File::create(&part)?)?;
    let _ = fs::remove_file(&out);
    fs::rename(&part, &out)?;
    Ok(out)
}

pub fn install(data_dir: &Path, progress: impl Fn(u64)) -> Result<PathBuf> {
    let dir = data_dir.join("ffmpeg");
    fs::create_dir_all(&dir)?;
    let zip = dir.join("download.zip.part");
    let done = (|| {
        let r = ureq::AgentBuilder::new().timeout_connect(std::time::Duration::from_secs(10)).timeout_read(std::time::Duration::from_secs(30)).build()
            .get(URL).set("User-Agent", "PES-KitLab").call().context("Erro ao descarregar")?;
        let (mut rd, mut f) = (r.into_reader().take(SIZE), fs::File::create(&zip)?);
        let (mut buf, mut got, mut last) = (vec![0u8; 256 * 1024], 0u64, u64::MAX);
        loop {
            let n = rd.read(&mut buf)?;
            if n == 0 { break }
            f.write_all(&buf[..n])?;
            got += n as u64;
            let pct = got * 100 / SIZE;
            if pct != last { last = pct; progress(pct); }
        }
        drop(f);
        unpack(&zip, &dir, SHA256)
    })();
    let _ = fs::remove_file(&zip);
    done
}

pub fn remove(data_dir: &Path) -> Result<()> {
    let dir = data_dir.join("ffmpeg");
    if dir.is_dir() { fs::remove_dir_all(dir)?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_expected_zip_is_unpacked() {
        let dir = std::env::temp_dir().join(format!("kc-ffmpeg-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let zip = dir.join("a.zip");
        let mut w = zip::ZipWriter::new(fs::File::create(&zip).unwrap());
        w.start_file("ffmpeg-x/bin/ffmpeg.exe", zip::write::SimpleFileOptions::default()).unwrap();
        w.write_all(b"MZ fake").unwrap();
        w.finish().unwrap();
        let sha = format!("{:x}", Sha256::digest(fs::read(&zip).unwrap()));
        assert!(unpack(&zip, &dir, SHA256).is_err());
        assert!(!dir.join("ffmpeg.exe").exists());
        assert_eq!(fs::read(unpack(&zip, &dir, &sha).unwrap()).unwrap(), b"MZ fake");
        fs::remove_dir_all(&dir).unwrap();
    }
}
