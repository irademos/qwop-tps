"""
Prop frames — each marker Empty takes its prop's place, turn and size, and each kind's prop is
exported on its own in its marker's frame (the game draws it under the marker as it is —
src/environment/walkInHouses.js furnishWalkInHouses).

Why: only the Empties are exported with the house (the props sit in the "preview" collection), so
moving / turning / scaling a prop in Blender changed nothing in the game — the game stood its own
copy (public/assets/props/house/<kind>.glb) on the Empty, keeping that file's own turn and size.
After this, the Empty carries all of it: move / turn / scale the prop OR its Empty and run this
again before exporting.

What it does, for every marker Empty in the scene (prop_ / slot_ / shop_, made by prop_markers.py)
that has its prop under it:
  1. moves the Empty to the bottom middle of its prop; turns it the way the prop is turned (about
     the up axis) and scales it as the prop's scaled — when the prop is only turned about the up
     axis. A prop tilted some other way (a model imported lying on its side) keeps the tilt and
     its size in its own file; its Empty only moves. The props themselves don't move;
  2. writes  <kind>.glb  for each kind (the first marker's prop of that kind), the prop as it sits
     relative to its Empty, into a folder  house_props  next to the .blend (marked as such: node
     extra  prop_frame = "marker"). Kinds whose markers hold different props: the first one's,
     with a warning.

Use: save the .blend first. Open this file in Blender's Text Editor and press Run Script. It
reports what it did (also printed to the system console). Then:
  - export the house as before (File ▸ Export ▸ glTF 2.0; Include: Renderable Objects, Custom
    Properties) and put it in the map (then npm run optimize:mappack);
  - copy house_props/*.glb into public/assets/props/house/ (bump ?v= on their URLs in
    PROP_MODELS — walkInHouses.js).
Ctrl+Z undoes the Empties' moves (the files stay written).
"""

import os
import re

import bpy
from mathutils import Euler, Matrix, Vector

OUT_DIR = "//house_props"
FRAME_PROP = "prop_frame"
MARKER_TYPES = ("prop", "slot", "shop")
GEOMETRY_TYPES = {"MESH", "CURVE", "SURFACE", "META", "FONT"}
TILT_EPS = 1e-4   # radians: a prop turned less than this off upright counts as only turned about up


def is_marker(obj):
    return obj.type == "EMPTY" and obj.instance_type != "COLLECTION" and (
        obj.get("marker") in MARKER_TYPES or re.match(r"^(prop|slot|shop)_", obj.name)
    )


def kind_of(marker):
    kind = marker.get("kind")
    if kind:
        return str(kind)
    return re.sub(r"\.\d+$", "", re.sub(r"^(prop|slot|shop)_", "", marker.name)) or "prop"


def parts_of(marker):
    """The prop under a marker: its children that aren't markers themselves."""
    return [c for c in marker.children if not is_marker(c)]


def world_corners(obj):
    pts = []
    if obj.type == "EMPTY" and obj.instance_type == "COLLECTION" and obj.instance_collection:
        coll = obj.instance_collection
        base = obj.matrix_world @ Matrix.Translation(-coll.instance_offset)
        for o in coll.all_objects:
            if o.type in GEOMETRY_TYPES:
                m = base @ o.matrix_world
                pts += [m @ Vector(c) for c in o.bound_box]
    for o in (obj, *obj.children_recursive):
        if o.type in GEOMETRY_TYPES:
            pts += [o.matrix_world @ Vector(c) for c in o.bound_box]
    return pts


def upright(rot):
    e = rot.to_euler("XYZ")
    return abs(e.x) < TILT_EPS and abs(e.y) < TILT_EPS


def sync(marker, view_layer):
    """The Empty to its prop's bottom middle, turn and size; → whether it has a prop."""
    parts = parts_of(marker)
    if not parts:
        return False
    corners = [c for p in parts for c in world_corners(p)]
    if not corners:
        return False
    saved = {p: p.matrix_world.copy() for p in parts}
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    loc = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    _l, rot, scale = parts[0].matrix_world.decompose()
    if len(parts) == 1 and upright(rot):
        turn = Euler((0.0, 0.0, rot.to_euler("XYZ").z)).to_quaternion()
        marker.matrix_world = Matrix.LocRotScale(loc, turn, scale)
    else:
        _l, turn, _s = marker.matrix_world.decompose()
        marker.matrix_world = Matrix.LocRotScale(loc, turn, Vector((1.0, 1.0, 1.0)))
    view_layer.update()
    # (the props stay where they are)
    for p, w in saved.items():
        p.matrix_world = w
    view_layer.update()
    return True


def export_kind(marker, path, scene, view_layer):
    """Writes the marker's prop to `path` (.glb), as it sits relative to the marker."""
    parts = parts_of(marker)
    objs = [o for p in parts for o in (p, *p.children_recursive)]
    # (in the view layer meanwhile — the preview collection may be hidden or excluded)
    linked = [o for o in objs if scene.collection.objects.get(o.name) is None]
    for o in linked:
        scene.collection.objects.link(o)
    view_layer.update()
    was_selected = [o for o in view_layer.objects if o.select_get()]
    was_active = view_layer.objects.active
    hidden = {o: (o.hide_viewport, o.hide_get(), o.hide_select) for o in objs}
    saved = [(p, p.parent, p.matrix_world.copy(), p.matrix_parent_inverse.copy()) for p in parts]
    to_marker = marker.matrix_world.inverted()
    try:
        for p in parts:
            rel = to_marker @ p.matrix_world
            p.parent = None
            p.matrix_world = rel
            p[FRAME_PROP] = "marker"
        for o in view_layer.objects:
            o.select_set(False)
        for o in objs:
            o.hide_viewport = False
            o.hide_set(False)
            o.hide_select = False
            o.select_set(True)
        view_layer.objects.active = parts[0]
        view_layer.update()
        bpy.ops.export_scene.gltf(
            filepath=path, export_format="GLB", use_selection=True, export_extras=True, export_yup=True,
        )
    finally:
        for p, parent, world, parent_inverse in saved:
            if FRAME_PROP in p:
                del p[FRAME_PROP]
            p.parent = parent
            p.matrix_parent_inverse = parent_inverse
            p.matrix_world = world
        for o, (hv, h, hs) in hidden.items():
            o.hide_viewport = hv
            o.hide_set(h)
            o.hide_select = hs
            o.select_set(False)
        for o in linked:
            scene.collection.objects.unlink(o)
        for o in was_selected:
            if o.name in view_layer.objects:
                o.select_set(True)
        view_layer.objects.active = was_active
        view_layer.update()


def main():
    context = bpy.context
    scene = context.scene
    view_layer = context.view_layer
    markers = sorted((o for o in scene.objects if is_marker(o)), key=lambda o: o.name)
    synced = [m for m in markers if sync(m, view_layer)]
    skipped = [m.name for m in markers if m not in synced]

    out = bpy.path.abspath(OUT_DIR) if bpy.data.filepath else os.path.join(bpy.app.tempdir, "house_props")
    os.makedirs(out, exist_ok=True)
    by_kind = {}
    for m in synced:
        by_kind.setdefault(kind_of(m), []).append(m)
    lines = [f"Moved {len(synced)} marker(s) to their props."]
    if skipped:
        lines.append(f"No prop under (left as they are): {', '.join(skipped)}")
    for kind, ms in sorted(by_kind.items()):
        datas = {tuple(sorted(getattr(o.data, "name", o.name) for p in parts_of(m) for o in (p, *p.children_recursive))) for m in ms}
        if len(datas) > 1:
            lines.append(f"WARNING: the {kind} markers hold different props — exported {ms[0].name}'s")
        path = os.path.join(out, f"{kind}.glb")
        export_kind(ms[0], path, scene, view_layer)
        lines.append(f"Wrote {path}")
    lines.append("Now export the house, and copy the .glb files into public/assets/props/house/.")
    for line in lines:
        print("[prop frames]", line)

    def draw(self, _context):
        for line in lines:
            self.layout.label(text=line)

    context.window_manager.popup_menu(draw, title="Prop frames", icon="INFO")


if __name__ == "__main__":
    main()
