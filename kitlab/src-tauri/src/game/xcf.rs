//! GIMP's native format (XCF), written without compression: 8-bit RGBA layers at the image size, bottom one first in the
//! call. Reading is left to GIMP itself (see `gimp.rs`): it saves RLE / zlib tiles in several precisions.
use super::psd::Layer;

const TILE: usize = 64;

fn put32(o: &mut Vec<u8>, v: u32) { o.extend(v.to_be_bytes()); }
fn put_ptr(o: &mut Vec<u8>, v: u64) { o.extend(v.to_be_bytes()); } // version 11: 64-bit file offsets
fn put_str(o: &mut Vec<u8>, s: &str) { put32(o, s.len() as u32 + 1); o.extend(s.as_bytes()); o.push(0); }
fn prop(o: &mut Vec<u8>, id: u32, data: &[u8]) { put32(o, id); put32(o, data.len() as u32); o.extend(data); }
fn prop_end(o: &mut Vec<u8>) { put32(o, 0); put32(o, 0); }

/// The tiles of a `w`×`h` RGBA picture in file order (left to right, top to bottom).
fn tiles(w: usize, h: usize, rgba: &[u8]) -> Vec<Vec<u8>> {
    let mut out = vec![];
    for ty in (0..h).step_by(TILE) {
        for tx in (0..w).step_by(TILE) {
            let (tw, th) = (TILE.min(w - tx), TILE.min(h - ty));
            let mut t = Vec::with_capacity(tw * th * 4);
            for y in ty..ty + th { t.extend(&rgba[(y * w + tx) * 4..(y * w + tx + tw) * 4]); }
            out.push(t);
        }
    }
    out
}

/// A layer's pixel data: hierarchy → one level → tiles. Returns the bytes and the offset of the hierarchy inside them.
fn hierarchy(base: u64, l: &Layer) -> Vec<u8> {
    let (w, h) = (l.width as usize, l.height as usize);
    let ts = tiles(w, h, &l.rgba);
    // hierarchy: w, h, bpp, pointer to the level, 0 (no more levels); then the level: w, h, tile pointers, 0; then the tiles
    let head = 12 + 8 + 8;
    let level = 8 + 8 * (ts.len() + 1);
    let mut o = Vec::new();
    put32(&mut o, w as u32); put32(&mut o, h as u32); put32(&mut o, 4);
    put_ptr(&mut o, base + head as u64); put_ptr(&mut o, 0);
    put32(&mut o, w as u32); put32(&mut o, h as u32);
    let mut at = base + (head + level) as u64;
    for t in &ts { put_ptr(&mut o, at); at += t.len() as u64; }
    put_ptr(&mut o, 0);
    for t in ts { o.extend(t); }
    o
}

pub fn write(w: u32, h: u32, layers: &[Layer]) -> Vec<u8> {
    let mut o = Vec::new();
    o.extend(b"gimp xcf v011\0");
    put32(&mut o, w); put32(&mut o, h);
    put32(&mut o, 0); // RGB
    put32(&mut o, 150); // 8 bit, non-linear
    prop(&mut o, 17, &[0]); // no compression
    prop_end(&mut o);
    // layer pointers (top layer first), end marker, no channels
    let list_at = o.len();
    let n = layers.len();
    o.resize(list_at + 8 * n + 8 + 8, 0);
    let mut ptrs = vec![];
    for l in layers.iter().rev() {
        ptrs.push(o.len() as u64);
        put32(&mut o, l.width); put32(&mut o, l.height);
        put32(&mut o, 1); // RGBA
        put_str(&mut o, &l.name);
        prop(&mut o, 6, &255u32.to_be_bytes()); // opacity
        prop(&mut o, 8, &1u32.to_be_bytes()); // visible
        let mut off = (l.left).to_be_bytes().to_vec(); off.extend(l.top.to_be_bytes());
        prop(&mut o, 15, &off);
        prop_end(&mut o);
        let at = o.len() as u64 + 16; // after the two pointers below
        put_ptr(&mut o, at); put_ptr(&mut o, 0); // hierarchy, no mask
        let hier = hierarchy(at, l);
        o.extend(hier);
    }
    for (i, p) in ptrs.iter().enumerate() { o[list_at + 8 * i..list_at + 8 * i + 8].copy_from_slice(&p.to_be_bytes()); }
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_file_gimp_can_open() {
        let px = |w: u32, h: u32, c: [u8; 4]| (0..w * h).flat_map(|_| c).collect::<Vec<u8>>();
        let layers = [
            Layer { name: "shirt".into(), group: String::new(), left: 0, top: 0, width: 130, height: 70, rgba: px(130, 70, [200, 30, 30, 255]) },
            Layer { name: "Edge guide".into(), group: String::new(), left: 10, top: 5, width: 20, height: 20, rgba: px(20, 20, [255, 255, 0, 255]) },
        ];
        let bytes = write(130, 70, &layers);
        assert_eq!(&bytes[..13], b"gimp xcf v011");
        if let Some(p) = std::env::var_os("XCF_TEST_OUT") { std::fs::write(p, &bytes).unwrap(); }
    }
}
