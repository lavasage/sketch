"""Default scene-lit viewport for classroom templates and their working copies."""

import bpy

lightweight = False
DEFAULT_VIEW = "sketch_default_view"


def window_areas(area_type):
    manager = getattr(bpy.context, "window_manager", None)
    for window in manager.windows if manager is not None else ():
        for area in window.screen.areas if window.screen is not None else ():
            if area.type == area_type:
                yield area


def redraw():
    for area in window_areas("VIEW_3D"):
        area.tag_redraw()


def show_rendered(scene):
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                shading = space.shading
                shading.use_scene_lights = shading.use_scene_world = True
                shading.use_scene_lights_render = shading.use_scene_world_render = True
                shading.type = "SOLID" if lightweight else "RENDERED"
                space.overlay.show_relationship_lines = False
