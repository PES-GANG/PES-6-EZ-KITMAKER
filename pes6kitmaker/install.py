"""Transactional PES 6 Kitserver GDB installer with full Undo.

Every install backs up all touched files (GDB/uni/map.txt and the team's kit folder)
into %APPDATA%\\PES6EZKitmaker\\history\\<stamp>\\ before writing, and supports full atomic rollback/undo.
"""

from __future__ import annotations

import datetime
import json
import os
import re
import shutil
import unicodedata
from pathlib import Path

from PIL import Image

from .pes6.kit_builder import (
    LAST_EXPORT_NOTES,
    QuickKitParams,
    export_kit_folder,
)
from .session import HISTORY_DIR

SLOTS = ("pa", "pb", "pc", "pd", "ga", "gb")


def safe_name(name: str, gid: int) -> str:
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^A-Za-z0-9_-]+", "_", s).strip("_") or f"team_{gid}"


def _all_files(folder: str) -> list[str]:
    out = []
    if os.path.isdir(folder):
        for r, _, fs in os.walk(folder):
            out += [os.path.join(r, f) for f in fs]
    return out


class Transaction:
    def __init__(self, label: str, files: list[str], dirs: list[str], history_dir: str = HISTORY_DIR):
        self.label = label
        self.stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        self.root = os.path.join(history_dir, self.stamp)
        self.files = [os.path.abspath(f) for f in files]
        self.dirs = [os.path.abspath(d) for d in dirs]
        self.saved: dict[str, str] = {}
        self.before: set[str] = set()

    def _watched(self) -> set[str]:
        out = {f for f in self.files if os.path.isfile(f)}
        for d in self.dirs:
            out.update(_all_files(d))
        return {os.path.abspath(p) for p in out}

    def begin(self) -> None:
        os.makedirs(os.path.join(self.root, "files"), exist_ok=True)
        self.before = self._watched()
        for i, p in enumerate(sorted(self.before)):
            dst = os.path.join(self.root, "files", f"{i:05d}_{os.path.basename(p)}")
            shutil.copy2(p, dst)
            self.saved[p] = dst

    def commit(self, extra: dict | None = None) -> str:
        after = self._watched()
        manifest = {
            "label": self.label,
            "stamp": self.stamp,
            "time": datetime.datetime.now().isoformat(timespec="seconds"),
            "saved": self.saved,
            "created": sorted(after - self.before),
            "dirs": self.dirs,
        }
        manifest.update(extra or {})
        with open(os.path.join(self.root, "manifest.json"), "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, indent=2)
        return self.root

    def rollback(self) -> None:
        _restore(self.saved, sorted(self._watched() - self.before), self.dirs)
        shutil.rmtree(self.root, ignore_errors=True)


def _restore(saved: dict[str, str], created: list[str], dirs: list[str]) -> None:
    for p in created:
        if p not in saved and os.path.isfile(p):
            try:
                os.remove(p)
            except OSError:
                pass
    for p, src in saved.items():
        os.makedirs(os.path.dirname(p), exist_ok=True)
        shutil.copy2(src, p)
    for d in sorted(dirs, key=len, reverse=True):
        for r, _, _ in sorted(os.walk(d), key=lambda t: len(t[0]), reverse=True) if os.path.isdir(d) else []:
            try:
                os.rmdir(r)
            except OSError:
                pass


def history(history_dir: str = HISTORY_DIR) -> list[dict]:
    """Installs that can be undone, newest first."""
    out = []
    if not os.path.isdir(history_dir):
        return out
    for name in sorted(os.listdir(history_dir), reverse=True):
        mf = os.path.join(history_dir, name, "manifest.json")
        if os.path.isfile(mf):
            try:
                with open(mf, encoding="utf-8") as fh:
                    m = json.load(fh)
                m["dir"] = os.path.join(history_dir, name)
                out.append(m)
            except (OSError, ValueError):
                pass
    return out


def undo(entry: dict) -> None:
    _restore(entry.get("saved", {}), entry.get("created", []), entry.get("dirs", []))
    shutil.rmtree(entry["dir"], ignore_errors=True)


def target_team_folder(session, gdb_id: int, team_name: str) -> tuple[str, str, bool]:
    """Return (rel_path_for_map, abs_dir, needs_map_update)."""
    uni_dir = session.gdb.category_dir("uni")
    if not uni_dir:
        uni_dir = os.path.join(session.gdb_dir, "uni")
        os.makedirs(uni_dir, exist_ok=True)

    existing_rel = session.gdb.mapped("uni", gdb_id)
    if existing_rel:
        existing_abs = session.gdb.resolve("uni", existing_rel)
        if existing_abs and os.path.isdir(existing_abs):
            return existing_rel, existing_abs, False

    rel = f"EZKitmaker\\{gdb_id}_{safe_name(team_name, gdb_id)}"
    abs_dir = os.path.join(uni_dir, "EZKitmaker", f"{gdb_id}_{safe_name(team_name, gdb_id)}")
    return rel, abs_dir, True


def install_kit(
    session,
    gdb_id: int,
    team_name: str,
    slot: str,
    all_png_rgba: Image.Image,
    params: QuickKitParams | None = None,
    history_dir: str = HISTORY_DIR,
) -> dict:
    """Install one PES 6 kit slot into GDB/uni with full Undo and 4-bit font/number PNGs."""
    slot = slot.lower()
    if slot not in SLOTS:
        raise ValueError(f"Unknown PES 6 slot {slot!r}")

    uni_dir = session.gdb.category_dir("uni") or os.path.join(session.gdb_dir, "uni")
    map_path = os.path.join(uni_dir, "map.txt")
    rel, team_dir, needs_map = target_team_folder(session, gdb_id, team_name)
    slot_dir = os.path.join(team_dir, slot)

    tx = Transaction(f"{gdb_id} {team_name} ({slot})", [map_path], [team_dir], history_dir=history_dir)
    tx.begin()
    try:
        os.makedirs(team_dir, exist_ok=True)
        rgba = all_png_rgba.convert("RGBA")
        if rgba.size != (1024, 1024):
            rgba = rgba.resize((1024, 1024), Image.LANCZOS)

        if params is None:
            params = QuickKitParams(
                slot_code=slot,
                slot_label=f"{team_name} {slot.upper()}",
                is_gk=slot.startswith("g"),
                description=f"{team_name} {slot.upper()} (EZ Kitmaker)",
                model=33,
                collar=False,
                name_location="top",
                name_shape="type1",
                shirt_number_location="off" if gdb_id >= 64 else "center",
                shorts_number_location="left",
                generate_font_files=True,
                font_outline_width=0,
            )
        export_kit_folder(Path(slot_dir), rgba, params)
        notes = list(LAST_EXPORT_NOTES)

        if needs_map:
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
            session.gdb.edit_map("uni", [gdb_id], gdb_id, [f'{gdb_id},"{rel}"'], stamp)
            session.gdb.invalidate()
    except Exception:
        tx.rollback()
        raise

    hist = tx.commit({"gdb_id": gdb_id, "team_name": team_name, "slot": slot, "slot_dir": slot_dir})
    return {"team_dir": team_dir, "slot_dir": slot_dir, "history": hist, "notes": notes}
