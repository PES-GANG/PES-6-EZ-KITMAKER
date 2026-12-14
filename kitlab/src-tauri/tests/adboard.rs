//! Adboard videos of the real game (read only).
use kitcreator_lib::game::usm;

const PACK: &str = r"D:\Games\SP Football Life 2027\SiderAddons\livecpk\Adboard_FL26\common\bg\model\bg\bill";

/// Putting a video back into its own file must give the same stream, header values and seek table.
#[test]
fn usm_remux_keeps_the_file() {
    let Ok(orig) = std::fs::read(format!(r"{PACK}\global\movie\global.usm")) else { return };
    let (w, h, frames) = usm::info(&orig).unwrap();
    assert_eq!((w, h, frames), (1024, 96, 900));
    let m1v = usm::demux(&orig);
    let out = usm::mux(&orig, &m1v, w, h).unwrap();
    assert_eq!(usm::info(&out).unwrap(), (w, h, frames));
    assert_eq!(usm::demux(&out), m1v);
    assert_eq!(out.len(), orig.len());
    let diff: Vec<usize> = (0..out.len()).filter(|&i| out[i] != orig[i]).collect();
    println!("{} bytes differ, first at {:?}", diff.len(), &diff[..diff.len().min(12)]);
    assert!(diff.len() < 64);
}

#[test]
fn a_video_is_cut_to_its_first_second() {
    let Ok(orig) = std::fs::read(format!(r"{PACK}\global\movie\global.usm")) else { return };
    let cut = usm::short(&orig[..orig.len().min(16 << 20)], &orig[orig.len() - 4096..]).unwrap();
    let (w, h, frames) = usm::info(&cut).unwrap();
    assert_eq!((w, h), (1024, 96));
    assert!((30..90).contains(&frames) && cut.len() < orig.len() / 5, "{frames} frames, {} bytes", cut.len());
    assert!(usm::demux(&orig).starts_with(&usm::demux(&cut)));
}

#[test]
fn config_of_the_pack_is_read() {
    let Ok(xml) = std::fs::read(format!(r"{PACK}\config\config.xml")) else { return };
    let c = kitcreator_lib::adboard::parse_config(&String::from_utf8_lossy(&xml));
    assert!(c.iter().any(|c| c.hometeamid == 127 && c.pattern == "ger_bayern"));
}

#[test]
fn layouts_of_the_pack_are_recognised() {
    let root = r"D:\Games\SP Football Life 2027\SiderAddons\livecpk\Adboard_FL26\Asset\model\bg\common\bill";
    for (p, want) in [("ger_bayern", "loop"), ("p_engarsenalprem", "loop"), ("fra_ligue1", "centre"), ("bra_botafogo", "sides")] {
        let Ok(d) = std::fs::read(format!(r"{root}\{p}\#Win\{p}.fpk")) else { return };
        assert_eq!(kitcreator_lib::adboard::layout_of(&d), want, "{p}");
    }
}
