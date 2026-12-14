//! Integration tests against the real game install (skipped when it isn't present). The export test works in a
//! scratch copy of the Sider folders and never touches the real install.
use kitcreator_lib::game::index::GameIndex;
use kitcreator_lib::game::kitserver::{check_kits, effective_map, parse_map, read_text, KitConfig};
use kitcreator_lib::game::teams::load_teams;
use kitcreator_lib::game::tex::{decode_ftex, encode_ftex, ftex_info, TexFormat};
use kitcreator_lib::store::{Store, TeamExport};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Instant;

const GAME: &str = "D:/Games/SP Football Life 2027";
fn out() -> PathBuf {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join("testout");
    fs::create_dir_all(&p).unwrap();
    p
}
fn has_game() -> bool { Path::new(GAME).join("Data").join("dt34_g4.cpk").exists() }

#[test]
fn teams_and_kits_from_game() {
    if !has_game() { return; }
    let t0 = Instant::now();
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|m| println!("{m}")).unwrap();
    println!("index {:?}", t0.elapsed());
    let teams = load_teams(&gi).unwrap();
    println!("teams {} in {:?}", teams.len(), t0.elapsed());
    assert!(teams.len() > 500);
    let tondela = teams.iter().find(|t| t.id == 71589);
    println!("71589 = {:?}", tondela.map(|t| (&t.name, &t.league, &t.country, t.slots.len())));
    let benfica = teams.iter().find(|t| t.id == 191).expect("team 191");
    assert!(!benfica.slots.is_empty());
    let b = gi.read("Asset/model/character/uniform/texture/#windx11/u0191p1.ftex").or_else(|| {
        benfica.slots[0].file.as_ref().and_then(|f| fs::read(f).ok())
    }).expect("kit file");
    let img = decode_ftex(&b, 0).unwrap();
    assert!(img.width >= 1024);
    let t1 = Instant::now();
    let enc = encode_ftex(&img.data, img.width, img.height, TexFormat::Bc7);
    println!("BC7 encode {}x{} in {:?}, {} bytes, mips {}", img.width, img.height, t1.elapsed(), enc.len(), ftex_info(&enc).unwrap().mips);
    let back = decode_ftex(&enc, 0).unwrap();
    let mae: f64 = back.data.iter().zip(&img.data).map(|(a, b)| (*a as i32 - *b as i32).abs() as f64).sum::<f64>() / back.data.len() as f64;
    println!("BC7 MAE {mae:.2}");
    assert!(mae < 4.0);
}

fn copy(src: &str, dst: &Path) {
    fs::create_dir_all(dst.parent().unwrap()).unwrap();
    fs::copy(Path::new(GAME).join(src), dst).unwrap();
}

#[test]
fn export_snapshot_restore() {
    if !has_game() { return; }
    let scr = out().join("fakegame");
    let _ = fs::remove_dir_all(&scr);
    let sider = scr.join("SiderAddons");
    copy("SiderAddons/sider.ini", &sider.join("sider.ini"));
    copy("SiderAddons/content/kits/map.txt", &sider.join("content/kits/map.txt"));
    let mut gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    gi.paths.sider_dir = Some(sider.clone());
    gi.paths.kits_root = Some(sider.join("content/kits"));
    let store = Store { data_dir: scr.join("data"), gi: Arc::new(RwLock::new(gi)) };

    let w = 2048u32;
    let kit: Vec<u8> = (0..w * w).flat_map(|_| [200u8, 30, 40, 255]).collect();
    let emb = vec![255u8; 512 * 512 * 4];
    let t: TeamExport = serde_json::from_value(serde_json::json!({
        "teamId": 191, "teamName": "SL Benfica", "league": "Liga Portugal",
        "kits": [
            { "slot": "p1", "kit": { "width": w, "height": w, "blob": 0 }, "config": { "Collar": 12, "ShirtColor1": "#c81e28" } },
            { "slot": "g1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} }
        ],
        "emblem": { "width": 512, "height": 512, "blob": 1 }
    })).unwrap();
    let t0 = Instant::now();
    let r = store.export_team(&t, &[&kit, &emb], "{\"test\":1}", None, "DXT5", &|m| println!("{m}"), None).unwrap();
    println!("export 2 kits in {:?}", t0.elapsed());
    assert!(r.ok);
    let dest = sider.join("content/kits/KitCreator/Liga Portugal/SL Benfica");
    let cfg = KitConfig::parse(&read_text(&dest.join("p1/config.txt")).unwrap());
    assert_eq!(cfg.get("Collar"), Some("12"));
    assert_eq!(cfg.get("KitFile"), Some("u0191p1"));
    assert_eq!(cfg.get("BackNumbersFile"), Some("u0191p1_back"));
    let img = decode_ftex(&fs::read(dest.join("p1/u0191p1.ftex")).unwrap(), 0).unwrap();
    assert!(img.data[0] > 190);
    let map = effective_map(parse_map(&read_text(&sider.join("content/kits/map.txt")).unwrap()));
    assert_eq!(map[&191].folder, "KitCreator\\Liga Portugal\\SL Benfica");
    assert!(map[&191].ours);
    assert!(read_text(&sider.join("sider.ini")).unwrap().contains("livecpk\\KitCreator"));
    assert!(sider.join("livecpk/KitCreator/common/render/symbol/flag/e_000191_r_ll.png").exists());

    let snaps = store.list_snapshots(191);
    assert_eq!(snaps.len(), 2);
    assert!(snaps[1].active);
    let dup = store.duplicate_snapshot(191, &snaps[1].id, "Retro").unwrap();
    assert_eq!(dup.name, "Retro");
    // an imported .kitlab: stored as a named version, the active one does not change
    let kept = store.export_team(&t, &[&kit, &emb], "{}", None, "DXT5", &|_| {}, Some("Importado: x")).unwrap();
    let snaps = store.list_snapshots(191);
    let k = snaps.iter().find(|s| Some(&s.id) == kept.snapshot_id.as_ref()).unwrap();
    assert_eq!(k.name, "Importado: x");
    assert!(!k.active);
    assert!(snaps.iter().any(|s| s.active && s.fixed.is_none()));

    store.restore_original(191).unwrap();
    assert!(!dest.exists());
    let orig = read_text(&Path::new(GAME).join("SiderAddons/content/kits/map.txt")).unwrap();
    let now = read_text(&sider.join("content/kits/map.txt")).unwrap();
    assert!(effective_map(parse_map(&now)).get(&191).map(|e| !e.ours).unwrap_or(true));
    assert_eq!(now.replace("\r\n", "\n").trim_end(), orig.replace("\r\n", "\n").trim_end());
    assert!(!sider.join("livecpk/KitCreator/common/render/symbol/flag/e_000191_r.png").exists());

    // slots the app did not make: p2 keeps the original kit-server kit, p3 (none in the game) copies p1 even with an original
    let map_file = sider.join("content/kits/map.txt");
    fs::write(&map_file, read_text(&map_file).unwrap() + "\r\n99999, \"Orig\"\r\n").unwrap();
    fs::create_dir_all(sider.join("content/kits/Orig/p3")).unwrap();
    fs::create_dir_all(sider.join("content/kits/Orig/p2")).unwrap();
    for s in ["p2", "p3"] { fs::write(sider.join(format!("content/kits/Orig/{s}/config.txt")), "KitFile=orig").unwrap(); }
    let mut few = serde_json::to_value(serde_json::json!({ "teamId": 99999, "teamName": "X", "league": "Y",
        "kits": [{ "slot": "p1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} }] })).unwrap();
    let out_dir = scr.join("few");
    store.write_kits(&serde_json::from_value(few.take()).unwrap(), &[&kit], "DXT5", &|_| {}, &out_dir).unwrap();
    assert_eq!(fs::read_to_string(out_dir.join("order.ini")).unwrap(), "p1\r\np2\r\np3\r\n");
    assert_eq!(fs::read_to_string(out_dir.join("p2/config.txt")).unwrap(), "KitFile=orig");
    assert!(out_dir.join("p3/u99999p1.ftex").exists());

    // with a version kit and no p3, the version is the third kit
    let t: TeamExport = serde_json::from_value(serde_json::json!({ "teamId": 99999, "teamName": "X", "league": "Y", "kits": [
        { "slot": "p1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} },
        { "slot": "p1x1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} }] })).unwrap();
    let out_dir = scr.join("version");
    store.write_kits(&t, &[&kit], "DXT5", &|_| {}, &out_dir).unwrap();
    assert_eq!(fs::read_to_string(out_dir.join("order.ini")).unwrap(), "p1\r\np2\r\np1x1\r\n");

    store.activate_snapshot(191, &dup.id).unwrap();
    assert!(dest.join("g1/u0191g1.ftex").exists());
    let zip = store.original_zip(71609).unwrap();
    println!("original zip bytes {}", zip.len());
    assert!(zip.len() > 1000);
}

#[test]
fn analyzer_on_a_real_kit_texture() {
    if !has_game() { return; }
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let b = gi.read("Asset/model/character/uniform/texture/#windx11/u0191p1.ftex").expect("kit file");
    let img = decode_ftex(&b, 0).unwrap();
    let t = Instant::now();
    let a = kitcreator_lib::game::analyze::analyze(&img.data, img.width as usize, img.height as usize, &Default::default()).unwrap();
    println!("analyze {}x{} in {:?}: {} colours, mean diff {:.2}", img.width, img.height, t.elapsed(), a.palette.len(), a.mean_diff);
    for p in &a.parts { println!("  {} dominant {:?} masks {:?} detail {}", p.part, p.dominant, p.masks.iter().map(|m| (m.color, m.area)).collect::<Vec<_>>(), p.detail_area); }
    println!("  palette {:?}", a.palette.iter().map(|p| (&p.hex, (p.share * 100.0).round())).collect::<Vec<_>>());
    assert!(a.palette.len() >= 2);
    assert!(a.mean_diff < 14.0, "mean diff {}", a.mean_diff);
}

#[test]
fn vectorizer_on_real_masks() {
    if !has_game() { return; }
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let b = gi.read("Asset/model/character/uniform/texture/#windx11/u0191p1.ftex").expect("kit file");
    let img = decode_ftex(&b, 0).unwrap();
    let a = kitcreator_lib::game::analyze::analyze(&img.data, img.width as usize, img.height as usize, &Default::default()).unwrap();
    for p in &a.parts { for m in &p.masks {
        let bytes = kitcreator_lib::kitlab::b64_decode(m.png.split_once(',').unwrap().1).unwrap();
        let im = image::load_from_memory(&bytes).unwrap().to_rgba8();
        let mask: Vec<bool> = im.as_raw().chunks_exact(4).map(|px| px[3] >= 128).collect();
        let t = Instant::now();
        let v = kitcreator_lib::game::vectorize::vectorize(&mask, im.width() as usize, im.height() as usize, &Default::default());
        let nodes: usize = v.iter().map(|p| p.pts.len()).sum();
        println!("{} colour {} area {}: {} paths, {} nodes in {:?}", p.part, m.color, m.area, v.len(), nodes, t.elapsed());
        assert!(nodes < 20000);
    } }
}

#[test]
fn game_kit_collars_from_uniform_parameter() {
    if !has_game() { return; }
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let teams = load_teams(&gi).unwrap();
    // checked in game: Aston Villa (polo with flaps), Greece (V neck), Hull City (polo)
    for (id, collar) in [(107u32, "97"), (28, "2"), (1589, "6")] {
        let t = teams.iter().find(|t| t.id == id).unwrap();
        let p1 = t.slots.iter().find(|s| s.slot == "p1").unwrap();
        assert_eq!(p1.config.as_ref().and_then(|c| c.get("Collar")).map(String::as_str), Some(collar), "team {id}");
    }
}

#[test]
fn kit_checker_runs_on_real_game() {
    if !has_game() { return; }
    let kits = Path::new(GAME).join("SiderAddons").join("content").join("kits");
    if !kits.join("map.txt").exists() { return; }
    let issues = check_kits(&kits);
    println!("{} kit issues", issues.len());
    for i in issues.iter().take(10) { println!("{} {} {} {} {}", i.team_id, i.folder, i.slot, i.code, i.detail); }
}

#[test]
fn export_competition_kit() {
    if !has_game() { return; }
    let scr = out().join("fakegame_comp");
    let _ = fs::remove_dir_all(&scr);
    let sider = scr.join("SiderAddons");
    copy("SiderAddons/sider.ini", &sider.join("sider.ini"));
    copy("SiderAddons/content/kits/map.txt", &sider.join("content/kits/map.txt"));
    copy("SiderAddons/content/kits/map_comp.txt", &sider.join("content/kits/map_comp.txt"));
    copy("SiderAddons/content/SleeveBadge/map.txt", &sider.join("content/SleeveBadge/map.txt"));
    let mut gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    gi.paths.sider_dir = Some(sider.clone());
    gi.paths.kits_root = Some(sider.join("content/kits"));
    let store = Store { data_dir: scr.join("data"), gi: Arc::new(RwLock::new(gi)) };
    assert!(store.comp_groups().iter().any(|g| g.name == "UCL" && g.ids.contains(&2)));

    let w = 2048u32;
    let kit: Vec<u8> = (0..w * w).flat_map(|_| [10u8, 80, 200, 255]).collect();
    let t: TeamExport = serde_json::from_value(serde_json::json!({
        "teamId": 191, "teamName": "SL Benfica", "league": "Liga Portugal",
        "kits": [
            { "slot": "p1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} },
            { "slot": "p2", "kit": { "width": w, "height": w, "blob": 0 }, "config": {}, "competition": "UCL" }
        ]
    })).unwrap();
    store.export_team(&t, &[&kit], "{}", None, "DXT5", &|_| {}, None).unwrap();
    let dest = sider.join("content/kits/KitCreator/Liga Portugal/SL Benfica");
    assert_eq!(read_text(&dest.join("order.ini")).unwrap(), "p1\r\n[UCL]\r\np2\r\n");
    let mc = read_text(&sider.join("content/kits/map_comp.txt")).unwrap();
    assert!(mc.contains("\r\n2, UCL\r\n") && !mc.contains("2, \"UCL\""));
    assert!(kitcreator_lib::game::kitserver::check_kits(&sider.join("content/kits")).iter().all(|i| i.code != "group_unmapped"));

    store.restore_original(191).unwrap();
    let orig = read_text(&Path::new(GAME).join("SiderAddons/content/kits/map_comp.txt")).unwrap();
    let now = read_text(&sider.join("content/kits/map_comp.txt")).unwrap();
    assert_eq!(now.replace("\r\n", "\n").trim_end(), orig.replace("\r\n", "\n").trim_end());
}

#[test]
fn referee_texture_layout() {
    let root = Path::new(r"C:\AI Projects\PES-KitCreator\RefKitServer Vol-10\content\referee_kit-server");
    if !root.exists() { return; }
    for pack in ["Nike Default", "EPL", "Adidas Classics"] {
        let dir = root.join(pack).join("Asset/model/character/uniform/texture/#windx11");
        for n in 1..=2 {
            let b = fs::read(dir.join(format!("referee_{n}.ftex"))).unwrap();
            let info = ftex_info(&b).unwrap();
            println!("{pack} referee_{n}: {}x{} mips {}", info.width, info.height, info.mips);
            let img = decode_ftex(&b, 1).unwrap();
            fs::write(out().join(format!("ref_{}_{n}.png", pack.replace(' ', "_"))), kitcreator_lib::store::encode_png(&img.data, img.width, img.height).unwrap()).unwrap();
        }
    }
}

#[test]
fn export_referee_set() {
    if !has_game() { return; }
    use kitcreator_lib::game::competitions::{COMPS, REFEREE_BASE};
    let id_of = |code: &str| REFEREE_BASE + 1 + COMPS.iter().position(|c| c.code == code).unwrap() as u32;
    let scr = out().join("fakegame_ref");
    let _ = fs::remove_dir_all(&scr);
    let sider = scr.join("SiderAddons");
    copy("SiderAddons/sider.ini", &sider.join("sider.ini"));
    copy("SiderAddons/content/kits/map.txt", &sider.join("content/kits/map.txt"));
    copy("SiderAddons/content/SleeveBadge/map.txt", &sider.join("content/SleeveBadge/map.txt"));
    copy("SiderAddons/content/referee/map_competitions.txt", &sider.join("content/referee/map_competitions.txt"));
    let tex = "Asset/model/character/uniform/texture/#windx11";
    for n in 1..=5 { copy(&format!("SiderAddons/content/referee/ENG1/{tex}/referee_{n}_srm.ftex"), &sider.join(format!("content/referee/ENG1/{tex}/referee_{n}_srm.ftex"))); }
    let mut gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    gi.paths.sider_dir = Some(sider.clone());
    gi.paths.kits_root = Some(sider.join("content/kits"));
    let store = Store { data_dir: scr.join("data"), gi: Arc::new(RwLock::new(gi)) };

    let w = 2048u32;
    let kit: Vec<u8> = (0..w * w).flat_map(|_| [250u8, 220, 0, 255]).collect();
    let ucl = id_of("UCL");
    let t: TeamExport = serde_json::from_value(serde_json::json!({
        "teamId": ucl, "teamName": "Liga dos Campeões", "league": "Competições internacionais (clubes)",
        "kits": [
            { "slot": "p1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} },
            { "slot": "p2", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} },
            { "slot": "p6", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} }
        ]
    })).unwrap();
    store.export_team(&t, &[&kit], "{}", None, "DXT5", &|_| {}, None).unwrap();
    let base = sider.join("content/referee");
    let folder = fs::read_dir(&base).unwrap().flatten().map(|e| e.path()).find(|p| p.file_name().unwrap().to_string_lossy().starts_with("KitCreator_")).expect("our referee folder");
    println!("referee folder {:?}", folder.file_name());
    let dest = folder.join(tex);
    assert!(dest.join("referee_1.ftex").exists() && dest.join("referee_2.ftex").exists());
    assert!(!dest.join("referee_6.ftex").exists() && !dest.join("referee_EU_1.ftex").exists(), "UCL has no variant textures: p6 is skipped");
    assert!(dest.join("referee_1_srm.ftex").exists(), "srm copied from another referee kit");
    let img = decode_ftex(&fs::read(dest.join("referee_1.ftex")).unwrap(), 0).unwrap();
    assert!(img.data[0] > 200 && img.data[2] < 40);
    let prev = fs::read(folder.join("preview.dds")).expect("preview.dds");
    assert_eq!(&prev[..4], b"DDS ");
    assert!(kitcreator_lib::game::tex::decode_dds(&prev).unwrap().width == 512);
    let mp = read_text(&sider.join("content/referee/map_competitions.txt")).unwrap();
    assert!(mp.contains("\r\n2, KitCreator_") && !mp.contains("65535, KitCreator_"), "{mp}");

    // Euro: the game's own variant textures referee_EU_1..4 come after the five standard kits
    let euro = id_of("Euro");
    let t2: TeamExport = serde_json::from_value(serde_json::json!({
        "teamId": euro, "teamName": "Campeonato da Europa", "league": "Competições internacionais (seleções)",
        "kits": [
            { "slot": "p1", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} },
            { "slot": "p6", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} },
            { "slot": "p9", "kit": { "width": w, "height": w, "blob": 0 }, "config": {} }
        ]
    })).unwrap();
    store.export_team(&t2, &[&kit], "{}", None, "DXT5", &|_| {}, None).unwrap();
    let euro_dir = fs::read_dir(&base).unwrap().flatten().map(|e| e.path()).find(|p| p.file_name().unwrap().to_string_lossy().contains("Europa")).expect("euro folder").join(tex);
    assert!(euro_dir.join("referee_EU_1.ftex").exists() && euro_dir.join("referee_EU_4.ftex").exists() && !euro_dir.join("referee_6.ftex").exists());

    store.restore_original(ucl).unwrap();
    store.restore_original(euro).unwrap();
    assert!(!folder.exists());
    let orig = read_text(&Path::new(GAME).join("SiderAddons/content/referee/map_competitions.txt")).unwrap();
    let now = read_text(&sider.join("content/referee/map_competitions.txt")).unwrap();
    assert_eq!(now.replace("\r\n", "\n").trim_end(), orig.replace("\r\n", "\n").trim_end());
}

#[test]
fn country_names_have_continents() {
    if !has_game() { return; }
    use kitcreator_lib::game::continents::continent_of_name;
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let c = kitcreator_lib::game::teams::parse_countries(&gi.read("common/etc/pesdb/Country.bin").unwrap());
    let missing: Vec<&String> = c.values().filter(|n| continent_of_name(n).is_none()).collect();
    println!("{} of {} Country.bin names without a continent: {:?}", missing.len(), c.len(), missing);
    assert!(missing.len() * 20 < c.len(), "more than 5% of the countries have no continent: {missing:?}");
}

#[test]
fn team_categories_by_continent() {
    if !has_game() { return; }
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let teams = load_teams(&gi).unwrap();
    let cont = ["Europa", "África", "América do Norte e Central", "América do Sul", "Ásia e Oceânia", "Outros"];
    let mut by: std::collections::BTreeMap<(String, String), Vec<String>> = Default::default();
    for t in &teams { by.entry((t.country.clone(), t.league.clone())).or_default().push(t.name.clone()); }
    for ((c, l), v) in &by {
        if c == "Internacional" || c == "Outras equipas" { println!("CAT {c} | {l} | {} | {}", v.len(), if l == "Outros" { v.join(", ") } else { String::new() }); }
    }
    assert!(teams.iter().all(|t| t.country != "Outros" && t.country != "Seleções"));
    assert!(by.keys().filter(|(c, _)| c == "Internacional").all(|(_, l)| cont.contains(&l.as_str())));
    assert!(by.get(&("Outras equipas".into(), "Outros".into())).map(|v| v.iter().any(|n| n.contains("Classics"))).unwrap_or(false), "the generic Classics teams stay in Outros");
    assert!(by.get(&("Internacional".into(), "África".into())).map(|v| v.iter().any(|n| n == "Angola")).unwrap_or(false), "national teams that were in Outros are now in Internacional");
}

#[test]
fn competitions_of_the_world_files() {
    if !has_game() { return; }
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let store = Store { data_dir: out().join("data_world"), gi: Arc::new(RwLock::new(gi)) };
    let e = store.comp_entries();
    let mut by: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    for x in &e { by.entry(x.group.clone()).or_default().push(format!("{}[{}:{}]", x.name, x.kind, x.tier)); }
    for (g, v) in &by { println!("COMP {g}: {}", v.join(" | ")); }
    println!("COMP total {}", e.len());
    let pt: Vec<&str> = e.iter().filter(|x| x.group == "Portugal").map(|x| x.name.as_str()).collect();
    for want in ["Liga Portugal", "Taça de Portugal", "Taça da Liga", "Supertaça de Portugal", "Liga 3 Placard", "Campeonato de Portugal - Serie 1", "Campeonato de Portugal - Serie 2"] {
        assert!(pt.iter().any(|n| n.contains(want) || *n == want), "Portugal misses {want}: {pt:?}");
    }
    assert!(pt.iter().any(|n| n.contains("Liga Portugal 2")), "{pt:?}");
    let ids = store.comp_groups();
    println!("COMP picker {}", ids.len());
    assert!(ids.iter().all(|g| !g.ids.is_empty()), "the picker only lists competitions with ids");
    assert!(!ids.iter().any(|g| g.label.ends_with("Taça da Liga")), "Taça da Liga has no id in the Sider maps");
}

#[test]
fn competitions_catalog_and_apply() {
    if !has_game() { return; }
    // real game, read only: competitions with teams, stadiums with previews, scoreboards, balls
    let gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    let real = Store { data_dir: out().join("comp_real_data"), gi: Arc::new(RwLock::new(gi)) };
    let ids: std::collections::BTreeSet<u32> = (0..200000).collect();
    let tc: std::collections::BTreeMap<u32, String> = load_teams(&real.gi.read().unwrap()).unwrap().into_iter().map(|t| (t.id, t.country)).collect();
    let cat = real.comp_catalog(&ids, &tc).unwrap();
    let names: std::collections::HashMap<u32, String> = load_teams(&real.gi.read().unwrap()).unwrap().into_iter().map(|t| (t.id, t.name)).collect();
    for c in cat.comps.iter().filter(|c| !c.teams.is_empty() && c.group == "Outras competições") { println!("OUTRA {} {}", c.id, c.file_name); }
    for id in [174u32, 100, 28, 43, 140] { let c = cat.comps.iter().find(|c| c.id == id).unwrap(); println!("C {} {} | {} | {:?} | {:?}", id, c.name, c.group, c.sider_ids, c.teams.iter().take(4).map(|t| names[t].clone()).collect::<Vec<_>>()); }
    let mut sg: std::collections::BTreeMap<&str, usize> = Default::default(); for s in &cat.stadiums { *sg.entry(s.group.as_str()).or_default() += 1; } println!("STG {:?}", sg);
    for s in cat.scoreboards.iter().step_by(11) { println!("SB {} -> {} | {} | {}", s.folder, s.name, s.group, s.preview); }
    assert!(!cat.comps.iter().any(|c| !c.teams.is_empty() && c.group == "Outras competições"));
    println!("{} comps, {} stadiums, {} balls, {} scoreboards, has {:?}", cat.comps.len(), cat.stadiums.len(), cat.balls.len(), cat.scoreboards.len(), cat.has);
    assert!(cat.comps.iter().any(|c| c.id == 2 && !c.teams.is_empty()), "UCL has teams");
    let by = |id: u32| cat.comps.iter().find(|c| c.id == id).unwrap();
    for id in [2, 3, 9, 56, 130] { let c = by(id); println!("{id} {} | {} | {:?}", c.name, c.group, c.sider_ids); }
    assert_eq!(by(2).name, "UEFA Liga dos Campeões");
    assert_eq!(by(3).name, "UEFA Liga Europa");
    assert!(by(3).sider_ids.contains(&5) && by(2).sider_ids.contains(&3));
    assert_eq!(by(56).name, "Copa Chile");
    assert!(by(9).sider_ids.contains(&17) && by(9).name == "Premier League");
    assert!(by(45).name == "Jogos de preparação" && by(45).sider_ids.contains(&56));
    for b in cat.balls.iter().filter(|b| b.preview) { assert!(real.comp_preview("ball", &b.folder).unwrap().is_some(), "ball preview {}", b.folder); }
    for g in ["France", "Russia", "Scotland", "Turkey"] { assert!(!cat.scoreboards.iter().any(|s| s.group == g), "duplicate group {g}"); }
    assert!(cat.stadiums.len() > 50 && cat.scoreboards.len() > 20 && !cat.balls.is_empty());
    for id in [40u32, 111, 119, 139, 29, 130] { assert!(real.comp_preview("logo", &id.to_string()).unwrap().is_some(), "logo {id}"); }
    for id in [40u32, 111, 119, 139, 2, 9] { assert!(real.comp_preview("badge", &id.to_string()).unwrap().is_some(), "badge {id}"); }
    assert!(real.comp_preview("stadium", &cat.stadiums[0].folder).unwrap().is_some());

    // scratch copy: pick things, check the maps, reset, maps are as before
    let scr = out().join("fakegame_comps");
    let _ = fs::remove_dir_all(&scr);
    let sider = scr.join("SiderAddons");
    let maps = ["stadiums/map_competitions.txt", "stadiums/map_teams.txt", "scoreboards/map_competitions.txt", "omb/map_competitions.txt", "SleeveBadge/map.txt"];
    copy("SiderAddons/sider.ini", &sider.join("sider.ini"));
    copy("SiderAddons/content/kits/map.txt", &sider.join("content/kits/map.txt"));
    for m in maps {
        copy(&format!("SiderAddons/content/{m}"), &sider.join("content").join(m));
        // the installed map may already have rows of ours: the copy starts clean
        let p = sider.join("content").join(m);
        let text = fs::read_to_string(&p).unwrap();
        fs::write(&p, kitcreator_lib::game::sidermaps::apply(&text, &Default::default(), &[])).unwrap();
    }
    let mut gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    gi.paths.sider_dir = Some(sider.clone());
    gi.paths.kits_root = Some(sider.join("content/kits"));
    let store = Store { data_dir: scr.join("data"), gi: Arc::new(RwLock::new(gi)) };
    let norm = |p: &str| fs::read_to_string(sider.join("content").join(p)).unwrap().replace("\r\n", "\n").trim_end().to_string();
    let before: Vec<String> = maps.iter().map(|m| norm(m)).collect();
    let png = scr.join("logo.png");
    image::RgbaImage::from_pixel(64, 40, image::Rgba([200, 30, 30, 255])).save(&png).unwrap();
    let pick = serde_json::json!({ "id": "004", "name": "Anfield", "folder": "Anfield" });
    store.comp_set(2, &serde_json::json!({ "stadium": pick, "scoreboard": "UCL2", "ball": { "id": "802", "name": "X", "folder": "ITA SerieA" }, "logoPath": png.to_string_lossy(), "badgePath": png.to_string_lossy() })).unwrap();
    // saved in the app only until imported
    assert!(maps.iter().map(|m| norm(m)).eq(before.iter().cloned()) && store.comp_state().pending);
    assert!(store.app_badges(&Default::default()).iter().any(|b| b.0 == "UCL"));
    store.comps_import().unwrap();
    assert!(!store.comp_state().pending);
    let st = norm("stadiums/map_competitions.txt");
    assert!(st.contains("2, 004, Anfield, Anfield"), "{st}");
    assert!(norm("scoreboards/map_competitions.txt").contains("2, UCL2") && norm("scoreboards/map_competitions.txt").contains("#KC-off"));
    assert!(norm("omb/map_competitions.txt").contains("2, 802, ITA SerieA"));
    assert!(norm("SleeveBadge/map.txt").contains("2, \"KitCreator_2\""));
    assert!(sider.join("livecpk/KitCreator/common/render/symbol/emblemLc/emb_0002_ll.png").exists());
    store.comp_team_stadium(191, serde_json::from_value(pick.clone()).unwrap()).unwrap();
    store.comps_import().unwrap();
    assert!(norm("stadiums/map_teams.txt").contains("191, 004, Anfield, Anfield"));
    // team data: names, coach, rivals in a copy of the pesdb tables
    use kitcreator_lib::game::pesdb as db;
    let photo = scr.join("coach.png");
    image::RgbaImage::from_pixel(80, 100, image::Rgba([30, 30, 200, 255])).save(&photo).unwrap();
    let src_team = store.gi.read().unwrap().read("common/etc/pesdb/Team.bin").unwrap();
    let key = db::team_rows(&src_team).iter().find(|t| t.id == 108).unwrap().coach;
    store.comp_team_set(191, &serde_json::json!({ "name": "SL Benfica Teste", "abbr": "tst", "coachKey": key, "rivals": [108, 109] })).unwrap();
    store.comp_team_set(191, &serde_json::json!({ "emblemPath": photo.to_string_lossy() })).unwrap();
    store.comps_import().unwrap();
    assert!(sider.join("livecpk/KitCreator/common/render/symbol/flag/e_000191_r_ll.png").exists());
    store.comp_team_set(192, &serde_json::json!({ "coachName": "Treinador Novo", "coachPhotoPath": photo.to_string_lossy() })).unwrap();
    store.comps_import().unwrap();
    {
        let gi = store.gi.read().unwrap();
        let t = db::team_rows(&gi.read("common/etc/pesdb/Team.bin").unwrap());
        let b = t.iter().find(|t| t.id == 191).unwrap();
        assert_eq!((b.name.as_str(), b.abbr.as_str(), b.coach), ("SL Benfica Teste", "TST", key));
        assert_eq!(t.len(), db::team_rows(&src_team).len());
        let p = t.iter().find(|t| t.id == 192).unwrap();
        assert_eq!(p.coach, 200_000 + 192);
        let c = db::coach_rows(&gi.read("common/etc/pesdb/Coach.bin").unwrap());
        assert!(c.iter().any(|c| c.key == 200_192 && c.name == "Treinador Novo"));
        assert_eq!(db::rivals_of(&gi.read("common/etc/pesdb/Derby.bin").unwrap(), 191), vec![108, 109]);
    }
    assert!(sider.join("livecpk/KitCreator/common/render/symbol/coach/coach_200192.png").exists());
    assert!(store.comp_catalog(&(0..200000).collect(), &Default::default()).unwrap().coaches.iter().any(|c| c.0 == 200_192));
    // team colours: first two colours of the main kit in a copy of UniformParameter.bin
    let cols0 = store.comp_catalog(&(0..200000).collect(), &Default::default()).unwrap().team_colors;
    assert_eq!(cols0[&191], ["#cf3030".to_string(), "#d7d7d7".to_string()], "Benfica red / white");
    assert_eq!(cols0[&193], ["#1b603c".to_string(), "#d7d7d7".to_string()], "Sporting green / white");
    store.comp_team_set(193, &serde_json::json!({ "color1": "#ff0000", "color2": "#00ff00" })).unwrap();
    store.comps_import().unwrap();
    let after = store.comp_catalog(&(0..200000).collect(), &Default::default()).unwrap().team_colors;
    assert_eq!(after[&193], ["#ff0000".to_string(), "#00ff00".to_string()]);
    assert_eq!(after[&191], cols0[&191]);
    store.comp_team_set(193, &serde_json::json!({ "reset": true })).unwrap();
    store.comps_import().unwrap();
    assert_eq!(store.comp_catalog(&(0..200000).collect(), &Default::default()).unwrap().team_colors[&193], cols0[&193]);
    store.comp_team_set(191, &serde_json::json!({ "emblemPath": null })).unwrap();
    assert!(sider.join("livecpk/KitCreator/common/render/symbol/flag/e_000191_r_ll.png").exists());
    store.comps_import().unwrap();
    assert!(!sider.join("livecpk/KitCreator/common/render/symbol/flag/e_000191_r_ll.png").exists());
    store.comp_team_set(191, &serde_json::json!({ "emblemPath": photo.to_string_lossy() })).unwrap();
    store.comps_import().unwrap();
    // pack round trip
    let pack = store.comp_pack().unwrap();
    store.comps_reset_all().unwrap();
    for (m, b) in maps.iter().zip(&before) { assert_eq!(&norm(m), b, "{m} restored"); }
    assert!(!sider.join("livecpk/KitCreator/common/render/symbol/emblemLc/emb_0002_ll.png").exists());
    assert!(!sider.join("livecpk/KitCreator/common/render/symbol/flag/e_000191_r_ll.png").exists());
    assert!(!sider.join("livecpk/KitCreator/common/character0/model/character/uniform/team/UniformParameter.bin").exists());
    assert!(!sider.join("livecpk/KitCreator/common/etc/pesdb/Team.bin").exists() && !sider.join("livecpk/KitCreator/common/render/symbol/coach/coach_200192.png").exists());
    store.comp_unpack(&pack).unwrap();
    store.comps_import().unwrap();
    assert!(norm("scoreboards/map_competitions.txt").contains("2, UCL2"));
    store.comps_reset_all().unwrap();
    for (m, b) in maps.iter().zip(&before) { assert_eq!(&norm(m), b, "{m} restored again"); }
}

#[test]
fn adboard_models_survive_without_the_pack() {
    let pack = Path::new(GAME).join("SiderAddons/livecpk/Adboard_FL26");
    if !pack.is_dir() { return; }
    let scr = out().join("fakegame_adboards");
    let _ = fs::remove_dir_all(&scr);
    let sider = scr.join("SiderAddons");
    fs::create_dir_all(&sider).unwrap();
    let ini = sider.join("sider.ini");
    fs::write(&ini, format!("[sider]\r\ncpk.root = \"{}\"\r\n", pack.display())).unwrap();
    let mut gi = GameIndex::build(Path::new(GAME), &out().join("index.json"), &|_| {}).unwrap();
    gi.paths.sider_dir = Some(sider.clone());
    let store = Store { data_dir: scr.join("data"), gi: Arc::new(RwLock::new(gi)) };
    store.ab_list(None).unwrap();
    let cache = scr.join("data/ab_models/common/bg/model/bg/bill");
    for n in ["ger_bayern", "bra_botafogo", "bra_seriea", "fifa_worldcup"] { assert!(cache.join(n).join("movie").is_dir(), "{n} copied"); }
    // the pack is gone
    fs::write(&ini, "[sider]\r\n").unwrap();
    let still = scr.join("still.png");
    image::RgbaImage::from_pixel(64, 32, image::Rgba([200, 30, 30, 255])).save(&still).unwrap();
    for n in ["ger_bayern", "bra_botafogo"] {
        let design = serde_json::json!({ "name": format!("kc_{n}"), "source": n, "video": still.to_string_lossy(), "frame": [1024, 96] });
        match store.ab_save(&design, &[], None) {
            Err(e) if e.to_string().contains("ffmpeg") => return println!("no ffmpeg: {e}"),
            r => { r.unwrap(); }
        }
        assert!(sider.join(format!("livecpk/KitCreator/Asset/model/bg/common/bill/kc_{n}/#Win/kc_{n}.fpk")).is_file());
    }
    // the textures the models show came back under our root
    assert!(sider.join("livecpk/KitCreator/Asset/model/bg/common/bill/bra_botafogo/sourceimages").is_dir());
    // the copy's one second of video is not taken as an adboard's own
    let e = store.ab_save(&serde_json::json!({ "name": "kc_x", "source": "ger_bayern" }), &[], None).unwrap_err();
    assert!(e.to_string().contains("foi apagado"), "{e}");
}
