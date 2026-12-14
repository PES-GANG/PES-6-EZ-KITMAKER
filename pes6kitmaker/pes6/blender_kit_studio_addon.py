"""Blender 4.x / 5.x simplified Kit Studio launched by PES 6: OTPE.

Builds ONLY the active garment (Shirt, Shorts, Socks, or ALL) mapped 1:1 onto its dedicated
human-readable 2D template, switches directly into the Texture Paint workspace, fits the
2D template on the left Image Editor, and zooms/activates Texture Paint on the right 3D Viewport.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from bpy_extras.io_utils import ImportHelper
from bpy.props import StringProperty
from mathutils import Euler


_ARG_TEX_PATH = ""
_ARG_SLEEVE_LEN = "short"
_ARG_FOCUS_PART = "PES6_Shirt"
_ARG_AUTO_QUIT = False

BLENDER_LAYOUTS = {
    "PES6_Shirt": (
        1600.0,
        1400.0,
        {
            "front": (60.0, 76.0, 770.0, 836.0),
            "back": (830.0, 76.0, 1540.0, 836.0),
            "sleeve_l": (130.0, 916.0, 700.0, 1360.0),
            "sleeve_r": (900.0, 916.0, 1470.0, 1360.0),
        },
    ),
    "PES6_Shorts": (
        1200.0,
        900.0,
        {
            "shorts_r": (80.0, 90.0, 560.0, 830.0),
            "shorts_l": (640.0, 90.0, 1120.0, 830.0),
        },
    ),
    "PES6_Socks": (
        1200.0,
        900.0,
        {
            "sock_r": (110.0, 90.0, 550.0, 830.0),
            "sock_l": (650.0, 90.0, 1090.0, 830.0),
        },
    ),
    "ALL": (
        2048.0,
        1536.0,
        {
            "front": (64.0, 88.0, 960.0, 868.0),
            "back": (1088.0, 88.0, 1984.0, 868.0),
            "sleeve_l": (64.0, 964.0, 480.0, 1464.0),
            "sleeve_r": (544.0, 964.0, 960.0, 1464.0),
            "shorts_r": (1088.0, 964.0, 1288.0, 1464.0),
            "shorts_l": (1304.0, 964.0, 1504.0, 1464.0),
            "sock_r": (1568.0, 964.0, 1768.0, 1464.0),
            "sock_l": (1784.0, 964.0, 1984.0, 1464.0),
        },
    ),
}

BLENDER_INNER_SPAN = {
    "front": (0.12, 0.04, 0.88, 0.97),
    "back": (0.12, 0.04, 0.88, 0.97),
    "sleeve_l": (0.10, 0.06, 0.90, 0.95),
    "sleeve_r": (0.10, 0.06, 0.90, 0.95),
    "shorts_r": (0.08, 0.05, 0.92, 0.95),
    "shorts_l": (0.08, 0.05, 0.92, 0.95),
    "sock_r": (0.12, 0.05, 0.88, 0.95),
    "sock_l": (0.12, 0.05, 0.88, 0.95),
}


def _parse_args():
    global _ARG_TEX_PATH, _ARG_SLEEVE_LEN, _ARG_FOCUS_PART, _ARG_AUTO_QUIT
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1 :]
        if len(args) >= 1:
            _ARG_TEX_PATH = args[0]
        if len(args) >= 2 and args[1] in ("short", "tight", "long"):
            _ARG_SLEEVE_LEN = args[1]
        if len(args) >= 3 and args[2] in ("PES6_Shirt", "PES6_Shorts", "PES6_Socks", "ALL"):
            _ARG_FOCUS_PART = args[2]
        if "--verify-gui" in args:
            _ARG_AUTO_QUIT = True


def _box_uv(focus_part: str, key: str, tx: float, ty: float):
    """Map [0..1] garment UV into the exact inner span of `key` inside `BLENDER_LAYOUTS[focus_part]`."""
    tw, th, boxes = BLENDER_LAYOUTS[focus_part]
    x0, y0, x1, y1 = boxes[key]
    nx0, ny0, nx1, ny1 = BLENDER_INNER_SPAN[key]
    nx = nx0 + tx * (nx1 - nx0)
    ny = ny0 + ty * (ny1 - ny0)
    px = x0 + nx * (x1 - x0)
    py = y0 + ny * (y1 - y0)
    return (px / tw, 1.0 - (py / th))


def _append_grid_to_bm(bm, uv_layer, rings_xyz, rings_uv):
    rows = len(rings_xyz)
    cols = len(rings_xyz[0])
    verts = [[bm.verts.new(rings_xyz[r][c]) for c in range(cols)] for r in range(rows)]
    bm.verts.ensure_lookup_table()
    for r in range(rows - 1):
        for c in range(cols - 1):
            try:
                f = bm.faces.new((verts[r][c], verts[r][c + 1], verts[r + 1][c + 1], verts[r + 1][c]))
                f.smooth = True
                uvs = (
                    rings_uv[r][c],
                    rings_uv[r][c + 1],
                    rings_uv[r + 1][c + 1],
                    rings_uv[r + 1][c],
                )
                for loop, uv in zip(f.loops, uvs):
                    loop[uv_layer].uv = uv
            except ValueError:
                pass


def _finalize_bm_object(name: str, bm, material):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(material)
    return obj


def _build_polera(material, focus_part: str, sleeve_length: str = "short"):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Torso with inward collar lip (first ring) and inward bottom hem (last ring) for in-game thickness
    stations = [
        (1.545, 0.080, 0.074, 0.0, 0.000, 0.024),   # inner collar lip
        (1.568, 0.094, 0.086, 0.5, 0.000, 0.028),   # collar top
        (1.538, 0.100, 0.090, 3.5, 0.000, 0.024),   # collar base
        (1.512, 0.184, 0.112, 9.0, 0.006, 0.012),   # upper shoulder
        (1.460, 0.226, 0.128, 17.0, 0.014, 0.003),  # deltoid / upper chest
        (1.375, 0.214, 0.136, 30.0, 0.020, 0.000),  # chest
        (1.275, 0.194, 0.126, 45.0, 0.012, 0.000),  # mid torso
        (1.165, 0.184, 0.120, 61.0, 0.004, 0.000),  # waist
        (1.045, 0.192, 0.124, 77.0, 0.002, 0.000),  # hip
        (0.938, 0.198, 0.128, 89.5, 0.000, 0.000),  # shirt hem
        (0.946, 0.186, 0.118, 90.0, 0.000, 0.000),  # inner hem lip
    ]

    n_half = 24
    for box_key, a_start, a_end in (("front", 0.0, 256.0), ("back", 256.0, 512.0)):
        rings_xyz, rings_uv = [], []
        for z, rx, ry, v_p6, chest_bump, neck_dip in stations:
            ty = v_p6 / 90.0
            row_xyz, row_uv = [], []
            for i in range(n_half + 1):
                tx = i / float(n_half)
                a = a_start + tx * (a_end - a_start)
                u_p6 = (a + 29.5) % 512.0
                theta = ((u_p6 - 157.5) / 512.0) * (2.0 * math.pi)
                sx, cy = math.sin(theta), -math.cos(theta)
                x, y = rx * sx, ry * cy
                if cy < 0:
                    y -= chest_bump * ((-cy) ** 2)
                z_mod = z - (neck_dip * ((-cy) ** 2) if neck_dip > 0 and cy < 0 else 0.0)
                if 6.0 <= v_p6 <= 17.0:
                    z_mod -= 0.016 * (sx ** 2)
                row_xyz.append((x, y, z_mod))
                row_uv.append(_box_uv(focus_part, box_key, tx, ty))
            rings_xyz.append(row_xyz)
            rings_uv.append(row_uv)
        _append_grid_to_bm(bm, uv_layer, rings_xyz, rings_uv)

    # Sleeves angled in natural PES 6 in-game athletic pose (~52 deg downward) with inward cuff lip
    if sleeve_length == "long":
        steps = [
            (0.175, 1.450, 0.072, 0.084, 252.0),
            (0.225, 1.410, 0.078, 0.082, 240.0),
            (0.305, 1.295, 0.068, 0.068, 220.0),
            (0.385, 1.175, 0.060, 0.060, 200.0),
            (0.465, 1.055, 0.052, 0.052, 180.0),
            (0.530, 0.955, 0.046, 0.046, 160.5),
            (0.522, 0.965, 0.039, 0.039, 160.0),
        ]
    elif sleeve_length == "tight":
        steps = [
            (0.175, 1.450, 0.068, 0.078, 252.0),
            (0.225, 1.410, 0.068, 0.070, 234.0),
            (0.285, 1.325, 0.062, 0.062, 210.0),
            (0.345, 1.240, 0.057, 0.057, 185.0),
            (0.395, 1.165, 0.054, 0.054, 160.5),
            (0.388, 1.174, 0.047, 0.047, 160.0),
        ]
    else:
        steps = [
            (0.175, 1.450, 0.072, 0.084, 252.0),
            (0.225, 1.410, 0.078, 0.082, 234.0),
            (0.290, 1.318, 0.074, 0.074, 210.0),
            (0.350, 1.228, 0.070, 0.070, 185.0),
            (0.405, 1.148, 0.067, 0.067, 160.5),
            (0.398, 1.158, 0.058, 0.058, 160.0),
        ]

    ang = math.radians(52.0)
    for side, box_key in (("right_arm", "sleeve_r"), ("left_arm", "sleeve_l")):
        sign = -1.0 if side == "right_arm" else 1.0
        up_x, up_z = sign * math.sin(ang), math.cos(ang)
        n_c = 28
        s_xyz, s_uv = [], []
        for cx_abs, cz, r_up, r_y, v_p6 in steps:
            ty = 1.0 - (v_p6 - 160.0) / 92.0
            row_xyz, row_uv = [], []
            cx = sign * cx_abs
            for i in range(n_c + 1):
                tx = i / float(n_c)
                phi = tx * 2.0 * math.pi
                d_up = -math.cos(phi) * r_up
                d_y = (-math.sin(phi) if side == "right_arm" else math.sin(phi)) * r_y
                row_xyz.append((cx + d_up * up_x, d_y, cz + d_up * up_z))
                row_uv.append(_box_uv(focus_part, box_key, tx, ty))
            s_xyz.append(row_xyz)
            s_uv.append(row_uv)
        _append_grid_to_bm(bm, uv_layer, s_xyz, s_uv)

    return _finalize_bm_object("PES6_Shirt", bm, material)


def _build_short(material, focus_part: str):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Continuous waistband + hip wrap so shorts look unified in-game
    waist_stations = [
        (0.962, 0.194, 0.128, 90.0),
        (0.915, 0.200, 0.132, 97.0),
        (0.865, 0.204, 0.134, 105.0),
    ]
    n_w = 32
    w_xyz, w_uv = [], []
    for z, rx, ry, v_p6 in waist_stations:
        ty = (v_p6 - 90.0) / 70.0
        row_xyz, row_uv = [], []
        for i in range(n_w + 1):
            frac = i / float(n_w)
            theta = frac * 2.0 * math.pi
            x = rx * math.sin(theta)
            y = -ry * math.cos(theta)
            box_key = "shorts_r" if x <= 0.0 else "shorts_l"
            tx = 0.5 + 0.4 * math.sin(theta)
            row_xyz.append((x, y, z))
            row_uv.append(_box_uv(focus_part, box_key, tx, ty))
        w_xyz.append(row_xyz)
        w_uv.append(row_uv)
    _append_grid_to_bm(bm, uv_layer, w_xyz, w_uv)

    stations = [
        (0.875, 0.095, 0.114, 0.124, 104.0),
        (0.775, 0.112, 0.112, 0.120, 122.0),
        (0.665, 0.118, 0.108, 0.114, 142.0),
        (0.560, 0.120, 0.105, 0.110, 159.5),
        (0.570, 0.120, 0.096, 0.100, 160.0),  # inward hem lip
    ]
    n_c = 28
    for side, box_key in (("right_leg", "shorts_r"), ("left_leg", "shorts_l")):
        sign = -1.0 if side == "right_leg" else 1.0
        u_base = 0.0 if side == "right_leg" else 228.0
        rings_xyz, rings_uv = [], []
        for z, cx_abs, rx, ry, v_p6 in stations:
            ty = (v_p6 - 90.0) / 70.0
            row_xyz, row_uv = [], []
            cx = sign * cx_abs
            for i in range(n_c + 1):
                tx = i / float(n_c)
                u_p6 = u_base + ((42.0 + (tx - 0.5) * 228.0) % 228.0)
                phi = ((u_p6 - (u_base + 42.0)) / 228.0) * 2.0 * math.pi
                x = cx + sign * rx * math.cos(phi)
                y = -ry * math.sin(phi) if side == "right_leg" else ry * math.sin(phi)
                row_xyz.append((x, y, z))
                row_uv.append(_box_uv(focus_part, box_key, tx, ty))
            rings_xyz.append(row_xyz)
            rings_uv.append(row_uv)
        _append_grid_to_bm(bm, uv_layer, rings_xyz, rings_uv)
    return _finalize_bm_object("PES6_Shorts", bm, material)


def _build_medias(material, focus_part: str):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    # Anatomical calf + elastic fold + ankle + foot bridge to boot
    stations = [
        (0.452, 0.118, 0.058, 0.060, 512.0, 0.000),  # inner top cuff
        (0.464, 0.118, 0.066, 0.068, 509.0, 0.000),  # elastic top fold
        (0.365, 0.118, 0.070, 0.076, 480.0, 0.008),  # calf bulge
        (0.245, 0.116, 0.056, 0.060, 444.0, 0.004),  # lower calf
        (0.135, 0.115, 0.045, 0.049, 412.0, 0.000),  # ankle
        (0.060, 0.115, 0.047, 0.064, 389.0, -0.015), # foot/shoe line
    ]
    n_c = 24
    for side, box_key in (("right_leg", "sock_r"), ("left_leg", "sock_l")):
        sign = -1.0 if side == "right_leg" else 1.0
        rings_xyz, rings_uv = [], []
        for z, cx_abs, rx, ry, u_p6, y_off in stations:
            ty = (512.0 - u_p6) / 123.0
            row_xyz, row_uv = [], []
            cx = sign * cx_abs
            for i in range(n_c + 1):
                tx = i / float(n_c)
                phi = tx * 2.0 * math.pi + math.pi
                row_xyz.append((cx + rx * math.sin(phi), -ry * math.cos(phi) + y_off, z))
                row_uv.append(_box_uv(focus_part, box_key, tx, ty))
            rings_xyz.append(row_xyz)
            rings_uv.append(row_uv)
        _append_grid_to_bm(bm, uv_layer, rings_xyz, rings_uv)
    return _finalize_bm_object("PES6_Socks", bm, material)


def _build_mannequin(focus_part: str, sleeve_length: str = "short"):
    """Build a non-selectable matte player mannequin for PES 6 in-game visual context."""
    mat = bpy.data.materials.new("PES6_Mannequin_Mat")
    if not mat.use_nodes:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.16, 0.18, 0.22, 1.0)
        if "Roughness" in bsdf.inputs:
            bsdf.inputs["Roughness"].default_value = 0.90

    bm = bmesh.new()

    def add_limb_tube(rings_xyz):
        rows = len(rings_xyz)
        cols = len(rings_xyz[0])
        verts = [[bm.verts.new(rings_xyz[r][c]) for c in range(cols)] for r in range(rows)]
        for r in range(rows - 1):
            for c in range(cols - 1):
                try:
                    f = bm.faces.new((verts[r][c], verts[r][c + 1], verts[r + 1][c + 1], verts[r + 1][c]))
                    f.smooth = True
                except ValueError:
                    pass

    def make_circle_ring(cx, cy, cz, rx, ry, n=20):
        return [(cx + rx * math.cos(2 * math.pi * i / n), cy + ry * math.sin(2 * math.pi * i / n), cz) for i in range(n + 1)]

    if focus_part in ("PES6_Shirt", "ALL"):
        # Neck & stylized athletic head
        neck_head = [
            make_circle_ring(0, 0.005, 1.50, 0.064, 0.062),
            make_circle_ring(0, 0.005, 1.60, 0.058, 0.056),
            make_circle_ring(0, -0.005, 1.67, 0.084, 0.098),
            make_circle_ring(0, -0.008, 1.74, 0.092, 0.106),
            make_circle_ring(0, 0.000, 1.81, 0.072, 0.084),
            make_circle_ring(0, 0.005, 1.84, 0.015, 0.015),
        ]
        add_limb_tube(neck_head)

        # Arms below sleeves (if not long sleeves)
        if sleeve_length != "long":
            ang = math.radians(52.0)
            for sign in (-1.0, 1.0):
                up_x, up_z = sign * math.sin(ang), math.cos(ang)
                arm_steps = [
                    (0.36, 1.21, 0.048),
                    (0.45, 1.08, 0.042),
                    (0.53, 0.96, 0.035),
                    (0.57, 0.89, 0.038),
                ]
                arm_rings = []
                for cx_abs, cz, rad in arm_steps:
                    cx = sign * cx_abs
                    arm_rings.append([
                        (cx - math.cos(2 * math.pi * i / 16) * rad * up_x,
                         math.sin(2 * math.pi * i / 16) * rad,
                         cz - math.cos(2 * math.pi * i / 16) * rad * up_z)
                        for i in range(17)
                    ])
                add_limb_tube(arm_rings)

    if focus_part in ("PES6_Shorts", "PES6_Socks", "ALL"):
        # Thighs / knees connecting shorts to socks
        for sign in (-1.0, 1.0):
            cx = sign * 0.118
            leg_rings = [
                make_circle_ring(cx, 0, 0.62, 0.076, 0.080),
                make_circle_ring(cx, 0, 0.50, 0.064, 0.068),
                make_circle_ring(cx, 0, 0.43, 0.056, 0.058),
            ]
            add_limb_tube(leg_rings)

    if focus_part in ("PES6_Socks", "ALL"):
        # Stylized football boots at bottom
        for sign in (-1.0, 1.0):
            cx = sign * 0.115
            boot_rings = [
                make_circle_ring(cx, -0.01, 0.075, 0.046, 0.066),
                make_circle_ring(cx, -0.045, 0.045, 0.050, 0.105),
                make_circle_ring(cx, -0.050, 0.010, 0.052, 0.112),
                make_circle_ring(cx, -0.050, 0.005, 0.010, 0.020),
            ]
            add_limb_tube(boot_rings)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("PES6_Mannequin")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("PES6_Mannequin", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.hide_select = True
    return obj


def _setup_material(tex_path: Path):
    mat = bpy.data.materials.new("PES6_Kit_Material")
    if not mat.use_nodes:
        mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    out_node.location = (300, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    if "Roughness" in bsdf.inputs:
        bsdf.inputs["Roughness"].default_value = 0.85
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.15

    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.location = (-340, 0)
    if tex_path.exists():
        img = bpy.data.images.load(str(tex_path), check_existing=True)
    else:
        img = bpy.data.images.new("template.png", width=1600, height=1400)
    tex_node.image = img

    nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat, img


def _focus_camera_on_part(area, target_name: str):
    presets = {
        "PES6_Shirt": ((0.0, 0.0, 1.27), 1.15),
        "PES6_Shorts": ((0.0, 0.0, 0.76), 0.85),
        "PES6_Socks": ((0.0, 0.0, 0.26), 0.78),
        "ALL": ((0.0, 0.0, 0.84), 2.25),
    }
    loc, dist = presets.get(target_name, presets["PES6_Shirt"])
    space = area.spaces.active
    r3d = space.region_3d
    if r3d is not None:
        r3d.view_perspective = "PERSP"
        r3d.view_location = loc
        r3d.view_distance = dist
        r3d.view_rotation = Euler((math.radians(82.0), 0.0, 0.0), "XYZ").to_quaternion()


# ------------------------------------------------------------------ Simplified Sidebar Panel & Operators
class PES6_OT_LoadStencilPNG(bpy.types.Operator, ImportHelper):
    bl_idname = "pes6kit.load_stencil_png"
    bl_label = "Load PNG (Stencil)"
    filter_glob: StringProperty(default="*.png;*.webp;*.jpg;*.jpeg", options={"HIDDEN"})

    def execute(self, context):
        img = bpy.data.images.load(self.filepath, check_existing=True)
        tex = bpy.data.textures.get("PES6_Stencil_Tex") or bpy.data.textures.new("PES6_Stencil_Tex", type="IMAGE")
        tex.image = img

        ts = context.scene.tool_settings.image_paint
        brush = ts.brush
        if brush is not None:
            brush.texture_slot.texture = tex
            brush.texture_slot.map_mode = "STENCIL"
            brush.color = (1.0, 1.0, 1.0)
            brush.strength = 1.0
        self.report({"INFO"}, f"Stencil loaded: {Path(self.filepath).name}")
        return {"FINISHED"}


class PES6_OT_ClearStencil(bpy.types.Operator):
    bl_idname = "pes6kit.clear_stencil"
    bl_label = "Back to Normal Brush"

    def execute(self, context):
        ts = context.scene.tool_settings.image_paint
        brush = ts.brush
        if brush is not None:
            brush.texture_slot.texture = None
            brush.texture_slot.map_mode = "TILED"
        self.report({"INFO"}, "Normal brush enabled.")
        return {"FINISHED"}


class PES6_OT_CameraAngle(bpy.types.Operator):
    bl_idname = "pes6kit.camera_angle"
    bl_label = "Camera View"

    angle: StringProperty(default="front")

    def execute(self, context):
        for area in context.screen.areas:
            if area.type == "VIEW_3D":
                r3d = area.spaces.active.region_3d
                if r3d is not None:
                    r3d.view_perspective = "PERSP"
                    if self.angle == "back":
                        r3d.view_rotation = Euler((math.radians(82.0), 0.0, math.pi), "XYZ").to_quaternion()
                    elif self.angle == "shoulders":
                        r3d.view_location = (0.0, 0.0, 1.44)
                        r3d.view_distance = 0.92
                        r3d.view_rotation = Euler((math.radians(32.0), 0.0, 0.0), "XYZ").to_quaternion()
                    else:
                        r3d.view_location = (0.0, 0.0, 1.27)
                        r3d.view_distance = 1.15
                        r3d.view_rotation = Euler((math.radians(82.0), 0.0, 0.0), "XYZ").to_quaternion()
                break
        return {"FINISHED"}


class PES6_OT_ToggleMannequin(bpy.types.Operator):
    bl_idname = "pes6kit.toggle_mannequin"
    bl_label = "Show / Hide Mannequin"

    def execute(self, context):
        mq = bpy.data.objects.get("PES6_Mannequin")
        if mq is not None:
            hide = not mq.hide_viewport
            mq.hide_viewport = hide
            mq.hide_set(hide)
        return {"FINISHED"}


class PES6_OT_SaveToOTPE(bpy.types.Operator):
    bl_idname = "pes6kit.save_to_otpe"
    bl_label = "Save to OTPE"

    def execute(self, context):
        saved = 0
        for img in bpy.data.images:
            if img.filepath or img.name.lower().endswith(".png"):
                try:
                    img.save()
                    saved += 1
                except Exception:
                    pass
        self.report({"INFO"}, f"Saved ({saved} template) -> OTPE will reload the garment automatically.")
        return {"FINISHED"}


class PES6_PT_KitStudioPanel(bpy.types.Panel):
    bl_label = "PES 6: Kit Studio"
    bl_idname = "PES6_PT_kit_studio"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "PES 6 Kit"

    def draw(self, context):
        layout = self.layout

        if context.space_data and hasattr(context.space_data, "overlay"):
            box_g = layout.box()
            box_g.label(text="3D View:", icon="VIEW3D")
            row_cam = box_g.row(align=True)
            row_cam.operator("pes6kit.camera_angle", text="Front").angle = "front"
            row_cam.operator("pes6kit.camera_angle", text="Back").angle = "back"
            row_cam.operator("pes6kit.camera_angle", text="Hombros").angle = "shoulders"
            box_g.operator("pes6kit.toggle_mannequin", text="Show / Hide Mannequin", icon="ARMATURE_DATA")
            box_g.prop(context.space_data.overlay, "show_wireframes", text="Show Wireframe (Guides)")

        ts = context.scene.tool_settings.image_paint
        brush = ts.brush
        box_b = layout.box()
        box_b.label(text="1. Brush:", icon="BRUSH_DATA")
        if brush is not None:
            box_b.prop(brush, "color", text="Color")
            box_b.prop(brush, "size", text="Size")
            box_b.prop(brush, "strength", text="Opacity")
        box_b.prop(ts, "use_symmetry_x", text="Mirror Left / Right")

        box_s = layout.box()
        box_s.label(text="2. Stamp PNG (Logos):", icon="IMAGE_DATA")
        box_s.operator("pes6kit.load_stencil_png", text="Load PNG as Stencil...", icon="FILE_FOLDER")
        box_s.operator("pes6kit.clear_stencil", text="Remove Stencil (Normal Brush)", icon="X")
        if brush is not None and brush.texture_slot.texture is not None:
            col = box_s.column(align=True)
            col.label(text="PNG Controls:")
            col.label(text="• Right-Click + drag: Position")
            col.label(text="• Shift + Right-Click: Size")
            col.label(text="• Ctrl + Right-Click: Rotate")
            col.label(text="• Left-Click: Stamp in 3D")

        box_sv = layout.box()
        box_sv.label(text="3. Send to OTPE:", icon="EXPORT")
        row_sv = box_sv.row()
        row_sv.scale_y = 1.6
        row_sv.operator("pes6kit.save_to_otpe", text="Save to OTPE", icon="FILE_TICK")


_CLASSES = (
    PES6_OT_CameraAngle,
    PES6_OT_ToggleMannequin,
    PES6_OT_LoadStencilPNG,
    PES6_OT_ClearStencil,
    PES6_OT_SaveToOTPE,
    PES6_PT_KitStudioPanel,
)


def _configure_texture_paint_views(target_name: str, focus_part: str, sheet_img_name: str):
    wm = bpy.context.window_manager
    win = bpy.context.window or (wm.windows[0] if wm and wm.windows else None)
    if not win or not win.screen:
        return 0.1

    # Ensure we really switched to Texture Paint workspace
    if "Texture Paint" in bpy.data.workspaces and win.workspace.name != "Texture Paint":
        win.workspace = bpy.data.workspaces["Texture Paint"]
        return 0.15

    target_obj = bpy.data.objects.get(target_name)
    if target_obj is None and bpy.data.objects:
        target_obj = bpy.data.objects[0]
    sheet_img = bpy.data.images.get(sheet_img_name)

    if target_obj is not None:
        for ob in win.view_layer.objects:
            ob.select_set(False)
        target_obj.select_set(True)
        win.view_layer.objects.active = target_obj

    for area in win.screen.areas:
        if area.type == "IMAGE_EDITOR" and sheet_img is not None:
            space = area.spaces.active
            space.image = sheet_img
            space.mode = "PAINT"
            region = next((r for r in area.regions if r.type == "WINDOW"), None)
            if region is not None:
                try:
                    with bpy.context.temp_override(window=win, screen=win.screen, area=area, region=region):
                        bpy.ops.image.view_all(fit_view=True)
                except Exception:
                    pass
        elif area.type == "VIEW_3D":
            space = area.spaces.active
            space.shading.type = "SOLID"
            space.shading.light = "STUDIO"
            space.shading.color_type = "TEXTURE"
            space.shading.show_cavity = True
            space.shading.cavity_type = "BOTH"
            space.shading.cavity_ridge_factor = 1.2
            space.shading.cavity_valley_factor = 1.2
            space.show_region_ui = True
            space.show_region_toolbar = False
            space.show_region_header = True
            _focus_camera_on_part(area, focus_part)
            region = next((r for r in area.regions if r.type == "WINDOW"), None)
            if region is not None and target_obj is not None:
                try:
                    with bpy.context.temp_override(window=win, screen=win.screen, area=area, region=region):
                        win.view_layer.objects.active = target_obj
                        if target_obj.mode != "TEXTURE_PAINT":
                            bpy.ops.object.mode_set(mode="TEXTURE_PAINT")
                except Exception as exc:
                    print("MODE_SET_ERR:", exc)

    if _ARG_AUTO_QUIT:
        print(
            "VERIFY_GUI:",
            "workspace=", win.workspace.name,
            "obj_mode=", target_obj.mode if target_obj else None,
            "areas=", [a.type for a in win.screen.areas],
        )
        bpy.ops.wm.quit_blender()
    return None


def _switch_to_texture_paint_workspace(target_name: str, focus_part: str, sheet_img_name: str):
    wm = bpy.context.window_manager
    win = bpy.context.window or (wm.windows[0] if wm and wm.windows else None)
    if not win or not win.screen:
        return 0.1

    if "Texture Paint" in bpy.data.workspaces:
        win.workspace = bpy.data.workspaces["Texture Paint"]

    bpy.app.timers.register(
        lambda: _configure_texture_paint_views(target_name, focus_part, sheet_img_name),
        first_interval=0.20,
    )
    return None


def setup_studio_scene(tex_path: Path, sleeve_length: str = "short", focus_part: str = "PES6_Shirt"):
    bpy.ops.wm.read_factory_settings(use_empty=False)
    bpy.context.preferences.view.show_splash = False
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)

    for cls in _CLASSES:
        try:
            bpy.utils.register_class(cls)
        except Exception:
            pass

    if focus_part not in BLENDER_LAYOUTS:
        focus_part = "PES6_Shirt"

    mat, img = _setup_material(tex_path)
    created = []
    if focus_part in ("PES6_Shirt", "ALL"):
        created.append(_build_polera(mat, focus_part=focus_part, sleeve_length=sleeve_length))
    if focus_part in ("PES6_Shorts", "ALL"):
        created.append(_build_short(mat, focus_part=focus_part))
    if focus_part in ("PES6_Socks", "ALL"):
        created.append(_build_medias(mat, focus_part=focus_part))

    _build_mannequin(focus_part=focus_part, sleeve_length=sleeve_length)

    active_obj = created[0]
    for ob in bpy.data.objects:
        ob.select_set(False)
    active_obj.select_set(True)
    bpy.context.view_layer.objects.active = active_obj

    if not bpy.app.background:
        bpy.app.timers.register(
            lambda: _switch_to_texture_paint_workspace(active_obj.name, focus_part, img.name),
            first_interval=0.15,
        )


if __name__ == "__main__":
    _parse_args()
    setup_studio_scene(Path(_ARG_TEX_PATH), sleeve_length=_ARG_SLEEVE_LEN, focus_part=_ARG_FOCUS_PART)
