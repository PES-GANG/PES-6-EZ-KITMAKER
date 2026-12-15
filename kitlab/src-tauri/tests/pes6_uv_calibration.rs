//! PES 6 `all.png` <-> Comet UV calibration against real Kitserver kits.
//!
//! The PES 6 points are logo / seam positions measured on real `all.png` files that look right in game
//! (The Den Patch 2026-27, Premier League `pa`: Arsenal, Liverpool, Man City, Brentford). The Comet points are
//! KitLab's own logo spots (`kitlab/src/compositor/uv.ts`, `SPOTS` / `SHORTS_FRAME`). 0.2.5 failed most of these.

use kitcreator_lib::pes6::uv_conv::{kit21_to_pes6_rgba, pes6_uv_is_opaque, pes6_uv_to_kit21};

/// (what, PES 6 pixel x, y on a 1024x1024 all.png, expected Comet x, y on 2048x2048, tolerance in Comet px)
const LANDMARKS: &[(&str, f32, f32, f32, f32, f32)] = &[
    ("front crest (player's left chest)", 402.0, 88.0, 1151.0, 1126.0, 70.0),
    ("front brand (player's right chest)", 230.0, 90.0, 895.0, 1131.0, 70.0),
    ("front sponsor", 318.0, 150.0, 1024.0, 1338.0, 90.0),
    ("right sleeve badge", 195.0, 712.0, 578.0, 975.0, 110.0),
    ("left sleeve badge", 583.0, 712.0, 1470.0, 975.0, 110.0),
    ("socks brand, first copy", 858.0, 715.0, 1768.0, 935.0, 120.0),
];

fn comet(px: f32, py: f32) -> (f32, f32) {
    pes6_uv_to_kit21(px / 2.0, py / 4.0).unwrap_or_else(|| panic!("PES 6 pixel ({px}, {py}) is not on any island"))
}

#[test]
fn real_kit_landmarks_land_on_kitlab_logo_spots() {
    let mut bad = Vec::new();
    for &(what, px, py, ex, ey, tol) in LANDMARKS {
        let (x, y) = comet(px, py);
        let d = ((x - ex).powi(2) + (y - ey).powi(2)).sqrt();
        if d > tol {
            bad.push(format!("{what}: PES 6 ({px}, {py}) -> Comet ({x:.0}, {y:.0}), expected ({ex}, {ey}) +-{tol} (off by {d:.0})"));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn shorts_outer_stripes_and_body_seams_match_real_kits() {
    // Arsenal / Liverpool shorts: three stripes on the outer side of each leg at x ~75 and ~540
    for px in [75.0f32, 542.0] {
        let (_, y) = comet(px, 500.0);
        assert!((y - 1590.0).abs() < 70.0, "shorts outer side at x={px} maps to Comet y {y:.0}, expected ~1590");
    }
    // Body side seams (Arsenal / Brentford piping) at x ~50 and ~535: front torso is Comet x 704..1344
    // Brentford's back centre stripe (x ~796) is the middle of the Comet back (x 1024, above the shoulder seam y 960)
    let (bx, by) = comet(796.0, 300.0);
    assert!((bx - 1024.0).abs() < 40.0 && by < 960.0, "back centre: ({bx:.0}, {by:.0})");
    let (x_r, y_r) = comet(85.0, 250.0);
    assert!(y_r > 960.0 && (x_r - 704.0).abs() < 90.0, "right side seam: ({x_r:.0}, {y_r:.0})");
    let (x_l, y_l) = comet(505.0, 250.0);
    assert!(y_l > 960.0 && (x_l - 1344.0).abs() < 90.0, "left side seam: ({x_l:.0}, {y_l:.0})");
    // Short sleeves (y 644..792) and long sleeves (y 796..1020) are separate islands
    let (sx, sy) = comet(195.0, 720.0);
    assert!((420.0..770.0).contains(&sx) && (684.0..1218.0).contains(&sy), "short sleeve -> ({sx:.0}, {sy:.0})");
    let (lx, ly) = comet(195.0, 950.0);
    assert!(lx < 704.0 && (128.0..656.0).contains(&ly), "long sleeve -> ({lx:.0}, {ly:.0})");
}

#[test]
fn alpha_matches_real_kitserver_kits() {
    let w = 2048u32;
    let src = vec![255u8; (w * w * 4) as usize];
    let pes6 = kit21_to_pes6_rgba(&src, w, w, 1024);
    let transparent = pes6.chunks_exact(4).filter(|p| p[3] == 0).count();
    // real all.png: 52-57k transparent texels (neck, armholes, gaps between islands)
    assert!((45_000..60_000).contains(&transparent), "transparent texels: {transparent}");
    for (px, py, opaque) in [(315.0, 10.0, false), (120.0, 60.0, false), (515.0, 60.0, false), (315.0, 200.0, true), (700.0, 900.0, true), (900.0, 640.0, false)] {
        assert_eq!(pes6_uv_is_opaque(px / 2.0, py / 4.0), opaque, "alpha at ({px}, {py})");
    }
}

#[test]
fn shirt_colour_is_a_real_kit_colour_and_neck_shows_the_collar() {
    use kitcreator_lib::pes6::uv_conv::{median_box_rgb, pes6_to_kit21_rgba};
    // white shirt with a wide orange centre stripe (Cobresal 2026) and an orange collar strip
    let n = 1024u32;
    let mut kit = vec![0u8; (n * n * 4) as usize];
    for y in 0..n {
        for x in 0..n {
            let i = ((y * n + x) * 4) as usize;
            let orange = (x >= 963 && y < 358) || (x >= 250 && x < 370);
            kit[i..i + 4].copy_from_slice(if orange { &[209, 78, 10, 255] } else { &[250, 250, 250, 255] });
        }
    }
    // the old per-channel median mixed these into a pink (r~209, g~158, b~146) that is on no kit
    let c = median_box_rgb(&kit, n, n, 200, 80, 430, 320);
    assert!(c == [250, 250, 250] || c == [209, 78, 10], "shirt colour {c:?}");
    // the Comet neck hole (inside of the collar) takes the collar strip, not a fill colour
    let k21 = pes6_to_kit21_rgba(&kit, n, n);
    let p = &k21[((990 * 2048 + 1024) * 4) as usize..][..3];
    assert_eq!(p, &[209, 78, 10], "neck hole at (1024, 990)");
}
