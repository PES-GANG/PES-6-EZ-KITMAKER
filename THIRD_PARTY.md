# Third-party software

## PES KitLab (folder `kitlab/`)

- Author: bacoinz, https://github.com/bacoinz/PES-KitLab (copied from commit `b6bca87c0a25434a5f372eb31c30e39ac0b3d79a`).
- Licence: [PolyForm Noncommercial License 1.0.0](kitlab/LICENSE.md), https://polyformproject.org/licenses/noncommercial/1.0.0
- Required Notice: Copyright 2026 bacoinz (https://github.com/bacoinz/PES-KitLab)
- Use is limited to non-commercial purposes. EZ KITMAKER is free and must stay so.
- Changes made here: English default language, automatic update check off by default, window title.
  Details in `kitlab/FORK-NOTICE.md`. Everything else is upstream code.
- PES KitLab's own credits: 3D models exported from the CometKITpreviewer Blender template; works with Sider and its
  kit-server by juce; texture decoding with `texture2ddecoder` and encoding with `intel_tex_2`. Its npm and cargo
  dependencies keep their own licences (see `kitlab/package.json`, `kitlab/src-tauri/Cargo.toml`).

## Python

PySide6 (LGPL), Pillow, NumPy: see `requirements.txt`.
