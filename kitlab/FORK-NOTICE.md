# PES KitLab — PES 6 EZ KITMAKER edition

This folder is a PES 6 port of **PES KitLab** by **bacoinz** (https://github.com/bacoinz/PES-KitLab, v0.6.165, commit `aa3a05ada93dbb8f28c6cb633f885baa82a69b5e`), used under the [PolyForm Noncommercial License 1.0.0](LICENSE.md) (kept here unchanged).

Required Notice: Copyright 2026 bacoinz (https://github.com/bacoinz/PES-KitLab)

The licence allows non-commercial use only: this program must not be sold or used commercially.

## What this PES 6 edition changes

- **Native Pro Evolution Soccer 6 (PC + Kitserver 6 GDB) backend (`src-tauri/src/pes6/`)**:
  - Auto-discovers PES 6 installations (`PES6.exe` + `Kitserver/GDB/uni`) and decrypts `KONAMI-WIN32PES6OPT` to load all 140 clubs (with real patch league groupings from `PES6.exe` Table A `0x95BEF0`), 64 national teams, optional PESLab6 external teams (`296..3193`), and real 128-colour / 16-colour club emblems.
  - Bidirectional UV conversion between PES KitLab's 2048×2048 layer/3D compositor and PES 6's `all.png` (1024×1024 32-bit RGBA with neck cutout alpha for clean `kserv` mini-kits).
  - Converts KitLab's number & name typography atlases into **4-bit indexed PNG** `font.png` (256×64 proportional letter ranges), `num_back.png` (256×128 `0..9` cells) and `num_shorts.png` (256×128 shorts palette ramp), plus `windows-1252` `config.txt`.
  - Installs into `Kitserver\GDB\uni\KitCreator\<League>\<Team>\<pa|pb|pc|ga|...>` and updates `GDB\uni\map.txt` preserving encoding with reversible `#KC-off ` entries for one-click **Versions / Restore original**.
- English is the default interface language (Portuguese, English, Spanish, French, German and Italian remain selectable in Settings).
- Automatic update check against the upstream PES 2021 repository is off.
