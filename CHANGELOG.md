# Changelog

## 0.2.4
- Fixed cloned kits and missing away/third kits (`p2`, `p3`) in PES 6 GDB folders containing Kitserver combo variants (`pa-2`, `pb-1`, `pb-2`, `pc-2`):
  - Two-pass slot assignment ensures canonical folders (`pa`/`pb`/`pc`/`pd` → `p1`/`p2`/`p3`/`p4`, `ga`/`gb` → `g1`/`g2`) never collide with variant folders.
  - Variant folders without their own kit image (`all.png`/`shirt.png`) are skipped instead of creating empty ghost slots that shadowed `pb`/`pc`.
  - Extra variant folders that do have their own kit texture get unique sequential IDs after the canonical slots.
  - Also detects `number_back.png` and `number_shorts.png` alongside `num_back.png` and `num_shorts.png`.

## 0.2.3
- Fixed club league names and club-to-league mapping to match **PES Editor AIo** (`LeagueGroups.java` + `GdbAssets.java`):
  - Uses the real PES 6 Option File league slots (`[1, 2, 4, 5, 6]` for Premier League, Ligue 1, Serie A, Eredivisie, Primera División) instead of `0..7`.
  - Reads `# Section Header` comments from `GDB/uni/map.txt` for League A / B / C (e.g. `Combinado Sudamericano`, `Liga Profesional`) and unedited league slots.

## 0.2.2
- Fixed blank kit thumbnails in the team grid (and UV wireframe overlay): `previews.ts` and `uvmesh.ts` now fall back to the bundled Comet `.glb` 3D kit models (`public/models/`) whenever PES 2021 `.fmdl` files are absent (which is always the case in PES 6).

## 0.2.1
- Fixed startup freeze and high disk I/O spike (`50+ MB/s`) on large PES 6 GDB patches:
  - Disabled automatic `WorldMismatchModal` scan on startup (still available on demand in `Settings > Check team IDs`) and recognized PES 6 GDB numeric-prefix folder names (`000 Austria`, `064 Arsenal`, etc.).
  - Added direct-to-mip UV conversion (`pes6_to_kit21_rgba_sized`) so kit thumbnails decode directly at `256×256` / `512×512` instead of rendering `2048×2048` and downscaling (up to 64× less pixel work).
  - Cached the scanned team list in `list_teams` (with automatic cache invalidation after `export_team`, `restore_original`, and `activate_snapshot`) instead of re-scanning all 204+ GDB folders twice on startup.
  - Parallelized club and national team GDB folder scanning with `rayon`.

## 0.2.0
- Replaced the prototype PySide6 UI with the **full PES KitLab UI** (Tauri 2 + React 18 + Three.js + Rust, ported from `PES-KitLab-EZ-EDITION` v0.0.24 / `PES KitLab` 0.6.165).
- Native PES 6 Rust backend (`kitlab/src-tauri/src/pes6/`):
  - Auto-discovers PES 6 (`PES6.exe` + `Kitserver/GDB/uni`) and decrypts `KONAMI-WIN32PES6OPT` (140 clubs grouped by real `PES6.exe` Table A leagues, 64 national teams, PESLab6 external clubs `296..3193`, and 128-colour / 16-colour club emblems).
  - Bidirectional UV conversion between KitLab 2048×2048 textures and PES 6 `all.png` (1024×1024 32-bit RGBA with neck cutout alpha).
  - Converts KitLab's Numbers & Letters atlases to PES 6 **4-bit indexed PNG** `font.png` (256×64), `num_back.png` (256×128) and `num_shorts.png` (256×128) + `windows-1252` `config.txt` in `pa`/`pb`/`pc`/`ga`/`gb`.
  - Safe `GDB/uni/map.txt` updates with backup and reversible `#KC-off ` rows for one-click `Restore original` and `Versions`.
