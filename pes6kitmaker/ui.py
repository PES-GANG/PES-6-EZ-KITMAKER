"""PES 6 EZ KITMAKER: mode chooser and shared widgets (PySide6)."""

from __future__ import annotations

import os
import sys

from PIL import Image
from PySide6.QtCore import QObject, Qt, QTimer, Signal
from PySide6.QtGui import QColor, QIcon, QImage, QPixmap
from PySide6.QtWidgets import (
    QApplication,
    QColorDialog,
    QDialog,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
)

from . import APP_NAME, VERSION, design, kit_preview
from .kits import kit3d
from .pes6 import kitconv
from .session import PES6KitSession

SLOT_LABELS = (
    ("pa", "Home (pa)"),
    ("pb", "Away (pb)"),
    ("pc", "Third (pc)"),
    ("pd", "Fourth (pd)"),
    ("ga", "Goalkeeper 1 (ga)"),
    ("gb", "Goalkeeper 2 (gb)"),
)

DARK_QSS = """
QWidget { background: #1e222a; color: #e6e9ef; font-family: "Segoe UI", sans-serif; font-size: 12px; }
QGroupBox { border: 1px solid #353b48; border-radius: 6px; margin-top: 8px; padding-top: 8px; font-weight: 600; }
QGroupBox::title { subcontrol-origin: margin; left: 8px; padding: 0 4px; color: #90caf9; }
QPushButton { background: #2c313c; border: 1px solid #404756; border-radius: 5px; padding: 5px 10px; color: #eef2f7; }
QPushButton:hover { background: #374050; border-color: #5c9ce6; }
QPushButton:disabled { color: #707887; background: #252932; }
QLineEdit, QComboBox, QSpinBox, QListWidget {
    background: #161920; border: 1px solid #353b48; border-radius: 4px; padding: 4px; color: #eef2f7;
}
QListWidget::item:selected { background: #1976d2; color: #ffffff; }
"""


def app_icon() -> QIcon:
    here = os.path.dirname(os.path.abspath(__file__))
    for name in ("icon.png", "icon.ico"):
        p = os.path.join(here, name)
        if os.path.isfile(p):
            return QIcon(p)
    return QIcon()


def pil_to_pixmap(img: Image.Image) -> QPixmap:
    rgba = img.convert("RGBA")
    data = rgba.tobytes("raw", "RGBA")
    q = QImage(data, rgba.width, rgba.height, rgba.width * 4, QImage.Format_RGBA8888)
    return QPixmap.fromImage(q.copy())


class Kit3DCanvas(QLabel):
    """Drag-to-turn 3D preview (software renderer), 2D front/back card, or PES 6 kserv mini-kit."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setAlignment(Qt.AlignCenter)
        self.setMinimumSize(360, 440)
        self.setStyleSheet("background:#2c3038; border:1px solid #444; border-radius:6px;")
        self.yaw = 0.0
        self._last_x = None
        self._model = None
        self._kit_2021: Image.Image | None = None
        self._kit_pes6: Image.Image | None = None
        self.view_mode = "3d"  # "3d" | "minikit" | "2d"

    def set_kits(self, kit_2021: Image.Image | None, kit_pes6: Image.Image | None) -> None:
        self._kit_2021 = kit_2021.convert("RGB").convert("RGBA") if kit_2021 is not None else None
        self._kit_pes6 = kit_pes6.convert("RGBA") if kit_pes6 is not None else None
        self.redraw()

    def redraw(self) -> None:
        mode = self.view_mode
        if mode == "minikit" or (self._kit_2021 is None and self._kit_pes6 is not None):
            if self._kit_pes6 is None:
                self.setText("No kit loaded")
                return
            mk = kitconv.mini_kit(self._kit_pes6, scale=3)
            self.setPixmap(pil_to_pixmap(mk).scaled(self.size(), Qt.KeepAspectRatio, Qt.SmoothTransformation))
            return
        if self._kit_2021 is None:
            self.setText("No kit loaded")
            return
        if mode == "2d":
            card = kit_preview.render_front_back(self._kit_2021, "en")
            self.setPixmap(pil_to_pixmap(card).scaled(self.size(), Qt.KeepAspectRatio, Qt.SmoothTransformation))
            return
        if self._model is None:
            self._model = kit3d.Model()
        w = max(240, min(560, self.width()))
        h = max(320, min(660, self.height()))
        arr = self._model.render(self._kit_2021, self.yaw, w, h)
        q = QImage(arr.data, w, h, w * 3, QImage.Format_RGB888)
        self.setPixmap(QPixmap.fromImage(q.copy()))

    def resizeEvent(self, ev):
        super().resizeEvent(ev)
        QTimer.singleShot(0, self.redraw)

    def mousePressEvent(self, ev):
        if self.view_mode == "3d" and ev.button() == Qt.LeftButton:
            self._last_x = ev.position().x()

    def mouseMoveEvent(self, ev):
        if self.view_mode == "3d" and self._last_x is not None:
            dx = ev.position().x() - self._last_x
            self._last_x = ev.position().x()
            self.yaw = (self.yaw + dx * 0.8) % 360.0
            self.redraw()

    def mouseReleaseEvent(self, ev):
        self._last_x = None


class ColourButton(QPushButton):
    changed = Signal()

    def __init__(self, value: str = "#ffffff"):
        super().__init__()
        self.setFixedWidth(90)
        self.value = value
        self.clicked.connect(self.pick)
        self._paint()

    def set(self, value: str) -> None:
        self.value = value
        self._paint()

    def _paint(self) -> None:
        r, g, b = design.hex_rgb(self.value)
        fg = "#000" if (r * 299 + g * 587 + b * 114) > 140000 else "#fff"
        self.setText(self.value.upper())
        self.setStyleSheet(f"QPushButton{{background:{self.value};color:{fg};border:1px solid #555;padding:3px}}")

    def pick(self) -> None:
        c = QColorDialog.getColor(QColor(self.value), self, "Colour")
        if c.isValid():
            self.set(c.name())
            self.changed.emit()


class Loader(QObject):
    done = Signal(object, str)

    def __init__(self, game_dir: str, of_path: str | None):
        super().__init__()
        self.game_dir = game_dir
        self.of_path = of_path

    def run(self):
        try:
            self.done.emit(PES6KitSession(self.game_dir, self.of_path), "")
        except Exception as exc:
            self.done.emit(None, str(exc))


class ModeDialog(QDialog):
    """First screen: Full auto or Manual Kit Studio."""

    def __init__(self):
        super().__init__()
        self.setWindowTitle(f"{APP_NAME} {VERSION}")
        self.setWindowIcon(app_icon())
        self.choice = ""
        v = QVBoxLayout(self)
        v.addWidget(QLabel("<h2>How do you want to make the PES 6 kit?</h2>"))
        row = QHBoxLayout()
        for key, title, text in (
            (
                "auto",
                "Full auto",
                "Pick a club from your PES 6 patch.\n"
                "Generate kits from crest colours or real photos (Photo Workshop),\n"
                "with 4-bit numbers/fonts and one-click install + Undo.",
            ),
            (
                "manual",
                "Manual Studio",
                "Full PES 6 3D OpenGL Kit Studio: layers, stickers, UV painting,\n"
                "Blender live-reload, Photoshop templates, and 4-bit font generator.",
            ),
        ):
            b = QPushButton(f"{title}\n\n{text}")
            b.setMinimumSize(320, 155)
            b.setStyleSheet(
                "QPushButton{font-size:13px;padding:14px;border-radius:8px;background:#2c3038;color:white}"
                "QPushButton:hover{background:#1976d2}"
            )
            b.clicked.connect(lambda _=False, k=key: self._pick(k))
            row.addWidget(b)
        v.addLayout(row)

    def _pick(self, key: str):
        self.choice = key
        self.accept()


def main(mode: str = ""):
    app = QApplication(sys.argv)
    app.setApplicationName(APP_NAME)
    app.setStyleSheet(DARK_QSS)
    app.setWindowIcon(app_icon())
    mode = mode or os.environ.get("PES6_KITMAKER_MODE", "")
    if mode not in ("auto", "manual"):
        dlg = ModeDialog()
        if not dlg.exec():
            return
        mode = dlg.choice
    if mode == "auto":
        from .autoui import AutoWindow

        w = AutoWindow()
    else:
        from .manual_window import ManualWindow

        w = ManualWindow()
    w.show()
    sys.exit(app.exec())
