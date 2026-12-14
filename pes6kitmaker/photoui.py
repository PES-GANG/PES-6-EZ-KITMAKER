"""Photo workshop: choose which photos are front / back and mark landmarks (banner or logo) on the
blank shirt and on each photo, so the kit is fitted precisely (see photofit)."""

from __future__ import annotations

from PIL import Image
from PySide6.QtCore import QPointF, QRectF, Qt, Signal
from PySide6.QtGui import QColor, QPainter, QPen
from PySide6.QtWidgets import (
    QComboBox, QDialog, QFileDialog, QHBoxLayout, QInputDialog, QLabel, QListWidget, QListWidgetItem,
    QMessageBox, QPushButton, QVBoxLayout, QWidget,
)

from . import photofit
from .kits import kitphoto
from .photofit import Landmark
from .ui import pil_to_pixmap


class MarkCanvas(QWidget):
    """Image with clickable landmarks: a pin = one click, a banner = drag a rectangle."""
    marked = Signal(list)   # normalised points

    def __init__(self, title: str):
        super().__init__()
        self.title = title
        self.setMinimumSize(300, 380)
        self.pix = None
        self.marks: list[tuple[str, list, str]] = []   # (label, points, kind)
        self.kind = "pin"
        self.active = ""
        self._start = None
        self._cur = None

    def set_image(self, img: Image.Image | None):
        self.pix = pil_to_pixmap(img) if img is not None else None
        self.update()

    def _rect(self) -> QRectF:
        if self.pix is None:
            return QRectF()
        r = QRectF(self.rect()).adjusted(4, 22, -4, -4)
        s = min(r.width() / self.pix.width(), r.height() / self.pix.height())
        w, h = self.pix.width() * s, self.pix.height() * s
        return QRectF(r.center().x() - w / 2, r.top(), w, h)

    def _norm(self, pos) -> tuple[float, float]:
        r = self._rect()
        return (min(1.0, max(0.0, (pos.x() - r.left()) / r.width())), min(1.0, max(0.0, (pos.y() - r.top()) / r.height())))

    def _px(self, p) -> QPointF:
        r = self._rect()
        return QPointF(r.left() + p[0] * r.width(), r.top() + p[1] * r.height())

    def paintEvent(self, _):
        p = QPainter(self)
        p.setPen(self.palette().text().color())
        p.drawText(6, 15, self.title)
        if self.pix is None:
            p.drawText(self.rect(), Qt.AlignCenter, "(no image)")
            return
        r = self._rect()
        p.drawPixmap(r.toRect(), self.pix)
        for label, pts, kind in self.marks:
            col = QColor("#ff3b30") if label == self.active else QColor("#1e90ff")
            p.setPen(QPen(col, 2))
            if kind == "rect" and len(pts) == 2:
                a, b = self._px(pts[0]), self._px(pts[1])
                p.drawRect(QRectF(a, b).normalized())
                p.drawText(a + QPointF(3, 13), label)
            elif pts:
                c = self._px(pts[0])
                p.drawLine(c + QPointF(-8, 0), c + QPointF(8, 0))
                p.drawLine(c + QPointF(0, -8), c + QPointF(0, 8))
                p.drawText(c + QPointF(6, -4), label)
        if self._start is not None and self._cur is not None:
            p.setPen(QPen(QColor("#ff3b30"), 2, Qt.DashLine))
            p.drawRect(QRectF(self._start, self._cur).normalized())

    def mousePressEvent(self, ev):
        if self.pix is None or not self.active or ev.button() != Qt.LeftButton:
            return
        if self.kind == "pin":
            self.marked.emit([self._norm(ev.position())])
        else:
            self._start = self._cur = ev.position()

    def mouseMoveEvent(self, ev):
        if self._start is not None:
            self._cur = ev.position()
            self.update()

    def mouseReleaseEvent(self, ev):
        if self._start is not None:
            a, b = self._norm(self._start), self._norm(ev.position())
            self._start = self._cur = None
            if abs(a[0] - b[0]) > 0.01 and abs(a[1] - b[1]) > 0.01:
                self.marked.emit([a, b])
            self.update()


class PhotoWorkshop(QDialog):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Photo workshop: front / back photos and landmarks")
        self.resize(1180, 640)
        self.photos: list[Image.Image] = []
        self.names: list[str] = []
        self.roles: list[QComboBox] = []
        self.landmarks: list[Landmark] = []
        self.tmpl: dict = {}
        self.pmarks: dict[int, dict] = {}
        self.result_kit: Image.Image | None = None
        self._view_side = "front"
        self._sync = False

        root = QHBoxLayout(self)
        left = QVBoxLayout()
        left.addWidget(QLabel("<b>1. Photos</b> - say which is the front and which the back"))
        self.plist = QListWidget()
        self.plist.currentRowChanged.connect(lambda *_: self._on_photo_selected())
        left.addWidget(self.plist, 1)
        row = QHBoxLayout()
        b = QPushButton("Add photos...")
        b.clicked.connect(self.add_photos)
        r = QPushButton("Remove")
        r.clicked.connect(self.remove_photo)
        row.addWidget(b)
        row.addWidget(r)
        left.addLayout(row)
        left.addWidget(QLabel("<b>2. Landmarks</b> - where things go (sponsor, maker mark...)"))
        self.llist = QListWidget()
        self.llist.currentRowChanged.connect(lambda *_: self._on_landmark_selected())
        left.addWidget(self.llist, 1)
        self.b_full = QPushButton("FULL BOUNDARY POINTS MARKING (guided, all points)")
        self.b_full.setToolTip("Adds every boundary point (both sleeves, collar, shirt front and back) and walks you through them one by one.")
        self.b_full.setStyleSheet("QPushButton{background:#2e7d32;color:white;font-weight:bold;padding:6px;border-radius:5px}")
        self.b_full.clicked.connect(self.full_marking)
        left.addWidget(self.b_full)
        row = QHBoxLayout()
        for lbl, fn in (("Add preset...", self.add_preset), ("Add boundary points...", self.add_boundary),
                        ("Custom...", self.add_custom), ("Remove", self.remove_landmark)):
            bb = QPushButton(lbl)
            bb.clicked.connect(fn)
            row.addWidget(bb)
        left.addLayout(row)
        root.addLayout(left, 1)

        right = QVBoxLayout()
        self.hint = QLabel()
        self.hint.setWordWrap(True)
        right.addWidget(self.hint)
        cv = QHBoxLayout()
        self.c_tmpl = MarkCanvas("3D shirt as in game")
        self.c_photo = MarkCanvas("Photo")
        self.c_tmpl.marked.connect(lambda pts: self._mark(pts, True))
        self.c_photo.marked.connect(lambda pts: self._mark(pts, False))
        cv.addWidget(self.c_tmpl, 1)
        cv.addWidget(self.c_photo, 1)
        right.addLayout(cv, 1)
        row = QHBoxLayout()
        clear = QPushButton("Clear this landmark")
        clear.clicked.connect(self.clear_marks)
        gen = QPushButton("GENERATE KIT")
        gen.setMinimumHeight(40)
        gen.setStyleSheet("QPushButton{background:#1565c0;color:white;font-weight:bold;border-radius:6px;padding:8px}")
        gen.clicked.connect(self.generate)
        self.back_mode = QComboBox()
        for k, lbl in kitphoto.BACK_MODES:
            self.back_mode.addItem(lbl, k)
        self.back_mode.setToolTip("Used only when no photo is set as Back.")
        row.addWidget(clear)
        row.addStretch(1)
        row.addWidget(QLabel("No back photo:"))
        row.addWidget(self.back_mode)
        row.addWidget(gen)
        right.addLayout(row)
        root.addLayout(right, 3)
        self.refresh()

    # --- photos -------------------------------------------------------------------------
    def add_photos(self, paths=None):
        if not paths:
            paths, _ = QFileDialog.getOpenFileNames(self, "Jersey photos", "", "Images (*.png *.jpg *.jpeg *.webp)")
        for p in paths or []:
            try:
                img = Image.open(p).convert("RGBA")
            except Exception as exc:
                QMessageBox.warning(self, "Photo", f"{p}: {exc}")
                continue
            self.add_image(img, p.replace("\\", "/").split("/")[-1])

    def add_image(self, img: Image.Image, name: str):
        self.photos.append(img)
        self.names.append(name)
        cb = QComboBox()
        for k, lbl in (("front", "Front"), ("back", "Back"), ("ignore", "Ignore")):
            cb.addItem(lbl, k)
        # first photo = front, second = back, others ignored (changeable)
        cb.setCurrentIndex(min(len(self.photos) - 1, 2))
        cb.currentIndexChanged.connect(lambda *_: self._on_photo_selected())
        self.roles.append(cb)
        it = QListWidgetItem()
        self.plist.addItem(it)
        w = QWidget()
        h = QHBoxLayout(w)
        h.setContentsMargins(4, 2, 4, 2)
        h.addWidget(QLabel(name), 1)
        h.addWidget(cb)
        it.setSizeHint(w.sizeHint())
        self.plist.setItemWidget(it, w)
        if self.plist.currentRow() < 0:
            self.plist.setCurrentRow(0)
        self.refresh()

    def remove_photo(self):
        i = self.plist.currentRow()
        if i < 0:
            return
        for d in (self.photos, self.names, self.roles):
            d.pop(i)
        self.pmarks = {(k if k < i else k - 1): v for k, v in self.pmarks.items() if k != i}
        self.plist.takeItem(i)
        self.refresh()

    def role_list(self) -> list[str]:
        return [c.currentData() for c in self.roles]

    # --- landmarks ----------------------------------------------------------------------
    def _add_landmark(self, lm: Landmark):
        if any(x.key == lm.key for x in self.landmarks):
            return
        self.landmarks.append(lm)
        self.llist.addItem(QListWidgetItem())
        self.llist.setCurrentRow(len(self.landmarks) - 1)
        self.refresh()

    def add_preset(self):
        labels = [f"{n} - {'banner' if k == 'rect' else 'logo'}, {s}" for n, k, s in photofit.PRESETS]
        c, ok = QInputDialog.getItem(self, "Landmark", "Type:", labels, 0, False)
        if ok:
            n, k, s = photofit.PRESETS[labels.index(c)]
            self._add_landmark(Landmark(n, k, s))

    def add_boundary(self):
        sets = photofit.boundary_sets()
        labels = list(sets) + ["All of them (36 points)"]
        c, ok = QInputDialog.getItem(self, "Boundary points", "Set to add (they delimit each zone so it is cut exactly):", labels, 0, False)
        if not ok:
            return
        chosen = [lm for v in sets.values() for lm in v] if c == labels[-1] else sets[c]
        first = None
        for lm in chosen:
            if not any(x.key == lm.key for x in self.landmarks):
                self.landmarks.append(lm)
                self.llist.addItem(QListWidgetItem())
                if first is None:
                    first = len(self.landmarks) - 1
        if first is not None:
            self.llist.setCurrentRow(first)
        self.refresh()

    def add_custom(self):
        name, ok = QInputDialog.getText(self, "Landmark", "Name (e.g. Sleeve sponsor):")
        if not ok or not name.strip():
            return
        kinds = [lbl for _, lbl in photofit.KINDS]
        kind, ok = QInputDialog.getItem(self, "Landmark", "Kind:", kinds, 0, False)
        if not ok:
            return
        sides = [lbl for _, lbl in photofit.SIDES]
        side, ok = QInputDialog.getItem(self, "Landmark", "Side:", sides, 0, False)
        if ok:
            self._add_landmark(Landmark(name.strip(), photofit.KINDS[kinds.index(kind)][0], photofit.SIDES[sides.index(side)][0]))

    def remove_landmark(self):
        i = self.llist.currentRow()
        if i < 0:
            return
        lm = self.landmarks.pop(i)
        self.tmpl.pop(lm.key, None)
        for m in self.pmarks.values():
            m.pop(lm.key, None)
        self.llist.takeItem(i)
        self.refresh()

    _views: dict = {}

    def _view(self, side: str) -> Image.Image:
        if side not in self._views:
            self._views[side] = photofit.template_view(side)
        return self._views[side]

    def current(self) -> Landmark | None:
        i = self.llist.currentRow()
        return self.landmarks[i] if 0 <= i < len(self.landmarks) else None

    def _photo_index(self, side: str) -> int | None:
        """The photo shown / marked for ``side``: the selected one if its role is that side, else the first with that role."""
        roles = self.role_list()
        row = self.plist.currentRow()
        if 0 <= row < len(roles) and roles[row] == side:
            return row
        return roles.index(side) if side in roles else None

    def _select_row(self, widget, row: int):
        widget.blockSignals(True)
        widget.setCurrentRow(row)
        widget.blockSignals(False)

    def _on_photo_selected(self):
        """Clicking a photo of the list: the 3D model follows its role (front / back) and the landmarks of that side come up."""
        roles = self.role_list()
        row = self.plist.currentRow()
        if 0 <= row < len(roles) and roles[row] in ("front", "back"):
            side = roles[row]
            self._view_side = side
            lm = self.current()
            if lm is None or lm.side != side:
                nxt = next((r for r, x in enumerate(self.landmarks) if x.side == side and not self._done(x)),
                           next((r for r, x in enumerate(self.landmarks) if x.side == side), None))
                if nxt is not None:
                    self._select_row(self.llist, nxt)
        self.refresh()

    def _on_landmark_selected(self):
        """Picking a landmark: show the 3D model of its side and select the photo that has that role."""
        lm = self.current()
        if lm is not None:
            self._view_side = lm.side
            pi = self._photo_index(lm.side)
            if pi is not None and pi != self.plist.currentRow():
                self._select_row(self.plist, pi)
        self.refresh()

    def full_marking(self):
        """Adds every boundary point and starts at the first one that is not marked yet."""
        have = set(self.role_list())
        for lm in [x for v in photofit.boundary_sets().values() for x in v]:
            if lm.side not in have:          # no photo of that side: its points could not be marked
                continue
            if not any(x.key == lm.key for x in self.landmarks):
                self.landmarks.append(lm)
                self.llist.addItem(QListWidgetItem())
        nxt = next((r for r, x in enumerate(self.landmarks) if not self._done(x)), 0)
        self.llist.setCurrentRow(nxt)
        self._on_landmark_selected()

    # --- marking ------------------------------------------------------------------------
    def _mark(self, pts, on_template: bool):
        lm = self.current()
        if lm is None:
            return
        if on_template:
            self.tmpl[lm.key] = pts      # for sleeve / collar points this only shows which part it is
        else:
            i = self._photo_index(lm.side)
            if i is None:
                self.hint.setText(f"<b>No photo is set as {lm.side.upper()}.</b> Select a photo in the list and press its "
                                  f"{lm.side.capitalize()} button first; then click again.")
                return
            self.pmarks.setdefault(i, {})[lm.key] = pts
        if self._done(lm):          # next landmark that still needs marks
            row = self.llist.currentRow()
            nxt = next((r for r in range(row + 1, len(self.landmarks)) if not self._done(self.landmarks[r])), None)
            if nxt is not None:
                self.llist.setCurrentRow(nxt)       # also switches the 3D model and the photo when the side changes
        self.refresh()

    def _done(self, lm: Landmark) -> bool:
        pi = self._photo_index(lm.side)
        on_photo = pi is not None and lm.key in self.pmarks.get(pi, {})
        return on_photo and (lm.photo_only or lm.key in self.tmpl)

    def clear_marks(self):
        lm = self.current()
        if lm:
            self.tmpl.pop(lm.key, None)
            for m in self.pmarks.values():
                m.pop(lm.key, None)
            self.refresh()

    def refresh(self):
        lm = self.current()
        for i, x in enumerate(self.landmarks):
            pi = self._photo_index(x.side)
            it = self.llist.item(i)
            if it:
                it.setText(f"{'[x]' if self._done(x) else '[ ]'} {x.name}" + ("" if x.group else f" - {'banner' if x.kind == 'rect' else 'logo'}, {x.side}"))
        side = self._view_side
        self.c_tmpl.set_image(self._view(side))
        pi = self._photo_index(side)
        self.c_photo.set_image(self.photos[pi] if pi is not None else None)
        self.c_photo.title = f"Photo: {self.names[pi]}" if pi is not None else f"Photo ({side}): none chosen"
        for cv in (self.c_tmpl, self.c_photo):
            on_side = lm is not None and lm.side == side
            cv.kind = lm.kind if on_side else "pin"
            cv.active = lm.name if on_side else ""
        self.c_tmpl.marks = [(x.name, self.tmpl[x.key], x.kind) for x in self.landmarks if x.side == side and x.key in self.tmpl]
        self.c_photo.marks = [(x.name, self.pmarks.get(pi, {})[x.key], x.kind) for x in self.landmarks
                              if pi is not None and x.side == side and x.key in self.pmarks.get(pi, {})]
        what = "drag a rectangle" if lm and lm.kind == "rect" else "click a point"
        total = len(self.landmarks)
        prog = f"<b>[{sum(1 for x in self.landmarks if self._done(x))}/{total} marked]</b> " if total else ""
        self.hint.setText(prog + (
            (f"Boundary point <b>{lm.name}</b>: click where it is on the <b>photo</b> (right); you can also click it on the 3D shirt (left) to see "
             "which part it is, but only the photo click is needed. After each point the next one is selected. "
             "Left / right are as YOU see the photo and the shirt (screen sides).")
            if lm and lm.photo_only else
            f"Landmark <b>{lm.name}</b> ({side}): {what} on the 3D shirt where it goes, then {what} on the photo around the same thing. "
            "Two or more landmarks fit the photo to the model precisely (a banner counts as two points)."
            if lm else "1) Add photos and set Front / Back.  2) Press 'Add boundary points...' (sleeves, collar, shirt outline) "
                       "or 'Add preset...' (sponsor, maker mark, crest) and click each point on the 3D shirt and on the photo.  "
                       "You can also generate with no landmarks (automatic fit)."))
        for cv in (self.c_tmpl, self.c_photo):
            cv.update()

    def generate(self):
        try:
            self.result_kit = photofit.generate(self.photos, self.role_list(), self.landmarks, self.tmpl, self.pmarks,
                                                back_mode=self.back_mode.currentData())
        except Exception as exc:
            QMessageBox.warning(self, "Generate", str(exc))
            return
        self.accept()
