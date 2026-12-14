"""Manual Kit Studio window for PES 6 EZ KITMAKER.

Wraps the proven PES 6 3D OpenGL Kit Studio (KitsTab) with Undo access and direct
opening of a kit folder produced by Full Auto mode.
"""

from __future__ import annotations

import os
from pathlib import Path

from PySide6.QtCore import QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QDialog,
    QHBoxLayout,
    QLabel,
    QListWidget,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from . import APP_NAME, VERSION, install
from .pes6.kits_tab import KitsTab
from .ui import app_icon


def show_undo_dialog(parent: QWidget) -> bool:
    """Show install history and undo the chosen transaction. Returns True if undone."""
    entries = install.history()
    if not entries:
        QMessageBox.information(parent, "Undo", "No kit installs in history yet.")
        return False
    dlg = QDialog(parent)
    dlg.setWindowTitle("Undo a kit install")
    dlg.resize(520, 320)
    v = QVBoxLayout(dlg)
    v.addWidget(QLabel("Select an install to revert (restores previous files and map.txt):"))
    lst = QListWidget()
    for e in entries:
        lst.addItem(f"{e.get('time', '')} — {e.get('label', '')}")
    lst.setCurrentRow(0)
    v.addWidget(lst)
    row = QHBoxLayout()
    b_undo = QPushButton("Undo selected")
    b_close = QPushButton("Close")
    row.addStretch(1)
    row.addWidget(b_undo)
    row.addWidget(b_close)
    v.addLayout(row)
    undone = [False]

    def _do():
        idx = lst.currentRow()
        if idx < 0:
            return
        try:
            install.undo(entries[idx])
            undone[0] = True
            QMessageBox.information(dlg, "Undo", f"Reverted: {entries[idx].get('label', '')}")
            dlg.accept()
        except Exception as exc:
            QMessageBox.critical(dlg, "Undo failed", str(exc))

    b_undo.clicked.connect(_do)
    b_close.clicked.connect(dlg.reject)
    dlg.exec()
    return undone[0]


class ManualWindow(QMainWindow):
    """Standalone Manual Kit Studio window for PES 6."""

    def __init__(self, initial_slot_dir: str | None = None, parent=None):
        super().__init__(parent)
        self.setWindowTitle(f"{APP_NAME} {VERSION} — Manual Studio")
        self.setWindowIcon(app_icon())
        self.resize(1380, 860)

        central = QWidget()
        self.setCentralWidget(central)
        root = QVBoxLayout(central)
        root.setContentsMargins(6, 6, 6, 6)
        root.setSpacing(6)

        bar = QHBoxLayout()
        title = QLabel(f"<b>{APP_NAME}</b> — Manual 3D Kit Studio")
        title.setStyleSheet("font-size: 14px; color: #90caf9;")
        bar.addWidget(title)
        bar.addStretch(1)
        b_undo = QPushButton("Undo an install...")
        b_undo.clicked.connect(lambda: show_undo_dialog(self))
        bar.addWidget(b_undo)
        b_kofi = QPushButton("Donate (Ko-fi)")
        b_kofi.setStyleSheet("QPushButton{background:#ff5e5b;color:white;font-weight:bold;border:none;padding:5px 10px}")
        b_kofi.clicked.connect(lambda: QDesktopServices.openUrl(QUrl("https://ko-fi.com/javierchileno33")))
        bar.addWidget(b_kofi)
        root.addLayout(bar)

        self.kits_tab = KitsTab()
        root.addWidget(self.kits_tab, 1)

        if initial_slot_dir and os.path.isdir(initial_slot_dir):
            self.load_kit_folder(initial_slot_dir)

    def load_kit_folder(self, slot_dir: str) -> None:
        """Load an existing PES 6 kit folder (all.png + config.txt) into the Manual Studio."""
        all_png = os.path.join(slot_dir, "all.png")
        if os.path.isfile(all_png) and hasattr(self.kits_tab, "_load_all_png_from_path"):
            try:
                self.kits_tab._load_all_png_from_path(Path(all_png))
                return
            except Exception:
                pass
        if os.path.isfile(all_png):
            from PIL import Image

            try:
                img = Image.open(all_png).convert("RGBA")
                slot = self.kits_tab._current_slot()
                slot.imported_all_png = img
                self.kits_tab._refresh_preview()
            except Exception:
                pass
