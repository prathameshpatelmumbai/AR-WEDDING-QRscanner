"""
Procedural Blender 3.4 3D Asset Generator for Indian Wedding WebAR
Generates stylized chibi Indian Groom, Bride, and Festive Party Popper GLBs
with PBR materials, embedded idle breathing/bob AnimationClips, and Draco compression.

Usage:
  "C:\Program Files\Blender Foundation\Blender 3.4\blender.exe" --background --python scripts/generate_assets.py
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_DIR = os.path.join(PROJECT_ROOT, "public", "models")


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(
    name,
    base_color,
    roughness=0.55,
    metallic=0.0,
    specular=0.4,
    emission=None,
    emission_strength=0.0,
    alpha=1.0,
    subsurface=0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular" in bsdf.inputs:
        bsdf.inputs["Specular"].default_value = specular
    if subsurface > 0 and "Subsurface" in bsdf.inputs:
        bsdf.inputs["Subsurface"].default_value = subsurface
        if "Subsurface Color" in bsdf.inputs:
            bsdf.inputs["Subsurface Color"].default_value = (0.95, 0.55, 0.45, 1.0)
    if emission is not None and "Emission" in bsdf.inputs:
        bsdf.inputs["Emission"].default_value = (*emission, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
    return mat


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def set_smooth(obj):
    if obj.type == "MESH":
        for p in obj.data.polygons:
            p.use_smooth = True


def add_empty(name, location=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.empty_display_size = 0.05
    empty.location = location
    bpy.context.collection.objects.link(empty)
    if parent is not None:
        empty.parent = parent
    return empty


def add_uv_sphere(
    name,
    location=(0, 0, 0),
    scale=(1, 1, 1),
    rotation=(0, 0, 0),
    radius=1.0,
    segments=16,
    ring_count=10,
    mat=None,
    parent=None,
):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=ring_count,
        radius=radius,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    set_smooth(obj)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def add_cylinder(
    name,
    location=(0, 0, 0),
    scale=(1, 1, 1),
    rotation=(0, 0, 0),
    radius=1.0,
    depth=1.0,
    vertices=16,
    mat=None,
    parent=None,
):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=depth,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    set_smooth(obj)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def add_cone(
    name,
    location=(0, 0, 0),
    scale=(1, 1, 1),
    rotation=(0, 0, 0),
    radius1=1.0,
    radius2=0.5,
    depth=1.0,
    vertices=18,
    mat=None,
    parent=None,
):
    bpy.ops.mesh.primitive_cone_add(
        vertices=vertices,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    set_smooth(obj)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def add_torus(
    name,
    location=(0, 0, 0),
    scale=(1, 1, 1),
    rotation=(0, 0, 0),
    major_radius=1.0,
    minor_radius=0.2,
    major_segments=18,
    minor_segments=8,
    mat=None,
    parent=None,
):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=major_segments,
        minor_segments=minor_segments,
        major_radius=major_radius,
        minor_radius=minor_radius,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    set_smooth(obj)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def add_pleated_skirt(
    name,
    location=(0, 0, 0),
    top_radius=0.14,
    bottom_radius=0.29,
    height=0.35,
    pleats=16,
    pleat_depth=0.018,
    rings=8,
    mat=None,
    parent=None,
):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    segs = pleats * 4
    ring_verts = []

    for r_idx in range(rings + 1):
        t = r_idx / rings  # 0 bottom, 1 top
        z = (t - 0.5) * height
        base_r = bottom_radius * (1.0 - t) + top_radius * t
        # Soft bell curve flare
        bell = 0.028 * math.sin(t * math.pi)
        pleat_amp = pleat_depth * (1.0 - 0.72 * t)
        verts = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            wave = math.cos(pleats * ang)
            rad = base_r + bell + pleat_amp * wave
            v = bm.verts.new((rad * math.cos(ang), rad * math.sin(ang), z))
            verts.append(v)
        ring_verts.append(verts)

    for r_idx in range(rings):
        for s in range(segs):
            s_next = (s + 1) % segs
            v1 = ring_verts[r_idx][s]
            v2 = ring_verts[r_idx][s_next]
            v3 = ring_verts[r_idx + 1][s_next]
            v4 = ring_verts[r_idx + 1][s]
            bm.faces.new((v1, v2, v3, v4))

    # Cap bottom and top
    bm.faces.new(list(reversed(ring_verts[0])))
    bm.faces.new(ring_verts[-1])

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    set_smooth(obj)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def add_smile_curve(name, location, width, depth, mat, parent):
    curve_data = bpy.data.curves.new(name + "_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = depth
    curve_data.bevel_resolution = 2

    spline = curve_data.splines.new("BEZIER")
    spline.bezier_points.add(2)
    pts = [
        (-width, 0.0, 0.012),
        (0.0, -0.014, -0.008),
        (width, 0.0, 0.012),
    ]
    for i, co in enumerate(pts):
        bp = spline.bezier_points[i]
        bp.co = co
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"

    obj = bpy.data.objects.new(name, curve_data)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    set_smooth(obj)
    assign_mat(obj, mat)
    obj.parent = parent
    return obj


def add_chibi_face(head_parent, skin_mat, hair_mat, eye_mat, white_mat, blush_mat, lip_mat, gold_mat, is_groom=True):
    # Main big chibi head (sphere slightly wider than tall)
    add_uv_sphere(
        "HeadMesh",
        location=(0, 0, 0.145),
        scale=(0.195, 0.182, 0.182),
        segments=28,
        ring_count=20,
        mat=skin_mat,
        parent=head_parent,
    )

    # Cute ears
    for side, sname in [(-1, "Ear_R"), (1, "Ear_L")]:
        add_uv_sphere(
            sname,
            location=(side * 0.19, 0.01, 0.135),
            scale=(0.036, 0.025, 0.048),
            segments=12,
            ring_count=10,
            mat=skin_mat,
            parent=head_parent,
        )

    # Cute tiny nose on -Y front
    add_uv_sphere(
        "Nose",
        location=(0, -0.184, 0.125),
        scale=(0.018, 0.022, 0.016),
        segments=12,
        ring_count=8,
        mat=skin_mat,
        parent=head_parent,
    )

    # Big glossy chibi eyes with double catchlights
    for side, sname in [(-1, "R"), (1, "L")]:
        ex = side * 0.072
        ey = -0.158
        ez = 0.155
        add_uv_sphere(
            f"Eye_{sname}",
            location=(ex, ey, ez),
            scale=(0.028, 0.018, 0.036),
            rotation=(0, 0, side * -0.18),
            segments=16,
            ring_count=12,
            mat=eye_mat,
            parent=head_parent,
        )
        # Main catchlight
        add_uv_sphere(
            f"EyeHighlight1_{sname}",
            location=(ex + 0.008, ey - 0.016, ez + 0.013),
            scale=(0.009, 0.007, 0.011),
            segments=10,
            ring_count=8,
            mat=white_mat,
            parent=head_parent,
        )
        # Secondary tiny catchlight
        add_uv_sphere(
            f"EyeHighlight2_{sname}",
            location=(ex - 0.007, ey - 0.015, ez - 0.012),
            scale=(0.005, 0.005, 0.006),
            segments=8,
            ring_count=6,
            mat=white_mat,
            parent=head_parent,
        )
        # Soft eyebrows
        add_uv_sphere(
            f"Brow_{sname}",
            location=(ex, -0.158, 0.205),
            scale=(0.028, 0.01, 0.007),
            rotation=(0, side * 0.1, side * -0.15),
            segments=10,
            ring_count=6,
            mat=hair_mat,
            parent=head_parent,
        )
        # Rosy cheek blushes
        add_uv_sphere(
            f"Blush_{sname}",
            location=(side * 0.115, -0.132, 0.105),
            scale=(0.030, 0.014, 0.018),
            rotation=(0, 0, side * -0.45),
            segments=12,
            ring_count=8,
            mat=blush_mat,
            parent=head_parent,
        )

    # Sweet smile
    add_smile_curve(
        "Smile",
        location=(0, -0.172, 0.088),
        width=0.034,
        depth=0.0055,
        mat=lip_mat,
        parent=head_parent,
    )

    if is_groom:
        # Neat cute stylized handlebar moustache
        for side, sname in [(-1, "R"), (1, "L")]:
            add_uv_sphere(
                f"Moustache_{sname}",
                location=(side * 0.022, -0.178, 0.104),
                scale=(0.026, 0.011, 0.010),
                rotation=(0, side * -0.25, side * -0.2),
                segments=12,
                ring_count=8,
                mat=hair_mat,
                parent=head_parent,
            )


def join_children_per_parent(parents):
    """Merge child meshes per animated parent (separating BLEND alpha meshes) for 10x fewer WebGL draw calls."""
    for parent in parents:
        for suffix, is_blend in [("Opaque", False), ("Sheer", True)]:
            children = [o for o in bpy.data.objects if o.parent == parent and o.type == "MESH"]
            group = [
                o for o in children
                if any(m and (m.blend_method == "BLEND") == is_blend for m in o.data.materials)
            ]
            if len(group) <= 1:
                continue
            bpy.ops.object.select_all(action="DESELECT")
            carrier_mesh = bpy.data.meshes.new(f"{parent.name}_{suffix}_Mesh")
            carrier = bpy.data.objects.new(f"{parent.name}_{suffix}", carrier_mesh)
            carrier.parent = parent
            bpy.context.collection.objects.link(carrier)
            carrier.select_set(True)
            for o in group:
                o.select_set(True)
            bpy.context.view_layer.objects.active = carrier
            bpy.ops.object.join()


def create_idle_animation(root, torso, head, left_arm, right_arm, phase_offset=0.0):
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = 96
    scene.render.fps = 24

    for obj in [root, torso, head, left_arm, right_arm]:
        obj.rotation_mode = "XYZ"

    base_torso_z = torso.location.z
    base_head_z = head.location.z
    base_l_rot = tuple(left_arm.rotation_euler)
    base_r_rot = tuple(right_arm.rotation_euler)

    for frame in range(1, 97, 8):
        t = ((frame - 1) / 96.0) * 2.0 * math.pi + phase_offset
        # Gentle breathing bob on torso
        torso.location.z = base_torso_z + 0.008 * math.sin(t)
        torso.keyframe_insert(data_path="location", frame=frame)

        # Cute subtle head sway/nod
        head.rotation_euler = (
            0.035 * math.sin(t * 2.0),
            0.045 * math.cos(t),
            0.03 * math.sin(t),
        )
        head.location.z = base_head_z + 0.004 * math.sin(t - 0.5)
        head.keyframe_insert(data_path="rotation_euler", frame=frame)
        head.keyframe_insert(data_path="location", frame=frame)

        # Gentle arm sway
        left_arm.rotation_euler = (
            base_l_rot[0] + 0.06 * math.sin(t),
            base_l_rot[1],
            base_l_rot[2] + 0.04 * math.cos(t),
        )
        right_arm.rotation_euler = (
            base_r_rot[0] - 0.06 * math.sin(t),
            base_r_rot[1],
            base_r_rot[2] - 0.04 * math.cos(t),
        )
        left_arm.keyframe_insert(data_path="rotation_euler", frame=frame)
        right_arm.keyframe_insert(data_path="rotation_euler", frame=frame)

    # Loop cleanly at frame 97 = frame 1
    for obj in [torso, head, left_arm, right_arm]:
        if obj.animation_data and obj.animation_data.action:
            for fc in obj.animation_data.action.fcurves:
                for kp in fc.keyframe_points:
                    kp.interpolation = "BEZIER"


def build_groom():
    reset_scene()

    skin = make_material("Skin_Groom", (0.85, 0.58, 0.42), roughness=0.58, subsurface=0.12)
    hair = make_material("Hair_Dark", (0.04, 0.025, 0.02), roughness=0.65)
    eye_dark = make_material("Eye_Gloss", (0.015, 0.015, 0.02), roughness=0.05, specular=0.9)
    white = make_material("Catchlight_White", (1.0, 1.0, 1.0), roughness=0.1, emission=(1, 1, 1), emission_strength=0.6)
    blush = make_material("Cheek_Blush", (0.92, 0.42, 0.38), roughness=0.7)
    lip = make_material("Lip_Warm", (0.62, 0.20, 0.18), roughness=0.45)

    ivory = make_material("Sherwani_Ivory", (0.95, 0.89, 0.76), roughness=0.45)
    gold = make_material("Zari_Gold", (0.92, 0.70, 0.20), roughness=0.22, metallic=0.88)
    maroon = make_material("Royal_Maroon", (0.45, 0.03, 0.10), roughness=0.55)
    ruby = make_material("Ruby_Gem", (0.78, 0.04, 0.14), roughness=0.12, metallic=0.1, specular=0.9)
    feather = make_material("Kalgi_Feather", (0.98, 0.94, 0.88), roughness=0.55)
    saffron = make_material("Tilak_Saffron", (0.95, 0.42, 0.04), roughness=0.4)

    root = add_empty("GroomRoot", (0, 0, 0))
    torso = add_empty("Torso", (0, 0, 0.35), parent=root)
    head = add_empty("Head", (0, 0, 0.22), parent=torso)
    left_arm = add_empty("LeftArm", (0.14, 0, 0.15), parent=torso)
    right_arm = add_empty("RightArm", (-0.14, 0, 0.15), parent=torso)

    # Shoes / Mojari Juttis (ground level Z=0..0.06)
    for side, sname in [(-1, "R"), (1, "L")]:
        sx = side * 0.065
        add_uv_sphere(f"JuttiBase_{sname}", (sx, -0.025, 0.028), (0.042, 0.068, 0.028), mat=gold, parent=root)
        # Curled mojari toe tip
        add_cone(
            f"JuttiTip_{sname}",
            (sx, -0.088, 0.044),
            rotation=(0.75, 0, 0),
            radius1=0.018,
            radius2=0.004,
            depth=0.045,
            mat=maroon,
            parent=root,
        )

    # Churidar Legs (Z=0.04..0.24)
    for side, sname in [(-1, "R"), (1, "L")]:
        add_cylinder(
            f"Leg_{sname}",
            (side * 0.065, 0, 0.14),
            radius=0.038,
            depth=0.20,
            vertices=18,
            mat=ivory,
            parent=root,
        )

    # Sherwani Skirt / Lower Flare (attached to torso)
    add_cone(
        "SherwaniSkirt",
        (0, 0, -0.09),
        radius1=0.175,
        radius2=0.125,
        depth=0.23,
        vertices=28,
        mat=ivory,
        parent=torso,
    )
    # Gold hem trim at bottom of sherwani
    add_torus(
        "SherwaniHemGold",
        (0, 0, -0.198),
        major_radius=0.173,
        minor_radius=0.010,
        mat=gold,
        parent=torso,
    )

    # Upper Sherwani Chest
    add_uv_sphere(
        "SherwaniChest",
        (0, 0, 0.07),
        scale=(0.135, 0.105, 0.125),
        segments=24,
        ring_count=16,
        mat=ivory,
        parent=torso,
    )

    # Bandhgala Mandarin Collar + Neck
    add_cylinder("Neck", (0, 0, 0.19), radius=0.046, depth=0.06, mat=skin, parent=torso)
    add_cylinder("Collar", (0, 0, 0.185), radius=0.064, depth=0.036, mat=ivory, parent=torso)
    add_torus("CollarGoldTrim", (0, 0, 0.202), major_radius=0.063, minor_radius=0.007, mat=gold, parent=torso)

    # Vertical Gold Placket + 5 Gold Buttons on front (-Y)
    add_cylinder(
        "PlacketStrip",
        (0, -0.112, 0.02),
        scale=(0.24, 0.08, 1.0),
        radius=0.06,
        depth=0.31,
        vertices=12,
        mat=gold,
        parent=torso,
    )
    for idx in range(5):
        bz = 0.135 - idx * 0.055
        by = -0.116 - (0.015 if idx > 2 else 0.0)
        add_uv_sphere(f"Button_{idx}", (0, by, bz), scale=(0.010, 0.007, 0.010), mat=gold, parent=torso)

    # Draped Maroon & Gold Stole (Dupatta) over left shoulder across chest
    add_torus(
        "GroomStole",
        (0.03, -0.01, 0.055),
        scale=(1.0, 0.72, 1.38),
        rotation=(0.25, 0.65, 0.15),
        major_radius=0.145,
        minor_radius=0.024,
        mat=maroon,
        parent=torso,
    )
    add_torus(
        "GroomStoleBorder",
        (0.032, -0.012, 0.055),
        scale=(1.03, 0.75, 1.40),
        rotation=(0.25, 0.65, 0.15),
        major_radius=0.145,
        minor_radius=0.007,
        mat=gold,
        parent=torso,
    )

    # Gold & Ruby Wedding Mala (Necklace)
    add_torus(
        "WeddingMala",
        (0, -0.02, 0.145),
        scale=(1.0, 0.85, 1.15),
        rotation=(0.45, 0, 0),
        major_radius=0.082,
        minor_radius=0.011,
        mat=gold,
        parent=torso,
    )
    add_uv_sphere("MalaPendant", (0, -0.11, 0.10), scale=(0.016, 0.010, 0.020), mat=ruby, parent=torso)

    # Arms + Hands (smooth rounded shoulders + welcoming pose)
    for arm_root, side, sname in [(left_arm, 1, "L"), (right_arm, -1, "R")]:
        arm_root.rotation_euler = (0.32, 0, side * 0.20)
        add_uv_sphere(
            f"ShoulderCap_{sname}",
            (side * -0.012, 0.0, -0.015),
            scale=(0.042, 0.042, 0.042),
            mat=ivory,
            parent=arm_root,
        )
        add_cylinder(
            f"Sleeve_{sname}",
            (side * 0.008, -0.018, -0.075),
            rotation=(0.18, 0, side * -0.08),
            radius=0.036,
            depth=0.125,
            vertices=16,
            mat=ivory,
            parent=arm_root,
        )
        add_torus(
            f"CuffGold_{sname}",
            (side * 0.016, -0.032, -0.132),
            rotation=(0.18, 0, side * -0.08),
            major_radius=0.037,
            minor_radius=0.007,
            mat=gold,
            parent=arm_root,
        )
        add_uv_sphere(
            f"Hand_{sname}",
            (side * 0.020, -0.038, -0.162),
            scale=(0.028, 0.028, 0.030),
            mat=skin,
            parent=arm_root,
        )

    # Chibi Face
    add_chibi_face(head, skin, hair, eye_dark, white, blush, lip, gold, is_groom=True)

    # Traditional Tilak on forehead (-Y)
    add_uv_sphere("TilakBase", (0, -0.175, 0.215), scale=(0.007, 0.006, 0.019), mat=maroon, parent=head)
    add_uv_sphere("TilakDot", (0, -0.179, 0.212), scale=(0.005, 0.005, 0.005), mat=saffron, parent=head)

    # Hair band peeking below turban
    add_torus("HairRim", (0, 0.01, 0.24), scale=(1.02, 0.96, 1.0), major_radius=0.178, minor_radius=0.022, mat=hair, parent=head)

    # Layered Maroon & Gold Royal Safa / Turban
    for idx, (tz, r_maj, r_min, rx, ry, m) in enumerate([
        (0.275, 0.195, 0.052, 0.12, -0.08, maroon),
        (0.305, 0.182, 0.048, -0.10, 0.10, gold),
        (0.335, 0.162, 0.045, 0.08, -0.12, maroon),
        (0.360, 0.125, 0.040, -0.05, 0.05, maroon),
    ]):
        add_torus(
            f"SafaLayer_{idx}",
            (0, 0.005, tz),
            scale=(1.02, 0.98, 1.0),
            rotation=(rx, ry, 0),
            major_radius=r_maj,
            minor_radius=r_min,
            major_segments=28,
            minor_segments=12,
            mat=m,
            parent=head,
        )
    # Turban Top Dome
    add_uv_sphere("SafaCrown", (0, 0.005, 0.345), scale=(0.155, 0.150, 0.075), mat=maroon, parent=head)

    # Kalgi / Sarpech Brooch & Plume on front of turban (-Y)
    add_uv_sphere("SarpechGold", (0, -0.195, 0.335), scale=(0.032, 0.015, 0.042), mat=gold, parent=head)
    add_uv_sphere("SarpechRuby", (0, -0.208, 0.335), scale=(0.016, 0.010, 0.022), mat=ruby, parent=head)
    for fi, ang in enumerate([-0.28, -0.14, 0.0, 0.14, 0.28]):
        add_cone(
            f"KalgiFeather_{fi}",
            (math.sin(ang) * 0.028, -0.195, 0.405),
            rotation=(-0.15, ang, 0),
            radius1=0.014,
            radius2=0.002,
            depth=0.095,
            vertices=10,
            mat=feather,
            parent=head,
        )

    join_children_per_parent([root, torso, head, left_arm, right_arm])
    create_idle_animation(root, torso, head, left_arm, right_arm, phase_offset=0.0)

    bpy.ops.object.select_all(action="SELECT")
    os.makedirs(OUT_DIR, exist_ok=True)
    out_path = os.path.join(OUT_DIR, "groom.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_animations=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    tri_count = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"[groom.glb] exported -> {out_path} (approx polys: {tri_count})")


def build_bride():
    reset_scene()

    skin = make_material("Skin_Bride", (0.89, 0.64, 0.49), roughness=0.55, subsurface=0.12)
    hair = make_material("Hair_Black", (0.03, 0.02, 0.02), roughness=0.6)
    eye_dark = make_material("Eye_Gloss", (0.015, 0.015, 0.02), roughness=0.05, specular=0.9)
    white = make_material("Catchlight_White", (1.0, 1.0, 1.0), roughness=0.1, emission=(1, 1, 1), emission_strength=0.6)
    blush = make_material("Cheek_Blush", (0.95, 0.42, 0.42), roughness=0.7)
    lip = make_material("Lip_Crimson", (0.78, 0.08, 0.14), roughness=0.35)

    crimson = make_material("Lehenga_Crimson", (0.62, 0.02, 0.11), roughness=0.48)
    deep_maroon = make_material("Lehenga_Maroon", (0.42, 0.015, 0.08), roughness=0.52)
    gold = make_material("Bridal_Gold", (0.94, 0.74, 0.22), roughness=0.20, metallic=0.90)
    emerald = make_material("Emerald_Gem", (0.04, 0.56, 0.34), roughness=0.12, specular=0.9)
    jasmine = make_material("Gajra_Jasmine", (0.99, 0.98, 0.94), roughness=0.65)
    dupatta_mat = make_material("Dupatta_Sheer", (0.76, 0.06, 0.16), roughness=0.45, alpha=0.84)

    root = add_empty("BrideRoot", (0, 0, 0))
    torso = add_empty("Torso", (0, 0, 0.36), parent=root)
    head = add_empty("Head", (0, 0, 0.20), parent=torso)
    left_arm = add_empty("LeftArm", (0.125, 0, 0.13), parent=torso)
    right_arm = add_empty("RightArm", (-0.125, 0, 0.13), parent=torso)

    # Golden sandals peeking beneath skirt
    for side, sname in [(-1, "R"), (1, "L")]:
        add_uv_sphere(f"Shoe_{sname}", (side * 0.06, -0.06, 0.02), (0.036, 0.055, 0.022), mat=gold, parent=root)

    # Voluminous Pleated Bridal Lehenga Skirt (Z=0.02..0.37)
    add_pleated_skirt(
        "LehengaSkirt",
        location=(0, 0, 0.195),
        top_radius=0.118,
        bottom_radius=0.265,
        height=0.35,
        pleats=16,
        pleat_depth=0.016,
        rings=8,
        mat=crimson,
        parent=root,
    )
    # Ornate Double Gold Zari Hem Bands on Lehenga
    add_torus("LehengaHemGold1", (0, 0, 0.038), major_radius=0.260, minor_radius=0.011, major_segments=32, mat=gold, parent=root)
    add_torus("LehengaHemGold2", (0, 0, 0.075), major_radius=0.244, minor_radius=0.008, major_segments=32, mat=gold, parent=root)

    # Decorative gold zari diamond motifs around skirt
    for i in range(12):
        ang = (2.0 * math.pi * i) / 12.0
        r = 0.215
        add_uv_sphere(
            f"SkirtMotif_{i}",
            (r * math.cos(ang), r * math.sin(ang), 0.145),
            scale=(0.011, 0.011, 0.016),
            mat=gold,
            parent=root,
        )

    # Gold Waistband / Kamarbandh
    add_torus("Kamarbandh", (0, 0, 0.008), major_radius=0.118, minor_radius=0.013, mat=gold, parent=torso)

    # Choli / Blouse (attached to torso)
    add_uv_sphere(
        "CholiTorso",
        (0, 0, 0.075),
        scale=(0.115, 0.095, 0.105),
        segments=22,
        ring_count=16,
        mat=deep_maroon,
        parent=torso,
    )
    # Neck
    add_cylinder("Neck", (0, 0, 0.175), radius=0.040, depth=0.055, mat=skin, parent=torso)

    # Kundan Choker + Long Rani Haar Necklace
    add_torus(
        "ChokerGold",
        (0, -0.01, 0.158),
        scale=(1.0, 0.9, 1.0),
        rotation=(0.25, 0, 0),
        major_radius=0.056,
        minor_radius=0.009,
        mat=gold,
        parent=torso,
    )
    add_torus(
        "RaniHaar",
        (0, -0.015, 0.115),
        scale=(1.0, 0.85, 1.25),
        rotation=(0.55, 0, 0),
        major_radius=0.078,
        minor_radius=0.010,
        mat=gold,
        parent=torso,
    )
    add_uv_sphere("RaniHaarGem", (0, -0.095, 0.068), scale=(0.015, 0.010, 0.020), mat=emerald, parent=torso)

    # Arms + Chooda Bangles (red & gold bridal bangles)
    for arm_root, side, sname in [(left_arm, 1, "L"), (right_arm, -1, "R")]:
        arm_root.rotation_euler = (0.38, 0, side * 0.22)
        # Puff sleeve
        add_uv_sphere(
            f"SleevePuff_{sname}",
            (side * 0.01, -0.01, -0.025),
            scale=(0.042, 0.042, 0.044),
            mat=deep_maroon,
            parent=arm_root,
        )
        # Forearm
        add_cylinder(
            f"ArmSkin_{sname}",
            (side * 0.018, -0.024, -0.085),
            rotation=(0.2, 0, side * -0.10),
            radius=0.027,
            depth=0.11,
            vertices=14,
            mat=skin,
            parent=arm_root,
        )
        # Stacked Chooda bangles
        for b_idx in range(4):
            bz = -0.102 - b_idx * 0.011
            bmat = gold if b_idx % 2 == 0 else crimson
            add_torus(
                f"Chooda_{sname}_{b_idx}",
                (side * 0.021, -0.029, bz),
                rotation=(0.2, 0, side * -0.10),
                major_radius=0.029,
                minor_radius=0.005,
                major_segments=16,
                minor_segments=8,
                mat=bmat,
                parent=arm_root,
            )
        add_uv_sphere(
            f"Hand_{sname}",
            (side * 0.025, -0.036, -0.155),
            scale=(0.025, 0.025, 0.028),
            mat=skin,
            parent=arm_root,
        )

    # Chibi Face
    add_chibi_face(head, skin, hair, eye_dark, white, blush, lip, gold, is_groom=False)

    # Bright Bridal Bindi
    add_uv_sphere("Bindi", (0, -0.181, 0.195), scale=(0.009, 0.005, 0.009), mat=crimson, parent=head)

    # Maang Tikka (forehead jewel & gold chain tucked flush along hair parting)
    add_uv_sphere("MaangTikkaMain", (0, -0.175, 0.232), scale=(0.016, 0.009, 0.019), mat=gold, parent=head)
    add_uv_sphere("MaangTikkaGem", (0, -0.182, 0.232), scale=(0.009, 0.006, 0.011), mat=crimson, parent=head)
    add_cylinder("MaangTikkaChain", (0, -0.145, 0.272), rotation=(-0.78, 0, 0), radius=0.004, depth=0.085, mat=gold, parent=head)

    # Nath (Gold Nose Ring on left side +X in Blender facing -Y)
    add_torus(
        "NathRing",
        (0.024, -0.178, 0.116),
        rotation=(0.15, 0.45, 0.15),
        major_radius=0.018,
        minor_radius=0.0032,
        major_segments=18,
        minor_segments=8,
        mat=gold,
        parent=head,
    )

    # Jhumka Bell Earrings
    for side, sname in [(-1, "R"), (1, "L")]:
        add_cone(
            f"Jhumka_{sname}",
            (side * 0.195, -0.005, 0.088),
            radius1=0.022,
            radius2=0.007,
            depth=0.034,
            vertices=14,
            mat=gold,
            parent=head,
        )
        add_uv_sphere(f"JhumkaPearl_{sname}", (side * 0.195, -0.005, 0.068), scale=(0.009, 0.009, 0.009), mat=jasmine, parent=head)

    # Bridal Hair (Front part + Back Juda Bun + Jasmine Gajra)
    for side, sname in [(-1, "R"), (1, "L")]:
        add_uv_sphere(
            f"HairPart_{sname}",
            (side * 0.088, 0.01, 0.228),
            scale=(0.12, 0.16, 0.11),
            rotation=(0.15, side * -0.25, 0),
            mat=hair,
            parent=head,
        )
    add_uv_sphere("HairBack", (0, 0.055, 0.155), scale=(0.175, 0.155, 0.175), mat=hair, parent=head)
    add_uv_sphere("HairBun", (0, 0.195, 0.13), scale=(0.075, 0.065, 0.075), mat=hair, parent=head)
    # White Jasmine Gajra garland wrapped around bun
    add_torus(
        "Gajra",
        (0, 0.175, 0.13),
        rotation=(1.57, 0, 0),
        major_radius=0.078,
        minor_radius=0.018,
        major_segments=22,
        minor_segments=10,
        mat=jasmine,
        parent=head,
    )

    # Translucent Bridal Dupatta Veil (resting flush on crown, draped cleanly back)
    add_uv_sphere(
        "DupattaHeadDrape",
        (0, 0.068, 0.212),
        scale=(0.188, 0.165, 0.125),
        rotation=(-0.28, 0, 0),
        segments=24,
        ring_count=16,
        mat=dupatta_mat,
        parent=head,
    )
    add_torus(
        "DupattaHeadBorder",
        (0, 0.025, 0.242),
        rotation=(-0.38, 0, 0),
        major_radius=0.166,
        minor_radius=0.0075,
        mat=gold,
        parent=head,
    )
    # Trailing veil behind torso (soft tapered cape)
    add_cone(
        "DupattaTrail",
        (0, 0.105, -0.04),
        scale=(0.95, 0.35, 1.0),
        rotation=(-0.20, 0, 0),
        radius1=0.21,
        radius2=0.12,
        depth=0.40,
        vertices=20,
        mat=dupatta_mat,
        parent=torso,
    )

    join_children_per_parent([root, torso, head, left_arm, right_arm])
    create_idle_animation(root, torso, head, left_arm, right_arm, phase_offset=math.pi * 0.45)

    bpy.ops.object.select_all(action="SELECT")
    os.makedirs(OUT_DIR, exist_ok=True)
    out_path = os.path.join(OUT_DIR, "bride.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_animations=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    tri_count = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"[bride.glb] exported -> {out_path} (approx polys: {tri_count})")


def build_popper():
    reset_scene()

    maroon = make_material("Popper_Maroon", (0.48, 0.03, 0.12), roughness=0.35)
    gold = make_material("Popper_Gold", (0.94, 0.74, 0.22), roughness=0.22, metallic=0.88)
    turquoise = make_material("Popper_Turquoise", (0.08, 0.72, 0.65), roughness=0.32)

    root = add_empty("PopperRoot", (0, 0, 0))
    # Cone pointing up (+Z in Blender -> +Y in glTF)
    add_cone("PopperBody", (0, 0, 0.08), radius1=0.012, radius2=0.048, depth=0.16, vertices=24, mat=maroon, parent=root)
    # Decorative rings
    add_torus("PopperRing1", (0, 0, 0.045), major_radius=0.022, minor_radius=0.004, mat=gold, parent=root)
    add_torus("PopperRing2", (0, 0, 0.095), major_radius=0.034, minor_radius=0.0045, mat=turquoise, parent=root)
    add_torus("PopperRim", (0, 0, 0.158), major_radius=0.049, minor_radius=0.006, mat=gold, parent=root)
    add_uv_sphere("PopperCap", (0, 0, 0.006), scale=(0.014, 0.014, 0.012), mat=gold, parent=root)

    join_children_per_parent([root])
    bpy.ops.object.select_all(action="SELECT")
    os.makedirs(OUT_DIR, exist_ok=True)
    out_path = os.path.join(OUT_DIR, "popper.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    tri_count = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"[popper.glb] exported -> {out_path} (approx polys: {tri_count})")


if __name__ == "__main__":
    build_groom()
    build_bride()
    build_popper()
