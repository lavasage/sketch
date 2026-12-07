"""Default scene-lit viewport for classroom templates and their working copies."""

import bpy

DEFAULT_VIEW = "sketch_default_view"


def show_rendered(scene):
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                shading = space.shading
                shading.use_scene_lights = shading.use_scene_world = True
                shading.use_scene_lights_render = shading.use_scene_world_render = True
                shading.type = "RENDERED"
                space.overlay.show_relationship_lines = False


def stamp(scene):
    # Blender 4.5 deliberately reopens saved RENDERED areas in SOLID.
    # The classroom load handler restores this authored default on every file open.
    scene[DEFAULT_VIEW] = "RENDERED"
    show_rendered(scene)
