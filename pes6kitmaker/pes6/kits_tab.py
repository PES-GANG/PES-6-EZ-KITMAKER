"""3D Tinkercad-style Kit Editor (Shirt / Shorts / Socks) + PNG Logos + Back Name/Number Font + Photoshop Transformer."""

from __future__ import annotations

import copy
import math
from pathlib import Path
from typing import List, Optional, Tuple

from PIL import Image
from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtGui import QColor, QDragEnterEvent, QDropEvent, QImage, QPixmap
from PySide6.QtWidgets import (
    QButtonGroup,
    QCheckBox,
    QColorDialog,
    QComboBox,
    QFileDialog,
    QFormLayout,
    QFrame,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QSlider,
    QSpinBox,
    QSplitter,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from .blender_studio import find_blender_executable, launch_blender_kit_studio
from .kit_3d_viewer import Kit3DViewerWidget
from .kit_builder import (
    KitSlotState,
    RGB,
    UVStickerLayer,
    build_kit_from_slot,
    default_team_slots,
    draw_template_guides,
    LAST_EXPORT_NOTES,
    export_kit_folder,
    export_team_slots,
    hex_rgb,
    hit_test_uv_sticker,
    import_part_texture,
    list_system_fonts,
    next_slot_code,
    paint_uv_brush,
    paint_uv_stroke,
    render_3d_preview_texture,
    render_font_png,
    render_mini_kit,
    render_numbers_png,
)
from .kit_transformer import (
    apply_blender_template_to_pes6,
    generate_photoshop_guide_overlay,
    generate_photoshop_template,
    transform_pes6_to_sheet,
)


def pil_to_pixmap(img: Image.Image) -> QPixmap:
    rgba = img.convert("RGBA")
    data = rgba.tobytes("raw", "RGBA")
    qimg = QImage(data, rgba.width, rgba.height, rgba.width * 4, QImage.Format.Format_RGBA8888)
    return QPixmap.fromImage(qimg.copy())


class ColorButton(QPushButton):
    colorChanged = Signal(tuple)

    def __init__(self, color: RGB = (255, 255, 255), parent: Optional[QWidget] = None):
        super().__init__(parent)
        self._color: RGB = color
        self.setFixedHeight(26)
        self.setMinimumWidth(82)
        self.clicked.connect(self._pick)
        self._refresh_style()

    def color(self) -> RGB:
        return self._color

    def set_color(self, color: RGB, emit: bool = False):
        self._color = (int(color[0]), int(color[1]), int(color[2]))
        self._refresh_style()
        if emit:
            self.colorChanged.emit(self._color)

    def _refresh_style(self):
        r, g, b = self._color
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        fg = "#111111" if luma > 140 else "#F5F5F5"
        hx = hex_rgb(self._color)
        self.setText(f"#{hx}")
        self.setStyleSheet(
            f"QPushButton {{ background-color: #{hx}; color: {fg}; "
            f"border: 1px solid #555; border-radius: 4px; font-weight: bold; padding: 2px 6px; }}"
        )

    def _pick(self):
        r, g, b = self._color
        chosen = QColorDialog.getColor(QColor(r, g, b), self, "Select Color")
        if chosen.isValid():
            self.set_color((chosen.red(), chosen.green(), chosen.blue()), emit=True)


class DropImageLabel(QLabel):
    fileDropped = Signal(str)

    def __init__(self, placeholder: str, parent: Optional[QWidget] = None):
        super().__init__(placeholder, parent)
        self._placeholder = placeholder
        self.setAcceptDrops(True)
        self.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.setMinimumSize(130, 120)
        self.setMaximumHeight(150)
        self.setWordWrap(True)
        self.setStyleSheet(
            "QLabel { background: #1e222b; border: 1px dashed #4a5568; "
            "border-radius: 6px; color: #9aa5b1; padding: 6px; }"
        )

    def dragEnterEvent(self, event: QDragEnterEvent):
        if event.mimeData().hasUrls():
            event.acceptProposedAction()

    def dropEvent(self, event: QDropEvent):
        urls = event.mimeData().urls()
        if urls:
            path = urls[0].toLocalFile()
            if path:
                self.fileDropped.emit(path)

    def show_pil(self, img: Optional[Image.Image]):
        if img is None:
            self.setPixmap(QPixmap())
            self.setText(self._placeholder)
            return
        pm = pil_to_pixmap(img)
        scaled = pm.scaled(
            max(120, self.width() - 8),
            max(120, self.height() - 8),
            Qt.AspectRatioMode.KeepAspectRatio,
            Qt.TransformationMode.SmoothTransformation,
        )
        self.setPixmap(scaled)


class KitsTab(QWidget):
    """3D Tinkercad-style Kit Editor with Shirt / Shorts / Socks views, PNG stickers, Fonts & Export."""

    def __init__(self, parent: Optional[QWidget] = None):
        super().__init__(parent)
        self.slots: List[KitSlotState] = default_team_slots()
        self.current_slot_idx: int = 0
        self._syncing_ui: bool = False
        self._last_all_png: Optional[Image.Image] = None
        self._last_dir: str = str(Path.home() / "Downloads")
        self._fonts = list_system_fonts()
        self._selected_uv_sticker_idx: int = -1
        self._stamp_armed_idx: int = -1
        self._last_paint_uv: Optional[Tuple[str, float, float]] = None
        self._sticker_drag_action: str = "none"
        self._sticker_drag_offset: Tuple[float, float] = (0.0, 0.0)

        self._rebuild_timer = QTimer(self)
        self._rebuild_timer.setSingleShot(True)
        self._rebuild_timer.setInterval(45)
        self._rebuild_timer.timeout.connect(self._rebuild_current_slot)

        self._blender_exe: Optional[Path] = None
        self._blender_watch_path: Optional[Path] = None
        self._blender_watch_mtime: float = 0.0
        self._blender_watch_slot: int = 0
        self._blender_watch_timer = QTimer(self)
        self._blender_watch_timer.setInterval(700)
        self._blender_watch_timer.timeout.connect(self._poll_blender_sync)

        self._build_ui()
        self._refresh_slot_combo()
        self._load_slot_into_ui(0)

    def current_slot(self) -> KitSlotState:
        return self.slots[self.current_slot_idx]

    # ------------------------------------------------------------------ UI Construction
    def _build_ui(self):
        outer = QVBoxLayout(self)
        outer.setContentsMargins(8, 6, 8, 8)
        outer.setSpacing(6)

        # ---------------- Top Slot Manager Bar ----------------
        slot_bar = QHBoxLayout()
        slot_bar.setSpacing(6)
        lbl_slot = QLabel("Active Uniform:")
        lbl_slot.setStyleSheet("font-weight: bold;")
        self.cmb_slot = QComboBox()
        self.cmb_slot.setMinimumWidth(210)
        self.cmb_slot.currentIndexChanged.connect(self._on_slot_selected)

        btn_add_p = QPushButton("+ Player Uniform")
        btn_add_p.clicked.connect(lambda: self._add_slot(is_gk=False))
        btn_add_g = QPushButton("+ Goalkeeper Uniform")
        btn_add_g.clicked.connect(lambda: self._add_slot(is_gk=True))
        btn_dup = QPushButton("Duplicate Current")
        btn_dup.clicked.connect(self._duplicate_current_slot)
        self.btn_del_slot = QPushButton("Remove Extra")
        self.btn_del_slot.clicked.connect(self._delete_current_slot)

        slot_bar.addWidget(lbl_slot)
        slot_bar.addWidget(self.cmb_slot)
        slot_bar.addWidget(btn_add_p)
        slot_bar.addWidget(btn_add_g)
        slot_bar.addWidget(btn_dup)
        slot_bar.addWidget(self.btn_del_slot)
        slot_bar.addStretch(1)
        outer.addLayout(slot_bar)

        # ---------------- Main Horizontal Splitter ----------------
        splitter = QSplitter(Qt.Orientation.Horizontal, self)
        outer.addWidget(splitter, 1)

        # ---------------- Left: Garment Tabs + Export ----------------
        left_wrap = QWidget()
        left_wrap.setMinimumWidth(430)
        left_lay = QVBoxLayout(left_wrap)
        left_lay.setContentsMargins(0, 0, 0, 0)
        left_lay.setSpacing(6)

        self.subtabs = QTabWidget()
        self.subtabs.addTab(self._build_polera_subtab(), "1. Shirt")
        self.subtabs.addTab(self._build_short_subtab(), "2. Shorts")
        self.subtabs.addTab(self._build_medias_subtab(), "3. Socks")
        self.subtabs.addTab(self._build_logos_subtab(), "4. Logos PNG")
        self.subtabs.addTab(self._build_font_back_subtab(), "5. Back / Font")
        self.subtabs.addTab(self._build_transformer_subtab(), "6. Photoshop")
        self.subtabs.currentChanged.connect(self._on_subtab_changed)
        left_lay.addWidget(self.subtabs, 1)

        # Export & Config Footer
        exp_box = QGroupBox("Export Kitserver 6")
        exp_lay = QVBoxLayout(exp_box)
        exp_form = QFormLayout()

        self.ed_desc = QLineEdit()
        self.ed_desc.textChanged.connect(self._on_ui_changed)
        self.sp_model = QSpinBox()
        self.sp_model.setRange(0, 200)
        self.sp_model.setValue(33)
        self.sp_model.valueChanged.connect(self._on_ui_changed)
        self.chk_collar = QCheckBox("Collar = yes")
        self.chk_collar.setChecked(True)
        self.chk_collar.toggled.connect(self._on_ui_changed)
        self.cmb_res = QComboBox()
        self.cmb_res.addItem("1024 x 1024 (HD Kitserver)", (1024, 1024))
        self.cmb_res.addItem("512 x 256 (Classic PES 6)", (512, 256))
        self.cmb_res.currentIndexChanged.connect(self._on_ui_changed)

        exp_form.addRow("Description:", self.ed_desc)
        exp_form.addRow("Model / Collar:", self._pair(self.sp_model, self.chk_collar))
        exp_form.addRow("Resolution:", self.cmb_res)
        exp_lay.addLayout(exp_form)

        exp_btns = QHBoxLayout()
        btn_exp_one = QPushButton("Export This Uniform")
        btn_exp_one.setStyleSheet(
            "QPushButton { background-color: #2563eb; color: white; font-weight: bold; padding: 7px; }"
            "QPushButton:hover { background-color: #1d4ed8; }"
        )
        btn_exp_one.clicked.connect(self._export_current_folder)

        btn_exp_all = QPushButton("Export ENTIRE Team")
        btn_exp_all.setStyleSheet(
            "QPushButton { background-color: #059669; color: white; font-weight: bold; padding: 7px; }"
            "QPushButton:hover { background-color: #047857; }"
        )
        btn_exp_all.clicked.connect(self._export_all_team_slots)

        btn_exp_png = QPushButton("all.png only")
        btn_exp_png.clicked.connect(self._export_png_only)

        exp_btns.addWidget(btn_exp_one, 2)
        exp_btns.addWidget(btn_exp_all, 2)
        exp_btns.addWidget(btn_exp_png, 1)
        exp_lay.addLayout(exp_btns)
        left_lay.addWidget(exp_box)

        splitter.addWidget(left_wrap)

        # ---------------- Right: Tinkercad-style 3D Viewport + Compact 2D Inspector ----------------
        right_wrap = QWidget()
        right_lay = QVBoxLayout(right_wrap)
        right_lay.setContentsMargins(4, 0, 0, 0)
        right_lay.setSpacing(6)

        # Top 3D Window Selector (Shirt / Shorts / Socks / Full) + Camera Presets
        view_bar = QHBoxLayout()
        view_bar.setSpacing(4)
        lbl_win = QLabel("3D Window:")
        lbl_win.setStyleSheet("font-weight: bold;")
        view_bar.addWidget(lbl_win)

        self._win_group = QButtonGroup(self)
        self.btn_win_shirt = self._make_toggle_btn("Shirt", checked=True)
        self.btn_win_shorts = self._make_toggle_btn("Shorts")
        self.btn_win_socks = self._make_toggle_btn("Socks")
        self.btn_win_full = self._make_toggle_btn("Full Kit")
        for b, mode in (
            (self.btn_win_shirt, "shirt"),
            (self.btn_win_shorts, "shorts"),
            (self.btn_win_socks, "socks"),
            (self.btn_win_full, "full"),
        ):
            self._win_group.addButton(b)
            b.clicked.connect(lambda _c=False, m=mode: self._set_3d_window(m))
            view_bar.addWidget(b)

        view_bar.addStretch(1)

        for label, yaw, pitch in (
            ("Front", 0.0, 12.0),
            ("Back", 180.0, 12.0),
            ("Left", 90.0, 10.0),
            ("Right", 270.0, 10.0),
            ("3/4", 35.0, 16.0),
        ):
            cb = QPushButton(label)
            cb.setFixedHeight(26)
            cb.clicked.connect(lambda _c=False, y=yaw, p=pitch: self.viewer_3d.set_camera_angle(y, p))
            view_bar.addWidget(cb)
        right_lay.addLayout(view_bar)

        # Tool Bar (Select/Move/Resize PNG | Stamp PNG | Quick Import PNG | Blender | Live Back Number Preview)
        tool_bar = QHBoxLayout()
        tool_bar.setSpacing(6)
        self._tool_group = QButtonGroup(self)
        self.btn_tool_select = self._make_toggle_btn("Move / Scale PNG", checked=True)
        self.btn_tool_stamp = self._make_toggle_btn("Stamp PNG")
        for b, mode in (
            (self.btn_tool_select, "select"),
            (self.btn_tool_stamp, "stamp"),
        ):
            self._tool_group.addButton(b)
            b.clicked.connect(lambda _c=False, m=mode: self._set_interaction_mode(m))
            tool_bar.addWidget(b)

        btn_quick_png = QPushButton("+ Import PNG")
        btn_quick_png.setFixedHeight(26)
        btn_quick_png.setStyleSheet(
            "QPushButton { background: #059669; color: white; font-weight: bold; padding: 3px 10px; border-radius: 4px; }"
            "QPushButton:hover { background: #047857; }"
        )
        btn_quick_png.clicked.connect(self._add_uv_sticker_dialog)
        tool_bar.addWidget(btn_quick_png)

        btn_blender = QPushButton("Open in Blender")
        btn_blender.setFixedHeight(26)
        btn_blender.setStyleSheet(
            "QPushButton { background: #d97706; color: white; font-weight: bold; padding: 3px 10px; border-radius: 4px; }"
            "QPushButton:hover { background: #b45309; }"
        )
        btn_blender.setToolTip("Open this kit in Blender Kit Studio (Texture Paint + simplified PNG stencil)")
        btn_blender.clicked.connect(self._open_in_blender_studio)
        tool_bar.addWidget(btn_blender)

        self.chk_3d_numbers = QCheckBox("Show Back/Num in 3D")
        self.chk_3d_numbers.setChecked(True)
        self.chk_3d_numbers.toggled.connect(self._refresh_3d_texture_only)

        tool_bar.addStretch(1)
        tool_bar.addWidget(self.chk_3d_numbers)
        right_lay.addLayout(tool_bar)

        # Center Splitter: 3D Viewer (dominant) + Compact 2D Reference (Mini-Kit & all.png)
        center_split = QSplitter(Qt.Orientation.Horizontal)

        self.viewer_3d = Kit3DViewerWidget()
        self.viewer_3d.set_focus_mode("shirt")
        self.viewer_3d.set_interaction_mode("select")
        self.viewer_3d.uvClicked.connect(self._on_3d_uv_clicked)
        self.viewer_3d.uvDragged.connect(self._on_3d_uv_dragged)
        self.viewer_3d.uvReleased.connect(self._on_3d_uv_released)
        center_split.addWidget(self.viewer_3d)

        side_panel = QWidget()
        side_panel.setMaximumWidth(260)
        side_lay = QVBoxLayout(side_panel)
        side_lay.setContentsMargins(0, 0, 0, 0)
        side_lay.setSpacing(6)

        mini_box = QGroupBox("Mini-Kit In-Game")
        mini_lay = QVBoxLayout(mini_box)
        self.lbl_mini = QLabel()
        self.lbl_mini.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl_mini.setMinimumSize(180, 210)
        self.lbl_mini.setStyleSheet("QLabel { background: #181b22; border-radius: 6px; }")
        mini_lay.addWidget(self.lbl_mini)
        side_lay.addWidget(mini_box)

        uv_box = QGroupBox("all.png Texture (2D)")
        uv_lay = QVBoxLayout(uv_box)
        self.chk_uv_guides = QCheckBox("PES 6 UV Guides")
        self.chk_uv_guides.toggled.connect(self._refresh_2d_side_previews)
        uv_lay.addWidget(self.chk_uv_guides)
        self.lbl_uv = QLabel()
        self.lbl_uv.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl_uv.setMinimumSize(180, 170)
        self.lbl_uv.setStyleSheet("QLabel { background: #181b22; border-radius: 6px; }")
        uv_lay.addWidget(self.lbl_uv, 1)
        side_lay.addWidget(uv_box, 1)

        center_split.addWidget(side_panel)
        center_split.setSizes([560, 220])
        right_lay.addWidget(center_split, 1)

        self.lbl_status = QLabel("Tip: Right-click to rotate 3D | Wheel to zoom | Choose 'Move / Scale PNG' or 'Stamp PNG'.")
        self.lbl_status.setStyleSheet("color: #9aa5b1; padding: 2px 4px;")
        right_lay.addWidget(self.lbl_status)

        splitter.addWidget(right_wrap)
        splitter.setSizes([450, 770])

    # ------------------------------------------------------------------ Left Sub-Tabs
    def _build_polera_subtab(self) -> QScrollArea:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setSpacing(10)

        imp_box = QGroupBox("Shirt Base Texture")
        imp_lay = QVBoxLayout(imp_box)
        btn_row = QHBoxLayout()
        btn_imp_shirt = QPushButton("Import Shirt Texture (PNG/JPG)...")
        btn_imp_shirt.clicked.connect(lambda: self._import_part_texture_dialog("shirt"))
        btn_imp_all = QPushButton("Import Full all.png...")
        btn_imp_all.clicked.connect(lambda: self._import_part_texture_dialog("full"))
        btn_reset_base = QPushButton("Use Clean Design")
        btn_reset_base.clicked.connect(self._reset_to_designer_mode)
        btn_row.addWidget(btn_imp_shirt)
        btn_row.addWidget(btn_imp_all)
        imp_lay.addLayout(btn_row)
        imp_lay.addWidget(btn_reset_base)
        lay.addWidget(imp_box)

        pat_box = QGroupBox("Shirt Colors && Pattern")
        pat_form = QFormLayout(pat_box)
        self.btn_shirt_base = ColorButton((200, 28, 36))
        self.btn_shirt_base.colorChanged.connect(self._on_designer_edited)

        self.cmb_pattern = QComboBox()
        for label, key in (
            ("Solid", "solid"),
            ("Vertical Stripes", "v_stripes"),
            ("Horizontal Hoops", "h_hoops"),
            ("Diagonal Sash", "sash"),
            ("Mitades", "halves"),
            ("Yoke / Shoulders", "yoke"),
            ("Chevron (V)", "chevron"),
            ("Side Panels", "side_panels"),
        ):
            self.cmb_pattern.addItem(label, key)
        self.cmb_pattern.currentIndexChanged.connect(self._on_designer_edited)

        self.btn_shirt_pat = ColorButton((245, 245, 245))
        self.btn_shirt_pat.colorChanged.connect(self._on_designer_edited)
        self.sp_pat_count = QSpinBox()
        self.sp_pat_count.setRange(2, 13)
        self.sp_pat_count.setValue(5)
        self.sp_pat_count.valueChanged.connect(self._on_designer_edited)

        self.btn_collar = ColorButton((245, 245, 245))
        self.btn_collar.colorChanged.connect(self._on_designer_edited)

        pat_form.addRow("Primary color:", self.btn_shirt_base)
        pat_form.addRow("Design / Pattern:", self.cmb_pattern)
        pat_form.addRow("Secondary color:", self.btn_shirt_pat)
        pat_form.addRow("Stripe count:", self.sp_pat_count)
        pat_form.addRow("Collar color:", self.btn_collar)
        lay.addWidget(pat_box)

        slv_box = QGroupBox("Sleeve Length && Collar Type")
        slv_form = QFormLayout(slv_box)
        self.cmb_sleeve_len = QComboBox()
        self.cmb_sleeve_len.addItem("Short Sleeve (Standard)", "short")
        self.cmb_sleeve_len.addItem("Short Sleeve (Tight)", "tight")
        self.cmb_sleeve_len.addItem("Long Sleeve", "long")
        self.cmb_sleeve_len.currentIndexChanged.connect(self._on_geometry_changed)

        self.cmb_collar_style = QComboBox()
        self.cmb_collar_style.addItem("Round Collar", "round")
        self.cmb_collar_style.addItem("V-Neck Collar", "v_neck")
        self.cmb_collar_style.addItem("Polo Collar (folded)", "polo")
        self.cmb_collar_style.currentIndexChanged.connect(self._on_geometry_changed)

        self.btn_sleeve_col = ColorButton((200, 28, 36))
        self.btn_sleeve_col.colorChanged.connect(self._on_designer_edited)
        self.btn_cuff_col = ColorButton((245, 245, 245))
        self.btn_cuff_col.colorChanged.connect(self._on_designer_edited)
        self.sl_cuff_h = self._make_slider(0, 30, 12)

        slv_form.addRow("Sleeve length:", self.cmb_sleeve_len)
        slv_form.addRow("Collar type:", self.cmb_collar_style)
        slv_form.addRow("Sleeve color:", self.btn_sleeve_col)
        slv_form.addRow("Cuff color:", self.btn_cuff_col)
        slv_form.addRow("Cuff width:", self.sl_cuff_h)
        lay.addWidget(slv_box)

        lay.addStretch(1)
        return self._wrap_scroll(w)

    def _build_short_subtab(self) -> QScrollArea:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setSpacing(10)

        imp_box = QGroupBox("Shorts Base Texture")
        imp_lay = QVBoxLayout(imp_box)
        btn_imp_short = QPushButton("Import Shorts Texture (PNG/JPG)...")
        btn_imp_short.clicked.connect(lambda: self._import_part_texture_dialog("shorts"))
        imp_lay.addWidget(btn_imp_short)
        lay.addWidget(imp_box)

        sh_box = QGroupBox("Shorts Colors && Design")
        sh_form = QFormLayout(sh_box)
        self.btn_shorts_col = ColorButton((25, 35, 65))
        self.btn_shorts_col.colorChanged.connect(self._on_designer_edited)
        self.btn_shorts_acc = ColorButton((245, 245, 245))
        self.btn_shorts_acc.colorChanged.connect(self._on_designer_edited)
        self.cmb_shorts_style = QComboBox()
        for label, key in (("Side stripe", "side_stripe"), ("Bottom trim", "hem_trim"), ("Solid", "solid")):
            self.cmb_shorts_style.addItem(label, key)
        self.cmb_shorts_style.currentIndexChanged.connect(self._on_designer_edited)

        sh_form.addRow("Base color:", self.btn_shorts_col)
        sh_form.addRow("Detail color:", self.btn_shorts_acc)
        sh_form.addRow("Style:", self.cmb_shorts_style)
        lay.addWidget(sh_box)

        lay.addStretch(1)
        return self._wrap_scroll(w)

    def _build_medias_subtab(self) -> QScrollArea:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setSpacing(10)

        imp_box = QGroupBox("Socks Base Texture")
        imp_lay = QVBoxLayout(imp_box)
        btn_imp_socks = QPushButton("Import Socks Texture (PNG/JPG)...")
        btn_imp_socks.clicked.connect(lambda: self._import_part_texture_dialog("socks"))
        imp_lay.addWidget(btn_imp_socks)
        lay.addWidget(imp_box)

        sk_box = QGroupBox("Socks Colors && Design")
        sk_form = QFormLayout(sk_box)
        self.btn_socks_col = ColorButton((200, 28, 36))
        self.btn_socks_col.colorChanged.connect(self._on_designer_edited)
        self.btn_socks_acc = ColorButton((245, 245, 245))
        self.btn_socks_acc.colorChanged.connect(self._on_designer_edited)
        self.cmb_socks_style = QComboBox()
        for label, key in (("Top band", "top_band"), ("Double band", "double_band"), ("Solid", "solid")):
            self.cmb_socks_style.addItem(label, key)
        self.cmb_socks_style.currentIndexChanged.connect(self._on_designer_edited)

        sk_form.addRow("Base color:", self.btn_socks_col)
        sk_form.addRow("Stripe color:", self.btn_socks_acc)
        sk_form.addRow("Style:", self.cmb_socks_style)
        lay.addWidget(sk_box)

        lay.addStretch(1)
        return self._wrap_scroll(w)

    def _build_logos_subtab(self) -> QScrollArea:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setSpacing(8)

        add_box = QGroupBox("Add Logos, Crests && Brands (PNG)")
        add_lay = QVBoxLayout(add_box)
        lbl = QLabel(
            "Load any PNG with a transparent background (crest, Nike/Adidas/Puma, sponsor or patch) "
            "and click on the 3D model where you want to stamp it."
        )
        lbl.setWordWrap(True)
        lbl.setStyleSheet("color: #cbd5e1;")
        add_lay.addWidget(lbl)

        row_btns = QHBoxLayout()
        btn_add_png = QPushButton("+ Add PNG && Stamp in 3D...")
        btn_add_png.setStyleSheet(
            "QPushButton { background-color: #2563eb; color: white; font-weight: bold; padding: 7px; }"
            "QPushButton:hover { background-color: #1d4ed8; }"
        )
        btn_add_png.clicked.connect(self._add_uv_sticker_dialog)
        btn_stamp_sel = QPushButton("Reposition in 3D (Click)")
        btn_stamp_sel.clicked.connect(self._arm_selected_sticker_stamp)
        row_btns.addWidget(btn_add_png, 2)
        row_btns.addWidget(btn_stamp_sel, 1)
        add_lay.addLayout(row_btns)
        lay.addWidget(add_box)

        list_box = QGroupBox("Logo Layers in This Uniform")
        list_lay = QVBoxLayout(list_box)
        self.lst_stickers = QListWidget()
        self.lst_stickers.setMaximumHeight(140)
        self.lst_stickers.currentRowChanged.connect(self._on_sticker_selected)
        list_lay.addWidget(self.lst_stickers)

        ed_form = QFormLayout()
        self.chk_st_visible = QCheckBox("Visible")
        self.chk_st_visible.setChecked(True)
        self.chk_st_visible.toggled.connect(self._on_sticker_props_changed)
        self.sl_st_size = self._make_slider(6, 160, 34, callback=self._on_sticker_props_changed)
        self.sl_st_rot = self._make_slider(-180, 180, 0, callback=self._on_sticker_props_changed)
        self.sl_st_u = self._make_slider(0, 512, 158, callback=self._on_sticker_props_changed)
        self.sl_st_v = self._make_slider(0, 256, 32, callback=self._on_sticker_props_changed)

        ed_form.addRow("Visibility:", self.chk_st_visible)
        ed_form.addRow("Size:", self.sl_st_size)
        ed_form.addRow("Rotation:", self.sl_st_rot)
        ed_form.addRow("U Position (horiz):", self.sl_st_u)
        ed_form.addRow("V Position (vert):", self.sl_st_v)
        list_lay.addLayout(ed_form)

        btn_del_st = QPushButton("Delete Selected Logo")
        btn_del_st.clicked.connect(self._delete_selected_sticker)
        list_lay.addWidget(btn_del_st)
        lay.addWidget(list_box)

        lay.addStretch(1)
        return self._wrap_scroll(w)

    def _build_font_back_subtab(self) -> QScrollArea:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setSpacing(10)

        fnt_box = QGroupBox("Typography && Colors (Name && Numbers)")
        fnt_form = QFormLayout(fnt_box)

        self.chk_gen_fonts = QCheckBox("Generate font.png, num_back.png and num_shorts.png")
        self.chk_gen_fonts.setChecked(True)
        self.chk_gen_fonts.toggled.connect(self._on_ui_changed)

        self.cmb_font = QComboBox()
        for name, path in self._fonts:
            self.cmb_font.addItem(name, path)
        self.cmb_font.currentIndexChanged.connect(self._on_ui_changed)

        btn_font_browse = QPushButton("Load .ttf/.otf...")
        btn_font_browse.clicked.connect(self._browse_font_file)

        self.btn_font_fill = ColorButton((250, 250, 250))
        self.btn_font_fill.colorChanged.connect(self._on_ui_changed)
        self.btn_font_out = ColorButton((20, 20, 20))
        self.btn_font_out.colorChanged.connect(self._on_ui_changed)
        self.sp_font_out_w = QSpinBox()
        self.sp_font_out_w.setRange(0, 8)
        self.sp_font_out_w.setValue(2)
        self.sp_font_out_w.valueChanged.connect(self._on_ui_changed)

        self.ed_sample_name = QLineEdit("PLAYER")
        self.ed_sample_name.setMaxLength(14)
        self.ed_sample_name.textChanged.connect(self._on_ui_changed)
        self.ed_sample_num = QLineEdit("10")
        self.ed_sample_num.setMaxLength(2)
        self.ed_sample_num.textChanged.connect(self._on_ui_changed)

        fnt_form.addRow(self.chk_gen_fonts)
        fnt_form.addRow("Font:", self._pair(self.cmb_font, btn_font_browse))
        fnt_form.addRow("Fill color:", self.btn_font_fill)
        fnt_form.addRow("Outline color:", self.btn_font_out)
        fnt_form.addRow("Outline width:", self.sp_font_out_w)
        fnt_form.addRow("Preview name:", self.ed_sample_name)
        fnt_form.addRow("Preview number:", self.ed_sample_num)
        lay.addWidget(fnt_box)

        loc_box = QGroupBox("Placement && Shape on Shirt and Shorts (config.txt)")
        loc_form = QFormLayout(loc_box)

        self.cmb_name_loc = QComboBox()
        for label, val in (("Top (top)", "top"), ("Bottom (bottom)", "bottom"), ("No name (off)", "off")):
            self.cmb_name_loc.addItem(label, val)
        self.cmb_name_loc.currentIndexChanged.connect(self._on_ui_changed)

        self.cmb_name_shape = QComboBox()
        for label, val in (("Straight (type1)", "type1"), ("Curved (type2)", "type2"), ("Very curved (type3)", "type3")):
            self.cmb_name_shape.addItem(label, val)
        self.cmb_name_shape.currentIndexChanged.connect(self._on_ui_changed)

        self.cmb_shirt_num = QComboBox()
        for label, val in (
            ("No front number (off) — clubs", "off"),
            ("Center (center) — national teams", "center"),
            ("Top right (topright) — national teams", "topright"),
        ):
            self.cmb_shirt_num.addItem(label, val)
        self.cmb_shirt_num.currentIndexChanged.connect(self._on_ui_changed)

        self.cmb_shorts_num = QComboBox()
        for label, val in (
            ("Left leg (left)", "left"),
            ("Right leg (right)", "right"),
            ("Both legs (both)", "both"),
            ("No number (off)", "off"),
        ):
            self.cmb_shorts_num.addItem(label, val)
        self.cmb_shorts_num.currentIndexChanged.connect(self._on_ui_changed)

        loc_form.addRow("Name position:", self.cmb_name_loc)
        loc_form.addRow("Name shape:", self.cmb_name_shape)
        loc_form.addRow("Front number:", self.cmb_shirt_num)
        loc_form.addRow("Shorts number:", self.cmb_shorts_num)
        lay.addWidget(loc_box)

        # Back box for striped shirts
        bb_box = QGroupBox("Back Box (for striped shirts)")
        bb_form = QFormLayout(bb_box)
        self.chk_back_box = QCheckBox("Enable plain box on the back")
        self.chk_back_box.toggled.connect(self._on_ui_changed)
        self.btn_back_box_col = ColorButton((200, 28, 36))
        self.btn_back_box_col.colorChanged.connect(self._on_ui_changed)
        bb_form.addRow(self.chk_back_box)
        bb_form.addRow("Box color:", self.btn_back_box_col)
        lay.addWidget(bb_box)

        prev_box = QGroupBox("Generated Files (font.png && num_back.png)")
        prev_lay = QVBoxLayout(prev_box)
        self.lbl_font_prev = QLabel()
        self.lbl_font_prev.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl_font_prev.setMinimumHeight(60)
        self.lbl_font_prev.setStyleSheet("QLabel { background: #181b22; border-radius: 4px; padding: 4px; }")
        self.lbl_num_prev = QLabel()
        self.lbl_num_prev.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl_num_prev.setMinimumHeight(80)
        self.lbl_num_prev.setStyleSheet("QLabel { background: #181b22; border-radius: 4px; padding: 4px; }")
        prev_lay.addWidget(self.lbl_font_prev)
        prev_lay.addWidget(self.lbl_num_prev)
        lay.addWidget(prev_box)

        lay.addStretch(1)
        return self._wrap_scroll(w)

    def _build_transformer_subtab(self) -> QScrollArea:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setSpacing(10)

        dl_box = QGroupBox("Human-Readable Photoshop Template")
        dl_lay = QVBoxLayout(dl_box)
        btn_dl_tpl = QPushButton("Download Default Template (PNG 2048×1536)...")
        btn_dl_tpl.clicked.connect(self._save_default_photoshop_template)
        btn_dl_guide = QPushButton("Download Transparent Guide Layer...")
        btn_dl_guide.clicked.connect(self._save_photoshop_guide_overlay)
        dl_lay.addWidget(btn_dl_tpl)
        dl_lay.addWidget(btn_dl_guide)
        lay.addWidget(dl_box)

        up_box = QGroupBox("Upload Edited Template → Transform to PES 6")
        up_lay = QVBoxLayout(up_box)
        self.sheet_drop = DropImageLabel(
            "Drag & Drop your Edited Photoshop Template here\n(PNG / JPG / WEBP 2048×1536)"
        )
        self.sheet_drop.fileDropped.connect(self.load_photoshop_sheet)

        up_btns = QHBoxLayout()
        btn_up = QPushButton("Upload Edited Template...")
        btn_up.clicked.connect(self._browse_photoshop_sheet)
        btn_clear_sheet = QPushButton("Remove Template")
        btn_clear_sheet.clicked.connect(self._clear_photoshop_sheet)
        up_btns.addWidget(btn_up, 2)
        up_btns.addWidget(btn_clear_sheet, 1)
        up_lay.addWidget(self.sheet_drop)
        up_lay.addLayout(up_btns)

        seam_form = QFormLayout()
        self.sl_seam = self._make_slider(0, 32, 8)
        seam_form.addRow("Seam smoothing:", self.sl_seam)
        up_lay.addLayout(seam_form)
        lay.addWidget(up_box)

        rev_box = QGroupBox("Inverse Converter: PES 6 all.png → Photoshop Template")
        rev_lay = QVBoxLayout(rev_box)
        btn_rev = QPushButton("Convert PES 6 all.png → Photoshop Template...")
        btn_rev.clicked.connect(self._convert_pes6_to_photoshop_sheet)
        rev_lay.addWidget(btn_rev)
        lay.addWidget(rev_box)

        lay.addStretch(1)
        return self._wrap_scroll(w)

    # ------------------------------------------------------------------ Helpers
    def _wrap_scroll(self, widget: QWidget) -> QScrollArea:
        sc = QScrollArea()
        sc.setWidgetResizable(True)
        sc.setFrameShape(QFrame.Shape.NoFrame)
        sc.setWidget(widget)
        return sc

    @staticmethod
    def _pair(w1: QWidget, w2: QWidget) -> QWidget:
        box = QWidget()
        lay = QHBoxLayout(box)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(6)
        lay.addWidget(w1, 1)
        lay.addWidget(w2)
        return box

    def _make_toggle_btn(self, text: str, checked: bool = False) -> QPushButton:
        btn = QPushButton(text)
        btn.setCheckable(True)
        btn.setChecked(checked)
        btn.setFixedHeight(26)
        btn.setStyleSheet(
            "QPushButton { background: #1e232e; color: #cbd5e1; border: 1px solid #374151; padding: 3px 10px; }"
            "QPushButton:checked { background: #2563eb; color: #ffffff; border-color: #3b82f6; font-weight: bold; }"
        )
        return btn

    def _make_slider(self, lo: int, hi: int, val: int, callback=None) -> QSlider:
        sl = QSlider(Qt.Orientation.Horizontal)
        sl.setRange(lo, hi)
        sl.setValue(val)
        sl.valueChanged.connect(callback or self._on_ui_changed)
        return sl

    @staticmethod
    def _set_combo_by_data(cmb: QComboBox, value: object):
        for i in range(cmb.count()):
            if cmb.itemData(i) == value:
                cmb.setCurrentIndex(i)
                return

    # ------------------------------------------------------------------ 3D Interaction
    def _on_subtab_changed(self, idx: int):
        if idx == 0:
            self._set_3d_window("shirt", sync_btn=True)
        elif idx == 1:
            self._set_3d_window("shorts", sync_btn=True)
        elif idx == 2:
            self._set_3d_window("socks", sync_btn=True)
        elif idx == 4:
            # Back name/number: focus back of shirt
            self._set_3d_window("shirt", sync_btn=True)
            self.viewer_3d.set_camera_angle(180.0, 12.0)

    def _set_3d_window(self, mode: str, sync_btn: bool = False):
        if sync_btn:
            mapping = {
                "shirt": self.btn_win_shirt,
                "shorts": self.btn_win_shorts,
                "socks": self.btn_win_socks,
                "full": self.btn_win_full,
            }
            if mode in mapping:
                mapping[mode].setChecked(True)
        self.viewer_3d.set_focus_mode(mode)

    def _set_interaction_mode(self, mode: str):
        self.viewer_3d.set_interaction_mode(mode)
        if mode == "paint":
            self.lbl_status.setText("3D Brush: drag with left click to paint smooth strokes (right click rotates).")
        elif mode == "stamp":
            self.lbl_status.setText("Stamp PNG: click on the 3D model where you want to place the logo.")
        else:
            self.lbl_status.setText(
                "Move / Scale PNG: Drag a logo in 3D to move it, its corners to scale, or the top circle to rotate."
            )

    def _activate_paint_tool(self, focus_mode: str):
        self._set_3d_window(focus_mode, sync_btn=True)
        self.btn_tool_paint.setChecked(True)
        self._set_interaction_mode("paint")

    def _on_geometry_changed(self):
        if self._syncing_ui:
            return
        self._pull_ui_into_slot()
        p = self.current_slot().params
        self.viewer_3d.set_kit_geometry(p.sleeve_length, p.collar_style)
        self._rebuild_timer.start()

    def _on_designer_edited(self):
        if self._syncing_ui:
            return
        slot = self.current_slot()
        if slot.params.source_mode == "base_texture":
            slot.params.source_mode = "designer"
        self._on_ui_changed()

    def _reset_to_designer_mode(self):
        slot = self.current_slot()
        slot.base_all_image = None
        slot.sheet_image = None
        slot.params.source_mode = "designer"
        self._rebuild_current_slot()
        self.lbl_status.setText("Base restored to Clean Design mode.")

    def _clear_uv_paint(self):
        slot = self.current_slot()
        slot.uv_paint = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        self._rebuild_current_slot()
        self.lbl_status.setText("3D paint cleared.")

    def _on_3d_uv_clicked(self, part_group: str, u_pes6: float, v_pes6: float):
        if self.btn_tool_stamp.isChecked():
            self._place_or_move_sticker_at(part_group, u_pes6, v_pes6)
            return

        if self.btn_tool_select.isChecked():
            slot = self.current_slot()
            idx, action = hit_test_uv_sticker(
                slot.uv_stickers, u_pes6, v_pes6, selected_idx=self._selected_uv_sticker_idx
            )
            if idx < 0:
                self._sticker_drag_action = "none"
                if self._selected_uv_sticker_idx != -1:
                    self._selected_uv_sticker_idx = -1
                    self._refresh_3d_texture_only()
                self.viewer_3d.fallback_to_orbit()
                return

            self._selected_uv_sticker_idx = idx
            self.lst_stickers.blockSignals(True)
            self.lst_stickers.setCurrentRow(idx)
            self.lst_stickers.blockSignals(False)
            st = slot.uv_stickers[idx]
            self._sync_sticker_controls(st)
            self._sticker_drag_action = action
            self._sticker_drag_offset = (st.u_pes6 - u_pes6, st.v_pes6 - v_pes6)
            self._refresh_3d_texture_only()
            return

    def _on_3d_uv_dragged(self, part_group: str, u_pes6: float, v_pes6: float):
        if self.btn_tool_select.isChecked() and self._sticker_drag_action != "none":
            slot = self.current_slot()
            if not (0 <= self._selected_uv_sticker_idx < len(slot.uv_stickers)):
                return
            st = slot.uv_stickers[self._selected_uv_sticker_idx]
            if self._sticker_drag_action == "move":
                st.part_group = part_group
                st.u_pes6 = max(0.0, min(512.0, u_pes6 + self._sticker_drag_offset[0]))
                st.v_pes6 = max(0.0, min(256.0, v_pes6 + self._sticker_drag_offset[1]))
            elif self._sticker_drag_action == "resize":
                du = abs(u_pes6 - st.u_pes6)
                dv = abs(v_pes6 - st.v_pes6)
                new_size = max(8.0, min(180.0, max(du * 2.0, dv * 3.2)))
                st.size_u = new_size
            elif self._sticker_drag_action == "rotate":
                ang = math.degrees(math.atan2(u_pes6 - st.u_pes6, -(v_pes6 - st.v_pes6)))
                st.rotation = max(-180.0, min(180.0, ang))
            self._sync_sticker_controls(st)
            self._rebuild_3d_fast()

    def _on_3d_uv_released(self):
        self._last_paint_uv = None
        self._sticker_drag_action = "none"
        self._refresh_2d_side_previews()

    def _paint_at_uv(
        self,
        part_group: str,
        u0: float,
        v0: float,
        u1: Optional[float] = None,
        v1: Optional[float] = None,
    ):
        if u1 is None:
            u1 = u0
        if v1 is None:
            v1 = v0
        slot = self.current_slot()
        r, g, b = self.btn_brush_color.color()
        radius = self.sp_brush_size.value()
        erase = self.chk_brush_erase.isChecked()
        paint_uv_stroke(slot.uv_paint, u0, v0, u1, v1, radius, (r, g, b, 255), erase=erase)

        if self.chk_brush_mirror.isChecked():
            def _mirror_uv(u: float, v: float) -> Optional[Tuple[float, float]]:
                if part_group == "shirt" and v < 90.0:
                    a = (u - 29.5) % 512.0
                    mu = (29.5 + (256.0 - a)) % 512.0 if a < 256.0 else (29.5 + 256.0 + (512.0 - a)) % 512.0
                    return (mu, v)
                if part_group == "shirt" and v >= 160.0 and u < 389.0:
                    return (389.0 - u, v)
                if part_group == "shorts":
                    return ((u + 228.0) % 456.0, v)
                if part_group == "socks":
                    return (u, 208.0 + (208.0 - v))
                return None

            m0 = _mirror_uv(u0, v0)
            m1 = _mirror_uv(u1, v1)
            if m0 is not None and m1 is not None:
                paint_uv_stroke(slot.uv_paint, m0[0], m0[1], m1[0], m1[1], radius, (r, g, b, 255), erase=erase)

        self._rebuild_3d_fast()

    def _import_part_texture_dialog(self, part_group: str):
        path, _ = QFileDialog.getOpenFileName(
            self,
            f"Import base texture ({part_group})",
            self._last_dir,
            "Images (*.png *.jpg *.jpeg *.webp)",
        )
        if not path:
            return
        self._last_dir = str(Path(path).parent)
        try:
            im = Image.open(path)
            import_part_texture(self.current_slot(), part_group, im, current_all=self._last_all_png)
            self._rebuild_current_slot()
            self.lbl_status.setText(f"Base texture imported into {part_group}: {Path(path).name}")
        except Exception as exc:
            QMessageBox.critical(self, "Error", f"Could not import the texture:\n{exc}")

    # ------------------------------------------------------------------ PNG Stickers (UV)
    def _add_uv_sticker_dialog(self):
        path, _ = QFileDialog.getOpenFileName(
            self, "Select Logo / Brand / Sponsor (PNG)", self._last_dir, "PNG / Images (*.png *.webp *.jpg)"
        )
        if not path:
            return
        self._last_dir = str(Path(path).parent)
        try:
            im = Image.open(path).convert("RGBA")
        except Exception as exc:
            QMessageBox.critical(self, "Error", f"Could not load the PNG:\n{exc}")
            return

        slot = self.current_slot()
        layer = UVStickerLayer(name=Path(path).name, image=im, part_group="shirt", u_pes6=157.5, v_pes6=32.0, size_u=34.0)
        slot.uv_stickers.append(layer)
        self._refresh_sticker_list(select_idx=len(slot.uv_stickers) - 1)
        self._stamp_armed_idx = len(slot.uv_stickers) - 1
        self.btn_tool_stamp.setChecked(True)
        self._set_interaction_mode("stamp")
        self._rebuild_current_slot()
        self.lbl_status.setText(f"Logo '{layer.name}' added. Click on the 3D model to place it.")

    def _arm_selected_sticker_stamp(self):
        idx = self.lst_stickers.currentRow()
        if idx < 0:
            QMessageBox.information(self, "Logos PNG", "First select or add a PNG logo from the list.")
            return
        self._stamp_armed_idx = idx
        self.btn_tool_stamp.setChecked(True)
        self._set_interaction_mode("stamp")

    def _place_or_move_sticker_at(self, part_group: str, u_pes6: float, v_pes6: float):
        slot = self.current_slot()
        if not slot.uv_stickers:
            self._add_uv_sticker_dialog()
            return
        idx = self._stamp_armed_idx if 0 <= self._stamp_armed_idx < len(slot.uv_stickers) else self.lst_stickers.currentRow()
        if idx < 0:
            idx = len(slot.uv_stickers) - 1
        st = slot.uv_stickers[idx]
        st.part_group = part_group
        st.u_pes6 = u_pes6
        st.v_pes6 = v_pes6
        self._selected_uv_sticker_idx = idx
        self._sync_sticker_controls(st)
        self.btn_tool_select.setChecked(True)
        self._set_interaction_mode("select")
        self._rebuild_current_slot()
        self.lbl_status.setText(f"'{st.name}' placed. Drag it in 3D to move it, or drag its corners to scale it.")

    def _refresh_sticker_list(self, select_idx: int = -1):
        slot = self.current_slot()
        self.lst_stickers.blockSignals(True)
        self.lst_stickers.clear()
        for st in slot.uv_stickers:
            eye = "👁" if st.visible else "🚫"
            self.lst_stickers.addItem(QListWidgetItem(f"{eye} {st.name} [{st.part_group}]"))
        self.lst_stickers.blockSignals(False)
        if 0 <= select_idx < len(slot.uv_stickers):
            self.lst_stickers.setCurrentRow(select_idx)
            self._on_sticker_selected(select_idx)

    def _on_sticker_selected(self, idx: int):
        self._selected_uv_sticker_idx = idx
        slot = self.current_slot()
        if 0 <= idx < len(slot.uv_stickers):
            self._sync_sticker_controls(slot.uv_stickers[idx])
        self._refresh_3d_texture_only()

    def _sync_sticker_controls(self, st: UVStickerLayer):
        for w in (self.chk_st_visible, self.sl_st_size, self.sl_st_rot, self.sl_st_u, self.sl_st_v):
            w.blockSignals(True)
        self.chk_st_visible.setChecked(st.visible)
        self.sl_st_size.setValue(int(round(st.size_u)))
        self.sl_st_rot.setValue(int(round(st.rotation)))
        self.sl_st_u.setValue(int(round(st.u_pes6)))
        self.sl_st_v.setValue(int(round(st.v_pes6)))
        for w in (self.chk_st_visible, self.sl_st_size, self.sl_st_rot, self.sl_st_u, self.sl_st_v):
            w.blockSignals(False)

    def _on_sticker_props_changed(self):
        idx = self.lst_stickers.currentRow()
        slot = self.current_slot()
        if not (0 <= idx < len(slot.uv_stickers)):
            return
        st = slot.uv_stickers[idx]
        st.visible = self.chk_st_visible.isChecked()
        st.size_u = float(self.sl_st_size.value())
        st.rotation = float(self.sl_st_rot.value())
        st.u_pes6 = float(self.sl_st_u.value())
        st.v_pes6 = float(self.sl_st_v.value())
        self._rebuild_timer.start()

    def _delete_selected_sticker(self):
        idx = self.lst_stickers.currentRow()
        slot = self.current_slot()
        if 0 <= idx < len(slot.uv_stickers):
            slot.uv_stickers.pop(idx)
            self._refresh_sticker_list(select_idx=min(idx, len(slot.uv_stickers) - 1))
            self._rebuild_current_slot()

    # ------------------------------------------------------------------ Slot Management
    def _refresh_slot_combo(self):
        self._syncing_ui = True
        self.cmb_slot.clear()
        for slot in self.slots:
            self.cmb_slot.addItem(f"[{slot.params.slot_code}] {slot.params.slot_label}")
        self.cmb_slot.setCurrentIndex(self.current_slot_idx)
        self.btn_del_slot.setEnabled(self.current_slot().params.slot_code not in ("pa", "pb", "ga", "gb"))
        self._syncing_ui = False

    def _on_slot_selected(self, idx: int):
        if self._syncing_ui or idx < 0 or idx >= len(self.slots):
            return
        self.current_slot_idx = idx
        self._load_slot_into_ui(idx)

    def _add_slot(self, is_gk: bool):
        code, label = next_slot_code([s.params.slot_code for s in self.slots], is_gk=is_gk)
        new_slot = copy.deepcopy(self.current_slot())
        new_slot.params.slot_code = code
        new_slot.params.slot_label = label
        new_slot.params.description = label
        new_slot.params.is_gk = is_gk
        self.slots.append(new_slot)
        self.current_slot_idx = len(self.slots) - 1
        self._refresh_slot_combo()
        self._load_slot_into_ui(self.current_slot_idx)

    def _duplicate_current_slot(self):
        src = self.current_slot()
        code, label = next_slot_code([s.params.slot_code for s in self.slots], is_gk=src.params.is_gk)
        dup = copy.deepcopy(src)
        dup.params.slot_code = code
        dup.params.slot_label = f"{src.params.slot_label} (copy)"
        dup.params.description = dup.params.slot_label
        self.slots.append(dup)
        self.current_slot_idx = len(self.slots) - 1
        self._refresh_slot_combo()
        self._load_slot_into_ui(self.current_slot_idx)

    def _delete_current_slot(self):
        slot = self.current_slot()
        if slot.params.slot_code in ("pa", "pb", "ga", "gb"):
            return
        self.slots.pop(self.current_slot_idx)
        self.current_slot_idx = max(0, self.current_slot_idx - 1)
        self._refresh_slot_combo()
        self._load_slot_into_ui(self.current_slot_idx)

    # ------------------------------------------------------------------ UI <-> Slot Sync
    def _load_slot_into_ui(self, idx: int):
        self._syncing_ui = True
        slot = self.slots[idx]
        p = slot.params

        self.btn_shirt_base.set_color(p.base_color)
        self._set_combo_by_data(self.cmb_pattern, p.pattern_type)
        self.btn_shirt_pat.set_color(p.pattern_color)
        self.sp_pat_count.setValue(p.pattern_count)
        self.btn_collar.set_color(p.collar_color)

        self._set_combo_by_data(self.cmb_sleeve_len, p.sleeve_length)
        self._set_combo_by_data(self.cmb_collar_style, p.collar_style)
        self.btn_sleeve_col.set_color(p.sleeve_color)
        self.btn_cuff_col.set_color(p.cuff_color)
        self.sl_cuff_h.setValue(int(round(p.cuff_height * 100)))

        self.btn_shorts_col.set_color(p.shorts_color)
        self.btn_shorts_acc.set_color(p.shorts_accent)
        self._set_combo_by_data(self.cmb_shorts_style, p.shorts_style)

        self.btn_socks_col.set_color(p.socks_color)
        self.btn_socks_acc.set_color(p.socks_accent)
        self._set_combo_by_data(self.cmb_socks_style, p.socks_style)

        self.sl_seam.setValue(int(round(p.seam_blend)))
        self.sheet_drop.show_pil(slot.sheet_image)

        self.chk_gen_fonts.setChecked(p.generate_font_files)
        self._set_combo_by_data(self.cmb_font, p.font_path)
        self.btn_font_fill.set_color(p.font_fill_color)
        self.btn_font_out.set_color(p.font_outline_color)
        self.sp_font_out_w.setValue(p.font_outline_width)
        self.ed_sample_name.setText(p.sample_name)
        self.ed_sample_num.setText(p.sample_number)

        self._set_combo_by_data(self.cmb_name_loc, p.name_location)
        self._set_combo_by_data(self.cmb_name_shape, p.name_shape)
        self._set_combo_by_data(
            self.cmb_shirt_num, "topright" if p.shirt_number_location == "top" else p.shirt_number_location
        )
        self._set_combo_by_data(self.cmb_shorts_num, p.shorts_number_location)

        self.chk_back_box.setChecked(p.back_box_enabled)
        self.btn_back_box_col.set_color(p.back_box_color)

        self.ed_desc.setText(p.description)
        self.sp_model.setValue(p.model)
        self.chk_collar.setChecked(p.collar)
        self._set_combo_by_data(self.cmb_res, (p.out_w, p.out_h))

        self.btn_del_slot.setEnabled(p.slot_code not in ("pa", "pb", "ga", "gb"))
        self.viewer_3d.set_kit_geometry(p.sleeve_length, p.collar_style)
        self._refresh_sticker_list(select_idx=0 if slot.uv_stickers else -1)
        self._syncing_ui = False
        self._rebuild_current_slot()

    def _pull_ui_into_slot(self):
        slot = self.current_slot()
        p = slot.params

        p.base_color = self.btn_shirt_base.color()
        p.pattern_type = str(self.cmb_pattern.currentData())
        p.pattern_color = self.btn_shirt_pat.color()
        p.pattern_count = self.sp_pat_count.value()
        p.collar_color = self.btn_collar.color()

        p.sleeve_length = str(self.cmb_sleeve_len.currentData())
        p.collar_style = str(self.cmb_collar_style.currentData())
        p.sleeve_mode = "solid"
        p.sleeve_color = self.btn_sleeve_col.color()
        p.cuff_color = self.btn_cuff_col.color()
        p.cuff_height = self.sl_cuff_h.value() / 100.0

        p.shorts_color = self.btn_shorts_col.color()
        p.shorts_accent = self.btn_shorts_acc.color()
        p.shorts_style = str(self.cmb_shorts_style.currentData())

        p.socks_color = self.btn_socks_col.color()
        p.socks_accent = self.btn_socks_acc.color()
        p.socks_style = str(self.cmb_socks_style.currentData())

        p.seam_blend = float(self.sl_seam.value())
        p.generate_font_files = self.chk_gen_fonts.isChecked()
        p.font_path = str(self.cmb_font.currentData() or "")
        p.font_fill_color = self.btn_font_fill.color()
        p.font_outline_color = self.btn_font_out.color()
        p.font_outline_width = self.sp_font_out_w.value()
        p.sample_name = self.ed_sample_name.text() or "PLAYER"
        p.sample_number = self.ed_sample_num.text() or "10"

        p.name_location = str(self.cmb_name_loc.currentData())
        p.name_shape = str(self.cmb_name_shape.currentData())
        p.shirt_number_location = str(self.cmb_shirt_num.currentData())
        p.shorts_number_location = str(self.cmb_shorts_num.currentData())

        p.back_box_enabled = self.chk_back_box.isChecked()
        p.back_box_color = self.btn_back_box_col.color()

        p.description = self.ed_desc.text().strip() or p.slot_label
        p.model = self.sp_model.value()
        p.collar = self.chk_collar.isChecked()
        res = self.cmb_res.currentData()
        if isinstance(res, tuple):
            p.out_w, p.out_h = res

    def _on_ui_changed(self):
        if self._syncing_ui:
            return
        self._pull_ui_into_slot()
        self._rebuild_timer.start()

    # ------------------------------------------------------------------ Build & Previews
    def _rebuild_3d_fast(self):
        """Fast 3D-only rebuild during live mouse brush strokes or sticker dragging."""
        slot = self.current_slot()
        all_png, _, _, _, _ = build_kit_from_slot(slot)
        self._last_all_png = all_png
        self._refresh_3d_texture_only()

    def _rebuild_current_slot(self):
        slot = self.current_slot()
        all_png, _, _, _, _ = build_kit_from_slot(slot)
        self._last_all_png = all_png
        self._refresh_3d_texture_only()
        self._refresh_2d_side_previews()

    def _refresh_3d_texture_only(self):
        if self._last_all_png is None:
            return
        slot = self.current_slot()
        show_gizmo = self.btn_tool_select.isChecked()
        tex_3d = render_3d_preview_texture(
            self._last_all_png,
            slot.params,
            show_numbers=self.chk_3d_numbers.isChecked(),
            stickers=slot.uv_stickers if show_gizmo else None,
            selected_sticker_idx=self._selected_uv_sticker_idx if show_gizmo else -1,
        )
        self.viewer_3d.set_texture_image(tex_3d)

    def _refresh_2d_side_previews(self):
        slot = self.current_slot()
        if self._last_all_png is not None:
            mini = render_mini_kit(self._last_all_png, scale=1.8)
            self.lbl_mini.setPixmap(
                pil_to_pixmap(mini).scaled(
                    max(140, self.lbl_mini.width() - 8),
                    max(160, self.lbl_mini.height() - 8),
                    Qt.AspectRatioMode.KeepAspectRatio,
                    Qt.TransformationMode.SmoothTransformation,
                )
            )
            uv_img = draw_template_guides(self._last_all_png) if self.chk_uv_guides.isChecked() else self._last_all_png
            self.lbl_uv.setPixmap(
                pil_to_pixmap(uv_img).scaled(
                    max(140, self.lbl_uv.width() - 8),
                    max(130, self.lbl_uv.height() - 8),
                    Qt.AspectRatioMode.KeepAspectRatio,
                    Qt.TransformationMode.SmoothTransformation,
                )
            )

        if hasattr(self, "lbl_font_prev"):
            f_im = render_font_png(slot.params)
            n_im = render_numbers_png(slot.params, (256, 128))
            self.lbl_font_prev.setPixmap(
                pil_to_pixmap(f_im).scaled(256, 60, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
            )
            self.lbl_num_prev.setPixmap(
                pil_to_pixmap(n_im).scaled(220, 96, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
            )

    # ------------------------------------------------------------------ Photoshop Sheet Actions
    def _save_default_photoshop_template(self):
        path, _ = QFileDialog.getSaveFileName(
            self, "Save Photoshop Template", str(Path(self._last_dir) / "PES6_Kit_Template.png"), "PNG (*.png)"
        )
        if not path:
            return
        self._last_dir = str(Path(path).parent)
        generate_photoshop_template(with_subtle_guides=True).save(path, format="PNG")
        self.lbl_status.setText(f"Template saved: {path}")

    def _save_photoshop_guide_overlay(self):
        path, _ = QFileDialog.getSaveFileName(
            self, "Save Guide Layer", str(Path(self._last_dir) / "PES6_Transparent_Guides.png"), "PNG (*.png)"
        )
        if not path:
            return
        self._last_dir = str(Path(path).parent)
        generate_photoshop_guide_overlay().save(path, format="PNG")
        self.lbl_status.setText(f"Guide layer saved: {path}")

    def _browse_photoshop_sheet(self):
        path, _ = QFileDialog.getOpenFileName(
            self, "Upload Edited Template", self._last_dir, "Images (*.png *.jpg *.jpeg *.webp)"
        )
        if path:
            self.load_photoshop_sheet(path)

    def load_photoshop_sheet(self, path: str):
        try:
            im = Image.open(path).convert("RGB")
        except Exception as exc:
            QMessageBox.critical(self, "Error", f"Could not open the template:\n{exc}")
            return
        self._last_dir = str(Path(path).parent)
        slot = self.current_slot()
        slot.sheet_image = im
        slot.params.source_mode = "sheet"
        self.sheet_drop.show_pil(im)
        self._rebuild_current_slot()
        self.lbl_status.setText(f"Template transformed to PES 6: {Path(path).name}")

    def _clear_photoshop_sheet(self):
        slot = self.current_slot()
        slot.sheet_image = None
        slot.params.source_mode = "designer"
        self.sheet_drop.show_pil(None)
        self._rebuild_current_slot()

    def _convert_pes6_to_photoshop_sheet(self):
        src, _ = QFileDialog.getOpenFileName(self, "Select PES 6 all.png", self._last_dir, "PNG (*.png)")
        if not src:
            return
        self._last_dir = str(Path(src).parent)
        dst, _ = QFileDialog.getSaveFileName(
            self, "Save Readable Template", str(Path(self._last_dir) / f"{Path(src).stem}_photoshop.png"), "PNG (*.png)"
        )
        if not dst:
            return
        try:
            sheet = transform_pes6_to_sheet(Image.open(src).convert("RGB"))
            sheet.save(dst, format="PNG")
            self.lbl_status.setText(f"Converted to Photoshop template: {dst}")
        except Exception as exc:
            QMessageBox.critical(self, "Error", f"Could not convert:\n{exc}")

    def _browse_font_file(self):
        path, _ = QFileDialog.getOpenFileName(
            self, "Select Font (.ttf / .otf)", "C:/Windows/Fonts", "Fonts (*.ttf *.otf)"
        )
        if not path:
            return
        self.cmb_font.addItem(Path(path).stem, path)
        self.cmb_font.setCurrentIndex(self.cmb_font.count() - 1)
        self._on_ui_changed()

    # ------------------------------------------------------------------ Export
    def _export_current_folder(self):
        if self._last_all_png is None:
            self._rebuild_current_slot()
        assert self._last_all_png is not None
        slot = self.current_slot()
        folder = QFileDialog.getExistingDirectory(
            self, f"Select destination folder for [{slot.params.slot_code}]", self._last_dir
        )
        if not folder:
            return
        self._last_dir = folder
        out_dir = Path(folder)
        if out_dir.name.lower() != slot.params.slot_code.lower():
            out_dir = out_dir / slot.params.slot_code
        png_path, _ = export_kit_folder(out_dir, self._last_all_png, slot.params)
        self.lbl_status.setText(f"Exported [{slot.params.slot_code}] to {out_dir}")
        notes = "\n\n" + "\n".join(LAST_EXPORT_NOTES) if LAST_EXPORT_NOTES else ""
        QMessageBox.information(self, "Uniform Exported", f"Files saved in:\n{png_path.parent}{notes}")

    def _export_all_team_slots(self):
        folder = QFileDialog.getExistingDirectory(self, "Select team root folder (pa, pb, ga, gb...)", self._last_dir)
        if not folder:
            return
        self._last_dir = folder
        exported = export_team_slots(Path(folder), self.slots)
        codes = ", ".join(exported.keys())
        self.lbl_status.setText(f"Full team exported ({codes}) to {folder}")
        QMessageBox.information(self, "Team Exported", f"Exported {len(exported)} uniforms ({codes}) to:\n{folder}")

    def _export_png_only(self):
        if self._last_all_png is None:
            self._rebuild_current_slot()
        assert self._last_all_png is not None
        path, _ = QFileDialog.getSaveFileName(self, "Save all.png", str(Path(self._last_dir) / "all.png"), "PNG (*.png)")
        if not path:
            return
        self._last_dir = str(Path(path).parent)
        self._last_all_png.save(path, format="PNG")
        self.lbl_status.setText(f"Saved: {path}")

    # ------------------------------------------------------------------ Blender Kit Studio Sync
    def _open_in_blender_studio(self):
        if self._last_all_png is None:
            self._rebuild_current_slot()
        assert self._last_all_png is not None

        exe = self._blender_exe or find_blender_executable()
        if exe is None or not exe.exists():
            chosen, _ = QFileDialog.getOpenFileName(
                self, "Select blender.exe", "C:/Program Files/Blender Foundation", "blender.exe (blender.exe)"
            )
            if not chosen:
                return
            exe = Path(chosen)
        self._blender_exe = exe

        focus_map = {
            "shirt": "PES6_Shirt",
            "shorts": "PES6_Shorts",
            "socks": "PES6_Socks",
            "full": "ALL",
        }
        focus_part = focus_map.get(self.viewer_3d._focus_mode, "PES6_Shirt")

        slot = self.current_slot()
        try:
            _, tex_path = launch_blender_kit_studio(
                self._last_all_png,
                slot.params.slot_code,
                sleeve_length=slot.params.sleeve_length,
                focus_part=focus_part,
                blender_exe=exe,
            )
        except Exception as exc:
            QMessageBox.critical(self, "Error Blender", f"Could not open Blender:\n{exc}")
            return

        self._blender_watch_path = tex_path
        self._blender_watch_mtime = tex_path.stat().st_mtime
        self._blender_watch_slot = self.current_slot_idx
        self._blender_watch_focus = focus_part
        self._blender_watch_timer.start()
        self.lbl_status.setText(
            f"Blender opened ({focus_part}). Use 'Save to OTPE' in Blender and this garment will auto-reload."
        )

    def _poll_blender_sync(self):
        if self._blender_watch_path is None or not self._blender_watch_path.exists():
            return
        try:
            mtime = self._blender_watch_path.stat().st_mtime
        except OSError:
            return
        if mtime <= self._blender_watch_mtime:
            return

        self._blender_watch_mtime = mtime
        try:
            im = Image.open(self._blender_watch_path).convert("RGB")
        except Exception:
            return
        if 0 <= self._blender_watch_slot < len(self.slots):
            slot = self.slots[self._blender_watch_slot]
            focus_part = getattr(self, "_blender_watch_focus", "PES6_Shirt")
            base_all = slot.base_all_image
            if base_all is None:
                base_all, _, _, _, _ = build_kit_from_slot(slot)
            updated_all = apply_blender_template_to_pes6(
                base_all,
                im,
                focus_part=focus_part,
                seam_blend=slot.params.seam_blend,
            )
            slot.base_all_image = updated_all
            slot.params.source_mode = "base_texture"
            if self._blender_watch_slot == self.current_slot_idx:
                self._rebuild_current_slot()
            self.lbl_status.setText(f"Garment {focus_part} [{slot.params.slot_code}] updated from Blender!")
