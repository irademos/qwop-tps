"""
Prop markers — turns props placed in a house model into markers the game fills in.

For each selected prop (a mesh, a group, or a linked collection instance) it:
  1. adds an Empty where the prop stands — on the floor under it, facing the way it faces
     (scale 1), named  prop_<name>  (always placed), slot_<name>  (optional decor) or
     shop_<name>  (only when the house is a shop: awning, counter, crates, sign…), with custom
     properties  marker = "prop" | "slot" | "shop"  and  kind = "<name>";
  2. makes the prop a child of that Empty, so moving / turning the Empty moves the prop;
  3. with "Export the prop with the house" on (the default), leaves the prop where it is, so it
     is exported under its Empty and the game shows it exactly as placed (a shop_ one only on a
     shop); off, moves it into a "preview" collection that's left out of the glTF export, so
     only the Empty is exported and the game puts its own copy of the prop there.

The Empty goes in the prop's own collection (and under the prop's parent, if it had one —
e.g. the house), so it's exported with the house.

Use: open this file in Blender's Text Editor and press Run Script (once per Blender session).
Then select the props in the 3D view and run  Object ▸ Make Prop Markers  (or F3 → "Prop
Markers"). A dialog asks for the Marker type (prop_ / slot_ / shop_) and
the options; click OK. Ctrl+Z undoes.

Retyping: select marker Empties made earlier (alone or with new props) and run it with
another Marker type — prop_bed → shop_bed etc.; they're renamed and their `marker` changed.
Markers made earlier with their props in "preview": select them and run it with "Export the
prop with the house" on — their props come back out of "preview" (and are exported).

Naming: the kind comes from the prop's name — "Bed", "bed.001", "Wooden Bed" → bed / bed /
wooden_bed. Rename props first if you want a different kind.

Exporting (File ▸ Export ▸ glTF 2.0), under Include:
  - tick  Renderable Objects  (leaves out the preview collection — it's set not to render)
    (or, with every prop exported, leave it unticked — nothing's in "preview")
  - tick  Custom Properties   (exports marker / kind on each Empty)
"""

import re

import bpy
from mathutils import Euler, Matrix, Vector

PREVIEW_COLLECTION = "preview"
MARKER_TYPES = ("prop", "slot", "shop")
GEOMETRY_TYPES = {"MESH", "CURVE", "SURFACE", "META", "FONT"}


def kind_of(name):
    base = re.sub(r"\.\d+$", "", name).strip().lower()
    base = re.sub(r"[^a-z0-9]+", "_", base).strip("_")
    base = re.sub(r"^(prop|slot|shop|preview)_", "", base)
    return base or "prop"


def ancestors(obj):
    p = obj.parent
    while p is not None:
        yield p
        p = p.parent


def is_marker(obj):
    return obj.type == "EMPTY" and obj.instance_type != "COLLECTION" and (
        obj.get("marker") in MARKER_TYPES or re.match(r"^(prop|slot|shop)_", obj.name)
    )


def world_corners(obj):
    """The world-space bounding-box corners of a prop: its own geometry and its children's,
    or a collection instance's contents."""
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


def preview_collection(scene):
    coll = bpy.data.collections.get(PREVIEW_COLLECTION)
    if coll is None:
        coll = bpy.data.collections.new(PREVIEW_COLLECTION)
        coll.color_tag = "COLOR_05"
    if coll.name not in scene.collection.children:
        scene.collection.children.link(coll)
    coll.hide_render = True  # left out by the glTF exporter's "Renderable Objects"
    return coll


class OBJECT_OT_prop_markers(bpy.types.Operator):
    """Put each selected prop under a marker Empty and move it to the (non-exported) preview collection"""

    bl_idname = "object.prop_markers"
    bl_label = "Make Prop Markers"
    bl_options = {"REGISTER", "UNDO"}

    marker: bpy.props.EnumProperty(
        name="Marker",
        items=[
            ("prop", "prop_  (always placed)", "The game always puts this prop here (bed, table, chest, lantern…)"),
            ("slot", "slot_  (optional decor)", "The game may put some decor here, or leave it empty"),
            ("shop", "shop_  (shops only)", "Placed only when the house is a shop (awning, counter, crates, sign…)"),
        ],
        default="prop",
    )
    on_floor: bpy.props.BoolProperty(
        name="Empty on the floor",
        description="Put the Empty at the bottom middle of the prop (off: at the prop's origin)",
        default=True,
    )
    export_prop: bpy.props.BoolProperty(
        name="Export the prop with the house",
        description="Keep the prop in the export, under its Empty — the game shows it as placed (off: into the non-exported 'preview' collection, the game puts its own copy there)",
        default=True,
    )
    yaw_only: bpy.props.BoolProperty(
        name="Turn only (no tilt)",
        description="Copy only the prop's turn about the up axis to the Empty (off: its full rotation)",
        default=True,
    )

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT" and bool(context.selected_objects)

    def invoke(self, context, _event):
        # (the options in a dialog first — the Adjust Last Operation panel is easy to miss)
        return context.window_manager.invoke_props_dialog(self)

    def draw(self, _context):
        layout = self.layout
        layout.prop(self, "marker", expand=True)
        layout.prop(self, "export_prop")
        layout.prop(self, "on_floor")
        layout.prop(self, "yaw_only")

    def execute(self, context):
        scene = context.scene
        preview = preview_collection(scene)
        selected = set(context.selected_objects)

        # Markers selected: retyped to this run's Marker type
        retyped = 0
        for obj in context.selected_objects:
            if is_marker(obj) and obj.get("marker") != self.marker:
                kind = obj.get("kind") or kind_of(obj.name)
                obj["marker"] = self.marker
                obj["kind"] = kind
                obj.name = f"{self.marker}_{kind}"
                retyped += 1

        # Markers selected, exporting props: their props back out of "preview"
        restored = 0
        if self.export_prop:
            for obj in context.selected_objects:
                if not is_marker(obj):
                    continue
                homes = [c for c in obj.users_collection if c != preview] or [scene.collection]
                for child in obj.children:
                    if preview not in child.users_collection:
                        continue
                    for o in (child, *child.children_recursive):
                        if preview in o.users_collection:
                            preview.objects.unlink(o)
                        if homes[0] not in o.users_collection:
                            homes[0].objects.link(o)
                        o.hide_render = False
                    restored += 1

        props = []
        for obj in context.selected_objects:
            if is_marker(obj) or preview in obj.users_collection:
                continue  # a marker itself, or already done
            if any(p in selected for p in ancestors(obj)):
                continue  # part of another selected prop — goes with it
            props.append(obj)
        if not props:
            if retyped or restored:
                done = [f"retyped {retyped} marker(s) to {self.marker}_"] if retyped else []
                done += [f"brought {restored} prop(s) back from preview"] if restored else []
                self.report({"INFO"}, "; ".join(done).capitalize())
                return {"FINISHED"}
            self.report({"WARNING"}, "No props to mark (props already in 'preview' are skipped; markers already of this type too)")
            return {"CANCELLED"}

        # Pass 1: an Empty for each prop
        pairs = []
        for obj in props:
            mw = obj.matrix_world
            loc, rot, _scale = mw.decompose()
            corners = world_corners(obj)
            size = 0.5
            if self.on_floor and corners:
                lo = Vector((min(p.x for p in corners), min(p.y for p in corners), min(p.z for p in corners)))
                hi = Vector((max(p.x for p in corners), max(p.y for p in corners), max(p.z for p in corners)))
                loc = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
                size = max(0.25, max(hi.x - lo.x, hi.y - lo.y) / 2)
            if self.yaw_only:
                rot = Euler((0.0, 0.0, rot.to_euler("XYZ").z)).to_quaternion()

            kind = kind_of(obj.name)
            empty = bpy.data.objects.new(f"{self.marker}_{kind}", None)
            empty.empty_display_type = "ARROWS"
            empty.empty_display_size = size
            empty["marker"] = self.marker
            empty["kind"] = kind

            homes = [c for c in obj.users_collection if c != preview] or [scene.collection]
            homes[0].objects.link(empty)
            if obj.parent:
                empty.parent = obj.parent
                empty.matrix_parent_inverse = Matrix.Identity(4)
            empty.matrix_world = Matrix.LocRotScale(loc, rot, Vector((1.0, 1.0, 1.0)))
            pairs.append((obj, empty, mw.copy()))

        context.view_layer.update()

        # Pass 2: each prop under its Empty, where it was (not exported: in the preview collection)
        for obj, empty, mw in pairs:
            obj.parent = empty
            obj.matrix_parent_inverse = Matrix.Identity(4)
            obj.matrix_world = mw
            if self.export_prop:
                continue
            for o in (obj, *obj.children_recursive):
                for c in list(o.users_collection):
                    c.objects.unlink(o)
                preview.objects.link(o)
                o.hide_render = True

        bpy.ops.object.select_all(action="DESELECT")
        for _obj, empty, _mw in pairs:
            empty.select_set(True)
        context.view_layer.objects.active = pairs[-1][1]

        extra = f", retyped {retyped}" if retyped else ""
        extra += f", brought {restored} back from preview" if restored else ""
        self.report({"INFO"}, f"Made {len(pairs)} {self.marker}_ marker(s){extra}")
        return {"FINISHED"}


def menu_entry(self, _context):
    self.layout.separator()
    self.layout.operator(OBJECT_OT_prop_markers.bl_idname)


def register():
    bpy.utils.register_class(OBJECT_OT_prop_markers)
    bpy.types.VIEW3D_MT_object.append(menu_entry)


def unregister():
    bpy.types.VIEW3D_MT_object.remove(menu_entry)
    bpy.utils.unregister_class(OBJECT_OT_prop_markers)


if __name__ == "__main__":
    # (run again in one session: take the last run's operator and menu entry out first)
    previous = bpy.app.driver_namespace.pop("_prop_markers_unregister", None)
    if previous:
        try:
            previous()
        except (RuntimeError, ValueError):
            pass
    register()
    bpy.app.driver_namespace["_prop_markers_unregister"] = unregister
