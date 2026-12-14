# PES 6 EZ KITMAKER (PES KitLab Edition)

Full **PES KitLab** 3D layer-based kit creator ([bacoinz/PES-KitLab](https://github.com/bacoinz/PES-KitLab)) ported natively to **Pro Evolution Soccer 6 (PC + Kitserver 6 GDB)**, matching the exact UI and workflow of [PES-KitLab-EZ-EDITION](https://github.com/javierchileno33/PES-KitLab-EZ-EDITION).

## Features

- **Exact PES KitLab UI (Tauri 2 + React 18 + Three.js + Rust)**:
  - Live 3D mannequin + 2D texture editor with layers, groups, masks, 16 blend modes, fabric/seams, 133 collars, designs, gradients, sponsors, logos, captain armband, and 300-step undo/redo.
  - **`General → Automatic…`**: create kits automatically from the club's crest colours or from front/back shirt photos.
  - **`Edit game kit`**: loads existing kits installed in your PES 6 patch (`GDB\uni`) directly onto the 3D mannequin.
  - **`.psd` (Photoshop) & `.xcf` (GIMP) export/import**, **TTF/OTF/WOFF font import without installing**, **Batch Generator**, **Analyzer**, **Library**, and **Versions / Snapshots / Restore original**.
- **Native PES 6 Integration**:
  - Auto-detects `PES6.exe`, `Kitserver\GDB\uni`, and decrypts `KONAMI-WIN32PES6OPT` (140 clubs in their 8 real patch leagues from `PES6.exe`, 64 national teams, optional PESLab6 external clubs `296..3193`, and real club crests).
  - Exports **32-bit RGBA `all.png` (`1024×1024` HD)** with standard neck cutout alpha so `kserv.dll` renders strip-selection mini-kits cleanly.
  - Generates **4-bit indexed PNG** `font.png` (`256×64` fixed proportional X-ranges), `num_back.png` (`256×128`), and `num_shorts.png` (`256×128`) with automatic contrast checks + `windows-1252` `config.txt` in `pa`, `pb`, `pc`, `pd`, `ga`, `gb`.
  - Updates `GDB\uni\map.txt` safely (preserving encoding, creating backup, and switching previous rows off reversibly with `#KC-off `).

## Credits & Licence

Based on **PES KitLab** by **bacoinz** ([upstream repository](https://github.com/bacoinz/PES-KitLab)), used under the [PolyForm Noncommercial License 1.0.0](kitlab/LICENSE.md) (**non-commercial use only**).
Required Notice: Copyright 2026 bacoinz (https://github.com/bacoinz/PES-KitLab). See [kitlab/FORK-NOTICE.md](kitlab/FORK-NOTICE.md) and [THIRD_PARTY.md](THIRD_PARTY.md).

## Development

```bash
cd kitlab
npm ci
npx tsc --noEmit
cargo test --manifest-path src-tauri/Cargo.toml
npx tauri build --no-bundle
```
