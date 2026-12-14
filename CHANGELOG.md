# Changelog

## 0.2.0
- Replaced the prototype PySide6 UI with the **full PES KitLab UI** (Tauri 2 + React 18 + Three.js + Rust, ported from `PES-KitLab-EZ-EDITION` v0.0.24 / `PES KitLab` 0.6.165).
- Native PES 6 Rust backend (`kitlab/src-tauri/src/pes6/`):
  - Auto-discovers PES 6 (`PES6.exe` + `Kitserver/GDB/uni`) and decrypts `KONAMI-WIN32PES6OPT` (140 clubs grouped by real `PES6.exe` Table A leagues, 64 national teams, PESLab6 external clubs `296..3193`, and 128-colour / 16-colour club emblems).
  - Bidirectional UV conversion between KitLab 2048×2048 textures and PES 6 `all.png` (1024×1024 32-bit RGBA with neck cutout alpha).
  - Converts KitLab's Numbers & Letters atlases to PES 6 **4-bit indexed PNG** `font.png` (256×64), `num_back.png` (256×128) and `num_shorts.png` (256×128) + `windows-1252` `config.txt` in `pa`/`pb`/`pc`/`ga`/`gb`.
  - Safe `GDB/uni/map.txt` updates with backup and reversible `#KC-off ` rows for one-click `Restore original` and `Versions`.
