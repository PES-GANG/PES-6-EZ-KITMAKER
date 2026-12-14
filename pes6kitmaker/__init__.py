"""PES 6 EZ KITMAKER: Full Auto + Manual Kit Studio for Pro Evolution Soccer 6 (Kitserver GDB)."""

from __future__ import annotations

import os
import sys


def _read_version() -> str:
    roots = [os.path.dirname(os.path.dirname(os.path.abspath(__file__)))]
    if getattr(sys, "_MEIPASS", None):
        roots.insert(0, sys._MEIPASS)
    for root in roots:
        vf = os.path.join(root, "VERSION")
        if os.path.isfile(vf):
            try:
                v = open(vf, encoding="utf-8").read().strip()
                if v:
                    return v
            except OSError:
                pass
    return "0.1.0"


APP_NAME = "PES 6 EZ KITMAKER"
VERSION = _read_version()
__version__ = VERSION
