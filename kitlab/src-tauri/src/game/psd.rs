//! The part of the Photoshop format the scoreboard export needs: 8-bit RGBA layers, optionally inside folders. Written without
//! compression; read with the raw or PackBits channels Photoshop saves.
use anyhow::{anyhow, bail, Result};

pub struct Layer { pub name: String, /** folder it sits in; layers of one folder come together */ pub group: String, pub left: i32, pub top: i32, pub width: u32, pub height: u32, pub rgba: Vec<u8> }

fn name_block(out: &mut Vec<u8>, name: &str, section: Option<u32>) {
    let mut x = vec![0u8; 8]; // no mask, no blending ranges
    let ascii: Vec<u8> = name.chars().take(250).map(|c| if c.is_ascii() { c as u8 } else { b'?' }).collect();
    x.push(ascii.len() as u8);
    x.extend(&ascii);
    while (x.len() - 8) % 4 != 0 { x.push(0); }
    let wide: Vec<u16> = name.encode_utf16().collect();
    let len = (4 + 2 * wide.len() + 3) / 4 * 4;
    x.extend_from_slice(b"8BIMluni");
    x.extend((len as u32).to_be_bytes());
    let end = x.len() + len;
    x.extend((wide.len() as u32).to_be_bytes());
    for c in wide { x.extend(c.to_be_bytes()); }
    x.resize(end, 0);
    if let Some(s) = section {
        x.extend_from_slice(b"8BIMlsct");
        x.extend(4u32.to_be_bytes());
        x.extend(s.to_be_bytes());
    }
    out.extend((x.len() as u32).to_be_bytes());
    out.extend(x);
}

/// A document of `w`×`h` with the layers from the bottom one up.
pub fn write(w: u32, h: u32, layers: &[Layer]) -> Vec<u8> {
    // records in file order: a folder is closed by a hidden marker below its layers and named by a record above them
    enum Rec<'a> { Px(&'a Layer), Open(&'a str), Close }
    let mut recs = vec![];
    for (i, l) in layers.iter().enumerate() {
        if !l.group.is_empty() && (i == 0 || layers[i - 1].group != l.group) { recs.push(Rec::Close); }
        recs.push(Rec::Px(l));
        if !l.group.is_empty() && layers.get(i + 1).map_or(true, |n| n.group != l.group) { recs.push(Rec::Open(&l.group)); }
    }
    let mut info = (-(recs.len() as i16)).to_be_bytes().to_vec();
    let mut pixels = vec![];
    for r in &recs {
        let (rect, n, name, section) = match r {
            Rec::Px(l) => ([l.top, l.left, l.top + l.height as i32, l.left + l.width as i32], (l.width * l.height) as usize, l.name.as_str(), None),
            Rec::Open(g) => ([0; 4], 0, *g, Some(1)),
            Rec::Close => ([0; 4], 0, "</Layer group>", Some(3)),
        };
        for v in rect { info.extend(v.to_be_bytes()); }
        info.extend(4u16.to_be_bytes());
        for id in [-1i16, 0, 1, 2] { info.extend(id.to_be_bytes()); info.extend((2 + n as u32).to_be_bytes()); }
        info.extend_from_slice(b"8BIMnorm");
        info.extend([255, 0, if section.is_some() { 0x18 } else { 0 }, 0]);
        name_block(&mut info, name, section);
        for c in [3usize, 0, 1, 2] {
            pixels.extend(0u16.to_be_bytes());
            if let Rec::Px(l) = r { pixels.extend(l.rgba.iter().skip(c).step_by(4)); }
        }
    }
    info.extend(pixels);
    if info.len() % 2 != 0 { info.push(0); }
    // the flattened picture, for programs that show only that
    let mut flat = vec![0f32; (w * h * 4) as usize];
    for l in layers {
        for y in 0..l.height as i32 {
            for x in 0..l.width as i32 {
                let (px, py) = (l.left + x, l.top + y);
                if px < 0 || py < 0 || px >= w as i32 || py >= h as i32 { continue; }
                let s = &l.rgba[((y * l.width as i32 + x) * 4) as usize..][..4];
                let a = s[3] as f32 / 255.0;
                let d = &mut flat[((py * w as i32 + px) * 4) as usize..][..4];
                let out = a + d[3] * (1.0 - a);
                if out > 0.0 { for k in 0..3 { d[k] = (s[k] as f32 * a + d[k] * d[3] * (1.0 - a)) / out; } }
                d[3] = out;
            }
        }
    }
    let mut f = b"8BPS".to_vec();
    f.extend(1u16.to_be_bytes());
    f.extend([0; 6]);
    f.extend(4u16.to_be_bytes());
    f.extend(h.to_be_bytes());
    f.extend(w.to_be_bytes());
    f.extend(8u16.to_be_bytes());
    f.extend(3u16.to_be_bytes());
    f.extend([0; 8]); // colour mode data, image resources
    f.extend((info.len() as u32 + 8).to_be_bytes());
    f.extend((info.len() as u32).to_be_bytes());
    f.extend(info);
    f.extend(0u32.to_be_bytes()); // global mask
    f.extend(0u16.to_be_bytes());
    for c in 0..4 { f.extend(flat.iter().skip(c).step_by(4).map(|v| if c == 3 { (v * 255.0).round() as u8 } else { v.round() as u8 })); }
    f
}

struct Cur<'a> { b: &'a [u8], p: usize }
impl<'a> Cur<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> { let s = self.b.get(self.p..self.p.saturating_add(n)).ok_or_else(|| anyhow!("PSD truncado"))?; self.p += n; Ok(s) }
    fn u16(&mut self) -> Result<u16> { Ok(u16::from_be_bytes(self.take(2)?.try_into()?)) }
    fn u32(&mut self) -> Result<u32> { Ok(u32::from_be_bytes(self.take(4)?.try_into()?)) }
}

fn channel(data: &[u8], w: usize, h: usize) -> Result<Vec<u8>> {
    let mut c = Cur { b: data, p: 0 };
    match c.u16()? {
        0 => Ok(c.take(w * h)?.to_vec()),
        1 => {
            let rows: Vec<usize> = (0..h).map(|_| c.u16().map(usize::from)).collect::<Result<_>>()?;
            let mut out = Vec::with_capacity(w * h);
            for n in rows {
                let (row, end) = (c.take(n)?, out.len() + w);
                let mut i = 0;
                while i < row.len() && out.len() < end {
                    let k = row[i] as i8;
                    i += 1;
                    if k >= 0 { let n = k as usize + 1; out.extend_from_slice(row.get(i..i + n).ok_or_else(|| anyhow!("PSD: linha inválida"))?); i += n; }
                    else if k != -128 { let v = *row.get(i).ok_or_else(|| anyhow!("PSD: linha inválida"))?; out.extend(std::iter::repeat(v).take((1 - k as isize) as usize)); i += 1; }
                }
                out.resize(end, 0);
            }
            Ok(out)
        }
        _ => bail!("PSD: compressão não suportada (guarda em 8 bits por canal)"),
    }
}

/// The pixel layers of a document (folders left out).
pub fn read(file: &[u8]) -> Result<Vec<Layer>> {
    Ok(read_visible(file)?.into_iter().map(|(l, _)| l).collect())
}

/// The pixel layers from the bottom one up, each with whether its eye is on.
pub fn read_visible(file: &[u8]) -> Result<Vec<(Layer, bool)>> {
    let mut c = Cur { b: file, p: 0 };
    if c.take(4)? != b"8BPS" || c.u16()? != 1 { bail!("não é um ficheiro PSD"); }
    c.take(6 + 2 + 8)?;
    if c.u16()? != 8 || c.u16()? != 3 { bail!("o PSD tem de ser RGB com 8 bits por canal"); }
    for _ in 0..2 { let n = c.u32()? as usize; c.take(n)?; }
    c.u32()?;
    c.u32()?;
    let count = (c.u16()? as i16).unsigned_abs();
    let mut recs = vec![];
    for _ in 0..count {
        let r: Vec<i32> = (0..4).map(|_| c.u32().map(|v| v as i32)).collect::<Result<_>>()?;
        let n = c.u16()?;
        let channels: Vec<(i16, usize)> = (0..n).map(|_| Ok((c.u16()? as i16, c.u32()? as usize))).collect::<Result<_>>()?;
        let visible = c.take(12)?[10] & 2 == 0; // blend signature, key, opacity, clipping, flags (bit 1: hidden), filler
        let extra = c.u32()? as usize;
        let mut x = Cur { b: c.take(extra)?, p: 0 };
        for _ in 0..2 { let n = x.u32()? as usize; x.take(n)?; }
        let len = x.take(1)?[0] as usize;
        let mut name = String::from_utf8_lossy(x.take(len)?).into_owned();
        x.take((len + 4) / 4 * 4 - len - 1)?;
        while x.p + 12 <= x.b.len() {
            x.take(4)?;
            let key = x.take(4)?;
            let n = x.u32()? as usize;
            let body = x.take(n.min(x.b.len() - x.p))?;
            if key == b"luni" && body.len() >= 4 {
                let k = u32::from_be_bytes(body[..4].try_into()?) as usize;
                let wide: Vec<u16> = body[4..].chunks_exact(2).take(k).map(|v| u16::from_be_bytes([v[0], v[1]])).collect();
                name = String::from_utf16_lossy(&wide).trim_end_matches('\0').to_string();
            }
        }
        recs.push((r, channels, name, visible));
    }
    let mut out = vec![];
    for (r, channels, name, visible) in recs {
        let (w, h) = ((r[3] - r[1]).max(0) as usize, (r[2] - r[0]).max(0) as usize);
        if w > 30000 || h > 30000 || w * h > 64_000_000 { bail!("PSD: camada demasiado grande"); }
        let mut rgba = vec![0u8; w * h * 4];
        for o in rgba.iter_mut().skip(3).step_by(4) { *o = 255; }
        for (id, len) in channels {
            let data = c.take(len)?;
            let k = match id { 0..=2 => id as usize, -1 => 3, _ => continue };
            if w * h == 0 { continue; }
            for (i, v) in channel(data, w, h)?.into_iter().enumerate() { rgba[i * 4 + k] = v; }
        }
        if w * h > 0 { out.push((Layer { name, group: String::new(), left: r[1], top: r[0], width: w as u32, height: h as u32, rgba }, visible)); }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        let l = |name: &str, group: &str, left| Layer { name: name.into(), group: group.into(), left, top: -2, width: 3, height: 2, rgba: (0..24).collect() };
        let back = read(&write(8, 8, &[l("Fundo", "", 0), l("Painel · plate", "Marcador", 5), l("b", "Marcador", -1)])).unwrap();
        assert_eq!(back.iter().map(|l| (l.name.as_str(), l.left, l.top)).collect::<Vec<_>>(), [("Fundo", 0, -2), ("Painel · plate", 5, -2), ("b", -1, -2)]);
        assert_eq!(back[1].rgba, (0..24).collect::<Vec<u8>>());
        assert!(read_visible(&write(8, 8, &[l("Fundo", "", 0)])).unwrap().iter().all(|(_, v)| *v), "layers written by us are visible");
        // PackBits: three of 7, then the literal 9
        assert_eq!(channel(&[0, 1, 0, 4, 0xFE, 7, 0, 9], 4, 1).unwrap(), [7, 7, 7, 9]);
    }
}
