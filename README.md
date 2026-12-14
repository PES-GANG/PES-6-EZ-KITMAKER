# PES 6 EZ KITMAKER

Full Auto + Manual 3D Kit Studio for **Pro Evolution Soccer 6 (Kitserver 6 GDB)**, ported from [FL-PES2021-EZ-KITMAKER](https://github.com/javierchileno33/FL-PES2021-EZ-KITMAKER) and combining the proven PES 6 3D Kit Studio from PES 6 OTPE.

## Features

- **Full Auto mode**:
  - Auto-detects PES 6 installations (`PES6.exe` + `Kitserver/kitserver/GDB`) and `KONAMI-WIN32PES6OPT`.
  - Generates complete kits (`pa`, `pb`, `pc`, `pd`, `ga`, `gb`) from club crest colours with 15 patterns.
  - **From photos** & **Photo Workshop**: build kits directly from front/back shirt photos with landmarks and boundary unwrapping.
  - Converts textures to **PES 6 `all.png` (1024×1024 32-bit RGBA)** with proper neck alpha cutout so Kitserver 6 (`kserv`) renders mini-kits cleanly.
  - Generates **4-bit indexed PNG** `font.png`, `num_back.png`, and `num_shorts.png` with PES 6's 16-level alpha ramp and automatic contrast checks, plus `windows-1252` `config.txt`.
  - **Transactional install with Undo**: backs up `GDB/uni/map.txt` (commenting old lines, never deleting) and team folders into `%APPDATA%\PES6EZKitmaker\history\`.
- **Manual Studio mode**:
  - Interactive 3D OpenGL PES 6 kit viewer with stickers and UV painting.
  - Bidirectional Photoshop template (`2048×1536`) and **Blender Kit Studio** live-reload addon.
  - Multi-slot manager (`pa`, `pb`, `ga`, `gb`, `+`).

## Running from source

```bash
pip install -r requirements.txt
python app.py
```

## Self-tests

```bash
python tests/selftest.py
```

## License

GPL-3.0
