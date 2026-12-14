//! CRI USM, as the game's adboard videos use it: one MPEG-1 stream, one `@SFV` chunk per frame, coding order.
//! `mux` writes a new stream into the shell of an existing file (its tables are patched, never rebuilt from nothing).

use anyhow::{anyhow, bail, Result};

fn be16(d: &[u8], o: usize) -> usize { u16::from_be_bytes([d[o], d[o + 1]]) as usize }
fn be32(d: &[u8], o: usize) -> usize { u32::from_be_bytes(d[o..o + 4].try_into().unwrap()) as usize }

struct Chunk<'a> { sig: &'a [u8], typ: u8, all: &'a [u8], payload: &'a [u8] }

/// A truncated file (only the start of it was read) just ends the list.
fn chunks(d: &[u8]) -> Vec<Chunk<'_>> {
    let mut v = vec![];
    let mut i = 0;
    while i + 32 <= d.len() {
        let size = be32(d, i + 4);
        let (off, pad) = (d[i + 9] as usize, be16(d, i + 10));
        if size < off + pad || i + 8 + size > d.len() { break; }
        v.push(Chunk { sig: &d[i..i + 4], typ: d[i + 15] & 3, all: &d[i..i + 8 + size], payload: &d[i + 8 + off..i + 8 + size - pad] });
        i += 8 + size;
    }
    v
}

/// The elementary MPEG-1 stream.
pub fn demux(d: &[u8]) -> Vec<u8> {
    chunks(d).iter().filter(|c| c.sig == b"@SFV" && c.typ == 0).flat_map(|c| c.payload.iter().copied()).collect()
}

/// (width, height, frames) from the stream header.
pub fn info(d: &[u8]) -> Result<(u32, u32, u32)> {
    let c = chunks(d);
    let h = c.iter().find(|c| c.sig == b"@SFV" && c.typ == 1).ok_or_else(|| anyhow!("USM sem cabeçalho de vídeo"))?;
    let t = Table::parse(h.payload)?;
    Ok((t.get(0, "width")? as u32, t.get(0, "height")? as u32, t.get(0, "total_frames")? as u32))
}

/// A `@UTF` table that can be edited in place: `body` is what follows the 8-byte `@UTF` + size header.
struct Table { body: Vec<u8> }

impl Table {
    fn parse(p: &[u8]) -> Result<Table> {
        if p.len() < 32 || &p[..4] != b"@UTF" { bail!("tabela @UTF inválida"); }
        let n = be32(p, 4);
        Ok(Table { body: p.get(8..8 + n).ok_or_else(|| anyhow!("tabela @UTF cortada"))?.to_vec() })
    }
    fn bytes(&self) -> Vec<u8> {
        let mut v = b"@UTF".to_vec();
        v.extend((self.body.len() as u32).to_be_bytes());
        v.extend(&self.body);
        v
    }
    /// (offset in `body`, width in bytes) of a numeric cell.
    fn cell(&self, row: usize, name: &str) -> Result<(usize, usize)> {
        let t = &self.body;
        let (rows_off, str_off) = (be32(t, 0), be32(t, 4));
        let (ncols, row_len) = (be16(t, 16), be16(t, 18));
        let (mut p, mut in_row) = (24, 0);
        for _ in 0..ncols {
            let flag = t[p];
            let at = str_off + be32(t, p + 1);
            let col = &t[at..at + t[at..].iter().position(|&c| c == 0).unwrap_or(0)];
            p += 5;
            let w = match flag & 0x0f { 0 | 1 => 1, 2 | 3 => 2, 6 | 7 | 0xb => 8, _ => 4 };
            match flag & 0xf0 {
                0x30 => { if col == name.as_bytes() { return Ok((p, w)); } p += w; }
                0x50 => { if col == name.as_bytes() { return Ok((rows_off + row * row_len + in_row, w)); } in_row += w; }
                _ => {}
            }
        }
        bail!("coluna {name} em falta na tabela @UTF")
    }
    fn get(&self, row: usize, name: &str) -> Result<u64> {
        let (o, w) = self.cell(row, name)?;
        Ok(self.body[o..o + w].iter().fold(0, |a, &b| (a << 8) | b as u64))
    }
    fn set(&mut self, row: usize, name: &str, v: u64) -> Result<()> {
        let (o, w) = self.cell(row, name)?;
        self.body[o..o + w].copy_from_slice(&v.to_be_bytes()[8 - w..]);
        Ok(())
    }
    /// Same columns, `n` rows (new ones start as copies of the first).
    fn resize(&mut self, n: usize) {
        let t = &self.body;
        let (rows_off, str_off, data_off) = (be32(t, 0), be32(t, 4), be32(t, 8));
        let row_len = be16(t, 18);
        let first = t[rows_off..rows_off + row_len].to_vec();
        let old_rows = be32(t, 20) * row_len;
        let mut body = t[..rows_off].to_vec();
        for _ in 0..n { body.extend(&first); }
        let new_str = body.len();
        body.extend(&t[str_off..]);
        while (body.len() + 8) % 8 != 0 { body.push(0); }
        body[4..8].copy_from_slice(&(new_str as u32).to_be_bytes());
        body[8..12].copy_from_slice(&((data_off + new_str - rows_off - old_rows) as u32).to_be_bytes());
        body[20..24].copy_from_slice(&(n as u32).to_be_bytes());
        self.body = body;
    }
}

/// A chunk with the header of `like` (32 bytes) around `payload`, padded to a multiple of 32.
fn chunk(like: &[u8], payload: &[u8]) -> Vec<u8> {
    let pad = (32 - (32 + payload.len()) % 32) % 32;
    let mut v = like[..32].to_vec();
    v[4..8].copy_from_slice(&((24 + payload.len() + pad) as u32).to_be_bytes());
    v[9] = 24;
    v[10..12].copy_from_slice(&(pad as u16).to_be_bytes());
    v.extend(payload);
    v.resize(v.len() + pad, 0);
    v
}

/// One entry per picture (with the sequence/GOP headers before it): (start, end, starts a GOP).
fn frames(m: &[u8]) -> Vec<(usize, usize, bool)> {
    let (mut v, mut start, mut pic, mut key) = (vec![], 0, false, false);
    for i in 0..m.len().saturating_sub(3) {
        if m[i] != 0 || m[i + 1] != 0 || m[i + 2] != 1 || !matches!(m[i + 3], 0x00 | 0xb3 | 0xb8) { continue; }
        if pic { v.push((start, i, key)); start = i; pic = false; key = false; }
        if m[i + 3] == 0 { pic = true; } else { key = true; }
    }
    if pic { v.push((start, m.len(), key)); }
    v
}

/// `template` with `m1v` (30 fps MPEG-1, `width`×`height`) as its video.
pub fn mux(template: &[u8], m1v: &[u8], width: u32, height: u32) -> Result<Vec<u8>> {
    let c = chunks(template);
    let find = |sig: &[u8], typ: u8| c.iter().find(|c| c.sig == sig && c.typ == typ).ok_or_else(|| anyhow!("USM de base incompleto"));
    let crid = find(b"CRID", 1)?;
    let head = find(b"@SFV", 1)?;
    let seek = find(b"@SFV", 3)?;
    let video = find(b"@SFV", 0)?;
    let ends: Vec<&Chunk> = c.iter().filter(|c| c.sig == b"@SFV" && c.typ == 2).collect();
    if ends.len() != 3 { bail!("USM de base com marcadores inesperados"); }

    let fr = frames(m1v);
    if fr.is_empty() { bail!("o vídeo não tem imagens"); }
    let body: Vec<Vec<u8>> = fr.iter().enumerate().map(|(i, &(a, b, _))| {
        let mut k = chunk(video.all, &m1v[a..b]);
        k[16..20].copy_from_slice(&((i as u64 * 999 / 10) as u32).to_be_bytes());
        k
    }).collect();
    let max_chunk = body.iter().map(Vec::len).max().unwrap_or(0) as u64;
    let max_frame = fr.iter().map(|f| f.1 - f.0).max().unwrap_or(0) as u64;
    let keys: Vec<usize> = (0..fr.len()).filter(|&i| fr[i].2).collect();

    let mut table = Table::parse(seek.payload)?;
    table.resize(keys.len());
    let seek_len = chunk(seek.all, &table.bytes()).len();
    let start = crid.all.len() + head.all.len() + ends[0].all.len() + seek_len + ends[1].all.len();
    let mut at = vec![0u64; body.len()];
    let mut pos = start as u64;
    for (i, k) in body.iter().enumerate() { at[i] = pos; pos += k.len() as u64; }
    for (row, &i) in keys.iter().enumerate() {
        table.set(row, "ofs_byte", at[i])?;
        table.set(row, "ofs_frmid", i as u64)?;
    }
    let total = pos + ends[2].all.len() as u64;
    let avbps = m1v.len() as u64 * 8 * 30000 / (1001 * fr.len() as u64);

    let patch = |c: &Chunk, t: &Table| -> Vec<u8> {
        let mut v = c.all.to_vec();
        let off = 8 + v[9] as usize;
        let b = t.bytes();
        v[off..off + b.len()].copy_from_slice(&b);
        v
    };
    let mut dir = Table::parse(crid.payload)?;
    dir.set(0, "filesize", total)?;
    dir.set(1, "filesize", m1v.len() as u64)?;
    dir.set(0, "minbuf", (max_frame * 3 / 2).div_ceil(64) * 64)?;
    dir.set(1, "minbuf", max_frame)?;
    dir.set(0, "avbps", avbps)?;
    dir.set(1, "avbps", avbps)?;
    let mut hd = Table::parse(head.payload)?;
    for (n, v) in [("width", width), ("mat_width", width), ("disp_width", width)] { hd.set(0, n, v as u64)?; }
    for (n, v) in [("height", height), ("mat_height", height), ("disp_height", height)] { hd.set(0, n, v as u64)?; }
    hd.set(0, "total_frames", fr.len() as u64)?;
    hd.set(0, "metadata_size", seek_len as u64)?;
    hd.set(0, "ixsize", max_chunk)?;

    let mut out = patch(crid, &dir);
    out.extend(patch(head, &hd));
    out.extend(ends[0].all);
    out.extend(chunk(seek.all, &table.bytes()));
    out.extend(ends[1].all);
    for k in body { out.extend(k); }
    out.extend(ends[2].all);
    Ok(out)
}

/// The first second or so of a video, from the start of its file (`head`, a few MB) and its last bytes (`tail`).
pub fn short(head: &[u8], tail: &[u8]) -> Result<Vec<u8>> {
    let (w, h, _) = info(head)?;
    let m1v = demux(head);
    // cut where a new group of pictures starts
    let cut = frames(&m1v).iter().enumerate().find(|(i, f)| *i >= 30 && f.2).map(|(_, f)| f.0).ok_or_else(|| anyhow!("vídeo demasiado curto"))?;
    let at = tail.windows(4).rposition(|b| b == b"@SFV").ok_or_else(|| anyhow!("USM sem marcador final"))?;
    // a small file fits in `head` whole: its own end marker is left out, the one from `tail` closes the template
    let mut video = false;
    let mut template: Vec<u8> = chunks(head).iter().take_while(|c| { video |= c.sig == b"@SFV" && c.typ == 0; !(video && c.typ == 2) }).flat_map(|c| c.all.iter().copied()).collect();
    template.extend(&tail[at..]);
    mux(&template, &m1v[..cut], w, h)
}

#[cfg(test)]
mod tests {
    #[test]
    fn frames_split_at_pictures_and_keep_headers_with_them() {
        let m = [0, 0, 1, 0xb3, 9, 0, 0, 1, 0xb8, 9, 0, 0, 1, 0, 7, 0, 0, 1, 1, 7, 0, 0, 1, 0, 8, 0, 0, 1, 0xb7];
        assert_eq!(super::frames(&m), vec![(0, 20, true), (20, 29, false)]);
    }
}
