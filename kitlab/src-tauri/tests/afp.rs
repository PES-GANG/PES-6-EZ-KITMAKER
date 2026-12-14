//! AFP (scoreboard .bin) codec tests. The real-game tests are read-only and skipped when the install isn't there;
//! every rewrite happens in memory.
use kitcreator_lib::game::afp::{lzss_decode, lzss_encode, Afp, FMT_ARGB};
use std::fs;
use std::path::{Path, PathBuf};

const GAME: &str = "D:/Games/SP Football Life 2027";
fn pack(name: &str) -> PathBuf { Path::new(GAME).join("SiderAddons/content/scoreboards").join(name) }
fn read(p: &str, rel: &str) -> Option<Vec<u8>> { fs::read(pack(p).join("common/menu").join(rel)).ok() }

#[test]
fn lzss_roundtrip_synthetic() {
    // runs, repeated phrases and noise, longer than the 4 KB ring
    let mut d = vec![];
    let mut x = 12345u32;
    for i in 0..60_000u32 {
        x = x.wrapping_mul(1664525).wrapping_add(1013904223);
        d.push(match i % 7000 { 0..=2999 => 0, 3000..=4999 => (i % 13) as u8, _ => (x >> 24) as u8 });
    }
    let c = lzss_encode(&d);
    assert!(c.len() < d.len());
    assert_eq!(lzss_decode(&c, d.len()), d);
    assert_eq!(lzss_decode(&lzss_encode(&[]), 0), Vec::<u8>::new());
    assert_eq!(lzss_decode(&lzss_encode(&[7]), 1), vec![7]);
}

#[test]
fn game2dpes_reads_and_names() {
    let Some(f) = read("ARG", "licence/game2dPes.bin") else { return };
    let a = Afp::parse(&f).unwrap();
    let t = a.textures().unwrap();
    assert_eq!(t.len(), 2);
    assert_eq!((t[1].width, t[1].height, t[1].format), (3200, 1000, FMT_ARGB));
    assert_eq!(t[1].name, "tex001");
    let img = a.decode_texture(1).unwrap();
    assert_eq!(img.data.len(), 3200 * 1000 * 4);
    // black plate interiors and red ESPN pixels exist (ARGB order)
    assert!(img.data.chunks_exact(4).any(|p| p[..3] == [0, 0, 0] && p[3] > 200));
    assert!(img.data.chunks_exact(4).any(|p| p[0] == 229 && p[1] == 37 && p[2] == 52));
    let uvs = a.uvs().unwrap();
    let main = uvs.iter().find(|u| u.name.as_deref() == Some("game2dPes-score-plateMain")).expect("plateMain");
    assert_eq!((main.tex, main.x1, main.y1), (1, 474.5, 642.5));
    assert!(uvs.iter().any(|u| u.name.as_deref() == Some("MatchPlate-texFont-digit0")));
    let shapes = a.shapes().unwrap();
    let card = shapes.iter().find(|s| s.name == "game2d_card_shape8").expect("card_shape8");
    assert_eq!(card.vertices, vec![(-3.0, 93.0), (-3.0, 0.0), (471.0, 93.0), (471.0, 0.0)]);
}

#[test]
fn replace_last_texture_roundtrip() {
    let Some(f) = read("ARG", "licence/game2dPes.bin") else { return };
    let mut a = Afp::parse(&f).unwrap();
    let mut img = a.decode_texture(1).unwrap();
    for p in img.data.chunks_exact_mut(4) { if p[..3] == [0, 0, 0] && p[3] > 100 { p[0] = 0; p[1] = 200; p[2] = 0; p[3] = 255; } }
    a.replace_texture(1, &img.data).unwrap();
    let out = a.to_file().unwrap();
    let b = Afp::parse(&out).unwrap();
    assert_eq!(b.decode_texture(1).unwrap().data, img.data);
    // the other texture and every table are untouched
    assert_eq!(b.decode_texture(0).unwrap().data, Afp::parse(&f).unwrap().decode_texture(0).unwrap().data);
    assert_eq!(b.uvs().unwrap().len(), Afp::parse(&f).unwrap().uvs().unwrap().len());
}

#[test]
fn replace_first_texture_shifts_the_next() {
    // game2dPesEnter has 6 textures: replacing texture 0 must move the blobs after it
    let Some(f) = read("ARG", "licence/game2dPesEnter.bin") else { return };
    let orig = Afp::parse(&f).unwrap();
    let mut a = Afp::parse(&f).unwrap();
    let mut img = a.decode_texture(0).unwrap();
    for p in img.data.chunks_exact_mut(4).take(50_000) { p[0] ^= 0x55; p[1] ^= 0x33; }
    a.replace_texture(0, &img.data).unwrap();
    let b = Afp::parse(&a.to_file().unwrap()).unwrap();
    assert_eq!(b.decode_texture(0).unwrap().data, img.data);
    for i in 1..orig.texture_count() {
        assert_eq!(b.decode_texture(i).unwrap().data, orig.decode_texture(i).unwrap().data, "texture {i}");
    }
}

#[test]
fn uv_and_shape_edits_are_in_place() {
    let Some(f) = read("ARG", "licence/game2dPes.bin") else { return };
    let mut a = Afp::parse(&f).unwrap();
    a.set_uv(19, 10.0, 20.5, 30.0, 40.0).unwrap();
    let mut v = a.shapes().unwrap().into_iter().find(|s| s.name == "game2d_card_shape8").unwrap();
    v.vertices[3] = (1000.0, 0.0);
    a.set_shape_vertices(v.index, &v.vertices).unwrap();
    let b = Afp::parse(&a.to_file().unwrap()).unwrap();
    let u = &b.uvs().unwrap()[19];
    assert_eq!((u.x1, u.y1, u.x2, u.y2), (10.0, 20.5, 30.0, 40.0));
    assert_eq!(b.shapes().unwrap()[v.index].vertices[3], (1000.0, 0.0));
    assert!(a.set_shape_vertices(v.index, &[(0.0, 0.0)]).is_err());
}

#[test]
fn every_arg_file_parses_and_decodes() {
    let base = pack("ARG").join("common/menu");
    if !base.exists() { return; }
    let mut n = 0;
    fn walk(d: &Path, out: &mut Vec<PathBuf>) {
        for e in fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "bin") { out.push(p) }
        }
    }
    let mut files = vec![];
    walk(&base, &mut files);
    for p in files {
        let a = Afp::parse(&fs::read(&p).unwrap()).unwrap_or_else(|e| panic!("{}: {e}", p.display()));
        for t in a.textures().unwrap() { a.decode_texture(t.index).unwrap_or_else(|e| panic!("{} tex{}: {e}", p.display(), t.index)); n += 1; }
        a.uvs().unwrap();
        a.shapes().unwrap();
    }
    assert!(n >= 15, "decoded {n} textures");
}

#[test]
fn every_pack_of_the_game() {
    let base = Path::new(GAME).join("SiderAddons/content/scoreboards");
    if !base.exists() { return; }
    fn walk(d: &Path, out: &mut Vec<PathBuf>) {
        for e in fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "bin") { out.push(p) }
        }
    }
    let mut files = vec![];
    walk(&base, &mut files);
    let (mut ok, mut tex, mut bad) = (0, 0, vec![]);
    for p in &files {
        let Ok(b) = fs::read(p) else { continue };
        match Afp::parse(&b) {
            Ok(a) => {
                let mut fine = true;
                match a.textures() {
                    Ok(ts) => for t in ts {
                        match a.decode_texture(t.index) { Ok(_) => tex += 1, Err(e) => { if t.format == FMT_ARGB || t.format == kitcreator_lib::game::afp::FMT_A8 { fine = false; bad.push(format!("{} tex{}: {e}", p.display(), t.index)); } } }
                    },
                    Err(e) => { fine = false; bad.push(format!("{} textures: {e}", p.display())); }
                }
                if a.uvs().is_err() || a.shapes().is_err() { fine = false; bad.push(format!("{} uv/shape", p.display())); }
                if fine { ok += 1 }
            }
            Err(e) => bad.push(format!("{}: {e}", p.display())),
        }
    }
    println!("{} files, {ok} fine, {tex} textures, {} problems", files.len(), bad.len());
    for b in bad.iter() { println!("  {b}"); }
    assert!(bad.is_empty());
}

#[test]
fn replace_stored_texture_in_a_modpack_file() {
    // Mod Studio packs store the textures without compression (csz = 0); texture 1 is in the middle
    let Some(f) = fs::read(pack("_FL26M2400E/_packs/Modpack/ALB").join("common/menu/licence/game2dPesEnter.bin")).ok() else { return };
    let orig = Afp::parse(&f).unwrap();
    let mut a = Afp::parse(&f).unwrap();
    let mut img = a.decode_texture(1).unwrap();
    for p in img.data.chunks_exact_mut(4).take(5000) { p[1] = 255; }
    a.replace_texture(1, &img.data).unwrap();
    let out = a.to_file().unwrap();
    let b = Afp::parse(&out).unwrap();
    assert_eq!(b.decode_texture(1).unwrap().data, img.data);
    for i in [0usize, 2, 3, 4, 5] { assert_eq!(b.decode_texture(i).unwrap().data, orig.decode_texture(i).unwrap().data, "texture {i}"); }
}

#[test]
fn colors_and_recolor_keep_alpha() {
    use kitcreator_lib::game::afp::Rgba;
    // 4x2: left two pixels red (one anti-aliased, alpha 90), right two pixels transparent
    let mut img = Rgba { width: 4, height: 2, data: vec![0; 32] };
    for (i, a) in [(0usize, 255u8), (1, 90), (4, 255), (5, 255)] { img.data[i * 4..i * 4 + 4].copy_from_slice(&[200, 10, 10, a]); }
    img.data[8..12].copy_from_slice(&[10, 200, 10, 0]); // invisible: must be ignored
    let c = img.colors_in((0.0, 0.0, 4.0, 2.0), 8);
    assert_eq!(c, vec![([200, 10, 10], 4)]);
    assert_eq!(img.recolor((0.0, 0.0, 2.0, 2.0), [198, 12, 10], [0, 255, 0], 4), 4); // within tolerance, inside the rectangle
    assert_eq!(&img.data[4..8], &[0, 255, 0, 90]); // alpha kept
    assert_eq!(&img.data[8..12], &[10, 200, 10, 0]); // transparent pixel untouched
    assert_eq!(img.recolor((0.0, 0.0, 4.0, 2.0), [200, 10, 10], [1, 2, 3], 0), 0); // nothing left to match
    // a rectangle partly outside the image is clamped
    assert_eq!(img.colors_in((-5.0, -5.0, 99.0, 99.0), 8).len(), 1);
}

#[test]
fn real_plate_colours() {
    let Some(f) = read("ARG", "licence/game2dPes.bin") else { return };
    let a = Afp::parse(&f).unwrap();
    let img = a.decode_texture(1).unwrap();
    let main = a.uvs().unwrap().into_iter().find(|u| u.name.as_deref() == Some("game2dPes-score-plateMain")).unwrap();
    let cols = img.colors_in((main.x1, main.y1, main.x2, main.y2), 6);
    // black name boxes, cyan score boxes and white outlines are the colours of the main bar
    assert!(cols.iter().any(|(c, _)| *c == [0, 0, 0]), "{cols:?}");
    assert!(cols.iter().any(|(c, _)| c[0] < 60 && c[1] > 240 && c[2] > 220), "{cols:?}");
}

#[test]
fn scenes_parse_and_render() {
    use kitcreator_lib::game::ap2::RenderCfg;
    let Some(f) = read("ARG", "licence/game2dPes.bin") else { return };
    let a = Afp::parse(&f).unwrap();
    let scenes = a.scenes().unwrap();
    let names: Vec<&str> = scenes.iter().map(|s| s.name.as_str()).collect();
    for n in ["game2d_card", "game2d_goal", "game2d_score", "game2d_scoreDemo", "game2d_player", "game2d_stats"] { assert!(names.contains(&n), "{names:?}"); }
    let score = scenes.iter().find(|s| s.name == "game2d_score").unwrap();
    assert_eq!(score.bounds, [0, 0, 480, 129]);
    assert_eq!(score.fps, 60.0);
    let mut cfg = RenderCfg { scale: 2.0, ..Default::default() };
    let r = kitcreator_lib::game::ap2::render_scene(&a, score, &cfg, &[]).unwrap();
    assert!(r.image.width >= 960 && r.image.height >= 258, "{}x{}", r.image.width, r.image.height);
    let px = |p: &[u8]| (p[3] > 60, p[0], p[1], p[2]); // the bar is drawn translucent, as in the game
    // the cyan score boxes and the black name boxes of the bar are drawn
    assert!(r.image.data.chunks_exact(4).any(|p| { let (o, r, g, b) = px(p); o && r < 80 && g > 230 && b > 210 }));
    assert!(r.image.data.chunks_exact(4).any(|p| { let (o, r, g, b) = px(p); o && r < 10 && g < 10 && b < 10 }));
    // the game switches states by label: the main group of the bar has them
    let main = r.groups.iter().find(|g| g.target == "mainGroup").expect("mainGroup states");
    for l in ["show_kickOff", "on", "hide", "off", "shortHide", "show"] { assert!(main.labels.iter().any(|x| x == l), "{:?}", main.labels); }
    assert!(r.slots.iter().any(|s| s.name == "teamNameHome") && r.slots.iter().any(|s| s.name == "teamScore_home"));
    // asking for another state is accepted
    cfg.states.insert("mainGroup".into(), "show".into());
    assert!(kitcreator_lib::game::ap2::render_scene(&a, score, &cfg, &[]).is_ok());
}

#[test]
fn every_scene_of_every_pack_parses() {
    let base = Path::new(GAME).join("SiderAddons/content/scoreboards");
    if !base.exists() { return; }
    fn walk(d: &Path, out: &mut Vec<PathBuf>) {
        for e in fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "bin") { out.push(p) }
        }
    }
    let mut files = vec![];
    walk(&base, &mut files);
    let (mut n, mut bad) = (0, vec![]);
    for p in &files {
        let Ok(b) = fs::read(p) else { continue };
        let Ok(a) = Afp::parse(&b) else { continue };
        match a.scenes() { Ok(s) => n += s.len(), Err(e) => bad.push(format!("{}: {e}", p.display())) }
    }
    println!("{n} scenes in {} files, {} problems", files.len(), bad.len());
    for b in bad.iter().take(10) { println!("  {b}"); }
    assert!(bad.is_empty());
}

#[test]
fn every_arg_scene_renders() {
    use kitcreator_lib::game::ap2::RenderCfg;
    let base = pack("ARG").join("common/menu");
    if !base.exists() { return; }
    let mut n = 0;
    for rel in ["general/game2d.bin", "general/pauseMenu.bin", "licence/game2dPes.bin", "licence/game2dPesEnter.bin", "licence/game2dPesPk.bin", "licence/resultTeamRecordPes.bin"] {
        let a = Afp::parse(&fs::read(base.join(rel)).unwrap()).unwrap();
        for s in a.scenes().unwrap() {
            let r = kitcreator_lib::game::ap2::render_scene(&a, &s, &RenderCfg { scale: 1.0, ..Default::default() }, &[]).unwrap_or_else(|e| panic!("{rel} {}: {e}", s.name));
            assert!(r.image.width > 0 && r.image.data.len() == (r.image.width * r.image.height * 4) as usize);
            n += 1;
        }
    }
    assert!(n >= 25, "rendered {n} scenes");
}

/// `KC_DUMP=<folder> cargo test ... dump_arg_scenes` writes every scene of ARG as a PNG (to look at them); does nothing without KC_DUMP.
#[test]
fn dump_arg_scenes() {
    use kitcreator_lib::game::afp::Rgba;
    use kitcreator_lib::game::ap2::{render_scenes, RenderCfg};
    use std::sync::Arc;
    let Some(dir) = std::env::var_os("KC_DUMP") else { return };
    let base = pack(&std::env::var("KC_PACK").unwrap_or("ARG".into())).join("common/menu");
    fs::create_dir_all(&dir).unwrap();
    let rels = ["general/game2d.bin", "general/pauseMenu.bin", "licence/game2dPes.bin", "licence/game2dPesEnter.bin", "licence/game2dPesPk.bin", "licence/resultTeamRecordPes.bin", "licence/licenceTexturePes.bin"];
    let afps: Vec<Afp> = rels.iter().filter_map(|r| fs::read(base.join(r)).ok().and_then(|b| Afp::parse(&b).ok())).collect();
    // what the app puts in the slots the game fills: silhouettes, two crests, the pause menu icons
    let mut cfg = RenderCfg { scale: 1.0, margin: std::env::var("KC_MARGIN").ok().and_then(|v| v.parse().ok()), no_guides: std::env::var_os("KC_NOGUIDES").is_some(), ..Default::default() };
    let sil = kitcreator_lib::store::Store::silhouette();
    for n in ["playerImage", "avatar"] { cfg.fills.insert(n.into(), vec![sil.clone(); 24]); }
    let icons: Vec<Arc<Rgba>> = ["sideSetting", "operationList", "gamePlan", "replay", "cameraSetting", "generalSetting", "toTeamSelect", "toTopmenu"].iter().filter_map(|n| {
        let rel = format!("general/matchMenuIcon_tex/matchMenuIcon_{n}.bin");
        let f = fs::read(base.join(&rel)).or_else(|_| fs::read(pack("ENG2").join("common/menu").join(&rel))).ok()?;
        Afp::parse(&f).ok()?.decode_texture(0).ok().map(Arc::new)
    }).collect();
    cfg.fills.insert("loaderTex".into(), icons);
    let out_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join("testout");
    fs::create_dir_all(&out_dir).unwrap();
    if let Ok(gi) = kitcreator_lib::game::index::GameIndex::build(Path::new(GAME), &out_dir.join("index.json"), &|_| {}) {
        if let Ok(teams) = kitcreator_lib::game::teams::load_teams(&gi) {
            let crest = |needle: &str| -> Option<Arc<Rgba>> {
                let id = teams.iter().find(|t| t.name.to_lowercase().contains(needle))?.id;
                let b = kitcreator_lib::game::teams::EMBLEM_SUFFIXES.iter().find_map(|s| gi.read(&kitcreator_lib::game::teams::emblem_path(id, s)))?;
                let im = image::load_from_memory(&b).ok()?.to_rgba8();
                Some(Arc::new(Rgba { width: im.width(), height: im.height(), data: im.into_raw() }))
            };
            if let (Some(h), Some(w)) = (crest("anderlecht"), crest("aarhus")) {
                for n in ["emblem_home", "emblem_left", "emblem", "teamEmblem", "groupTeamEmblem"] { cfg.fills.insert(n.into(), vec![h.clone(); 24]); }
                for n in ["emblem_away", "emblem_right"] { cfg.fills.insert(n.into(), vec![w.clone(); 24]); }
            }
        }
    }
    let save = |name: &str, r: &kitcreator_lib::game::ap2::SceneRender| {
        let png = kitcreator_lib::store::encode_png(&r.image.data, r.image.width, r.image.height).unwrap();
        fs::write(Path::new(&dir).join(format!("{name}.png")), png).unwrap();
        let lines: String = r.boxes.iter().map(|b| format!("{}|{}|{:.1}|{:.1}|{:.1}|{:.1}|{:.1}|{:.1}
", b.scene, b.name, b.x, b.y, b.w, b.h, r.origin.0, r.origin.1)).collect();
        fs::write(Path::new(&dir).join(format!("{name}.boxes.txt")), lines).unwrap();
    };
    for (idx, a) in afps.iter().enumerate() {
        let others: Vec<&Afp> = afps.iter().enumerate().filter(|(j, _)| *j != idx).map(|(_, x)| x).collect();
        let all = a.scenes().unwrap();
        for s in &all {
            let r = render_scenes(a, &[s], &cfg, &others).unwrap();
            save(&s.name, &r);
            println!("{} {} {}x{} origin {:.1},{:.1} missing {:?}", rels[idx], s.name, r.image.width, r.image.height, r.origin.0, r.origin.1, r.missing);
            if std::env::var_os("KC_GROUPS").is_some() { for g in &r.groups { println!("   group {} current {} labels {:?}", g.target, g.current, g.labels); } }
        }
        // the pause menu is composed from three scenes
        if let (Some(i), Some(p), Some(b)) = (all.iter().find(|s| s.name == "pauseMenuInfo"), all.iter().find(|s| s.name == "pauseMenu_teamRecord"), all.iter().find(|s| s.name == "pauseMenuSelect4")) {
            let r = render_scenes(a, &[i, p, b], &cfg, &others).unwrap();
            save("pause_full", &r);
        }
    }
}

#[test]
fn pause_screen_is_composed_from_three_scenes() {
    use kitcreator_lib::game::ap2::{render_scenes, RenderCfg};
    let base = pack("ARG").join("common/menu");
    let Ok(f) = fs::read(base.join("general/pauseMenu.bin")) else { return };
    let a = Afp::parse(&f).unwrap();
    let all = a.scenes().unwrap();
    let pick = |n: &str| all.iter().find(|s| s.name == n).unwrap_or_else(|| panic!("{n}"));
    let others: Vec<Afp> = ["licence/licenceTexturePes.bin", "general/game2d.bin"].iter().filter_map(|r| fs::read(base.join(r)).ok().and_then(|b| Afp::parse(&b).ok())).collect();
    let refs: Vec<&Afp> = others.iter().collect();
    let r = render_scenes(&a, &[pick("pauseMenuInfo"), pick("pauseMenu_teamRecord"), pick("pauseMenuSelect4")], &RenderCfg { scale: 1.0, ..Default::default() }, &refs).unwrap();
    let w = r.image.width as usize;
    // the stage is 1920x1080 and the canvas has a margin: find the blue header (b well above r) and the light button plates in the lower part
    let px = |i: usize| &r.image.data[i * 4..i * 4 + 4];
    let blue = (0..r.image.data.len() / 4).filter(|&i| { let p = px(i); p[3] > 200 && p[2] as i32 - p[0] as i32 > 60 }).count();
    let light_low = (0..r.image.data.len() / 4).filter(|&i| { let p = px(i); (i / w) as f32 > r.origin.1 + 780.0 && p[3] > 150 && p[0] > 190 && p[1] > 190 && p[2] > 180 }).count();
    assert!(blue > 100_000, "blue header pixels: {blue}");
    assert!(light_low > 200_000, "button plate pixels: {light_low}");
    // the boxes where the game puts texts: ten stat rows, five visible button labels, one header (the group and its field count once)
    let n = |name: &str| r.boxes.iter().filter(|b| b.name == name).count();
    assert_eq!((n("teamRecord_item"), n("itemName"), n("listHeader"), n("matchState")), (10, 5, 1, 1), "{:?}", r.boxes.iter().map(|b| &b.name).collect::<Vec<_>>());
    let head = r.boxes.iter().find(|b| b.name == "matchState").unwrap();
    assert_eq!(head.scene, "pauseMenuInfo");
    assert!(head.w > 400.0 && head.h > 20.0 && head.h < 80.0, "{head:?}");
    // the buttons group is at its idle state, five choices
    assert!(r.groups.iter().any(|g| g.target == "c_button" && g.current == "cursorOut"), "{:?}", r.groups);
}

#[test]
fn slot_fills_follow_the_visible_instances() {
    use kitcreator_lib::game::afp::Rgba;
    use kitcreator_lib::game::ap2::{render_scenes, RenderCfg};
    use std::sync::Arc;
    let base = pack("ARG").join("common/menu");
    let Ok(f) = fs::read(base.join("general/pauseMenu.bin")) else { return };
    let a = Afp::parse(&f).unwrap();
    let all = a.scenes().unwrap();
    let pick = |n: &str| all.iter().find(|s| s.name == n).unwrap();
    // eight solid "icons", each a different colour
    let cols: Vec<[u8; 3]> = (0..8).map(|k| [30 + k * 28, 255 - k * 30, 40 + (k % 3) * 80]).collect();
    let fills: Vec<Arc<Rgba>> = cols.iter().map(|c| Arc::new(Rgba { width: 150, height: 96, data: (0..150 * 96).flat_map(|_| [c[0], c[1], c[2], 255]).collect() })).collect();
    let mut cfg = RenderCfg { scale: 1.0, ..Default::default() };
    cfg.fills.insert("loaderTex".into(), fills);
    let r = render_scenes(&a, &[pick("pauseMenuInfo"), pick("pauseMenu_teamRecord"), pick("pauseMenuSelect4")], &cfg, &[]).unwrap();
    // the slot's colour is multiplied by the (almost 1) alpha of its parents, so match with a small tolerance
    let near = |p: &[u8], c: &[u8; 3]| p[3] > 200 && (0..3).all(|k| p[k].abs_diff(c[k]) <= 3);
    let mut seen = 0;
    for c in &cols {
        if r.image.data.chunks_exact(4).filter(|p| near(p, c)).count() > 2000 { seen += 1; }
    }
    // five plates are visible, so the first five icons are used, in order, each one filling its guide
    assert_eq!(seen, 5, "icons drawn: {seen}");
    let first = |c: &[u8; 3]| r.image.data.chunks_exact(4).position(|p| near(p, c)).unwrap() % r.image.width as usize;
    let xs: Vec<usize> = cols[..5].iter().map(first).collect();
    assert!(xs.windows(2).all(|w| w[0] < w[1]), "left to right: {xs:?}");
}

#[test]
fn crest_fills_cover_their_boxes() {
    use kitcreator_lib::game::afp::Rgba;
    use kitcreator_lib::game::ap2::{render_scenes, RenderCfg};
    use std::sync::Arc;
    let base = pack("ARG").join("common/menu");
    let Ok(f) = fs::read(base.join("general/pauseMenu.bin")) else { return };
    let a = Afp::parse(&f).unwrap();
    let all = a.scenes().unwrap();
    let info = all.iter().find(|s| s.name == "pauseMenuInfo").unwrap();
    let solid = |c: [u8; 3]| Arc::new(Rgba { width: 64, height: 64, data: (0..64 * 64).flat_map(|_| [c[0], c[1], c[2], 255]).collect() });
    let mut cfg = RenderCfg { scale: 1.0, ..Default::default() };
    cfg.fills.insert("emblem_home".into(), vec![solid([250, 20, 20])]);
    cfg.fills.insert("emblem_away".into(), vec![solid([20, 250, 20])]);
    let r = render_scenes(&a, &[info], &cfg, &[]).unwrap();
    let count = |c: [u8; 3]| r.image.data.chunks_exact(4).filter(|p| p[3] > 200 && (0..3).all(|k| p[k].abs_diff(c[k]) <= 4)).count();
    let boxes: Vec<_> = r.boxes.iter().filter(|b| b.name == "emblem_home" || b.name == "emblem_away").collect();
    assert_eq!(boxes.len(), 2, "{boxes:?}");
    // each crest covers (almost all of) its own box
    let area = (boxes[0].w * boxes[0].h) as usize;
    assert!(count([250, 20, 20]) > area * 8 / 10 && count([20, 250, 20]) > area * 8 / 10, "red {} green {} area {area}", count([250, 20, 20]), count([20, 250, 20]));
}

#[test]
fn player_photo_slots_take_the_silhouette() {
    use kitcreator_lib::game::afp::Rgba;
    use kitcreator_lib::game::ap2::{render_scenes, RenderCfg};
    use std::sync::Arc;
    let base = pack("ARG").join("common/menu");
    let Ok(f) = fs::read(base.join("general/game2d.bin")) else { return };
    let a = Afp::parse(&f).unwrap();
    let all = a.scenes().unwrap();
    let sc = all.iter().find(|s| s.name == "game2d_playerStats").unwrap();
    let solid = Arc::new(Rgba { width: 32, height: 32, data: (0..32 * 32).flat_map(|_| [10u8, 240, 250, 255]).collect() });
    let mut cfg = RenderCfg { scale: 1.0, ..Default::default() };
    for n in ["playerImage", "avatar"] { cfg.fills.insert(n.into(), vec![solid.clone(); 24]); }
    let r = render_scenes(&a, &[sc], &cfg, &[]).unwrap();
    let boxes: Vec<_> = r.boxes.iter().filter(|b| b.name == "playerImage" || b.name == "avatar").collect();
    assert!(!boxes.is_empty(), "no photo boxes");
    let painted = r.image.data.chunks_exact(4).filter(|p| p[3] > 200 && p[0] < 20 && p[1] > 230 && p[2] > 240).count();
    let area: f32 = boxes.iter().map(|b| b.w * b.h).sum();
    assert!(painted as f32 > area * 0.5, "painted {painted} of {area}");
}

#[test]
fn results_screen_opens_after_its_entrance_animation() {
    use kitcreator_lib::game::ap2::{render_scenes, RenderCfg};
    let base = pack("ARG").join("common/menu");
    let Ok(f) = fs::read(base.join("licence/resultTeamRecordPes.bin")) else { return };
    let a = Afp::parse(&f).unwrap();
    let all = a.scenes().unwrap();
    let sc = all.iter().find(|s| s.name == "resultTeamRecordPes").unwrap();
    let r = render_scenes(&a, &[sc], &RenderCfg { scale: 1.0, ..Default::default() }, &[]).unwrap();
    // its main group has the entrance / exit animations as labels; the default is the end of the first entrance, not frame 0
    let main = r.groups.iter().find(|g| g.target == "main").expect("main group");
    assert!(main.labels.iter().any(|l| l == "frameInReturn"), "{:?}", main.labels);
    assert!(main.current.starts_with("frameIn"), "{}", main.current); // two labels share that frame
    // the stat table is on the stage then: the ten rows of the table have their boxes inside it
    let rows = r.boxes.iter().filter(|b| b.name == "c_item").count();
    assert_eq!(rows, 11, "table rows with a box: {rows}");
}

#[test]
fn import_finds_pack_root_in_folder_and_zip() {
    use std::io::Write;
    let tmp = std::env::temp_dir().join(format!("kc_imp_test_{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let zip_path = tmp.join("p.zip");
    fs::create_dir_all(&tmp).unwrap();
    {
        let mut z = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("Wrap/Pack/common/menu/general/game2d.bin", o).unwrap();
        z.write_all(b"x").unwrap();
        z.finish().unwrap();
    }
    let out = tmp.join("out");
    kitcreator_lib::sb::extract_zip(&zip_path, &out).unwrap();
    let root = kitcreator_lib::sb::find_pack_root(&out, 3).unwrap();
    assert!(root.ends_with("Pack"));
    assert!(kitcreator_lib::sb::find_pack_root(&tmp.join("p.zip").parent().unwrap().join("nada"), 3).is_none());
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn replace_a8_mask_roundtrip() {
    fn walk(d: &Path, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(d) else { return };
        for e in rd.flatten() { let p = e.path(); if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "bin") { out.push(p) } }
    }
    let mut files = vec![];
    walk(&pack("ARG").join("common/menu"), &mut files);
    let mut tried = 0;
    for p in files {
        let Ok(b) = fs::read(&p) else { continue };
        let Ok(mut a) = Afp::parse(&b) else { continue };
        let Ok(ts) = a.textures() else { continue };
        let Some(t) = ts.iter().find(|t| t.format == kitcreator_lib::game::afp::FMT_A8) else { continue };
        let mut img = a.decode_texture(t.index).unwrap();
        for (i, px) in img.data.chunks_exact_mut(4).enumerate() { px[3] = (i % 251) as u8; }
        if a.replace_texture(t.index, &img.data).is_err() { continue } // layouts the writer refuses (tables after the textures) are skipped
        let r = Afp::parse(&a.to_file().unwrap()).unwrap();
        assert_eq!(r.decode_texture(t.index).unwrap().data, img.data, "{}", p.display());
        tried += 1;
        if tried == 3 { break }
    }
    println!("A8 textures rewritten: {tried}");
}

#[test]
fn variants_scan_and_team_colors_parse() {
    use kitcreator_lib::sb::{parse_team_colors, scan_variants, variant_ok};
    assert!(variant_ok("teams_color/red/blue") && variant_ok("lineup_color/white2") && variant_ok("contrast_names/DarkHome_LightAway"));
    assert!(!variant_ok("teams_color/red") && !variant_ok("teams_color/../x/y") && !variant_ok("other/a") && !variant_ok("teams_color/a b/c"));
    let tmp = std::env::temp_dir().join(format!("kc_var_test_{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    for d in ["teams_color/red/blue/common/menu/general", "lineup_color/white/common/menu/general", "teams_color/red/empty/common/menu"] { fs::create_dir_all(tmp.join(d)).unwrap(); }
    fs::write(tmp.join("teams_color/red/blue/common/menu/general/game2d.bin"), b"x").unwrap();
    fs::write(tmp.join("lineup_color/white/common/menu/general/game2d.bin"), b"x").unwrap();
    let v = scan_variants(&tmp);
    let paths: Vec<&str> = v.iter().map(|x| x.path.as_str()).collect();
    assert_eq!(paths, vec!["teams_color/red/blue", "lineup_color/white"], "{v:?}"); // kind order of the server; the empty one is not a variant
    let _ = fs::remove_dir_all(&tmp);
    let c = parse_team_colors("---- x\n100=red \t--Manchester\n101=red\n102=blue\nbad\n");
    assert_eq!(c.len(), 2);
    assert_eq!((c[1].color.as_str(), c[1].teams.clone()), ("red", vec![100, 101]));
}

/// The name table holds one more entry (the root of its tree) than it counts: the last image of a file must not lose its name.
#[test]
fn every_region_is_named() {
    let Some(f) = read("ARG", "licence/resultTeamRecordPes.bin") else { return };
    let uvs = Afp::parse(&f).unwrap().uvs().unwrap();
    assert!(uvs.iter().all(|u| u.name.is_some()), "{:?}", uvs.iter().map(|u| u.name.clone()).collect::<Vec<_>>());
}
