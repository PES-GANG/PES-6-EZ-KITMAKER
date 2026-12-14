//! AP2 scenes (Konami "AFP" animation data, SWF-like) inside the scoreboard `.bin` files: one scene per screen element
//! (`game2d_score`, `game2d_card`, `pauseMenu_teamRecord`...). A scene is a tree of sprites; every sprite has a timeline of frames
//! (each frame is a range of tags: place / remove objects) and named frame labels that the game jumps to (`show`, `on`, `hide`...).
//! The display list at frame N is the result of applying every frame from 0 to N, as in Flash. Everything is big-endian.
//! Tag ids are the public documentation's +1 (this AP2 version): 0x79 sprite, 0x7F place object, 0x80 remove, 0x83 image, 0x84 shape.
//! Positions are twips (1/20 px). Only images are drawn; shapes, texts and the bytecode are not interpreted.
use super::afp::{Afp, Rgba};
use anyhow::{anyhow, bail, Result};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

const MAGIC: [u8; 4] = [0xc1, 0xd0, 0xb2, 0x0b];
const T_SPRITE: u32 = 0x79;
const T_PLACE: u32 = 0x7F;
const T_REMOVE: u32 = 0x80;
const T_IMAGE: u32 = 0x83;
const T_SHAPE: u32 = 0x84;
const MAX_DEPTH: usize = 12; // nesting guard

fn u32_(m: &[u8], o: usize) -> Result<u32> { m.get(o..o + 4).map(|b| u32::from_be_bytes(b.try_into().unwrap())).ok_or_else(|| anyhow!("cena truncada")) }
fn u16_(m: &[u8], o: usize) -> Result<u16> { m.get(o..o + 2).map(|b| u16::from_be_bytes(b.try_into().unwrap())).ok_or_else(|| anyhow!("cena truncada")) }
fn i32_(m: &[u8], o: usize) -> Result<i32> { Ok(u32_(m, o)? as i32) }
fn i16_(m: &[u8], o: usize) -> Result<i16> { Ok(u16_(m, o)? as i16) }

type Mat = [f32; 6]; // a b c d tx ty: X = a*x + c*y + tx, Y = b*x + d*y + ty
const IDENTITY: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
fn mat_mul(m: &Mat, n: &Mat) -> Mat {
    [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
     m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
}

struct Tag { ty: u32, off: usize }
struct Block { frames: Vec<(usize, usize)>, tags: Vec<Tag>, labels: Vec<(usize, String)> }

pub struct Scene {
    m: Vec<u8>,
    strings: Vec<u8>,
    pub name: String,
    /// left, top, right, bottom of the stage in px
    pub bounds: [i32; 4],
    pub fps: f32,
    root: Block,
    sprites: HashMap<u16, Block>,
    images: HashMap<u16, String>,
    shapes: HashSet<u16>,
}

/// A group of states the game switches between: the instance name of a sprite and its frame labels.
#[derive(Clone, Debug, serde::Serialize)]
pub struct StateGroup { pub target: String, pub labels: Vec<String>, pub current: String, /** first frame of each label */ pub frames: Vec<usize>, /** frames of the timeline */ pub count: usize }

#[derive(Default, Clone, Debug)]
pub struct RenderCfg { /// instance name (without the `_N` suffix) -> label to show
    pub states: HashMap<String, String>, pub scale: f32,
    /// instance name -> images the game puts there (menu icons, crests...), used in order by the visible instances; each one is
    /// stretched over the box of the guides of its slot
    pub fills: HashMap<String, Vec<Arc<Rgba>>>,
    /// margin right of the stage (scene px) instead of the default 30 % (60..150): for rows that run far past the screen edge, like the pause menu buttons
    pub margin: Option<f32>,
    /// leave out the thin outlines the guide rectangles of the texts and images are drawn with
    pub no_guides: bool,
    /// parts not drawn: an instance name, an image name, `parent/child` (parent = nearest named instance), or `image<` / `image>` for
    /// what lies left / right of the wide empty gap inside an image
    pub hidden: HashSet<String>,
    /// instance name -> width and height of what the game draws at its origin without a guide of its own (clock digits): it counts
    /// for the boxes of the named instances around it
    pub marks: HashMap<String, (f32, f32)>,
    /// canvas as x0, y0, x1, y1 in scene px, for scenes whose content lies far outside their stage
    pub area: Option<[f32; 4]> }

#[derive(Clone, Debug, serde::Serialize)]
pub struct Slot { pub name: String, pub x: f32, pub y: f32 }

/// Where the game puts something into a named instance (a text, a crest...): the box of its guide shapes, in scene px.
#[derive(Clone, Debug, serde::Serialize)]
pub struct NamedBox { pub scene: String, pub name: String, pub x: f32, pub y: f32, pub w: f32, pub h: f32, /** opacity of its guides */ pub a: f32,
    /** what is drawn behind it is light (a text there has to be dark) */ pub light: bool }

/// A piece of a texture that reaches the picture: the part of an image that is not empty.
#[derive(Clone, Debug)]
pub struct Used { pub name: String, /** 0 = the scene's own file, then the extras in order */ pub file: usize, pub tex: usize,
    /// x, y, width, height in texture pixels
    pub rect: [u32; 4],
    /// from pixels of `rect` to scene px
    pub m: [f32; 6] }

pub struct SceneRender { pub fps: f32, pub image: Rgba, pub boxes: Vec<NamedBox>, /// where the scene's (0,0) is inside the image, in image px
    pub origin: (f32, f32), pub scale: f32, pub used: Vec<Used>, pub missing: Vec<String>, pub groups: Vec<StateGroup>, pub slots: Vec<Slot> }

struct Place { f1: u32, depth: u16, src: Option<u16>, name: Option<u16>, mat: Mat, mult: Option<[f32; 4]> }

struct Obj { src: Option<u16>, mat: Mat, mult: [f32; 4], name: Option<String> }

enum Kind { Image(String), Shape(u16), Fill(Arc<Rgba>), Mark(f32, f32) }
struct Item { kind: Kind, m: Mat, mult: [f32; 4], /** nearest named instance */ inst: Option<usize> }

fn base_name(s: &str) -> String {
    let n = s.rsplit('.').next().unwrap_or(s);
    match n.rsplit_once('_') { Some((a, b)) if !a.is_empty() && b.chars().all(|c| c.is_ascii_digit()) => a.to_string(), _ => n.to_string() }
}

impl Scene {
    /// Every image the scene can draw (in any frame or state), by UV name.
    pub fn image_names(&self) -> Vec<String> { let mut v: Vec<String> = self.images.values().cloned().collect(); v.sort(); v.dedup(); v }
    pub fn parse(m: &[u8]) -> Result<Scene> {
        if m.get(..4) != Some(&MAGIC) { bail!("não é uma cena AP2"); }
        let flags = u32_(m, 12)?;
        let bounds = [u16_(m, 16)? as i32, u16_(m, 20)? as i32, u16_(m, 18)? as i32, u16_(m, 22)? as i32];
        let fps = if flags & 2 != 0 { i32_(m, 24)? as f32 / 1024.0 } else { f32::from_bits(u32_(m, 24)?) };
        let (tags_base, st, ss) = (u32_(m, 36)? as usize, u32_(m, 48)? as usize, u32_(m, 52)? as usize);
        // the string table is shifted: plain[i] = (byte - 0x80 - i) mod 256
        let raw = m.get(st..st + ss).ok_or_else(|| anyhow!("cena truncada"))?;
        let strings: Vec<u8> = raw.iter().enumerate().map(|(i, &b)| b.wrapping_sub(0x80).wrapping_sub(i as u8)).collect();
        let mut s = Scene { m: m.to_vec(), strings, name: String::new(), bounds, fps, root: Block { frames: vec![], tags: vec![], labels: vec![] },
                            sprites: HashMap::new(), images: HashMap::new(), shapes: HashSet::new() };
        s.name = s.string(u16_(m, 10)? as usize).to_string();
        s.root = s.block(tags_base)?;
        let mut sprites = HashMap::new();
        let (mut images, mut shapes) = (HashMap::new(), HashSet::new());
        s.index(&s.root, &mut sprites, &mut images, &mut shapes, 0)?;
        s.sprites = sprites;
        s.images = images;
        s.shapes = shapes;
        Ok(s)
    }

    fn string(&self, off: usize) -> String {
        let Some(t) = self.strings.get(off..) else { return String::new() };
        let e = t.iter().position(|&b| b == 0).unwrap_or(t.len());
        String::from_utf8_lossy(&t[..e]).into_owned()
    }

    fn block(&self, base: usize) -> Result<Block> {
        let m = &self.m;
        let (lc, fc, tc) = (u16_(m, base + 2)? as usize, u32_(m, base + 4)? as usize, u32_(m, base + 8)? as usize);
        let (lo, fo, to) = (u32_(m, base + 12)? as usize, u32_(m, base + 16)? as usize, u32_(m, base + 20)? as usize);
        if fc > 4096 || tc > 65536 || lc > 4096 { bail!("bloco inválido"); }
        let mut frames = Vec::with_capacity(fc);
        for i in 0..fc { let v = u32_(m, base + fo + 4 * i)?; frames.push(((v & 0xFFFFF) as usize, ((v >> 20) & 0xFFF) as usize)); }
        let mut tags = Vec::with_capacity(tc);
        let mut p = base + to;
        for _ in 0..tc {
            let h = u32_(m, p)?;
            tags.push(Tag { ty: h >> 22, off: p + 4 });
            p += 4 + (h & 0x3FFFFF) as usize;
        }
        let mut labels = Vec::with_capacity(lc);
        for i in 0..lc { labels.push((u16_(m, base + lo + 4 * i)? as usize, self.string(u16_(m, base + lo + 4 * i + 2)? as usize))); }
        Ok(Block { frames, tags, labels })
    }

    fn index(&self, blk: &Block, sprites: &mut HashMap<u16, Block>, images: &mut HashMap<u16, String>, shapes: &mut HashSet<u16>, depth: usize) -> Result<()> {
        if depth > MAX_DEPTH { bail!("sprites aninhados demais"); }
        for t in &blk.tags {
            match t.ty {
                T_IMAGE => { images.insert(u16_(&self.m, t.off + 4)?, self.string(u16_(&self.m, t.off + 6)? as usize)); }
                T_SHAPE => { shapes.insert(u16_(&self.m, t.off + 2)?); }
                T_SPRITE => {
                    let (flags, id) = (u16_(&self.m, t.off)?, u16_(&self.m, t.off + 2)?);
                    let sub = if flags & 1 != 0 { u32_(&self.m, t.off + 4)? as usize } else { 8 };
                    let b = self.block(t.off + sub)?;
                    self.index(&b, sprites, images, shapes, depth + 1)?;
                    sprites.insert(id, b);
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn place(&self, t: &Tag) -> Result<Place> {
        let m = &self.m;
        let off = t.off;
        let f1 = u32_(m, off)?;
        let (depth, _oid) = (u16_(m, off + 4)?, u16_(m, off + 6)?);
        let mut p = off + 8;
        let f2 = if f1 & 0x8000_0000 != 0 { let v = u32_(m, p)?; p += 4; v } else { 0 };
        let mut src = None;
        let mut name = None;
        if f1 & 0x2 != 0 { src = Some(u16_(m, p)?); p += 2; }
        if f1 & 0x10 != 0 { p += 2; }
        if f1 & 0x20 != 0 { name = Some(u16_(m, p)?); p += 2; }
        if f1 & 0x40 != 0 { p += 2; }
        if f1 & 0x20000 != 0 { p += 1; }
        p = off + ((p - off + 3) & !3);
        let (mut a, mut d, mut b, mut c, mut tx, mut ty) = (1.0f32, 1.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32);
        if f1 & 0x100 != 0 { a = i32_(m, p)? as f32 / 1024.0; d = i32_(m, p + 4)? as f32 / 1024.0; p += 8; }
        if f1 & 0x200 != 0 { b = i32_(m, p)? as f32 / 1024.0; c = i32_(m, p + 4)? as f32 / 1024.0; p += 8; }
        if f1 & 0x400 != 0 { tx = i32_(m, p)? as f32 / 20.0; ty = i32_(m, p + 4)? as f32 / 20.0; p += 8; }
        if f1 & 0x800 != 0 { p += 8; }
        if f1 & 0x1000 != 0 { p += 8; }
        let mut mult = None;
        if f1 & 0x2000 != 0 { // r, g, b, a in byte order (the fades go ff ff ff 00 -> ff ff ff e5)
            let q = m.get(p..p + 4).ok_or_else(|| anyhow!("cena truncada"))?;
            mult = Some([q[0] as f32 / 255.0, q[1] as f32 / 255.0, q[2] as f32 / 255.0, q[3] as f32 / 255.0]);
            p += 4;
        }
        if f1 & 0x4000 != 0 { p += 4; }
        if f1 & 0x1000000 != 0 { p += 8; }
        if f2 & 0x2 != 0 { p += 4; }
        if f1 & 0x40000 != 0 { a = i16_(m, p)? as f32 / 32768.0; d = i16_(m, p + 2)? as f32 / 32768.0; p += 4; }
        if f1 & 0x80000 != 0 { b = i16_(m, p)? as f32 / 32768.0; c = i16_(m, p + 2)? as f32 / 32768.0; }
        // "use colour" with no colour data resets it to opaque white (it is how a part is shown again after a fade-out)
        if f1 & 0x8 != 0 && mult.is_none() && f1 & (0x800 | 0x1000 | 0x2000 | 0x4000) == 0 { mult = Some([1.0; 4]); }
        Ok(Place { f1, depth, src, name, mat: [a, b, c, d, tx, ty], mult })
    }

    /// Frame to show for a sprite: the user's choice (by instance name) or a steady state: `on`, else the end of the first `show`
    /// animation, else the last frame of a label-less timeline.
    fn frame_for(&self, blk: &Block, name: Option<&str>, cfg: &RenderCfg) -> usize {
        let n = blk.frames.len();
        if n == 0 { return 0; }
        if let Some(want) = name.and_then(|x| cfg.states.get(x)) {
            // `#12`: that frame of the timeline (used to play an animation frame by frame)
            if let Some(f) = want.strip_prefix('#').and_then(|x| x.parse::<usize>().ok()) { return f.min(n - 1); }
            if let Some((f, _)) = blk.labels.iter().find(|(_, l)| l == want) { return (*f).min(n - 1); }
        }
        if blk.labels.is_empty() { return n - 1; }
        let find = |pred: &dyn Fn(&str) -> bool| blk.labels.iter().find(|(_, l)| pred(l)).map(|(f, _)| (*f).min(n - 1));
        if let Some(f) = find(&|l| l == "ready_off") { return f; } // `ready_on` hides the buttons and shows the "ready" banner
        if let Some(f) = find(&|l| l == "on" || l.ends_with("_on")) { return f; }
        if let Some(f) = find(&|l| l == "cursorOut") { return f; } // buttons: idle
        if let Some(f) = find(&|l| l.ends_with("_stop")) { return f; }
        // lists of buttons: the largest fixed number of items (`more` leaves the extra ones to the game's script)
        if let Some((f, _)) = blk.labels.iter().filter_map(|(f, l)| l.strip_prefix("setNumChoices_").and_then(|n| n.parse::<u32>().ok()).map(|n| (*f, n))).max_by_key(|(_, n)| *n) { return f.min(n - 1); }
        if let Some(f) = find(&|l| l.ends_with("_more")) { return f; }
        // `show` / `frameIn*`: the end of the entrance animation is the steady pose
        if let Some(k) = blk.labels.iter().position(|(_, l)| l.contains("show") || l.starts_with("frameIn")) {
            let start = blk.labels[k].0;
            // the next label at a LATER frame (several labels can share one: frameInReturn / frameInProceed)
            return blk.labels.iter().find(|(f, _)| *f > start).map_or(n - 1, |(f, _)| f.saturating_sub(1)).min(n - 1);
        }
        // numbered variants (cards 0..4, digits 1..3, choices 1..5): none for cards, the longest for the rest
        if blk.labels.iter().all(|(_, l)| l.chars().last().is_some_and(|c| c.is_ascii_digit())) {
            return if blk.labels[0].1.contains("cardNum") { blk.labels[0].0 } else { blk.labels[blk.labels.len() - 1].0 }.min(n - 1);
        }
        0
    }

    fn display_list(&self, blk: &Block, upto: usize) -> Result<BTreeMap<u16, Obj>> {
        let mut dl: BTreeMap<u16, Obj> = BTreeMap::new();
        for &(start, count) in blk.frames.iter().take(upto + 1) {
            for k in start..start + count {
                let Some(t) = blk.tags.get(k) else { continue };
                match t.ty {
                    T_PLACE => {
                        let p = self.place(t)?;
                        let moved = p.f1 & (0x100 | 0x200 | 0x400 | 0x40000 | 0x80000) != 0;
                        if p.f1 & 1 != 0 && dl.contains_key(&p.depth) {
                            let o = dl.get_mut(&p.depth).unwrap();
                            if p.src.is_some() { o.src = p.src; }
                            if moved { o.mat = p.mat; }
                            if let Some(c) = p.mult { o.mult = c; }
                        } else {
                            dl.insert(p.depth, Obj { src: p.src, mat: p.mat, mult: p.mult.unwrap_or([1.0; 4]), name: p.name.map(|n| self.string(n as usize)) });
                        }
                    }
                    T_REMOVE => { dl.remove(&u16_(&self.m, t.off + 2)?); }
                    _ => {}
                }
            }
        }
        Ok(dl)
    }

    #[allow(clippy::too_many_arguments)]
    fn collect(&self, blk: &Block, m: &Mat, mult: &[f32; 4], name: Option<&str>, cfg: &RenderCfg, out: &mut Vec<Item>, groups: &mut Vec<StateGroup>, slots: &mut Vec<Slot>, fill_idx: &mut HashMap<String, usize>, insts: &mut Vec<(String, Option<usize>)>, cur_inst: Option<usize>, depth: usize) -> Result<()> {
        if depth > MAX_DEPTH { return Ok(()); }
        let cur = self.frame_for(blk, name, cfg);
        if let (Some(n), false) = (name, blk.labels.is_empty()) {
            if !groups.iter().any(|g| g.target == n) {
                let label = blk.labels.iter().filter(|(f, _)| *f <= cur).last().map(|(_, l)| l.clone()).unwrap_or_default();
                groups.push(StateGroup { target: n.to_string(), labels: blk.labels.iter().map(|(_, l)| l.clone()).collect(), current: label, frames: blk.labels.iter().map(|(f, _)| *f).collect(), count: blk.frames.len() });
            }
        }
        for (_, o) in self.display_list(blk, cur)? {
            let Some(src) = o.src else { continue };
            let mm = mat_mul(m, &o.mat);
            let mu = [mult[0] * o.mult[0], mult[1] * o.mult[1], mult[2] * o.mult[2], mult[3] * o.mult[3]];
            let inst = o.name.as_deref().map(base_name);
            if let Some(n) = &inst { slots.push(Slot { name: n.clone(), x: mm[4], y: mm[5] }); }
            let my_inst = if let Some(n) = &inst { insts.push((n.clone(), cur_inst)); Some(insts.len() - 1) } else { cur_inst };
            // a slot the game fills with its own image: the visible instances take the images in order, drawn over their guides
            let fill = inst.as_ref().filter(|_| mu[3] > 0.01).and_then(|n| cfg.fills.get(n).map(|l| (n.clone(), l))).and_then(|(n, l)| {
                let k = fill_idx.entry(n).or_default();
                let i = *k;
                *k += 1;
                l.get(i).cloned()
            });
            // a hidden part is still walked (its state groups stay listed) but nothing of it reaches the picture
            let hide = !cfg.hidden.is_empty() && inst.clone().or_else(|| self.images.get(&src).map(|i| norm(i))).is_some_and(|n| cfg.hidden.contains(&n) || cur_inst.is_some_and(|p| cfg.hidden.contains(&format!("{}/{n}", insts[p].0))));
            let mut sink = vec![];
            let out: &mut Vec<Item> = if hide { &mut sink } else { &mut *out };
            if let Some(b) = self.sprites.get(&src) { self.collect(b, &mm, &mu, inst.as_deref(), cfg, out, groups, slots, fill_idx, insts, my_inst, depth + 1)?; }
            else if let Some(img) = self.images.get(&src) { out.push(Item { kind: Kind::Image(img.clone()), m: mm, mult: mu, inst: my_inst }); }
            else if self.shapes.contains(&src) { out.push(Item { kind: Kind::Shape(src), m: mm, mult: mu, inst: my_inst }); }
            if let Some(img) = fill { out.push(Item { kind: Kind::Fill(img), m: mm, mult: mu, inst: my_inst }); }
            if let Some(&(w, h)) = inst.as_ref().and_then(|n| cfg.marks.get(n)) { out.push(Item { kind: Kind::Mark(w, h), m: mm, mult: mu, inst: my_inst }); }
        }
        Ok(())
    }
}

fn norm(s: &str) -> String { s.replace('-', "_") }

/// Whether the picture (premultiplied) behind a box is mostly there and light.
fn light(canvas: &[f32], w: usize, h: usize, r: [f32; 4]) -> bool {
    let (x0, y0, x1, y1) = (r[0].max(0.0) as usize, r[1].max(0.0) as usize, (r[2].max(0.0) as usize).min(w), (r[3].max(0.0) as usize).min(h));
    let (mut l, mut a, mut n) = (0.0, 0.0, 0usize);
    for y in y0..y1 {
        for x in x0..x1 {
            let p = &canvas[(y * w + x) * 4..(y * w + x) * 4 + 4];
            l += 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
            a += p[3];
            n += 1;
        }
    }
    n > 0 && a / n as f32 > 0.4 && l / a > 0.55
}

/// The box x0, y0, x1, y1 (texture pixels) of what is not empty inside a region.
fn opaque(t: &Rgba, r: [f32; 4]) -> Option<[u32; 4]> {
    let (x1, y1) = ((r[2] as usize).min(t.width as usize), (r[3] as usize).min(t.height as usize));
    let mut b = [u32::MAX, u32::MAX, 0, 0];
    for y in r[1] as usize..y1 {
        for x in r[0] as usize..x1 {
            if t.data[(y * t.width as usize + x) * 4 + 3] > 8 { b = [b[0].min(x as u32), b[1].min(y as u32), b[2].max(x as u32 + 1), b[3].max(y as u32 + 1)]; }
        }
    }
    (b[0] != u32::MAX).then_some(b)
}

/// Where a region of a texture splits in two: the middle of the first empty run of columns at least `GAP` px wide that has something
/// on both sides, from the left of the region. Some packs paint the TV logo into the image of the scoreboard panel, far to its right.
/// shortcut: a fixed width, since the pieces of one panel are never that far apart; a mask per pack if one ever is.
fn wide_gap(t: &Rgba, r: [f32; 4]) -> Option<f32> {
    const GAP: usize = 300;
    let (x0, x1) = (r[0] as usize, (r[2] as usize).min(t.width as usize));
    let (y0, y1) = (r[1] as usize, (r[3] as usize).min(t.height as usize));
    let mut last: Option<usize> = None;
    for x in x0..x1 {
        if !(y0..y1).any(|y| t.data[(y * t.width as usize + x) * 4 + 3] > 8) { continue; }
        if let Some(l) = last { if x - l > GAP { return Some(((l + x) / 2 - x0) as f32); } }
        last = Some(x);
    }
    None
}

/// Draws a scene. Images are looked up by name in the scene's own file first and then in `extra` (the other files of the pack: the game
/// loads them all, and shared pieces such as `hudTexPes_*` or `cmn*` live in `licenceTexturePes` / `game2d`).
pub fn render_scene(afp: &Afp, scene: &Scene, cfg: &RenderCfg, extra: &[&Afp]) -> Result<SceneRender> { render_scenes(afp, &[scene], cfg, extra) }

/// Draws several scenes of the same file stacked on one canvas (the game composes some screens from more than one, e.g. the pause
/// menu is `pauseMenuInfo` + a page + the row of buttons); the stage of the first one sets the size.
pub fn render_scenes(afp: &Afp, scenes: &[&Scene], cfg: &RenderCfg, extra: &[&Afp]) -> Result<SceneRender> {
    let scene = *scenes.first().ok_or_else(|| anyhow!("sem cenas"))?;
    let scale = if cfg.scale > 0.0 { cfg.scale } else { 1.0 };
    let (mut groups, mut slots) = (vec![], vec![]);
    let mut per_scene: Vec<Vec<Item>> = vec![];
    let mut fill_idx: HashMap<String, usize> = HashMap::new();
    let mut insts: Vec<(String, Option<usize>)> = vec![];
    let mut inst_scene: Vec<usize> = vec![]; // which scene every instance came from
    for (si, sc) in scenes.iter().enumerate() {
        let mut items = vec![];
        sc.collect(&sc.root, &IDENTITY, &[1.0; 4], None, cfg, &mut items, &mut groups, &mut slots, &mut fill_idx, &mut insts, None, 0)?;
        inst_scene.resize(insts.len(), si);
        per_scene.push(items);
    }

    // name -> (file, texture, x1, y1, x2, y2); file 0 is the scene's own, then the extras in order (first definition wins)
    let files: Vec<&Afp> = std::iter::once(afp).chain(extra.iter().copied()).collect();
    let mut regions: HashMap<String, (usize, usize, f32, f32, f32, f32)> = HashMap::new();
    for (fi, f) in files.iter().enumerate() {
        for u in f.uvs().unwrap_or_default() {
            if let Some(n) = u.name { regions.entry(norm(&n)).or_insert((fi, u.tex as usize, u.x1, u.y1, u.x2, u.y2)); }
        }
    }
    let mut tex: HashMap<(usize, usize), Option<Arc<Rgba>>> = HashMap::new();
    let mut missing: Vec<String> = vec![];
    // resolve + bounding box of everything that will be drawn
    // guide shapes: vertices and colour of `<scene>_shape<id>`
    let mut geo: HashMap<(String, u16), (Vec<(f32, f32)>, [u8; 4])> = HashMap::new();
    for sh in afp.shapes().unwrap_or_default() {
        for sc in scenes {
            if let Some(id) = sh.name.strip_prefix(&format!("{}_shape", sc.name)).and_then(|x| x.parse::<u16>().ok()) { geo.insert((sc.name.clone(), id), (sh.vertices.clone(), sh.color)); }
        }
    }
    struct Draw { r: (usize, usize, f32, f32, f32, f32), m: Mat, mult: [f32; 4] }
    enum D { Img(Draw), Raw(Arc<Rgba>, Mat, [f32; 4]), Guide(Vec<(f32, f32)>, [f32; 4]) }
    let mut draws: Vec<D> = vec![];
    let mut used: Vec<Used> = vec![];
    let mut bbox: Vec<Option<[f32; 4]>> = vec![None; insts.len()];
    let mut alpha = vec![0f32; insts.len()];
    for (si, items) in per_scene.iter().enumerate() { for it in items {
        let quad: Option<Vec<(f32, f32)>> = match &it.kind {
            Kind::Shape(id) => geo.get(&(scenes[si].name.clone(), *id)).filter(|(v, _)| v.len() == 4).map(|(v, _)| v.clone()),
            Kind::Mark(w, h) => Some(vec![(0.0, 0.0), (*w, 0.0), (0.0, *h), (*w, *h)]),
            _ => None,
        };
        if let (Some(v), Some(i0), true) = (quad, it.inst, it.mult[3] > 0.01) { // hidden parts have no box
            let pts: Vec<(f32, f32)> = v.iter().map(|&(x, y)| (it.m[0] * x + it.m[2] * y + it.m[4], it.m[1] * x + it.m[3] * y + it.m[5])).collect();
            let r = [pts.iter().map(|p| p.0).fold(f32::MAX, f32::min), pts.iter().map(|p| p.1).fold(f32::MAX, f32::min), pts.iter().map(|p| p.0).fold(f32::MIN, f32::max), pts.iter().map(|p| p.1).fold(f32::MIN, f32::max)];
            let mut at = Some(i0);
            while let Some(i) = at {
                alpha[i] = alpha[i].max(it.mult[3].min(1.0));
                bbox[i] = Some(match bbox[i] { Some(b) => [b[0].min(r[0]), b[1].min(r[1]), b[2].max(r[2]), b[3].max(r[3])], None => r });
                at = insts[i].1;
            }
        }
        match &it.kind {
            Kind::Mark(..) => {}
            Kind::Image(key) => {
                if key.contains("waves") { continue; } // decorative sweep animation: meaningless as a still
                let Some(&r) = regions.get(&norm(key)) else { if !missing.contains(key) { missing.push(key.clone()); } continue };
                // an image with a wide empty gap is drawn as its two halves, each of which can be left out or exported on its own
                let Some(t) = files[r.0].texture_cached(r.1) else { continue };
                let mut halves = vec![(r, it.m, '<')];
                if let Some(c) = wide_gap(&t, [r.2, r.3, r.4, r.5]) {
                    let (mut right, mut m) = (r, it.m);
                    right.2 += c; m[4] += m[0] * c; m[5] += m[1] * c;
                    halves[0].0.4 = r.2 + c;
                    halves.push((right, m, '>'));
                }
                for (r, m, side) in halves {
                    if cfg.hidden.contains(&format!("{}{side}", norm(key))) { continue; }
                    if it.mult[3] > 0.01 {
                        if let Some(b) = opaque(&t, [r.2, r.3, r.4, r.5]) {
                            let (dx, dy) = (b[0] as f32 - r.2, b[1] as f32 - r.3);
                            used.push(Used { name: key.clone(), file: r.0, tex: r.1, rect: [b[0], b[1], b[2] - b[0], b[3] - b[1]], m: [m[0], m[1], m[2], m[3], m[4] + m[0] * dx + m[2] * dy, m[5] + m[1] * dx + m[3] * dy] });
                        }
                    }
                    draws.push(D::Img(Draw { r, m, mult: it.mult }));
                }
            }
            Kind::Fill(img) => {
                // stretched over the box of the guides of its instance (they come earlier in the list)
                let Some(b) = it.inst.and_then(|i| bbox[i]) else { continue };
                let (w, h) = (b[2] - b[0], b[3] - b[1]);
                if w < 1.0 || h < 1.0 || img.width < 1 || img.height < 1 { continue; }
                draws.push(D::Raw(img.clone(), [w / img.width as f32, 0.0, 0.0, h / img.height as f32, b[0], b[1]], it.mult));
            }
            Kind::Shape(id) => {
                let Some((v, c)) = geo.get(&(scenes[si].name.clone(), *id)) else { continue };
                if v.len() != 4 { continue; } // only the rectangles are guides; the other shapes are triangle lists
                let pts: Vec<(f32, f32)> = v.iter().map(|&(x, y)| (it.m[0] * x + it.m[2] * y + it.m[4], it.m[1] * x + it.m[3] * y + it.m[5])).collect();
                // guide colour: opaque grey markers are drawn light, the rest as they are
                let col = if c[3] == 0 { [0.75, 0.75, 0.75, 0.55] } else { [c[0] as f32 / 255.0, c[1] as f32 / 255.0, c[2] as f32 / 255.0, 0.9] };
                if !cfg.no_guides { draws.push(D::Guide(pts, col)); }
            }
        }
    } }
    // the stage plus a margin (some pieces, like the clock plate, hang outside it; others are parked far away and stay out)
    let [bl, bt, br, bb] = scene.bounds;
    let (mw, mh) = (((br - bl) as f32 * 0.3).clamp(60.0, 150.0), ((bb - bt) as f32 * 0.3).clamp(60.0, 150.0));
    let mr = cfg.margin.unwrap_or(mw); // only the right side grows: what lies left of the stage (scroll buffers) must stay out
    let [x0, y0, x1, y1] = cfg.area.unwrap_or([bl as f32 - mw, bt as f32 - mh, br as f32 + mr, bb as f32 + mh]);
    let (cw, ch) = (((x1 - x0) * scale).ceil() as usize, ((y1 - y0) * scale).ceil() as usize);
    let (cw, ch) = (cw.clamp(1, 4096), ch.clamp(1, 4096));
    let mut canvas = vec![0f32; cw * ch * 4]; // premultiplied RGBA 0..1

    for dr in &draws {
        let (t, rx, ry, rw, rh, mat, mult): (&Rgba, f32, f32, f32, f32, Mat, [f32; 4]) = match dr {
            D::Img(d) => {
                let key = (d.r.0, d.r.1);
                if !tex.contains_key(&key) { tex.insert(key, files[d.r.0].texture_cached(d.r.1)); }
                let Some(Some(t)) = tex.get(&key) else { continue };
                (t.as_ref(), d.r.2, d.r.3, d.r.4 - d.r.2, d.r.5 - d.r.3, d.m, d.mult)
            }
            D::Raw(img, m, mu) => {
                let (w, h) = (img.width as f32, img.height as f32);
                if w < 1.0 || h < 1.0 { continue; }
                (img.as_ref(), 0.0, 0.0, w, h, *m, *mu)
            }
            D::Guide(pts, col) => {
                // 1 px outline (the shape's outline is its convex hull order: vertices 0,1,3,2 for a quad, so connect by nearest ring instead)
                let n = pts.len();
                let ring: Vec<usize> = if n == 4 { vec![0, 1, 3, 2] } else { (0..n).collect() };
                for k in 0..ring.len() {
                    let (a, b) = (pts[ring[k]], pts[ring[(k + 1) % ring.len()]]);
                    let (ax, ay, bx, by) = ((a.0 - x0) * scale, (a.1 - y0) * scale, (b.0 - x0) * scale, (b.1 - y0) * scale);
                    let steps = ((bx - ax).abs().max((by - ay).abs()).ceil() as usize).clamp(1, 8192);
                    for s in 0..=steps {
                        let t = s as f32 / steps as f32;
                        let (px, py) = ((ax + (bx - ax) * t).round() as i64, (ay + (by - ay) * t).round() as i64);
                        if px < 0 || py < 0 || px >= cw as i64 || py >= ch as i64 { continue; }
                        let o = (py as usize * cw + px as usize) * 4;
                        let kk = 1.0 - col[3];
                        for j in 0..3 { canvas[o + j] = col[j] * col[3] + canvas[o + j] * kk; }
                        canvas[o + 3] = col[3] + canvas[o + 3] * kk;
                    }
                }
                continue;
            }
        };
        if rw <= 0.0 || rh <= 0.0 { continue; }
        let [a, b, c, dd, tx, ty] = mat;
        let det = a * dd - b * c;
        if det.abs() < 1e-9 { continue; }
        let (ia, ib, ic, id) = (dd / det, -b / det, -c / det, a / det);
        // pixel range covered by the transformed rectangle
        let corners = [(0.0, 0.0), (rw, 0.0), (0.0, rh), (rw, rh)].map(|(cx, cy)| ((a * cx + c * cy + tx - x0) * scale, (b * cx + dd * cy + ty - y0) * scale));
        let (px0, px1) = (corners.iter().map(|p| p.0).fold(f32::MAX, f32::min).floor().max(0.0) as usize, (corners.iter().map(|p| p.0).fold(f32::MIN, f32::max).ceil().max(0.0) as usize).min(cw));
        let (py0, py1) = (corners.iter().map(|p| p.1).fold(f32::MAX, f32::min).floor().max(0.0) as usize, (corners.iter().map(|p| p.1).fold(f32::MIN, f32::max).ceil().max(0.0) as usize).min(ch));
        let tw = t.width as usize;
        let sample = |u: f32, v: f32| -> [f32; 4] {
            // bilinear inside the region, premultiplied
            let (u, v) = (u.clamp(0.0, rw - 1.0), v.clamp(0.0, rh - 1.0));
            let (iu, iv) = (u.floor(), v.floor());
            let (fu, fv) = (u - iu, v - iv);
            let at = |x: f32, y: f32| -> [f32; 4] {
                let (xx, yy) = (((rx + x.min(rw - 1.0)) as usize).min(tw - 1), ((ry + y.min(rh - 1.0)) as usize).min(t.height as usize - 1));
                let p = &t.data[(yy * tw + xx) * 4..(yy * tw + xx) * 4 + 4];
                let al = p[3] as f32 / 255.0;
                [p[0] as f32 / 255.0 * al, p[1] as f32 / 255.0 * al, p[2] as f32 / 255.0 * al, al]
            };
            let (p00, p10, p01, p11) = (at(iu, iv), at(iu + 1.0, iv), at(iu, iv + 1.0), at(iu + 1.0, iv + 1.0));
            let mut o = [0.0; 4];
            for k in 0..4 { o[k] = (p00[k] * (1.0 - fu) + p10[k] * fu) * (1.0 - fv) + (p01[k] * (1.0 - fu) + p11[k] * fu) * fv; }
            o
        };
        for py in py0..py1 {
            for px in px0..px1 {
                let (wx, wy) = ((px as f32 + 0.5) / scale + x0 - tx, (py as f32 + 0.5) / scale + y0 - ty);
                let (u, v) = (ia * wx + ic * wy, ib * wx + id * wy);
                if u < 0.0 || v < 0.0 || u >= rw || v >= rh { continue; }
                let s = sample(u - 0.5, v - 0.5);
                let m = mult;
                let src = [s[0] * m[0] * m[3], s[1] * m[1] * m[3], s[2] * m[2] * m[3], s[3] * m[3]];
                if src[3] <= 0.0 { continue; }
                let o = (py * cw + px) * 4;
                let k = 1.0 - src[3];
                for j in 0..4 { canvas[o + j] = src[j] + canvas[o + j] * k; }
            }
        }
    }
    let mut data = vec![0u8; cw * ch * 4];
    for (i, px) in canvas.chunks_exact(4).enumerate() {
        let a = px[3];
        if a > 0.0 { for j in 0..3 { data[i * 4 + j] = ((px[j] / a).clamp(0.0, 1.0) * 255.0 + 0.5) as u8; } data[i * 4 + 3] = (a.clamp(0.0, 1.0) * 255.0 + 0.5) as u8; }
    }
    // an instance whose child has the same name (the group and the field of one text) is listed once, by the child
    let mut dup_parent = vec![false; insts.len()];
    for (i, (n, par)) in insts.iter().enumerate() { if let Some(p) = par { if insts[*p].0 == *n { dup_parent[*p] = true; let _ = i; } } }
    let boxes: Vec<NamedBox> = insts.iter().zip(&bbox).zip(&inst_scene).enumerate().filter(|(i, _)| !dup_parent[*i]).filter_map(|(i, (((n, _), b), &si))| b.map(|b| NamedBox { scene: scenes[si].name.clone(), name: n.clone(), x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], a: alpha[i], light: light(&canvas, cw, ch, [(b[0] - x0) * scale, (b[1] - y0) * scale, (b[2] - x0) * scale, (b[3] - y0) * scale]) })).filter(|b| b.w > 1.0 && b.h > 1.0).collect();
    Ok(SceneRender { fps: scene.fps, image: Rgba { width: cw as u32, height: ch as u32, data }, boxes, origin: (-x0 * scale, -y0 * scale), scale, used, missing, groups, slots })
}

impl Afp {
    /// Every scene of the file, parsed (names, stage sizes, states).
    pub fn scenes(&self) -> Result<Vec<Scene>> {
        self.scene_blocks()?.into_iter().map(|(_, off, len)| Scene::parse(self.raw.get(off..off + len).ok_or_else(|| anyhow!("cena truncada"))?)).collect()
    }
}
