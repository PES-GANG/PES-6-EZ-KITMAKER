//! PES 6 native backend integration tests (synthetic GDB + optional read-only check on The Den Patch).

use kitcreator_lib::game::index::GameIndex;
use kitcreator_lib::game::kitserver::{effective_map, parse_map};
use kitcreator_lib::game::teams::load_teams;
use kitcreator_lib::pes6::fonts_4bit::{kitlab_digits_to_pes6_4bit, kitlab_name_to_pes6_4bit};
use kitcreator_lib::pes6::gdb::kitlab_slot_to_pes6;
use kitcreator_lib::pes6::uv_conv::{kit21_to_pes6_rgba, pes6_to_kit21_rgba};
use kitcreator_lib::store::{Store, TeamExport};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

fn scratch_dir(name: &str) -> PathBuf {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("pes6_tests")
        .join(name);
    let _ = fs::remove_dir_all(&p);
    fs::create_dir_all(&p).unwrap();
    p
}

#[test]
fn uv_conversion_produces_32bit_rgba_with_neck_alpha_and_roundtrips() {
    let w = 2048u32;
    let mut src = vec![0u8; (w * w * 4) as usize];
    for p in src.chunks_exact_mut(4) {
        p[0] = 200;
        p[1] = 30;
        p[2] = 40;
        p[3] = 255;
    }
    let pes6 = kit21_to_pes6_rgba(&src, w, w, 1024);
    assert_eq!(pes6.len(), 1024 * 1024 * 4);
    // Neck cutout at (315, 10) must have alpha == 0
    assert_eq!(pes6[(10 * 1024 + 315) * 4 + 3], 0);
    // Shirt body at (315, 200) must be opaque red
    let body = &pes6[(200 * 1024 + 315) * 4..][..4];
    assert_eq!(body[3], 255);
    assert!(body[0] > 180 && body[1] < 50);

    // Reverse conversion back to 2048x2048 KitLab layout
    let back = pes6_to_kit21_rgba(&pes6, 1024, 1024);
    assert_eq!(back.len(), 2048 * 2048 * 4);
    let front_px = &back[(1400 * 2048 + 1024) * 4..][..4];
    assert_eq!(front_px[3], 255);
    assert!(front_px[0] > 180);
}

#[test]
fn fonts_and_numbers_are_valid_4bit_indexed_pngs() {
    // Synthetic white glyphs on transparent 2048x256 digits and 2048x512 letters
    let mut digits = vec![0u8; 2048 * 256 * 4];
    for d in 0..10u32 {
        let x0 = d * 204 + 40;
        for y in 40..210u32 {
            for x in x0..x0 + 100 {
                let idx = ((y * 2048 + x) * 4) as usize;
                digits[idx..idx + 4].copy_from_slice(&[255, 255, 255, 255]);
            }
        }
    }
    let back_png = kitlab_digits_to_pes6_4bit(&digits, 2048, 256, [20, 30, 80], false);
    assert_eq!(&back_png[0..8], b"\x89PNG\r\n\x1a\n");
    assert_eq!(u32::from_be_bytes(back_png[16..20].try_into().unwrap()), 256);
    assert_eq!(u32::from_be_bytes(back_png[20..24].try_into().unwrap()), 128);
    assert_eq!(back_png[24], 4, "num_back.png must be 4-bit");
    assert_eq!(back_png[25], 3, "num_back.png must be indexed (color_type=3)");
    let decoded = image::load_from_memory(&back_png).unwrap();
    assert_eq!(decoded.width(), 256);
    assert_eq!(decoded.height(), 128);

    let shorts_png = kitlab_digits_to_pes6_4bit(&digits, 2048, 256, [245, 245, 245], true);
    assert_eq!(shorts_png[24], 4);
    assert_eq!(shorts_png[25], 3);

    let mut letters = vec![0u8; 2048 * 512 * 4];
    for i in 0..27u32 {
        let r = i / 14;
        let c = i % 14;
        let x0 = c * 146 + 20;
        let y0 = r * 256 + 40;
        for y in y0..y0 + 160 {
            for x in x0..x0 + 90 {
                let idx = ((y * 2048 + x) * 4) as usize;
                letters[idx..idx + 4].copy_from_slice(&[255, 255, 255, 255]);
            }
        }
    }
    let font_png = kitlab_name_to_pes6_4bit(&letters, 2048, 512, [10, 10, 10]);
    assert_eq!(u32::from_be_bytes(font_png[16..20].try_into().unwrap()), 256);
    assert_eq!(u32::from_be_bytes(font_png[20..24].try_into().unwrap()), 64);
    assert_eq!(font_png[24], 4, "font.png must be 4-bit");
    assert_eq!(font_png[25], 3, "font.png must be indexed");
}

#[test]
fn pes6_export_snapshot_and_restore_roundtrip() {
    let root = scratch_dir("export_roundtrip");
    let uni = root.join("Kitserver").join("GDB").join("uni");
    fs::create_dir_all(uni.join("OriginalTeam").join("pb")).unwrap();
    fs::write(root.join("PES6.exe"), b"MZ").unwrap();
    fs::write(uni.join("OriginalTeam").join("pb").join("config.txt"), "model = 33\r\n").unwrap();
    let orig_map = "64, \"OriginalTeam\"\r\n65, \"OtherClub\"\r\n";
    fs::write(uni.join("map.txt"), orig_map).unwrap();

    let gi = GameIndex::build(&root, &root.join("index.json"), &|_| {}).unwrap();
    let teams = load_teams(&gi).unwrap();
    assert_eq!(teams.len(), 204);

    let store = Store {
        data_dir: root.join("KitCreatorData"),
        gi: Arc::new(RwLock::new(gi)),
    };

    let kit = vec![200u8; 512 * 512 * 4];
    let mut digits = vec![0u8; 2048 * 256 * 4];
    for i in (0..digits.len()).step_by(4) {
        digits[i] = 20;
        digits[i + 1] = 20;
        digits[i + 2] = 20;
        digits[i + 3] = 255;
    }
    let t: TeamExport = serde_json::from_value(serde_json::json!({
        "teamId": 64,
        "teamName": "Arsenal",
        "league": "Premier League",
        "kits": [
            {
                "slot": "p1",
                "kit": { "width": 512, "height": 512, "blob": 0 },
                "back": { "width": 2048, "height": 256, "blob": 1 },
                "config": { "Collar": 66, "Name": 0, "NameY": 29 }
            },
            {
                "slot": "g1",
                "kit": { "width": 512, "height": 512, "blob": 0 },
                "config": {}
            }
        ]
    }))
    .unwrap();

    let res = store
        .export_team(&t, &[&kit, &digits], "{\"ok\":true}", None, "DXT5", &|_| {}, None)
        .unwrap();
    assert!(res.ok);

    let dest = uni.join("KitCreator").join("Premier League").join("Arsenal");
    assert_eq!(kitlab_slot_to_pes6("p1"), "pa");
    assert!(dest.join("pa").join("all.png").is_file());
    assert!(dest.join("pa").join("num_back.png").is_file());
    assert!(dest.join("pa").join("num_shorts.png").is_file());
    assert!(dest.join("pa").join("config.txt").is_file());
    assert!(dest.join("ga").join("all.png").is_file());
    // Untouched original slot `pb` was preserved!
    assert!(dest.join("pb").join("config.txt").is_file());

    let map_now = fs::read_to_string(uni.join("map.txt")).unwrap();
    let eff = effective_map(parse_map(&map_now));
    assert_eq!(eff[&64].folder, "KitCreator\\Premier League\\Arsenal");
    assert!(eff[&64].ours);
    assert!(map_now.contains("#KC-off 64, \"OriginalTeam\""));

    // Restore original brings back map.txt cleanly
    store.restore_original(64).unwrap();
    assert!(!dest.exists());
    let map_restored = fs::read_to_string(uni.join("map.txt")).unwrap();
    let eff2 = effective_map(parse_map(&map_restored));
    assert_eq!(eff2[&64].folder, "OriginalTeam");
    assert!(!eff2[&64].ours);
}

#[test]
fn real_pes6_patch_read_only_check() {
    let patch = Path::new("D:\\PES 6 The Den Patch 2026-27");
    if !patch.is_dir() {
        return;
    }
    let gi = GameIndex::build(patch, &scratch_dir("den_ro").join("index.json"), &|_| {}).unwrap();
    assert!(gi.paths.kits_root.is_some());
    assert!(gi.pes6_of.is_some(), "should auto-discover KONAMI-WIN32PES6OPT");
    let teams = load_teams(&gi).unwrap();
    assert!(teams.len() >= 204);
    let clubs_with_kits = teams.iter().filter(|t| t.id >= 64 && !t.slots.is_empty()).count();
    let clubs_with_emblems = teams.iter().filter(|t| t.has_emblem).count();
    println!(
        "The Den Patch: {} teams, {} clubs with GDB kits, {} with emblems",
        teams.len(),
        clubs_with_kits,
        clubs_with_emblems
    );
    assert!(clubs_with_kits > 50);
}
