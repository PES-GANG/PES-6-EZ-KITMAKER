"""Discover PES 6 installations (PES6.exe + Kitserver/GDB) and Option Files on Windows."""

from __future__ import annotations

import os
from pathlib import Path

from .pes6.gdb import auto_gdb

SEARCH_DIRS = ("", "Games", "Juegos", "Program Files", "Program Files (x86)", "KONAMI")
OF_NAME = "KONAMI-WIN32PES6OPT"


def _children(folder: Path) -> list[Path]:
    try:
        return [p for p in folder.iterdir() if p.is_dir()]
    except OSError:
        return []


def is_pes6_game(folder: str | Path) -> bool:
    p = Path(folder)
    try:
        if not p.is_dir():
            return False
        exes = [f.name.lower() for f in p.iterdir() if f.is_file() and f.suffix.lower() == ".exe"]
        has_pes6 = any("pes6" in n or "we10" in n for n in exes)
        has_gdb = auto_gdb(str(p)) is not None
        return has_pes6 and has_gdb
    except OSError:
        return False


def discover_games(bases=None) -> list[Path]:
    """Return every PES 6 installation with Kitserver/GDB found, newest-modified first."""
    seen: set[str] = set()
    found: list[Path] = []
    if bases is None:
        roots: list[Path] = []
        if os.name == "nt":
            for c in "CDEFGHIJKLMNOPQRSTUVWXYZ":
                drive = Path(f"{c}:/")
                if drive.exists():
                    roots.extend(drive / d for d in SEARCH_DIRS)
            home = Path.home()
            roots.extend(home / d for d in ("Desktop", "Downloads", "Documents", "Games"))
        else:
            roots = [Path.home()]
    else:
        roots = [Path(b) for b in bases]

    for base in roots:
        for folder in [base, *_children(base)]:
            key = str(folder).lower()
            if key in seen:
                continue
            seen.add(key)
            if is_pes6_game(folder):
                found.append(folder)

    def score(p: Path):
        gdb = auto_gdb(str(p))
        uni_map = Path(gdb) / "uni" / "map.txt" if gdb else None
        mtime = uni_map.stat().st_mtime if uni_map and uni_map.is_file() else 0
        return (uni_map is not None and uni_map.is_file(), mtime)

    found.sort(key=score, reverse=True)
    return found


def discover_option_files(game_dir: str | Path | None = None) -> list[Path]:
    """Return KONAMI-WIN32PES6OPT candidates, matching patch name first, then newest mtime."""
    found: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path):
        k = str(p).lower()
        if k not in seen and p.is_file() and p.stat().st_size >= 1191936:
            seen.add(k)
            found.append(p)

    # Check inside game_dir/save first
    if game_dir:
        gp = Path(game_dir)
        for sub in (gp / "save", gp / "save" / "folder1", gp):
            _add(sub / OF_NAME)
            for c in _children(sub):
                _add(c / OF_NAME)

    # Check Documents/KONAMI/*
    docs = Path.home() / "Documents" / "KONAMI"
    if docs.is_dir():
        for root, _, files in os.walk(docs):
            for fn in files:
                if fn.upper() == OF_NAME:
                    _add(Path(root) / fn)

    game_tokens = set()
    if game_dir:
        game_tokens = {t for t in Path(game_dir).name.lower().replace("-", " ").replace("_", " ").split() if len(t) >= 3}

    def score(p: Path):
        s = str(p).lower()
        overlap = sum(1 for t in game_tokens if t in s)
        return (overlap, p.stat().st_mtime)

    found.sort(key=score, reverse=True)
    return found


def discover(bases=None) -> tuple[Path | None, Path | None]:
    games = discover_games(bases)
    game = games[0] if games else None
    ofs = discover_option_files(game)
    of = ofs[0] if ofs else None
    return game, of
