//! Konami AFP ("TXP2") files inside the scoreboard packs (`content\scoreboards\<pack>\common\menu\**\*.bin`).
//! Layout: `.bin` = WESYS (zlib) → part table (LE) → AFP: `TXP2`, 3 BE words, 23 BE header words, then the tables.
//! Textures are LZSS-compressed `TXDT` blobs (0x30-byte header, ARGB pixels or 8-bit masks), UVs are 10-byte records and
//! shapes are `GE2D` vertex lists. Everything inside the AFP is big-endian; the part table is little-endian.
use anyhow::{anyhow, bail, Result};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};

pub const FMT_ARGB: u32 = 0x1122_1015;
pub const FMT_A8: u32 = 0x1122_101a;
const TXDT_HEAD: usize = 0x30;

// header word indices (after the 16 bytes of `TXP2` + 3 words)
const H_NUM_TEX: usize = 2;
const H_TEX_INFOS: usize = 3;
const H_NUM_UV: usize = 5;
const H_UV: usize = 6;
const H_NAMP_UV: usize = 7;
const H_NUM_SHAPE: usize = 18;
const H_SHAPE: usize = 19;
pub(crate) const H_NUM_SCENE: usize = 15;
pub(crate) const H_SCENE: usize = 16;
/// offset words that must lie before the texture blobs for `replace_texture` to be safe
const H_OFFSETS: &[usize] = &[3, 4, 6, 7, 9, 10, 12, 13, 14, 16, 17, 19, 20, 21, 22];

fn be32(d: &[u8], o: usize) -> Result<u32> { d.get(o..o + 4).map(|b| u32::from_be_bytes(b.try_into().unwrap())).ok_or_else(|| anyhow!("AFP truncado")) }
fn be16(d: &[u8], o: usize) -> Result<u16> { d.get(o..o + 2).map(|b| u16::from_be_bytes(b.try_into().unwrap())).ok_or_else(|| anyhow!("AFP truncado")) }
fn le32(d: &[u8], o: usize) -> Result<u32> { d.get(o..o + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap())).ok_or_else(|| anyhow!("AFP truncado")) }
fn put_be32(d: &mut [u8], o: usize, v: u32) { d[o..o + 4].copy_from_slice(&v.to_be_bytes()); }

// ------------------------------------------------------------------------------------------------ LZSS
const N: usize = 4096;
const F: usize = 18;
const PRE: usize = N - F; // virtual zero bytes before the data (the ring starts zeroed, write pointer at 4078)
const HBITS: u32 = 16;
const CHAIN: usize = 4096;

/// Okumura LZSS as used by the game: flag bits LSB first (1 = literal), 12-bit ring position + 4-bit length (3..=18).
pub fn lzss_decode(src: &[u8], out_len: usize) -> Vec<u8> {
    let mut ring = vec![0u8; N];
    let mut r = N - F;
    let mut out = Vec::with_capacity(out_len);
    let mut i = 0;
    while i < src.len() && out.len() < out_len {
        let fl = src[i];
        i += 1;
        for k in 0..8 {
            if out.len() >= out_len || i >= src.len() { break; }
            if fl >> k & 1 == 1 {
                let c = src[i];
                i += 1;
                out.push(c);
                ring[r] = c;
                r = (r + 1) % N;
            } else {
                if i + 1 >= src.len() { break; }
                let (b1, b2) = (src[i] as usize, src[i + 1] as usize);
                i += 2;
                let pos = b1 | ((b2 & 0xF0) << 4);
                let len = (b2 & 0x0F) + 3;
                for j in 0..len {
                    let c = ring[(pos + j) % N];
                    out.push(c);
                    ring[r] = c;
                    r = (r + 1) % N;
                }
            }
        }
    }
    out.truncate(out_len);
    out
}

fn lz_hash(b: &[u8], i: usize) -> usize {
    let v = (b[i] as u32) | ((b[i + 1] as u32) << 8) | ((b[i + 2] as u32) << 16);
    (v.wrapping_mul(2654435761) >> (32 - HBITS)) as usize
}

fn lz_find(buf: &[u8], head: &[i32], prev: &[i32], p: usize) -> (usize, usize) {
    let (mut best_len, mut best_q) = (0usize, 0usize);
    if p + 2 < buf.len() {
        let maxl = F.min(buf.len() - p);
        let mut cand = head[lz_hash(buf, p)];
        let mut chain = 0;
        while cand >= 0 && chain < CHAIN {
            let q = cand as usize;
            if q >= p { cand = prev[q]; continue; }
            if p - q > PRE { break; }
            let mut l = 0;
            while l < maxl && buf[q + l] == buf[p + l] { l += 1; }
            if l > best_len {
                best_len = l;
                best_q = q;
                if l == maxl { break; }
            }
            cand = prev[q];
            chain += 1;
        }
    }
    (best_len, best_q)
}

/// Greedy longest-match LZSS with a full hash chain: the output is the same size as the game's own compressor.
pub fn lzss_encode(data: &[u8]) -> Vec<u8> {
    let mut buf = vec![0u8; PRE];
    buf.extend_from_slice(data);
    let mut head = vec![-1i32; 1 << HBITS];
    let mut prev = vec![-1i32; buf.len()];
    fn insert(i: usize, head: &mut [i32], prev: &mut [i32], buf: &[u8]) {
        if i + 2 < buf.len() {
            let h = lz_hash(buf, i);
            prev[i] = head[h];
            head[h] = i as i32;
        }
    }
    for i in 0..PRE { insert(i, &mut head, &mut prev, &buf); }
    let mut out: Vec<u8> = Vec::with_capacity(data.len() / 3 + 16);
    let mut p = PRE;
    let mut flag_pos = 0;
    out.push(0);
    let mut bit = 0u8;
    while p < buf.len() {
        let (len, q) = lz_find(&buf, &head, &prev, p);
        if bit == 8 {
            flag_pos = out.len();
            out.push(0);
            bit = 0;
        }
        if len >= 3 {
            let idx = q % N;
            out.push((idx & 0xFF) as u8);
            out.push((((idx >> 4) & 0xF0) | (len - 3)) as u8);
            for k in 0..len { insert(p + k, &mut head, &mut prev, &buf); }
            p += len;
        } else {
            out[flag_pos] |= 1 << bit;
            out.push(buf[p]);
            insert(p, &mut head, &mut prev, &buf);
            p += 1;
        }
        bit += 1;
    }
    out
}

// ------------------------------------------------------------------------------------------------ AFP
#[derive(Clone, Debug)]
pub struct TexInfo { pub index: usize, pub name: String, pub width: u32, pub height: u32, pub format: u32 }
impl TexInfo {
    /// 32-bit ARGB textures and 8-bit masks (A8) can be replaced.
    pub fn editable(&self) -> bool { self.format == FMT_ARGB || self.format == FMT_A8 }
}
#[derive(Clone, Debug)]
pub struct Uv { pub index: usize, pub tex: u16, pub x1: f32, pub y1: f32, pub x2: f32, pub y2: f32, pub name: Option<String> }
#[derive(Clone, Debug)]
pub struct Shape { pub index: usize, pub name: String, pub vertices: Vec<(f32, f32)>, /// RGBA after the vertex list (grey = guide, green = texture slot, red = area marker); [0; 4] when unknown
    pub color: [u8; 4] }
#[derive(Debug)]
pub struct Rgba { pub width: u32, pub height: u32, pub data: Vec<u8> }

impl Rgba {
    fn clamp_rect(&self, r: (f32, f32, f32, f32)) -> (usize, usize, usize, usize) {
        let (w, h) = (self.width as usize, self.height as usize);
        let c = |v: f32, m: usize| (v.max(0.0).round() as usize).min(m);
        let (x1, y1, x2, y2) = (c(r.0, w), c(r.1, h), c(r.2, w), c(r.3, h));
        (x1.min(x2), y1.min(y2), x1.max(x2), y1.max(y2))
    }

    /// The visible colours (alpha > 0) inside a rectangle given in texture pixels, most frequent first. Near colours (3 bits per
    /// channel) are grouped and shown as the most frequent exact colour of the group; anti-aliased edges keep their RGB, so a plate
    /// has a handful of colours, not thousands.
    pub fn colors_in(&self, r: (f32, f32, f32, f32), max: usize) -> Vec<([u8; 3], u32)> {
        let (x1, y1, x2, y2) = self.clamp_rect(r);
        let mut exact: std::collections::HashMap<u32, u32> = std::collections::HashMap::new();
        for y in y1..y2 {
            for p in self.data[(y * self.width as usize + x1) * 4..(y * self.width as usize + x2) * 4].chunks_exact(4) {
                if p[3] > 0 { *exact.entry(u32::from_be_bytes([0, p[0], p[1], p[2]])).or_default() += 1; }
            }
        }
        // group: key -> (total, best exact colour, its count)
        let mut groups: std::collections::HashMap<u32, (u32, u32, u32)> = std::collections::HashMap::new();
        for (&c, &n) in &exact {
            let (rr, gg, bb) = ((c >> 16) as u8, (c >> 8) as u8, c as u8);
            let key = ((rr >> 3) as u32) << 10 | ((gg >> 3) as u32) << 5 | (bb >> 3) as u32;
            let e = groups.entry(key).or_insert((0, c, 0));
            e.0 += n;
            if n > e.2 { e.1 = c; e.2 = n; }
        }
        let mut v: Vec<([u8; 3], u32)> = groups.values().map(|&(t, c, _)| ([(c >> 16) as u8, (c >> 8) as u8, c as u8], t)).collect();
        v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        v.truncate(max);
        v
    }

    /// Paints the visible pixels (alpha > 0) of the rectangle whose colour is within `tol` of `from` (per channel) with `to`;
    /// the alpha is kept, so anti-aliased edges stay smooth. Returns how many pixels changed.
    pub fn recolor(&mut self, r: (f32, f32, f32, f32), from: [u8; 3], to: [u8; 3], tol: u8) -> u32 {
        let (x1, y1, x2, y2) = self.clamp_rect(r);
        let w = self.width as usize;
        let mut n = 0;
        for y in y1..y2 {
            for p in self.data[(y * w + x1) * 4..(y * w + x2) * 4].chunks_exact_mut(4) {
                if p[3] > 0 && (0..3).all(|k| p[k].abs_diff(from[k]) <= tol) && p[..3] != to {
                    p[..3].copy_from_slice(&to);
                    n += 1;
                }
            }
        }
        n
    }
}

pub struct Afp {
    /// the 8 first bytes of the WESYS header, kept to write the file back the same way (None = the file was not WESYS)
    wes: Option<[u8; 8]>,
    pub(crate) raw: Vec<u8>,
    pub(crate) apk: usize,
    part: usize,
    pub(crate) h: [u32; 23],
    /// textures already decoded (the previews draw the same file again and again)
    cache: Mutex<HashMap<usize, Option<Arc<Rgba>>>>,
}

impl Afp {
    pub fn parse(file: &[u8]) -> Result<Afp> {
        let (wes, raw) = if super::wesys::is_wesys(file) {
            let mut out = Vec::new();
            ZlibDecoder::new(&file[16..]).read_to_end(&mut out).map_err(|e| anyhow!("WESYS inválido: {e}"))?;
            (Some(<[u8; 8]>::try_from(&file[..8]).unwrap()), out)
        } else {
            (None, file.to_vec())
        };
        let cnt = le32(&raw, 0)? as usize;
        let idx = le32(&raw, 4)? as usize;
        if cnt == 0 || cnt > 16 { bail!("tabela de partes inválida"); }
        let mut found = None;
        for k in 0..cnt {
            let ds = le32(&raw, idx + 12 * k)? as usize;
            if raw.get(ds..ds + 4) == Some(b"TXP2") { found = Some((k, ds)); break; }
        }
        let (part, apk) = found.ok_or_else(|| anyhow!("sem AFP (TXP2)"))?;
        let mut h = [0u32; 23];
        for (k, w) in h.iter_mut().enumerate() { *w = be32(&raw, apk + 16 + 4 * k)?; }
        Ok(Afp { wes, raw, apk, part, h, cache: Default::default() })
    }

    /// The file as the game reads it (WESYS-wrapped when the source was).
    pub fn to_file(&self) -> Result<Vec<u8>> {
        let Some(wes) = self.wes else { return Ok(self.raw.clone()) };
        let mut z = ZlibEncoder::new(Vec::new(), Compression::best());
        z.write_all(&self.raw)?;
        let comp = z.finish()?;
        let mut out = Vec::with_capacity(16 + comp.len());
        out.extend_from_slice(&wes);
        out.extend_from_slice(&(comp.len() as u32).to_le_bytes());
        out.extend_from_slice(&(self.raw.len() as u32).to_le_bytes());
        out.extend_from_slice(&comp);
        Ok(out)
    }

    fn cstr(&self, rel: u32) -> String {
        let o = self.apk + rel as usize;
        let Some(tail) = self.raw.get(o..) else { return String::new() };
        let e = tail.iter().position(|&b| b == 0).unwrap_or(tail.len());
        String::from_utf8_lossy(&tail[..e]).into_owned()
    }

    // ---------------------------------------------------------------- textures
    pub fn texture_count(&self) -> usize { self.h[H_NUM_TEX] as usize }

    fn tex_rec(&self, i: usize) -> Result<(u32, u32, u32)> {
        if i >= self.texture_count() { bail!("textura {i} não existe"); }
        let o = self.apk + self.h[H_TEX_INFOS] as usize + 12 * i;
        Ok((be32(&self.raw, o)?, be32(&self.raw, o + 4)?, be32(&self.raw, o + 8)?))
    }

    fn tex_blob(&self, i: usize) -> Result<(usize, usize, usize)> {
        let (_, _, dof) = self.tex_rec(i)?;
        let b = self.apk + dof as usize;
        Ok((b, be32(&self.raw, b)? as usize, be32(&self.raw, b + 4)? as usize))
    }

    fn tex_raw(&self, i: usize, limit: Option<usize>) -> Result<Vec<u8>> {
        let (b, usz, csz) = self.tex_blob(i)?;
        let want = limit.map_or(usz, |l| l.min(usz));
        if csz == 0 {
            // stored without compression (the Mod Studio packs): the raw TXDT follows the two size words
            return Ok(self.raw.get(b + 8..b + 8 + want).ok_or_else(|| anyhow!("textura {i} truncada"))?.to_vec());
        }
        let src = self.raw.get(b + 8..b + 8 + csz).ok_or_else(|| anyhow!("textura {i} truncada"))?;
        Ok(lzss_decode(src, want))
    }

    pub fn textures(&self) -> Result<Vec<TexInfo>> {
        (0..self.texture_count()).map(|i| {
            let (nof, _, _) = self.tex_rec(i)?;
            let head = self.tex_raw(i, Some(TXDT_HEAD))?;
            if head.get(..4) != Some(b"TXDT") { bail!("textura {i}: sem TXDT"); }
            Ok(TexInfo { index: i, name: self.cstr(nof), width: be16(&head, 0x10)? as u32, height: be16(&head, 0x12)? as u32, format: be32(&head, 0x14)? })
        }).collect()
    }

    pub fn decode_texture(&self, i: usize) -> Result<Rgba> {
        let raw = self.tex_raw(i, None)?;
        if raw.get(..4) != Some(b"TXDT") { bail!("textura {i}: sem TXDT"); }
        let (w, h, fmt) = (be16(&raw, 0x10)? as usize, be16(&raw, 0x12)? as usize, be32(&raw, 0x14)?);
        let px = &raw[TXDT_HEAD..];
        let mut data = vec![0u8; w * h * 4];
        match fmt {
            FMT_ARGB => {
                if px.len() < w * h * 4 { bail!("textura {i}: pixels em falta"); }
                for (o, s) in data.chunks_exact_mut(4).zip(px.chunks_exact(4)) { o.copy_from_slice(&[s[1], s[2], s[3], s[0]]); }
            }
            FMT_A8 => {
                if px.len() < w * h { bail!("textura {i}: pixels em falta"); }
                for (o, &v) in data.chunks_exact_mut(4).zip(px.iter()) { o.copy_from_slice(&[255, 255, 255, v]); }
            }
            _ => bail!("textura {i}: formato {fmt:#x} não suportado"),
        }
        Ok(Rgba { width: w as u32, height: h as u32, data })
    }

    /// Replaces the pixels of an ARGB or A8 texture (same size; RGBA in). An A8 mask takes the alpha of the image, or its brightness when the
    /// image is fully opaque. The blob is recompressed and every offset after it is shifted.
    pub fn texture_cached(&self, i: usize) -> Option<Arc<Rgba>> {
        self.cache.lock().unwrap_or_else(|e| e.into_inner()).entry(i).or_insert_with(|| self.decode_texture(i).ok().map(Arc::new)).clone()
    }

    pub fn replace_texture(&mut self, i: usize, rgba: &[u8]) -> Result<()> {
        self.cache.get_mut().unwrap_or_else(|e| e.into_inner()).clear();
        let mut raw = self.tex_raw(i, None)?;
        let (w, h, fmt) = (be16(&raw, 0x10)? as usize, be16(&raw, 0x12)? as usize, be32(&raw, 0x14)?);
        if fmt != FMT_ARGB && fmt != FMT_A8 { bail!("só texturas ARGB e A8 podem ser substituídas"); }
        if rgba.len() != w * h * 4 { bail!("a imagem tem de ter {w}x{h}"); }
        if fmt == FMT_ARGB {
            for (o, s) in raw[TXDT_HEAD..].chunks_exact_mut(4).zip(rgba.chunks_exact(4)) { o.copy_from_slice(&[s[3], s[0], s[1], s[2]]); }
        } else {
            if raw.len() < TXDT_HEAD + w * h { bail!("textura {i}: pixels em falta"); }
            let opaque = rgba.chunks_exact(4).all(|s| s[3] == 255);
            for (o, s) in raw[TXDT_HEAD..].iter_mut().zip(rgba.chunks_exact(4)) {
                *o = if opaque { ((s[0] as u32 * 299 + s[1] as u32 * 587 + s[2] as u32 * 114) / 1000) as u8 } else { s[3] };
            }
        }
        let (b, usz, old_csz) = self.tex_blob(i)?;
        let stored = old_csz == 0; // keep the way the pack stores it
        let old_len = 8 + if stored { usz } else { old_csz };
        let comp = if stored { raw.clone() } else { lzss_encode(&raw) };
        let mut blob = Vec::with_capacity(8 + comp.len());
        blob.extend_from_slice(&(raw.len() as u32).to_be_bytes());
        blob.extend_from_slice(&(if stored { 0 } else { comp.len() } as u32).to_be_bytes());
        blob.extend_from_slice(&comp);
        let delta = blob.len() as i64 - old_len as i64;

        // layout checks: the texture blobs are the last data of the AFP, and the AFP is the last part of the file
        let n = self.texture_count();
        let mut first_tex = u32::MAX;
        for j in 0..n { first_tex = first_tex.min(self.tex_rec(j)?.2); }
        if H_OFFSETS.iter().any(|&k| self.h[k] >= first_tex) { bail!("layout do AFP não suportado (tabelas depois das texturas)"); }
        let cnt = le32(&self.raw, 0)? as usize;
        let idx = le32(&self.raw, 4)? as usize;
        let pk = idx + 12 * self.part;
        let (ds, sz) = (le32(&self.raw, pk)? as usize, le32(&self.raw, pk + 4)? as usize);
        for k in 0..cnt { if k != self.part && le32(&self.raw, idx + 12 * k)? as usize > ds { bail!("layout do ficheiro não suportado (parte depois do AFP)"); } }
        if ds + sz != self.raw.len() { bail!("layout do ficheiro não suportado (dados depois do AFP)"); }

        self.raw.splice(b..b + old_len, blob);
        let this_off = self.tex_rec(i)?.2;
        for j in 0..n {
            let o = self.apk + self.h[H_TEX_INFOS] as usize + 12 * j;
            if j == i { put_be32(&mut self.raw, o + 4, (8 + comp.len()) as u32); } // entry length = whole blob
            else {
                let dof = be32(&self.raw, o + 8)?;
                if dof > this_off { put_be32(&mut self.raw, o + 8, (dof as i64 + delta) as u32); }
            }
        }
        let tot = be32(&self.raw, self.apk + 12)? as i64 + delta;
        put_be32(&mut self.raw, self.apk + 12, tot as u32);
        self.raw[pk + 4..pk + 8].copy_from_slice(&((sz as i64 + delta) as u32).to_le_bytes());
        Ok(())
    }

    // ---------------------------------------------------------------- UVs
    fn namp(&self, rel: u32) -> Result<Vec<Option<String>>> {
        let base = self.apk + rel as usize;
        if self.raw.get(base..base + 4) != Some(b"NAMP") { bail!("tabela de nomes inválida"); }
        let cnt = be32(&self.raw, base + 16)? as usize;
        let end = base + 20 + 12 * (cnt + 1);
        let mut out = vec![None; cnt];
        for k in 0..=cnt { // the root of the name tree comes on top of the `cnt` names
            let w = be32(&self.raw, base + 20 + 12 * k)?;
            let nof = be32(&self.raw, base + 20 + 12 * k + 4)?;
            let abs = self.apk + nof as usize;
            let slot = (w & 0xFFFF) as usize;
            // the tree root "names" itself inside the table
            if slot < cnt && abs >= end { out[slot] = Some(self.cstr(nof)); }
        }
        Ok(out)
    }

    pub fn uvs(&self) -> Result<Vec<Uv>> {
        let n = self.h[H_NUM_UV] as usize;
        let names = self.namp(self.h[H_NAMP_UV]).unwrap_or_default();
        let o = self.apk + self.h[H_UV] as usize;
        (0..n).map(|i| {
            let r = o + 10 * i;
            Ok(Uv { index: i, tex: be16(&self.raw, r)?, x1: be16(&self.raw, r + 2)? as f32 / 2.0, y1: be16(&self.raw, r + 4)? as f32 / 2.0,
                    x2: be16(&self.raw, r + 6)? as f32 / 2.0, y2: be16(&self.raw, r + 8)? as f32 / 2.0, name: names.get(i).cloned().flatten() })
        }).collect()
    }

    /// Rectangle in texture pixels (half-pixel precision, like the game's table).
    pub fn set_uv(&mut self, i: usize, x1: f32, y1: f32, x2: f32, y2: f32) -> Result<()> {
        if i >= self.h[H_NUM_UV] as usize { bail!("UV {i} não existe"); }
        let r = self.apk + self.h[H_UV] as usize + 10 * i;
        for (k, v) in [x1, y1, x2, y2].iter().enumerate() {
            let q = (v * 2.0).round().clamp(0.0, 65535.0) as u16;
            self.raw[r + 2 + 2 * k..r + 4 + 2 * k].copy_from_slice(&q.to_be_bytes());
        }
        Ok(())
    }

    // ---------------------------------------------------------------- scenes (AP2 animation data, see ap2.rs)
    /// (name, start in `raw`, length) of every scene.
    pub fn scene_blocks(&self) -> Result<Vec<(String, usize, usize)>> {
        let o = self.apk + self.h[H_SCENE] as usize;
        (0..self.h[H_NUM_SCENE] as usize).map(|i| {
            let (nof, len, dof) = (be32(&self.raw, o + 12 * i)?, be32(&self.raw, o + 12 * i + 4)? as usize, be32(&self.raw, o + 12 * i + 8)? as usize);
            Ok((self.cstr(nof), self.apk + dof, len))
        }).collect()
    }

    // ---------------------------------------------------------------- shapes
    fn shape_rec(&self, i: usize) -> Result<(u32, usize, usize)> {
        if i >= self.h[H_NUM_SHAPE] as usize { bail!("shape {i} não existe"); }
        let o = self.apk + self.h[H_SHAPE] as usize + 12 * i;
        Ok((be32(&self.raw, o)?, be32(&self.raw, o + 4)? as usize, self.apk + be32(&self.raw, o + 8)? as usize))
    }

    pub fn shapes(&self) -> Result<Vec<Shape>> {
        (0..self.h[H_NUM_SHAPE] as usize).map(|i| {
            let (nof, len, d) = self.shape_rec(i)?;
            let mut vertices = vec![];
            let mut color = [0u8; 4];
            if self.raw.get(d..d + 4) == Some(b"GE2D") && len >= 0x34 {
                let n = be16(&self.raw, d + 0x14)? as usize;
                if 0x34 + n * 8 <= len {
                    for k in 0..n {
                        let o = d + 0x34 + 8 * k;
                        vertices.push((f32::from_bits(be32(&self.raw, o)?), f32::from_bits(be32(&self.raw, o + 4)?)));
                    }
                    if let Some(c) = self.raw.get(d + 0x34 + n * 8 + 8..d + 0x34 + n * 8 + 12) { color.copy_from_slice(c); }
                }
            }
            Ok(Shape { index: i, name: self.cstr(nof), vertices, color })
        }).collect()
    }

    /// Same number of vertices only: the shape is rewritten in place, so nothing moves.
    pub fn set_shape_vertices(&mut self, i: usize, v: &[(f32, f32)]) -> Result<()> {
        let (_, len, d) = self.shape_rec(i)?;
        if self.raw.get(d..d + 4) != Some(b"GE2D") { bail!("shape sem GE2D"); }
        let n = be16(&self.raw, d + 0x14)? as usize;
        if v.len() != n || 0x34 + n * 8 > len { bail!("a shape tem {n} vértices"); }
        for (k, (x, y)) in v.iter().enumerate() {
            put_be32(&mut self.raw, d + 0x34 + 8 * k, x.to_bits());
            put_be32(&mut self.raw, d + 0x34 + 8 * k + 4, y.to_bits());
        }
        Ok(())
    }
}
