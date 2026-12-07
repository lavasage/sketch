"""Exercise the shipped Python logic with only standard-library fixtures."""

from copy import deepcopy
from importlib import import_module
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch


def load_plugin_modules():
    # Import the production submodules without starting the add-on's __init__.py.
    package = ModuleType("sketch_classroom_under_test")
    package.__path__ = [str(Path(__file__).resolve().parents[1])]
    bpy = ModuleType("bpy")
    bpy.context = SimpleNamespace(scene=None)
    view = ModuleType("bpy_extras.view3d_utils")
    view.location_3d_to_region_2d = None
    mathutils = ModuleType("mathutils")
    mathutils.Quaternion = mathutils.Vector = None
    stubs = {
        package.__name__: package,
        "bpy": bpy,
        "bpy_extras": ModuleType("bpy_extras"),
        view.__name__: view,
        "mathutils": mathutils,
        "numpy": ModuleType("numpy"),
    }
    with patch.dict(sys.modules, stubs):
        modules = [import_module(f"{package.__name__}.{name}")
                   for name in ("frame", "mesh_analysis", "detect", "roles", "student_objects")]
    return modules


frame, mesh_analysis, detect, roles, student_objects = load_plugin_modules()


class CropBoxTests(unittest.TestCase):
    def test_scaled_region_in_pixel_coordinates(self):
        self.assertEqual(
            frame._crop_box((1600, 1200), (800, 600), (80, 40, 640, 480), (2, 2)),
            {"x": 160, "y": 80, "w": 1280, "h": 960},
        )

    def test_clips_at_image_boundaries(self):
        self.assertEqual(
            frame._crop_box((400, 300), (400, 300), (-10, 240, 450, 100), (1, 1)),
            {"x": 0, "y": 240, "w": 400, "h": 60},
        )

    def test_rejects_tiny_or_outside_rectangles(self):
        for area in ((0, 10, 0, 100), (40, 40, -150, 100), (350, 250, 100, 100),
                     (700, 10, 100, 100)):
            with self.subTest(area=area):
                self.assertIsNone(frame._crop_box((360, 280), (360, 280), area, (1, 1)))


class RadialProfileTests(unittest.TestCase):
    @staticmethod
    def profile(base_radius, top_radius, offset=0):
        return mesh_analysis.radial_profile(
            [(offset - base_radius, 0, 0), (offset + base_radius, 0, 0),
             (offset - top_radius, 0, 2), (offset + top_radius, 0, 2)],
            [(0, 2), (3, 1)],
        )

    def test_cylinder_and_translated_cylinder_have_the_same_profile(self):
        self.assertEqual(self.profile(1, 1), [1.0] * 17)
        self.assertEqual(self.profile(1, 1, 12), self.profile(1, 1))

    def test_taper_changes_the_profile_at_the_correct_height(self):
        self.assertEqual(self.profile(1, 0), [1 - sample / 16 for sample in range(17)])
        self.assertNotEqual(self.profile(1, 0), self.profile(1, 1))

    def test_empty_and_flat_meshes(self):
        self.assertEqual(mesh_analysis.radial_profile([], []), [0.0] * 17)
        self.assertEqual(mesh_analysis.radial_profile([(-1, 0, 2), (1, 0, 2)], [(0, 1)]),
                         [1.0] * 17)


class CapabilityDiffTests(unittest.TestCase):
    def setUp(self):
        self.before = {
            "mode": "OBJECT",
            "selected": [],
            "objects": {"Cube": {"id": 1, "kind": "MESH", "loc": [0, 0, 0],
                                 "quat": [1, 0, 0, 0], "scale": [1, 1, 1]}},
            "view": {"rotation": [1, 0, 0, 0], "location": [0, 0, 0], "distance": 4,
                     "perspective": "PERSP"},
            "shading": "SOLID",
        }

    def test_selection_move_and_axis_detected_together(self):
        after = deepcopy(self.before)
        after["selected"] = ["Cube"]
        after["objects"]["Cube"]["loc"] = [0, 0.25, 0]
        self.assertEqual(detect.diff_capabilities(self.before, after), [
            ("select.object", {"objects": ["Cube"]}),
            ("transform.move", {"object": "Cube", "delta": [0, 0.25, 0]}),
            ("transform.axisY", {"object": "Cube"}),
        ])

    def test_renaming_stable_identity_and_small_jitter_are_not_operations(self):
        after = deepcopy(self.before)
        renamed = after["objects"].pop("Cube")
        renamed["loc"] = [0, 0.00001, 0]
        after["objects"]["Still Life"] = renamed
        after["view"]["distance"] = 4.001
        self.assertEqual(detect.diff_capabilities(self.before, after), [])

    def test_camera_switch_and_material_preview(self):
        after = deepcopy(self.before)
        after["view"]["perspective"] = "CAMERA"
        after["shading"] = "MATERIAL"
        self.assertEqual(detect.diff_capabilities(self.before, after), [
            ("camera.view", {}), ("shading.mode", {"type": "MATERIAL"}),
            ("shading.material", {"type": "MATERIAL"}),
        ])


class ObjectFixture:
    def __init__(self, name, role):
        self.name = name
        self.properties = {roles.ROLE_ATTR: role}

    def get(self, key):
        return self.properties.get(key)


class SceneFixture(dict):
    def __init__(self, objects, **properties):
        super().__init__(properties)
        self.objects = objects


class RoleTests(unittest.TestCase):
    def test_uses_template_tag_and_ignores_duplicate_outside_membership(self):
        key = ObjectFixture("我改过灯名", "key-light")
        outsider = ObjectFixture("Key Light", "key-light")
        untagged = ObjectFixture("Camera", None)
        scene = SceneFixture([key, outsider, untagged], sketch_studio_objects={"main": key})
        with patch.object(roles.bpy.context, "scene", scene):
            self.assertIs(roles.find_role("key-light"), key)
            with self.assertRaises(roles.RoleError) as missing:
                roles.find_role("camera-main")
        self.assertEqual(missing.exception.code, "object_missing")

    def test_duplicate_reserved_role_is_rejected(self):
        scene = SceneFixture([ObjectFixture("One", "key-light"), ObjectFixture("Two", "key-light")],
                             sketch_template_version=1)
        with patch.object(roles.bpy.context, "scene", scene):
            with self.assertRaises(roles.RoleError) as duplicate:
                roles.role_index()
        self.assertEqual(duplicate.exception.code, "duplicate_role")

    def test_template_identity_resolves_only_supported_version(self):
        scene = SceneFixture([], sketch_template_id="light", sketch_template_version=1)
        with patch.object(roles.bpy.context, "scene", scene):
            self.assertEqual(roles.template_document(), {"templateId": "light", "templateVersion": 1})
            scene["sketch_template_version"] = 99
            self.assertIsNone(roles.template_document())

    def test_student_primitive_name_resolution(self):
        self.assertEqual(student_objects.named_primitive("圆柱体.002"), "cylinder")
        self.assertEqual(student_objects.named_primitive("UV Sphere.001"), "uv_sphere")
        self.assertIsNone(student_objects.named_primitive("Sphere Lamp"))
