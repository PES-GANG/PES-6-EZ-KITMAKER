"""PES 6 session: reads teams from KONAMI-WIN32PES6OPT + Kitserver GDB/uni/map.txt."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

from .pes6 import gdb as gdb_mod
from .pes6 import optionfile as of_mod


def parse_config_txt(path: str) -> dict[str, str]:
    """Parse a Kitserver 6 config.txt (key = value) into a lowercase-keyed dict."""
    out: dict[str, str] = {}
    try:
        raw = open(path, "rb").read()
        text = raw.decode("cp1252", errors="replace")
    except OSError:
        return out
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        out[k.strip().lower()] = v.strip().strip('"')
    return out

HISTORY_DIR = os.path.join(
    os.environ.get("APPDATA", os.path.expanduser("~")),
    "PES6EZKitmaker",
    "history",
)


@dataclass
class TeamEntry:
    gdb_id: int        # 0..63 = nationals, 64..203 = clubs (club_idx + 64)
    name: str
    is_club: bool
    club_idx: int      # 0..139 for clubs, -1 for nationals
    uni_rel: str | None = None


class PES6KitSession:
    """Shared state for a PES 6 installation + Option File."""

    def __init__(self, game_dir: str, of_path: str | None = None):
        self.game_dir = os.path.abspath(game_dir)
        self.gdb_dir = gdb_mod.auto_gdb(self.game_dir)
        if not self.gdb_dir:
            raise ValueError(f"Kitserver/GDB folder not found inside {self.game_dir}")
        self.gdb = gdb_mod.Gdb(self.gdb_dir)
        self.of_path = os.path.abspath(of_path) if of_path and os.path.isfile(of_path) else None
        self.of = of_mod.OptionFile(self.of_path) if self.of_path else None
        self.teams: list[TeamEntry] = []
        self._by_id: dict[int, TeamEntry] = {}
        self.reload()

    def reload(self) -> None:
        self.gdb.invalidate()
        teams: list[TeamEntry] = []
        # Clubs (gdb_id 64..203)
        for ci in range(of_mod.CLUBS):
            gid = ci + 64
            rel = self.gdb.mapped("uni", gid)
            if self.of is not None:
                name = self.of.club_name(ci).strip() or of_mod.folder_name(rel) or f"Club {ci}"
            else:
                name = of_mod.folder_name(rel) or f"Club {ci}"
            teams.append(TeamEntry(gid, name, True, ci, rel))

        # National teams (gdb_id 0..63)
        for ni in range(64):
            rel = self.gdb.mapped("uni", ni)
            if self.of is not None:
                name = of_mod.national_name(self.of, ni, self.gdb)
            else:
                name = of_mod.folder_name(rel) or (of_mod.NATION[ni] if ni < len(of_mod.NATION) else f"Nation {ni}")
            teams.append(TeamEntry(ni, name, False, -1, rel))

        self.teams = teams
        self._by_id = {t.gdb_id: t for t in teams}

    def team(self, gdb_id: int) -> TeamEntry | None:
        return self._by_id.get(gdb_id)

    def team_uni_dir(self, gdb_id: int) -> str | None:
        rel = self.gdb.mapped("uni", gdb_id)
        if not rel:
            return None
        p = self.gdb.resolve("uni", rel)
        return p if p and os.path.isdir(p) else None

    def slot_dir(self, gdb_id: int, slot: str) -> str | None:
        td = self.team_uni_dir(gdb_id)
        if not td:
            return None
        return gdb_mod.child(td, slot)

    def available_slots(self, gdb_id: int) -> list[str]:
        td = self.team_uni_dir(gdb_id)
        if not td:
            return []
        out = []
        try:
            for name in sorted(os.listdir(td)):
                full = os.path.join(td, name)
                if os.path.isdir(full) and name.lower() != "masks" and name.lower().startswith(("p", "g")):
                    out.append(name)
        except OSError:
            pass
        return out

    def load_slot_kit(self, gdb_id: int, slot: str) -> tuple[Image.Image | None, dict[str, str]]:
        """Return (all.png PIL RGBA or None, config dict) for a team slot."""
        sd = self.slot_dir(gdb_id, slot)
        if not sd:
            return None, {}
        img = None
        for cand in ("all.png", "all.bmp", "shirt.png"):
            p = os.path.join(sd, cand)
            if os.path.isfile(p):
                try:
                    img = Image.open(p).convert("RGBA")
                    break
                except OSError:
                    pass
        cfg_path = os.path.join(sd, "config.txt")
        cfg = parse_config_txt(cfg_path) if os.path.isfile(cfg_path) else {}
        return img, cfg

    def find_reference_alpha(self, gdb_id: int) -> Image.Image | None:
        """Find a real all.png with transparency from the team or another GDB kit to reuse its neck alpha."""
        for slot in ("pa", "pb", "pc", "ga"):
            img, _ = self.load_slot_kit(gdb_id, slot)
            if img is not None:
                extrema = img.getchannel("A").getextrema()
                if extrema and extrema[0] < 250:
                    return img
        return None

    def load_crest(self, gdb_id: int) -> Image.Image | None:
        """Try to locate a club emblem PNG (PESLab6 emblems or GDB/emblems if present)."""
        for sub in (
            os.path.join(self.gdb_dir, "PESLab6", "emblems", f"{gdb_id}.png"),
            os.path.join(self.gdb_dir, "emblems", f"{gdb_id}.png"),
        ):
            if os.path.isfile(sub):
                try:
                    return Image.open(sub).convert("RGBA")
                except OSError:
                    pass
        return None
