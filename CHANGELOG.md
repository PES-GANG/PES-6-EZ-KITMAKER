# Changelog

## 0.2.7
- **Collar no longer pink** (`uv_conv.rs`): the Comet neck hole (inside of the collar models) now takes the PES 6 collar strip (`x 963..1024`), so collar details show in the 3D view like in game. Found on Cobresal 2026 (PECH patch `pa-2`).
- Kit base colours use the **dominant colour** instead of a per-channel median, which mixed white + orange into a pink that is on no kit (used for background fill, radar colour and shorts colour).
- Checked by rendering Cobresal 2026 on the bundled Comet shirt/sleeve/collar models: HOTEL and the mining logos on the upper back, BAILAC on the lower back, as in game.

## 0.2.6
- **Fixed PES 6 kit calibration** (`uv_conv.rs`): kits that look right in game no longer look wrong in KitLab, and exported `all.png` files land where PES 6 draws them. The hand-written rectangle mapping of 0.2.4/0.2.5 is replaced by a measured UV mesh (`pes6_uv_mesh.bin.z`, 61 KB, 20 islands on an 8 px grid) built by `scripts/pes6_uv_mesh.py`:
  - Short sleeves (`y 644..792`) and long sleeves (`y 796..1020`) are separate islands; 0.2.5 painted both into one stretched strip with a jump at the elbow.
  - Shorts legs are 480 px wide (player's left leg `x 316..796`, right leg wraps `x 796..960 + 0..316`), not two 456 px legs side by side; the outer side sits under the body side seam.
  - Body front spans `x ~40..535` (centre ~285), the back `x ~535..963` wrapping to `x 0..40`; the shoulder pieces (`x 0..130`, `505..625`) are the shoulder tops of the shirt.
  - Socks: first copy `y 645..828` = left sock, second `y 837..1020` = right sock.
  - Alpha: the real Kitserver mask (~49k transparent texels: neck, armholes, gaps) instead of a neck ellipse (~3k).
- New `tests/pes6_uv_calibration.rs`: logo and seam positions measured on real The Den `all.png` kits (Arsenal, Liverpool, Man City, Brentford) must land on KitLab's logo spots.

## 0.2.5
- **Recalibrated bidirectional PES 6 `all.png` ↔ KitLab 2048×2048 UV conversion** (`uv_conv.rs`) against Comet `.glb` 3D meshes (`uv.ts`), `Conocimiento-PES6` doc 14, and real PES 6 HD kits (Chile, Arsenal, Boca Juniors, Barcelona):
  - Added **short-sleeve** UV mapping (`x 490..762` & `1286..1558`, `y 684..1218` ↔ PES 6 `v 216→162`), which was previously unpainted, and two-stage **long-sleeve** mapping (upper arm `v 216→162` + forearm `v 218→255.5`).
  - Fixed front torso (`x 704..1344` ↔ `u 35..280`, centred on `157.5`) and back torso (`u 481.5→314.5`, centred on `398.0`, no longer bleeding the `u 482..512` collar strip or mirroring left/right).
  - Fixed shorts cyclic leg wrap (`y=1590` outer stripe `+44.5`, `y=1745` front crest/brand) and sock vertical orientation (`y 640→1150` = top `u 512` → foot `u 389`), plus rotated collar & captain armband strips and zone-clean 2D Texture View backgrounds.
- **Kitserver combo shorts/socks variants & full shirt+shorts 3D thumbnails** (`gdb.rs`, `previews.ts`):
  - Composites `shirt.folder` + `shorts.folder` + `socks.folder` (+ `mask` RGB channels and `overlay = "patch.png"`) from `config.txt` (e.g. `Aldosivi/pa-2`), and renders **shirt + shorts** together in team card thumbnails (`THUMB_V = 4`) so alternate-shorts kits visibly show their different shorts.
- **Exact PES Editor AIo Option File & team/league discovery + global accent-insensitive team search** (`option_file.rs`, `teams.rs`, `Teams.tsx`):
  - Extracts the exact `Documents\KONAMI\<save_folder>` string directly from `PES6.exe` (`{20418978-752D-491c-AF1E-A2EDE086E000}`), decodes Windows-1252 (`0x80..0x9F`), applies `GdbAssets.pretty()` clean league titles in real PES 6 league order, groups national teams by continent under `Internacional`, ignores unpublished `.peslab6` drafts, and searches globally across all teams ignoring accents and matching name/abbr/league/ID.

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
