"""Self-tests for PES 6 EZ KITMAKER (headless)."""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from PIL import Image

from pes6kitmaker import APP_NAME, VERSION, auto, design, install
from pes6kitmaker.pes6 import kitconv
from pes6kitmaker.session import PES6KitSession


def test_design_and_rgba_conversion():
    crest = Image.new("RGBA", (64, 64), (200, 20, 30, 255))
    main, second = auto.crest_colours(crest)
    d = auto.auto_design("pa", main, second, "stripes")
    kit21 = design.render(d, crest=crest)
    assert kit21.size == (2048, 2048)

    all_png = kitconv.convert_rgba(kit21)
    assert all_png.mode == "RGBA"
    assert all_png.size == (1024, 1024)
    # Neck cutout must be transparent, body must be opaque
    assert all_png.getpixel((315, 10))[3] == 0
    assert all_png.getpixel((315, 200))[3] == 255

    mk = kitconv.mini_kit(all_png, scale=2)
    assert mk.mode == "RGBA"
    assert mk.size[0] > 0 and mk.size[1] > 0
    print("[OK] design + RGBA conversion + mini_kit")


def test_transactional_install_and_undo():
    with tempfile.TemporaryDirectory() as tmp:
        game = Path(tmp) / "PES6"
        uni = game / "Kitserver" / "GDB" / "uni"
        uni.mkdir(parents=True)
        (game / "PES6.exe").write_bytes(b"MZ")
        map_txt = uni / "map.txt"
        original_map = '64,"Existing\\Team64"\r\n'
        map_txt.write_bytes(original_map.encode("cp1252"))
        hist_dir = Path(tmp) / "history"

        sess = PES6KitSession(str(game), of_path=None)
        assert len(sess.teams) == 204  # 140 clubs + 64 nationals

        kit21 = design.render(auto.auto_design("pa", (20, 60, 180), (255, 255, 255), "hoops"))
        all_png = kitconv.convert_rgba(kit21)
        res = install.install_kit(sess, 65, "Test FC", "pa", all_png, history_dir=str(hist_dir))
        slot_dir = Path(res["slot_dir"])
        assert (slot_dir / "all.png").is_file()
        assert (slot_dir / "config.txt").is_file()
        assert (slot_dir / "font.png").is_file()
        assert (slot_dir / "num_back.png").is_file()
        assert (slot_dir / "num_shorts.png").is_file()
        assert Image.open(slot_dir / "all.png").mode == "RGBA"
        assert "65," in map_txt.read_text(encoding="cp1252")

        # Undo must restore map.txt and remove created kit files
        entries = install.history(str(hist_dir))
        assert len(entries) == 1
        install.undo(entries[0])
        assert map_txt.read_bytes() == original_map.encode("cp1252")
        assert not (slot_dir / "all.png").exists()
        assert install.history(str(hist_dir)) == []
    print("[OK] transactional install + 4-bit fonts + Undo")


def test_gui_smoke():
    from PySide6.QtWidgets import QApplication
    from pes6kitmaker.autoui import AutoWindow
    from pes6kitmaker.manual_window import ManualWindow
    from pes6kitmaker.ui import ModeDialog

    app = QApplication.instance() or QApplication([])
    dlg = ModeDialog()
    assert VERSION in dlg.windowTitle()
    dlg.close()

    aw = AutoWindow()
    assert APP_NAME in aw.windowTitle()
    aw.close()

    mw = ManualWindow()
    assert mw.kits_tab is not None
    mw.close()
    app.processEvents()
    print("[OK] GUI smoke (ModeDialog + AutoWindow + ManualWindow)")


if __name__ == "__main__":
    test_design_and_rgba_conversion()
    test_transactional_install_and_undo()
    test_gui_smoke()
    print(f"ALL PES 6 EZ KITMAKER {VERSION} TESTS PASSED!")
