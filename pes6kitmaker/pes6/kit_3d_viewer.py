"""Interactive 3D Kit Viewer & Raycast Painter/Stamper for PES 6: OTPE.

Uses PySide6 QOpenGLWidget + QOpenGLShaderProgram + NumPy (no Blender or PyOpenGL needed).
Supports isolated views ("shirt", "shorts", "socks", "full"), sleeve length variants
("short", "tight", "long"), collar styles ("round", "v_neck", "polo"), orbit camera,
and exact mouse-to-UV raycasting for 3D brushing and PNG sticker placement.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image
from PySide6.QtCore import QPoint, Qt, Signal
from PySide6.QtGui import QImage, QMatrix4x4, QMouseEvent, QVector3D, QWheelEvent
from PySide6.QtOpenGL import (
    QOpenGLBuffer,
    QOpenGLShader,
    QOpenGLShaderProgram,
    QOpenGLTexture,
    QOpenGLVertexArrayObject,
)
from PySide6.QtOpenGLWidgets import QOpenGLWidget


VERT_SHADER = """
#version 330 core
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_norm;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_mvp;
uniform mat4 u_model;

out vec3 v_norm;
out vec2 v_uv;
out vec3 v_world;

void main() {
    vec4 wp = u_model * vec4(a_pos, 1.0);
    v_world = wp.xyz;
    v_norm = mat3(u_model) * a_norm;
    v_uv = a_uv;
    gl_Position = u_mvp * vec4(a_pos, 1.0);
}
"""

FRAG_SHADER = """
#version 330 core
in vec3 v_norm;
in vec2 v_uv;
in vec3 v_world;

uniform sampler2D u_tex;
uniform vec3 u_cam_pos;
uniform int u_is_grid;

out vec4 fragColor;

void main() {
    if (u_is_grid == 1) {
        fragColor = vec4(0.24, 0.29, 0.38, 0.45);
        return;
    }
    vec4 texel = texture(u_tex, v_uv);
    vec3 N = normalize(v_norm);
    vec3 V = normalize(u_cam_pos - v_world);

    // Subtle athletic fabric micro-weave
    float weave = sin(v_uv.x * 1600.0) * sin(v_uv.y * 800.0) * 0.015;
    vec3 baseCol = clamp(texel.rgb + vec3(weave), 0.0, 1.0);

    // Three-point studio lighting (KitLab6-style)
    vec3 L1 = normalize(vec3(0.45, -0.85, 0.72));
    vec3 L2 = normalize(vec3(-0.65, 0.55, 0.45));
    vec3 H1 = normalize(L1 + V);
    float diff1 = max(dot(N, L1), 0.0) * 0.64;
    float diff2 = max(dot(N, L2), 0.0) * 0.26;
    float spec = pow(max(dot(N, H1), 0.0), 28.0) * 0.06;
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.12;
    float ambient = 0.36;

    vec3 lit = baseCol * (ambient + diff1 + diff2) + vec3(spec + rim);
    fragColor = vec4(clamp(lit, 0.0, 1.0), texel.a);
}
"""


@dataclass
class MeshPart:
    """Triangle mesh data in NumPy for OpenGL rendering and raycasting."""

    name: str
    group: str  # "shirt" | "shorts" | "socks"
    positions: np.ndarray  # (N, 3) float32
    normals: np.ndarray  # (N, 3) float32
    uvs: np.ndarray  # (N, 2) float32 in [0..1] (u_pes6/512, v_pes6/256)
    indices: np.ndarray  # (M, 3) uint32


def _pes6_uv(u_512: float, v_256: float) -> Tuple[float, float]:
    """Normalized texture UV matching QImage top-left origin (v=0 at top of all.png)."""
    return (u_512 / 512.0, v_256 / 256.0)


def _grid_to_mesh(
    name: str,
    group: str,
    rings_xyz: List[List[Tuple[float, float, float]]],
    rings_uv: List[List[Tuple[float, float]]],
) -> MeshPart:
    rows = len(rings_xyz)
    cols = len(rings_xyz[0])
    pos = np.array(rings_xyz, dtype=np.float32).reshape(rows * cols, 3)
    uvs = np.array(rings_uv, dtype=np.float32).reshape(rows * cols, 2)

    tris: List[Tuple[int, int, int]] = []
    for r in range(rows - 1):
        for c in range(cols - 1):
            i00 = r * cols + c
            i01 = r * cols + (c + 1)
            i11 = (r + 1) * cols + (c + 1)
            i10 = (r + 1) * cols + c
            tris.append((i00, i01, i11))
            tris.append((i00, i11, i10))
    indices = np.array(tris, dtype=np.uint32)

    # Smooth vertex normals from triangle face normals
    normals = np.zeros_like(pos)
    p0 = pos[indices[:, 0]]
    p1 = pos[indices[:, 1]]
    p2 = pos[indices[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    for k in range(3):
        np.add.at(normals, indices[:, k], fn)
    lens = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.divide(normals, np.maximum(lens, 1e-6))

    return MeshPart(name=name, group=group, positions=pos, normals=normals, uvs=uvs, indices=indices)


def build_shirt_torso_mesh(collar_style: str = "round") -> MeshPart:
    """Athletic jersey torso (PES 6 UV: v 0..90, u 0..512)."""
    n_u = 48
    # (z, rx, ry, v_pes6, chest_bump, neck_dip)
    collar_h = 1.585 if collar_style == "polo" else 1.565
    v_dip = 0.046 if collar_style == "v_neck" else 0.028
    stations = [
        (collar_h, 0.092, 0.084, 0.0, 0.000, v_dip),
        (1.540, 0.098, 0.088, 3.0, 0.000, v_dip * 0.88),
        (1.515, 0.178, 0.108, 8.0, 0.005, v_dip * 0.50),
        (1.465, 0.222, 0.124, 16.0, 0.012, 0.004),
        (1.380, 0.212, 0.132, 28.0, 0.018, 0.000),
        (1.280, 0.194, 0.124, 43.0, 0.010, 0.000),
        (1.170, 0.184, 0.118, 59.0, 0.004, 0.000),
        (1.050, 0.190, 0.122, 75.0, 0.002, 0.000),
        (0.940, 0.196, 0.125, 90.0, 0.000, 0.000),
    ]
    rings_xyz: List[List[Tuple[float, float, float]]] = []
    rings_uv: List[List[Tuple[float, float]]] = []
    for z, rx, ry, v_p6, chest_bump, neck_dip in stations:
        row_xyz = []
        row_uv = []
        for i in range(n_u + 1):
            u_p6 = (i / float(n_u)) * 512.0
            theta = ((u_p6 - 157.5) / 512.0) * (2.0 * math.pi)
            sx = math.sin(theta)
            cy = -math.cos(theta)  # -1 = front (-Y), +1 = back (+Y)
            x = rx * sx
            y = ry * cy
            if cy < 0:
                y -= chest_bump * ((-cy) ** 2)
            z_mod = z
            if neck_dip > 0 and cy < 0:
                factor = abs(cy) if collar_style == "v_neck" else ((-cy) ** 2)
                z_mod -= neck_dip * factor
            if 6.0 <= v_p6 <= 16.0:
                z_mod -= 0.025 * (sx ** 2)
            row_xyz.append((x, y, z_mod))
            row_uv.append(_pes6_uv(u_p6, v_p6))
        rings_xyz.append(row_xyz)
        rings_uv.append(row_uv)
    return _grid_to_mesh("shirt_torso", "shirt", rings_xyz, rings_uv)


def build_sleeve_mesh(side: str, sleeve_length: str = "short") -> MeshPart:
    """Left or right sleeve mapped to PES 6 v 160..252, u 0..195 or 195..389."""
    sign = -1.0 if side == "right_arm" else 1.0
    u_start, u_end = (0.0, 195.0) if side == "right_arm" else (195.0, 389.0)
    n_c = 28

    if sleeve_length == "long":
        length_steps = [
            (0.165, 1.445, 0.068, 0.082, 252.0),
            (0.220, 1.425, 0.078, 0.082, 240.0),
            (0.315, 1.335, 0.070, 0.070, 220.0),
            (0.415, 1.230, 0.062, 0.062, 200.0),
            (0.515, 1.120, 0.054, 0.054, 180.0),
            (0.605, 1.015, 0.047, 0.047, 160.0),
        ]
    elif sleeve_length == "tight":
        length_steps = [
            (0.165, 1.445, 0.064, 0.076, 252.0),
            (0.225, 1.420, 0.068, 0.070, 234.0),
            (0.295, 1.350, 0.062, 0.062, 210.0),
            (0.365, 1.275, 0.058, 0.058, 185.0),
            (0.430, 1.200, 0.055, 0.055, 160.0),
        ]
    else:  # "short"
        length_steps = [
            (0.165, 1.445, 0.068, 0.082, 252.0),
            (0.225, 1.420, 0.078, 0.082, 234.0),
            (0.300, 1.345, 0.074, 0.074, 210.0),
            (0.375, 1.265, 0.070, 0.070, 185.0),
            (0.445, 1.185, 0.066, 0.066, 160.0),
        ]

    ang = math.radians(42.0)
    up_x = sign * math.sin(ang)
    up_z = math.cos(ang)

    rings_xyz: List[List[Tuple[float, float, float]]] = []
    rings_uv: List[List[Tuple[float, float]]] = []
    for cx_abs, cz, r_up, r_y, v_p6 in length_steps:
        row_xyz = []
        row_uv = []
        cx = sign * cx_abs
        for i in range(n_c + 1):
            frac = i / float(n_c)
            u_p6 = u_start + frac * (u_end - u_start)
            phi = frac * 2.0 * math.pi
            d_up = -math.cos(phi) * r_up
            d_y = (-math.sin(phi) if side == "right_arm" else math.sin(phi)) * r_y
            x = cx + d_up * up_x
            y = d_y
            z = cz + d_up * up_z
            row_xyz.append((x, y, z))
            row_uv.append(_pes6_uv(u_p6, v_p6))
        rings_xyz.append(row_xyz)
        rings_uv.append(row_uv)
    return _grid_to_mesh(f"sleeve_{side}", "shirt", rings_xyz, rings_uv)


def build_shorts_leg_mesh(side: str) -> MeshPart:
    """One leg of PES 6 shorts (v 90..160; u 0..228 or 228..456)."""
    sign = -1.0 if side == "right_leg" else 1.0
    u_base = 0.0 if side == "right_leg" else 228.0
    leg_w = 228.0
    n_c = 28
    stations = [
        (0.955, 0.088, 0.118, 0.122, 90.0),
        (0.860, 0.105, 0.116, 0.124, 108.0),
        (0.750, 0.116, 0.108, 0.114, 128.0),
        (0.640, 0.120, 0.104, 0.108, 146.0),
        (0.565, 0.122, 0.102, 0.104, 160.0),
    ]
    rings_xyz: List[List[Tuple[float, float, float]]] = []
    rings_uv: List[List[Tuple[float, float]]] = []
    for z, cx_abs, rx, ry, v_p6 in stations:
        row_xyz = []
        row_uv = []
        cx = sign * cx_abs
        for i in range(n_c + 1):
            frac = i / float(n_c)
            u_p6 = u_base + frac * leg_w
            d = (u_p6 - (u_base + 42.0)) / leg_w
            phi = d * 2.0 * math.pi
            x = cx + sign * rx * math.cos(phi)
            y = -ry * math.sin(phi) if side == "right_leg" else ry * math.sin(phi)
            row_xyz.append((x, y, z))
            row_uv.append(_pes6_uv(u_p6, v_p6))
        rings_xyz.append(row_xyz)
        rings_uv.append(row_uv)
    return _grid_to_mesh(f"shorts_{side}", "shorts", rings_xyz, rings_uv)


def build_sock_mesh(side: str) -> MeshPart:
    """One PES 6 sock (u 389..512, v 160..208 or 208..256)."""
    sign = -1.0 if side == "right_leg" else 1.0
    v_start, v_end = (160.0, 208.0) if side == "right_leg" else (208.0, 256.0)
    n_c = 24
    stations = [
        (0.450, 0.118, 0.064, 0.066, 512.0),
        (0.360, 0.118, 0.068, 0.072, 482.0),
        (0.240, 0.116, 0.056, 0.060, 444.0),
        (0.140, 0.115, 0.046, 0.050, 412.0),
        (0.070, 0.115, 0.048, 0.065, 389.0),
    ]
    rings_xyz: List[List[Tuple[float, float, float]]] = []
    rings_uv: List[List[Tuple[float, float]]] = []
    for z, cx_abs, rx, ry, u_p6 in stations:
        row_xyz = []
        row_uv = []
        cx = sign * cx_abs
        for i in range(n_c + 1):
            frac = i / float(n_c)
            v_p6 = v_start + frac * (v_end - v_start)
            phi = frac * 2.0 * math.pi + math.pi
            x = cx + rx * math.sin(phi)
            y = -ry * math.cos(phi)
            row_xyz.append((x, y, z))
            row_uv.append(_pes6_uv(u_p6, v_p6))
        rings_xyz.append(row_xyz)
        rings_uv.append(row_uv)
    return _grid_to_mesh(f"sock_{side}", "socks", rings_xyz, rings_uv)


def build_all_kit_meshes(sleeve_length: str = "short", collar_style: str = "round") -> List[MeshPart]:
    return [
        build_shirt_torso_mesh(collar_style=collar_style),
        build_sleeve_mesh("right_arm", sleeve_length=sleeve_length),
        build_sleeve_mesh("left_arm", sleeve_length=sleeve_length),
        build_shorts_leg_mesh("right_leg"),
        build_shorts_leg_mesh("left_leg"),
        build_sock_mesh("right_leg"),
        build_sock_mesh("left_leg"),
    ]


def raycast_meshes(
    meshes: List[MeshPart],
    ray_origin: np.ndarray,
    ray_dir: np.ndarray,
) -> Optional[Tuple[str, float, float, float]]:
    """Möller–Trumbore ray-triangle intersection across visible MeshParts.

    Returns (part_group, u_pes6, v_pes6, distance) for the closest hit, or None.
    """
    best_t = float("inf")
    best_hit: Optional[Tuple[str, float, float, float]] = None
    eps = 1e-6

    for m in meshes:
        v0 = m.positions[m.indices[:, 0]]
        v1 = m.positions[m.indices[:, 1]]
        v2 = m.positions[m.indices[:, 2]]
        e1 = v1 - v0
        e2 = v2 - v0

        pvec = np.cross(ray_dir, e2)
        det = np.einsum("ij,ij->i", e1, pvec)
        valid = np.abs(det) > eps
        if not np.any(valid):
            continue

        inv_det = np.zeros_like(det)
        inv_det[valid] = 1.0 / det[valid]

        tvec = ray_origin - v0
        bary_u = np.einsum("ij,ij->i", tvec, pvec) * inv_det
        valid &= (bary_u >= 0.0) & (bary_u <= 1.0)
        if not np.any(valid):
            continue

        qvec = np.cross(tvec, e1)
        bary_v = np.einsum("ij,ij->i", ray_dir[None, :] if ray_dir.ndim == 1 else ray_dir, qvec) * inv_det
        valid &= (bary_v >= 0.0) & ((bary_u + bary_v) <= 1.0)
        if not np.any(valid):
            continue

        t = np.einsum("ij,ij->i", e2, qvec) * inv_det
        valid &= t > eps
        if not np.any(valid):
            continue

        valid_idx = np.nonzero(valid)[0]
        min_local = valid_idx[int(np.argmin(t[valid_idx]))]
        t_val = float(t[min_local])
        if t_val < best_t:
            best_t = t_val
            bu = float(bary_u[min_local])
            bv = float(bary_v[min_local])
            bw = 1.0 - bu - bv
            tri = m.indices[min_local]
            uv_hit = bw * m.uvs[tri[0]] + bu * m.uvs[tri[1]] + bv * m.uvs[tri[2]]
            best_hit = (m.group, float(uv_hit[0] * 512.0), float(uv_hit[1] * 256.0), t_val)

    return best_hit


@dataclass
class _GLMeshBuffer:
    part: MeshPart
    vao: QOpenGLVertexArrayObject
    vbo: QOpenGLBuffer
    vertex_count: int


class Kit3DViewerWidget(QOpenGLWidget):
    """Interactive 3D Kit viewport with KitLab6-style orbit, focus modes, 3D brush, and sticker drag."""

    uvClicked = Signal(str, float, float)  # (part_group, u_pes6, v_pes6)
    uvDragged = Signal(str, float, float)  # (part_group, u_pes6, v_pes6)
    uvReleased = Signal()

    FOCUS_PRESETS: Dict[str, Tuple[Tuple[float, float, float], float]] = {
        "shirt": ((0.0, 0.0, 1.27), 1.18),
        "shorts": ((0.0, 0.0, 0.76), 0.85),
        "socks": ((0.0, 0.0, 0.26), 0.78),
        "full": ((0.0, 0.0, 0.84), 2.15),
    }

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setMinimumSize(360, 420)
        self.setMouseTracking(True)

        self._focus_mode: str = "shirt"  # "shirt" | "shorts" | "socks" | "full"
        self._sleeve_length: str = "short"  # "short" | "tight" | "long"
        self._collar_style: str = "round"  # "round" | "v_neck" | "polo"
        self._interaction_mode: str = "orbit"  # "orbit" | "paint" | "stamp"

        # Camera spherical coordinates (yaw=0 faces -Y front)
        self._yaw: float = 0.0
        self._pitch: float = 12.0
        self._distance: float = 1.18
        self._target: Tuple[float, float, float] = (0.0, 0.0, 1.27)

        self._last_pos: Optional[QPoint] = None
        self._orbiting: bool = False
        self._painting: bool = False

        self._meshes: List[MeshPart] = build_all_kit_meshes(self._sleeve_length, self._collar_style)
        self._gl_buffers: List[_GLMeshBuffer] = []
        self._meshes_dirty: bool = True

        self._program: Optional[QOpenGLShaderProgram] = None
        self._texture: Optional[QOpenGLTexture] = None
        self._pending_image: Optional[Image.Image] = None

        self._grid_vao: Optional[QOpenGLVertexArrayObject] = None
        self._grid_vbo: Optional[QOpenGLBuffer] = None
        self._grid_vert_count: int = 0

    # ------------------------------------------------------------------ Public API
    def set_focus_mode(self, mode: str):
        if mode not in self.FOCUS_PRESETS:
            mode = "full"
        self._focus_mode = mode
        tgt, dist = self.FOCUS_PRESETS[mode]
        self._target = tgt
        self._distance = dist
        self.update()

    def set_camera_angle(self, yaw: float, pitch: float = 12.0):
        self._yaw = yaw
        self._pitch = pitch
        self.update()

    def set_kit_geometry(self, sleeve_length: str, collar_style: str):
        if sleeve_length != self._sleeve_length or collar_style != self._collar_style:
            self._sleeve_length = sleeve_length
            self._collar_style = collar_style
            self._meshes = build_all_kit_meshes(sleeve_length, collar_style)
            self._meshes_dirty = True
            self.update()

    def set_interaction_mode(self, mode: str):
        self._interaction_mode = mode
        if mode == "paint":
            self.setCursor(Qt.CursorShape.CrossCursor)
        elif mode in ("stamp", "select"):
            self.setCursor(Qt.CursorShape.PointingHandCursor)
        else:
            self.setCursor(Qt.CursorShape.OpenHandCursor)

    def set_texture_image(self, img: Image.Image):
        self._pending_image = img.convert("RGBA")
        self.update()

    # ------------------------------------------------------------------ OpenGL Lifecycle
    def initializeGL(self):
        gl = self.context().functions()
        gl.glClearColor(0.08, 0.10, 0.13, 1.0)
        gl.glEnable(0x0B71)  # GL_DEPTH_TEST
        gl.glEnable(0x0BE2)  # GL_BLEND
        gl.glBlendFunc(0x0302, 0x0303)  # GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA

        prog = QOpenGLShaderProgram(self)
        prog.addShaderFromSourceCode(QOpenGLShader.ShaderTypeBit.Vertex, VERT_SHADER)
        prog.addShaderFromSourceCode(QOpenGLShader.ShaderTypeBit.Fragment, FRAG_SHADER)
        prog.link()
        self._program = prog

        self._build_grid_buffer()
        self._upload_mesh_buffers()

    def _build_grid_buffer(self):
        lines: List[float] = []
        extent = 1.2
        step = 0.2
        n = int(round(extent / step))
        for i in range(-n, n + 1):
            c = i * step
            # Line along X
            lines.extend([-extent, c, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0])
            lines.extend([extent, c, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0])
            # Line along Y
            lines.extend([c, -extent, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0])
            lines.extend([c, extent, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0])

        arr = np.array(lines, dtype=np.float32)
        self._grid_vert_count = len(arr) // 8

        vao = QOpenGLVertexArrayObject(self)
        vao.create()
        vao.bind()

        vbo = QOpenGLBuffer(QOpenGLBuffer.Type.VertexBuffer)
        vbo.create()
        vbo.bind()
        vbo.allocate(arr.tobytes(), arr.nbytes)

        stride = 8 * 4
        assert self._program is not None
        self._program.bind()
        self._program.enableAttributeArray(0)
        self._program.setAttributeBuffer(0, 0x1406, 0, 3, stride)
        self._program.enableAttributeArray(1)
        self._program.setAttributeBuffer(1, 0x1406, 3 * 4, 3, stride)
        self._program.enableAttributeArray(2)
        self._program.setAttributeBuffer(2, 0x1406, 6 * 4, 2, stride)
        self._program.release()

        vao.release()
        vbo.release()
        self._grid_vao = vao
        self._grid_vbo = vbo

    def _upload_mesh_buffers(self):
        for buf in self._gl_buffers:
            buf.vao.destroy()
            buf.vbo.destroy()
        self._gl_buffers.clear()

        for part in self._meshes:
            flat_idx = part.indices.ravel()
            pos_exp = part.positions[flat_idx]
            norm_exp = part.normals[flat_idx]
            uv_exp = part.uvs[flat_idx]
            interleaved = np.hstack([pos_exp, norm_exp, uv_exp]).astype(np.float32)

            vao = QOpenGLVertexArrayObject(self)
            vao.create()
            vao.bind()

            vbo = QOpenGLBuffer(QOpenGLBuffer.Type.VertexBuffer)
            vbo.create()
            vbo.bind()
            vbo.allocate(interleaved.tobytes(), interleaved.nbytes)

            stride = 8 * 4
            assert self._program is not None
            self._program.bind()
            self._program.enableAttributeArray(0)
            self._program.setAttributeBuffer(0, 0x1406, 0, 3, stride)
            self._program.enableAttributeArray(1)
            self._program.setAttributeBuffer(1, 0x1406, 3 * 4, 3, stride)
            self._program.enableAttributeArray(2)
            self._program.setAttributeBuffer(2, 0x1406, 6 * 4, 2, stride)
            self._program.release()

            vao.release()
            vbo.release()
            self._gl_buffers.append(_GLMeshBuffer(part=part, vao=vao, vbo=vbo, vertex_count=len(flat_idx)))

        self._meshes_dirty = False

    def _sync_texture(self):
        if self._pending_image is None:
            return
        im = self._pending_image
        self._pending_image = None
        data = im.tobytes("raw", "RGBA")
        qimg = QImage(data, im.width, im.height, im.width * 4, QImage.Format.Format_RGBA8888).copy()
        if self._texture is not None:
            self._texture.destroy()
        tex = QOpenGLTexture(qimg)
        tex.setMinificationFilter(QOpenGLTexture.Filter.LinearMipMapLinear)
        tex.setMagnificationFilter(QOpenGLTexture.Filter.Linear)
        tex.setWrapMode(QOpenGLTexture.WrapMode.ClampToEdge)
        self._texture = tex

    def _camera_matrices(self) -> Tuple[QMatrix4x4, QMatrix4x4, QVector3D]:
        w = max(1, self.width())
        h = max(1, self.height())
        proj = QMatrix4x4()
        proj.perspective(38.0, w / float(h), 0.05, 30.0)

        yr = math.radians(self._yaw)
        pr = math.radians(self._pitch)
        tx, ty, tz = self._target
        cx = tx + self._distance * math.cos(pr) * math.sin(yr)
        cy = ty - self._distance * math.cos(pr) * math.cos(yr)
        cz = tz + self._distance * math.sin(pr)

        cam_pos = QVector3D(cx, cy, cz)
        view = QMatrix4x4()
        view.lookAt(cam_pos, QVector3D(tx, ty, tz), QVector3D(0.0, 0.0, 1.0))
        return proj, view, cam_pos

    def _visible_meshes(self) -> List[MeshPart]:
        if self._focus_mode == "full":
            return self._meshes
        return [m for m in self._meshes if m.group == self._focus_mode]

    def paintGL(self):
        if self._program is None:
            return
        if self._meshes_dirty:
            self._upload_mesh_buffers()
        self._sync_texture()

        gl = self.context().functions()
        gl.glClear(0x4000 | 0x0100)  # COLOR_BUFFER_BIT | DEPTH_BUFFER_BIT

        proj, view, cam_pos = self._camera_matrices()
        model = QMatrix4x4()
        mvp = proj * view * model

        self._program.bind()
        self._program.setUniformValue("u_mvp", mvp)
        self._program.setUniformValue("u_model", model)
        self._program.setUniformValue("u_cam_pos", cam_pos)

        # Draw floor grid
        if self._grid_vao is not None:
            self._program.setUniformValue("u_is_grid", 1)
            self._grid_vao.bind()
            gl.glDrawArrays(0x0001, 0, self._grid_vert_count)  # GL_LINES
            self._grid_vao.release()

        # Draw visible garment meshes
        if self._texture is not None:
            self._program.setUniformValue("u_is_grid", 0)
            self._texture.bind(0)
            self._program.setUniformValue("u_tex", 0)

            for buf in self._gl_buffers:
                if self._focus_mode != "full" and buf.part.group != self._focus_mode:
                    continue
                buf.vao.bind()
                gl.glDrawArrays(0x0004, 0, buf.vertex_count)  # GL_TRIANGLES
                buf.vao.release()

            self._texture.release()

        self._program.release()

    # ------------------------------------------------------------------ Mouse & Raycast
    def _pick_uv(self, pos: QPoint) -> Optional[Tuple[str, float, float]]:
        w = max(1, self.width())
        h = max(1, self.height())
        ndc_x = (2.0 * pos.x() / float(w)) - 1.0
        ndc_y = 1.0 - (2.0 * pos.y() / float(h))

        proj, view, _ = self._camera_matrices()
        inv_pv, ok = (proj * view).inverted()
        if not ok:
            return None

        near_pt = inv_pv.map(QVector3D(ndc_x, ndc_y, -1.0))
        far_pt = inv_pv.map(QVector3D(ndc_x, ndc_y, 1.0))
        ro = np.array([near_pt.x(), near_pt.y(), near_pt.z()], dtype=np.float32)
        rd_vec = far_pt - near_pt
        rd_vec.normalize()
        rd = np.array([rd_vec.x(), rd_vec.y(), rd_vec.z()], dtype=np.float32)

        hit = raycast_meshes(self._visible_meshes(), ro, rd)
        if hit is None:
            return None
        return hit[0], hit[1], hit[2]

    def fallback_to_orbit(self):
        """Allow parent widget to fall back to camera orbit when a select-click misses all stickers."""
        self._painting = False
        self._orbiting = True

    def mousePressEvent(self, event: QMouseEvent):
        self._last_pos = event.position().toPoint()
        btn = event.button()
        if btn in (Qt.MouseButton.RightButton, Qt.MouseButton.MiddleButton) or (
            btn == Qt.MouseButton.LeftButton and self._interaction_mode == "orbit"
        ):
            self._orbiting = True
            return

        if btn == Qt.MouseButton.LeftButton and self._interaction_mode in ("paint", "stamp", "select"):
            picked = self._pick_uv(self._last_pos)
            if picked is not None:
                part_group, u_p6, v_p6 = picked
                if self._interaction_mode in ("paint", "select"):
                    self._painting = True
                self.uvClicked.emit(part_group, u_p6, v_p6)
            elif self._interaction_mode == "select":
                # Clicking empty space orbits camera naturally
                self._orbiting = True

    def mouseMoveEvent(self, event: QMouseEvent):
        pos = event.position().toPoint()
        if self._orbiting and self._last_pos is not None:
            dx = pos.x() - self._last_pos.x()
            dy = pos.y() - self._last_pos.y()
            self._yaw = (self._yaw - dx * 0.55) % 360.0
            self._pitch = max(-65.0, min(75.0, self._pitch + dy * 0.45))
            self._last_pos = pos
            self.update()
            return

        if self._painting and self._interaction_mode in ("paint", "select"):
            picked = self._pick_uv(pos)
            if picked is not None:
                part_group, u_p6, v_p6 = picked
                self.uvDragged.emit(part_group, u_p6, v_p6)
        self._last_pos = pos

    def mouseReleaseEvent(self, event: QMouseEvent):
        was_painting = self._painting
        self._orbiting = False
        self._painting = False
        self._last_pos = None
        if was_painting:
            self.uvReleased.emit()

    def wheelEvent(self, event: QWheelEvent):
        delta = event.angleDelta().y() / 120.0
        self._distance = max(0.35, min(4.5, self._distance * (0.90 ** delta)))
        self.update()
