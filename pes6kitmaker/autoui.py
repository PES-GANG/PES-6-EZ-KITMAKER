"""Full auto window for PES 6 EZ KITMAKER."""

from __future__ import annotations

import os
from pathlib import Path

from PIL import Image
from PySide6.QtCore import Qt, QThread, QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFileDialog,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QRadioButton,
    QScrollArea,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)

from . import APP_NAME, VERSION, auto, design, detect, install
from .design import KitDesign, hex_rgb, rgb_hex
from .kits import kitphoto
from .manual_window import ManualWindow, show_undo_dialog
from .pes6 import kitconv
from .pes6.kit_builder import QuickKitParams, export_kit_folder
from .photoui import PhotoWorkshop
from .session import PES6KitSession, TeamEntry
from .ui import SLOT_LABELS, ColourButton, Kit3DCanvas, Loader, app_icon, pil_to_pixmap


class AutoWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle(f"{APP_NAME} {VERSION} — Full Auto")
        self.setWindowIcon(app_icon())
        self.resize(1320, 820)

        self.session: PES6KitSession | None = None
        self.team: TeamEntry | None = None
        self.crest: Image.Image | None = None
        self.design = KitDesign()
        self.kit_2021: Image.Image | None = None
        self.kit_pes6: Image.Image | None = None
        self._photo_kit_2021: Image.Image | None = None
        self._imported_pes6: Image.Image | None = None
        self._front_photo: Image.Image | None = None
        self._back_photo: Image.Image | None = None
        self._manual_windows: list[ManualWindow] = []
        self._loader_thread: QThread | None = None
        self._loader: Loader | None = None
        self._busy = False

        self._build_ui()
        self._auto_detect()

    def _build_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        root = QVBoxLayout(central)
        root.setContentsMargins(8, 8, 8, 8)
        root.setSpacing(6)

        # --- Top bar: PES 6 folder + Option File + Load + Ko-fi ---
        top = QHBoxLayout()
        top.addWidget(QLabel("PES 6 folder:"))
        self.ed_game = QLineEdit()
        self.ed_game.setPlaceholderText("Folder containing PES6.exe and Kitserver\\GDB")
        top.addWidget(self.ed_game, 2)
        b_game = QPushButton("Browse...")
        b_game.clicked.connect(self._browse_game)
        top.addWidget(b_game)

        top.addWidget(QLabel("Option File:"))
        self.ed_of = QLineEdit()
        self.ed_of.setPlaceholderText("KONAMI-WIN32PES6OPT (optional)")
        top.addWidget(self.ed_of, 2)
        b_of = QPushButton("Browse...")
        b_of.clicked.connect(self._browse_of)
        top.addWidget(b_of)

        b_det = QPushButton("Detect")
        b_det.clicked.connect(self._auto_detect)
        top.addWidget(b_det)

        self.b_load = QPushButton("Load")
        self.b_load.setStyleSheet("QPushButton{background:#1976d2;color:white;font-weight:bold;padding:5px 14px}")
        self.b_load.clicked.connect(self._load_session)
        top.addWidget(self.b_load)

        b_kofi = QPushButton("Donate (Ko-fi)")
        b_kofi.setStyleSheet("QPushButton{background:#ff5e5b;color:white;font-weight:bold;border:none;padding:5px 10px}")
        b_kofi.clicked.connect(lambda: QDesktopServices.openUrl(QUrl("https://ko-fi.com/javierchileno33")))
        top.addWidget(b_kofi)
        root.addLayout(top)

        # --- Body: Left (Teams) | Center (Preview) | Right (Look + Numbers) ---
        body = QHBoxLayout()
        root.addLayout(body, 1)

        # Left column
        left = QVBoxLayout()
        self.ed_search = QLineEdit()
        self.ed_search.setPlaceholderText("Search club or national team...")
        self.ed_search.textChanged.connect(self._filter_teams)
        left.addWidget(self.ed_search)

        self.lst_teams = QListWidget()
        self.lst_teams.currentItemChanged.connect(self._on_team_selected)
        left.addWidget(self.lst_teams, 1)

        crest_row = QHBoxLayout()
        self.lbl_crest = QLabel("No crest")
        self.lbl_crest.setFixedSize(64, 64)
        self.lbl_crest.setAlignment(Qt.AlignCenter)
        self.lbl_crest.setStyleSheet("border:1px solid #444; background:#161920;")
        crest_row.addWidget(self.lbl_crest)
        b_crest = QPushButton("Load crest PNG...")
        b_crest.clicked.connect(self._pick_crest)
        crest_row.addWidget(b_crest)
        left.addLayout(crest_row)

        slot_row = QHBoxLayout()
        slot_row.addWidget(QLabel("Slot:"))
        self.cb_slot = QComboBox()
        for code, label in SLOT_LABELS:
            self.cb_slot.addItem(label, code)
        self.cb_slot.currentIndexChanged.connect(self._on_slot_changed)
        slot_row.addWidget(self.cb_slot, 1)
        left.addLayout(slot_row)

        left_w = QWidget()
        left_w.setLayout(left)
        left_w.setFixedWidth(260)
        body.addWidget(left_w)

        # Center column
        center = QVBoxLayout()
        view_bar = QHBoxLayout()
        self.rb_3d = QRadioButton("3D Preview")
        self.rb_mk = QRadioButton("PES 6 Mini-Kit (kserv)")
        self.rb_2d = QRadioButton("2D Front / Back")
        self.rb_3d.setChecked(True)
        for rb, mode in ((self.rb_3d, "3d"), (self.rb_mk, "minikit"), (self.rb_2d, "2d")):
            rb.toggled.connect(lambda checked, m=mode: checked and self._set_view_mode(m))
            view_bar.addWidget(rb)
        view_bar.addStretch(1)
        center.addLayout(view_bar)

        self.canvas = Kit3DCanvas()
        center.addWidget(self.canvas, 1)

        self.lbl_status = QLabel("Load a PES 6 folder to begin.")
        self.lbl_status.setStyleSheet("color:#9aa4b2;")
        center.addWidget(self.lbl_status)
        body.addLayout(center, 2)

        # Right column (scrollable)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setFixedWidth(360)
        right_container = QWidget()
        right = QVBoxLayout(right_container)
        scroll.setWidget(right_container)
        body.addWidget(scroll)

        # Source group
        g_src = QGroupBox("Kit source")
        v_src = QVBoxLayout(g_src)
        self.rb_src_gen = QRadioButton("Generate from crest colours")
        self.rb_src_cur = QRadioButton("Current kit in game (GDB)")
        self.rb_src_photo = QRadioButton("From photos")
        self.rb_src_gen.setChecked(True)
        for rb in (self.rb_src_gen, self.rb_src_cur, self.rb_src_photo):
            rb.toggled.connect(self._rebuild_preview)
            v_src.addWidget(rb)

        photo_row = QHBoxLayout()
        b_pf = QPushButton("Front photo...")
        b_pf.clicked.connect(lambda: self._load_photo("front"))
        b_pb = QPushButton("Back photo...")
        b_pb.clicked.connect(lambda: self._load_photo("back"))
        b_pw = QPushButton("Photo Workshop...")
        b_pw.clicked.connect(self._open_photo_workshop)
        photo_row.addWidget(b_pf)
        photo_row.addWidget(b_pb)
        photo_row.addWidget(b_pw)
        v_src.addLayout(photo_row)
        right.addWidget(g_src)

        # Design group
        g_des = QGroupBox("Design & Colours")
        f_des = QFormLayout(g_des)
        pat_row = QHBoxLayout()
        self.cb_pattern = QComboBox()
        for key in design.PATTERN_KEYS:
            self.cb_pattern.addItem(key.capitalize(), key)
        self.cb_pattern.currentIndexChanged.connect(self._on_design_changed)
        b_shuf = QPushButton("Shuffle")
        b_shuf.clicked.connect(self._shuffle_pattern)
        pat_row.addWidget(self.cb_pattern, 1)
        pat_row.addWidget(b_shuf)
        f_des.addRow("Pattern:", pat_row)

        self.c_primary = ColourButton("#c81e23")
        self.c_secondary = ColourButton("#ffffff")
        self.c_collar = ColourButton("#ffffff")
        self.c_shorts = ColourButton("#ffffff")
        self.c_shorts_trim = ColourButton("#c81e23")
        self.c_socks = ColourButton("#c81e23")
        for lbl, btn in (
            ("Primary:", self.c_primary),
            ("Secondary:", self.c_secondary),
            ("Collar / Cuffs:", self.c_collar),
            ("Shorts:", self.c_shorts),
            ("Shorts trim:", self.c_shorts_trim),
            ("Socks:", self.c_socks),
        ):
            btn.changed.connect(self._on_design_changed)
            f_des.addRow(lbl, btn)

        self.chk_crest = QCheckBox("Place crest on chest")
        self.chk_crest.setChecked(True)
        self.chk_crest.toggled.connect(self._on_design_changed)
        f_des.addRow("", self.chk_crest)
        right.addWidget(g_des)

        # PES 6 Numbers & Config group
        g_num = QGroupBox("PES 6 Config & 4-bit Numbers / Font")
        f_num = QFormLayout(g_num)
        self.chk_gen_fonts = QCheckBox("Generate 4-bit font.png & numbers")
        self.chk_gen_fonts.setChecked(True)
        f_num.addRow("", self.chk_gen_fonts)

        font_row = QHBoxLayout()
        self.ed_font = QLineEdit()
        self.ed_font.setPlaceholderText("Auto (Arial Bold / DejaVu)")
        b_font = QPushButton("TTF...")
        b_font.clicked.connect(self._pick_font)
        font_row.addWidget(self.ed_font, 1)
        font_row.addWidget(b_font)
        f_num.addRow("Font file:", font_row)

        num_col_row = QHBoxLayout()
        self.c_num = ColourButton("#ffffff")
        b_auto_num = QPushButton("Auto contrast")
        b_auto_num.clicked.connect(self._auto_num_color)
        num_col_row.addWidget(self.c_num)
        num_col_row.addWidget(b_auto_num)
        f_num.addRow("Number colour:", num_col_row)

        self.sp_model = QSpinBox()
        self.sp_model.setRange(0, 200)
        self.sp_model.setValue(33)
        f_num.addRow("kserv model:", self.sp_model)

        self.chk_collar = QCheckBox("Collar = yes")
        self.chk_collar.setChecked(False)
        f_num.addRow("", self.chk_collar)

        self.cb_name_loc = QComboBox()
        self.cb_name_loc.addItems(["top", "bottom", "off"])
        f_num.addRow("Name location:", self.cb_name_loc)

        self.cb_name_shape = QComboBox()
        self.cb_name_shape.addItems(["type1", "type2", "type3"])
        f_num.addRow("Name shape:", self.cb_name_shape)

        self.cb_short_num = QComboBox()
        self.cb_short_num.addItems(["left", "right", "both", "off"])
        f_num.addRow("Shorts number:", self.cb_short_num)
        right.addWidget(g_num)

        # Manual PNG refine
        g_ref = QGroupBox("Refine by hand")
        h_ref = QHBoxLayout(g_ref)
        b_exp_png = QPushButton("Export all.png...")
        b_exp_png.clicked.connect(self._export_all_png)
        b_imp_png = QPushButton("Import all.png...")
        b_imp_png.clicked.connect(self._import_all_png)
        h_ref.addWidget(b_exp_png)
        h_ref.addWidget(b_imp_png)
        right.addWidget(g_ref)
        right.addStretch(1)

        # --- Bottom action bar ---
        bot = QHBoxLayout()
        self.chk_all_slots = QCheckBox("All slots (pa, pb, pc, ga)")
        bot.addWidget(self.chk_all_slots)

        self.b_install = QPushButton("INSTALL KIT (with backup)")
        self.b_install.setStyleSheet("QPushButton{background:#2e7d32;color:white;font-weight:bold;padding:8px 18px}")
        self.b_install.clicked.connect(self._install)
        bot.addWidget(self.b_install)

        self.b_manual = QPushButton("REFINE IN MANUAL STUDIO...")
        self.b_manual.setStyleSheet("QPushButton{background:#1565c0;color:white;font-weight:bold;padding:8px 14px}")
        self.b_manual.clicked.connect(self._open_manual_studio)
        bot.addWidget(self.b_manual)

        b_undo = QPushButton("Undo an install...")
        b_undo.clicked.connect(self._undo)
        bot.addWidget(b_undo)

        b_exp_folder = QPushButton("Export kit folder...")
        b_exp_folder.clicked.connect(self._export_folder)
        bot.addWidget(b_exp_folder)
        bot.addStretch(1)
        root.addLayout(bot)

    # --- Detection & Session loading ---

    def _auto_detect(self):
        game, of = detect.discover()
        if game:
            self.ed_game.setText(str(game))
        if of:
            self.ed_of.setText(str(of))
        if game:
            self._load_session()

    def _browse_game(self):
        d = QFileDialog.getExistingDirectory(self, "Select PES 6 folder", self.ed_game.text() or "")
        if d:
            self.ed_game.setText(d)
            ofs = detect.discover_option_files(d)
            if ofs and not self.ed_of.text().strip():
                self.ed_of.setText(str(ofs[0]))

    def _browse_of(self):
        f, _ = QFileDialog.getOpenFileName(
            self, "Select KONAMI-WIN32PES6OPT", self.ed_of.text() or "", "Option File (KONAMI-WIN32PES6OPT);;All files (*)"
        )
        if f:
            self.ed_of.setText(f)

    def _load_session(self):
        game = self.ed_game.text().strip()
        if not game or not os.path.isdir(game):
            QMessageBox.warning(self, APP_NAME, "Please select a valid PES 6 game folder.")
            return
        of = self.ed_of.text().strip() or None
        self.b_load.setEnabled(False)
        self.lbl_status.setText("Loading PES 6 teams and GDB...")
        self._loader_thread = QThread(self)
        self._loader = Loader(game, of)
        self._loader.moveToThread(self._loader_thread)
        self._loader_thread.started.connect(self._loader.run)
        self._loader.done.connect(self._on_loaded)
        self._loader.done.connect(self._loader_thread.quit)
        self._loader_thread.start()

    def _on_loaded(self, session, err):
        self.b_load.setEnabled(True)
        if err or session is None:
            QMessageBox.critical(self, "Load error", err or "Could not load PES 6 session.")
            self.lbl_status.setText("Load failed.")
            return
        self.session = session
        self._populate_teams()
        self.lbl_status.setText(f"Loaded {len(session.teams)} teams from {session.gdb_dir}")

    def _populate_teams(self):
        self.lst_teams.clear()
        if not self.session:
            return
        q = self.ed_search.text().strip().lower()
        for t in self.session.teams:
            tag = "Club" if t.is_club else "NT"
            label = f"[{t.gdb_id:3d}] {t.name} ({tag})"
            if q and q not in label.lower():
                continue
            item = QListWidgetItem(label)
            item.setData(Qt.UserRole, t.gdb_id)
            self.lst_teams.addItem(item)
        if self.lst_teams.count() > 0:
            self.lst_teams.setCurrentRow(0)

    def _filter_teams(self):
        self._populate_teams()

    # --- Team / Slot / Design ---

    def _current_slot(self) -> str:
        return str(self.cb_slot.currentData() or "pa")

    def _on_team_selected(self, cur, _prev):
        if not self.session or cur is None:
            return
        gid = int(cur.data(Qt.UserRole))
        self.team = self.session.team(gid)
        self._imported_pes6 = None
        self.crest = self.session.load_crest(gid)
        self._show_crest()
        self._apply_auto_colours()

    def _on_slot_changed(self):
        self._imported_pes6 = None
        self._apply_auto_colours()

    def _show_crest(self):
        if self.crest is not None:
            self.lbl_crest.setPixmap(pil_to_pixmap(self.crest).scaled(58, 58, Qt.KeepAspectRatio, Qt.SmoothTransformation))
        else:
            self.lbl_crest.setPixmap(pil_to_pixmap(Image.new("RGBA", (1, 1), (0, 0, 0, 0))))
            self.lbl_crest.setText("No crest")

    def _pick_crest(self):
        f, _ = QFileDialog.getOpenFileName(self, "Select crest PNG", "", "Images (*.png *.jpg *.jpeg *.webp)")
        if not f:
            return
        self.crest = Image.open(f).convert("RGBA")
        self._show_crest()
        self._apply_auto_colours()

    def _apply_auto_colours(self):
        main, second = auto.crest_colours(self.crest)
        d = auto.auto_design(self._current_slot(), main, second, self.cb_pattern.currentData() or "plain")
        self._busy = True
        self.design = d
        self.c_primary.set(d.primary)
        self.c_secondary.set(d.secondary)
        self.c_collar.set(d.collar)
        self.c_shorts.set(d.shorts)
        self.c_shorts_trim.set(d.shorts_trim)
        self.c_socks.set(d.socks)
        self.c_num.set(auto.contrasting_hex(d.primary))
        self._busy = False
        self._rebuild_preview()

    def _on_design_changed(self):
        if self._busy:
            return
        self.design.pattern = str(self.cb_pattern.currentData() or "plain")
        self.design.primary = self.c_primary.value
        self.design.secondary = self.c_secondary.value
        self.design.collar = self.c_collar.value
        self.design.cuffs = self.c_collar.value
        self.design.shorts = self.c_shorts.value
        self.design.shorts_trim = self.c_shorts_trim.value
        self.design.socks = self.c_socks.value
        self._imported_pes6 = None
        self._rebuild_preview()

    def _shuffle_pattern(self):
        pat = auto.shuffle_pattern()
        idx = self.cb_pattern.findData(pat)
        if idx >= 0:
            self.cb_pattern.setCurrentIndex(idx)

    def _set_view_mode(self, mode: str):
        self.canvas.view_mode = mode
        self.canvas.redraw()

    def _rebuild_preview(self):
        if self._busy:
            return
        alpha_ref = self.session.find_reference_alpha(self.team.gdb_id) if (self.session and self.team) else None

        if self._imported_pes6 is not None:
            self.kit_2021 = None
            self.kit_pes6 = self._imported_pes6
            self.canvas.set_kits(None, self.kit_pes6)
            return

        if self.rb_src_cur.isChecked() and self.session and self.team:
            img, cfg = self.session.load_slot_kit(self.team.gdb_id, self._current_slot())
            self.kit_2021 = None
            self.kit_pes6 = img
            if cfg:
                if "model" in cfg and cfg["model"].isdigit():
                    self.sp_model.setValue(int(cfg["model"]))
                self.chk_collar.setChecked(cfg.get("collar", "").lower() == "yes")
            self.canvas.set_kits(None, self.kit_pes6)
            self.lbl_status.setText(
                f"Showing current GDB kit for {self.team.name} ({self._current_slot()})"
                if img is not None
                else f"No existing kit found for {self.team.name} ({self._current_slot()})"
            )
            return

        if self.rb_src_photo.isChecked() and self._photo_kit_2021 is not None:
            self.kit_2021 = self._photo_kit_2021
        else:
            crest = self.crest if self.chk_crest.isChecked() else None
            self.kit_2021 = design.render(self.design, crest=crest)

        self.kit_pes6 = kitconv.convert_rgba(self.kit_2021, alpha_template=alpha_ref)
        self.canvas.set_kits(self.kit_2021, self.kit_pes6)

    # --- Photos & Photo Workshop ---

    def _load_photo(self, side: str):
        f, _ = QFileDialog.getOpenFileName(self, f"Select {side} shirt photo", "", "Images (*.png *.jpg *.jpeg *.webp)")
        if not f:
            return
        img = Image.open(f).convert("RGBA")
        if side == "front":
            self._front_photo = img
        else:
            self._back_photo = img
        if self._front_photo is not None:
            back = self._back_photo or kitphoto.back_from_front(self._front_photo)
            self._photo_kit_2021 = kitphoto.from_photos(self._front_photo, back)
            self.rb_src_photo.setChecked(True)
            self._imported_pes6 = None
            self._rebuild_preview()

    def _open_photo_workshop(self):
        dlg = PhotoWorkshop(self)
        if dlg.exec() and getattr(dlg, "result_kit", None) is not None:
            self._photo_kit_2021 = dlg.result_kit
            self.rb_src_photo.setChecked(True)
            self._imported_pes6 = None
            self._rebuild_preview()

    # --- Numbers / Font / Manual PNG ---

    def _pick_font(self):
        f, _ = QFileDialog.getOpenFileName(self, "Select TTF/OTF font", "", "Fonts (*.ttf *.otf)")
        if f:
            self.ed_font.setText(f)

    def _auto_num_color(self):
        self.c_num.set(auto.contrasting_hex(self.c_primary.value))

    def _build_params(self, slot: str, team_name: str, gid: int) -> QuickKitParams:
        return QuickKitParams(
            slot_code=slot,
            slot_label=f"{team_name} {slot.upper()}",
            is_gk=slot.startswith("g"),
            description=f"{team_name} {slot.upper()} (EZ Kitmaker)",
            model=self.sp_model.value(),
            collar=self.chk_collar.isChecked(),
            name_location=self.cb_name_loc.currentText(),
            name_shape=self.cb_name_shape.currentText(),
            shirt_number_location="off" if gid >= 64 else "center",
            shorts_number_location=self.cb_short_num.currentText(),
            generate_font_files=self.chk_gen_fonts.isChecked(),
            font_path=self.ed_font.text().strip(),
            font_fill_color=hex_rgb(self.c_num.value),
            font_outline_width=0,
        )

    def _export_all_png(self):
        if self.kit_pes6 is None:
            return
        f, _ = QFileDialog.getSaveFileName(self, "Save PES 6 all.png", "all.png", "PNG (*.png)")
        if f:
            self.kit_pes6.convert("RGBA").save(f, format="PNG")
            self.lbl_status.setText(f"Saved {f}")

    def _import_all_png(self):
        f, _ = QFileDialog.getOpenFileName(self, "Import PES 6 all.png", "", "PNG (*.png)")
        if not f:
            return
        self._imported_pes6 = Image.open(f).convert("RGBA")
        self._rebuild_preview()
        self.lbl_status.setText(f"Imported custom all.png: {os.path.basename(f)}")

    # --- Install / Undo / Manual / Export folder ---

    def _install(self):
        if not self.session or not self.team:
            QMessageBox.warning(self, APP_NAME, "Load a PES 6 folder and pick a team first.")
            return
        slots = list(auto.INSTALL_ALL_SLOTS) if self.chk_all_slots.isChecked() else [self._current_slot()]
        alpha_ref = self.session.find_reference_alpha(self.team.gdb_id)
        main, second = auto.crest_colours(self.crest)
        crest = self.crest if self.chk_crest.isChecked() else None
        installed_dirs = []
        try:
            for s in slots:
                if s == self._current_slot() and self.kit_pes6 is not None:
                    img = self.kit_pes6
                else:
                    d = auto.auto_design(s, main, second, self.design.pattern)
                    img = kitconv.convert_rgba(design.render(d, crest=crest), alpha_template=alpha_ref)
                params = self._build_params(s, self.team.name, self.team.gdb_id)
                res = install.install_kit(self.session, self.team.gdb_id, self.team.name, s, img, params=params)
                installed_dirs.append(res["slot_dir"])
        except Exception as exc:
            QMessageBox.critical(self, "Install failed", str(exc))
            return

        QMessageBox.information(
            self,
            APP_NAME,
            f"Installed {len(installed_dirs)} slot(s) for {self.team.name}:\n" + "\n".join(installed_dirs),
        )
        self.lbl_status.setText(f"Installed {', '.join(slots)} for {self.team.name}")

    def _open_manual_studio(self):
        slot_dir = None
        if self.session and self.team:
            slot_dir = self.session.slot_dir(self.team.gdb_id, self._current_slot())
        w = ManualWindow(initial_slot_dir=slot_dir)
        w.show()
        self._manual_windows.append(w)

    def _undo(self):
        if show_undo_dialog(self) and self.session:
            self.session.reload()
            self._rebuild_preview()

    def _export_folder(self):
        if self.kit_pes6 is None:
            return
        d = QFileDialog.getExistingDirectory(self, "Export kit folder (all.png + config.txt + 4-bit fonts)")
        if not d:
            return
        slot = self._current_slot()
        tname = self.team.name if self.team else "Custom"
        gid = self.team.gdb_id if self.team else 64
        params = self._build_params(slot, tname, gid)
        export_kit_folder(Path(d), self.kit_pes6, params)
        QMessageBox.information(self, APP_NAME, f"Exported PES 6 kit folder to:\n{d}")
