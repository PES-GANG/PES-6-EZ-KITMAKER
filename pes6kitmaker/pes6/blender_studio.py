"""Blender Kit Studio launcher and live file-sync helper for PES 6: OTPE."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Optional, Tuple

from PIL import Image

from .kit_transformer import build_blender_template_from_pes6


def find_blender_executable() -> Optional[Path]:
    """Locate Blender 4.x/5.x executable on Windows or PATH."""
    on_path = shutil.which("blender")
    if on_path:
        return Path(on_path)

    roots = [
        Path("C:/Program Files/Blender Foundation"),
        Path.home() / "AppData/Local/Programs/Blender Foundation",
    ]
    candidates = []
    for root in roots:
        if root.exists():
            for exe in root.glob("Blender*/blender.exe"):
                candidates.append(exe)
    if candidates:
        candidates.sort(key=lambda p: p.parent.name, reverse=True)
        return candidates[0]
    return None


ADDON_NAME = "blender_kit_studio_addon.py"


def find_blender_addon() -> Optional[Path]:
    """Locate the Blender Kit Studio script, from source or from a PyInstaller build.

    Blender runs this file in its own Python, so OTPE never imports it and
    PyInstaller only ships it when the build passes
    ``--add-data "pes6otpe/blender_kit_studio_addon.py;pes6otpe"``.
    """
    candidates = [Path(__file__).resolve().parent / ADDON_NAME]
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / "pes6otpe" / ADDON_NAME)
    if getattr(sys, "frozen", False):
        candidates.append(Path(sys.executable).resolve().parent / ADDON_NAME)
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def stage_blender_addon(work_dir: Path) -> Path:
    """Copy the Blender script to a stable folder and return its path.

    A one-file .exe unpacks into a ``_MEI...`` temp folder that is deleted when
    OTPE closes; Blender may outlive OTPE, so it gets its own copy.
    """
    src = find_blender_addon()
    if src is None:
        raise FileNotFoundError(
            f"Blender script not found ({ADDON_NAME}). "
            "This OTPE build is missing it; download the latest release."
        )
    work_dir.mkdir(parents=True, exist_ok=True)
    dst = work_dir / ADDON_NAME
    shutil.copyfile(src, dst)
    return dst


def launch_blender_kit_studio(
    all_png: Image.Image,
    slot_code: str,
    sleeve_length: str = "short",
    focus_part: str = "PES6_Shirt",
    blender_exe: Optional[Path] = None,
) -> Tuple[subprocess.Popen, Path]:
    """Export current all.png to a session file and launch Blender in simplified Kit Studio mode."""
    exe = blender_exe or find_blender_executable()
    if exe is None or not exe.exists():
        raise FileNotFoundError("blender.exe was not found on this system.")

    work_dir = Path(tempfile.gettempdir()) / "pes6otpe_blender"
    work_dir.mkdir(parents=True, exist_ok=True)
    tex_path = work_dir / f"{slot_code}_{focus_part}.png"
    tpl_img = build_blender_template_from_pes6(all_png.convert("RGB"), focus_part=focus_part)
    tpl_img.save(tex_path, format="PNG")

    addon_path = stage_blender_addon(work_dir)

    proc = subprocess.Popen(
        [str(exe), "--python", str(addon_path), "--", str(tex_path), sleeve_length, focus_part],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return proc, tex_path
