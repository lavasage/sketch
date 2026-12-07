"""Exercise the shipped Python logic with only standard-library fixtures."""

from copy import deepcopy
from importlib import import_module
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch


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
        "blf": ModuleType("blf"),
        "gpu": ModuleType("gpu"),
        "gpu_extras": ModuleType("gpu_extras"),
    }
    batch = ModuleType("gpu_extras.batch")
    batch.batch_for_shader = None
    stubs[batch.__name__] = batch
    with patch.dict(sys.modules, stubs):
        modules = [import_module(f"{package.__name__}.{name}")
                   for name in ("frame", "mesh_analysis", "detect", "roles", "student_objects", "guide_hud",
                                "material_bench")]
    return modules


frame, mesh_analysis, detect, roles, student_objects, guide_hud, material_bench = load_plugin_modules()


class MaterialNodesTests(unittest.TestCase):
    def test_paints_rear_wall_with_a_localized_principled_shader(self):
        inputs = {name: SimpleNamespace(default_value=None) for name in
                  ("Base Color", "Roughness", "Emission Color", "Emission Strength")}
        surface = SimpleNamespace(name="原理化 BSDF", type="BSDF_PRINCIPLED", inputs=inputs)
        output = SimpleNamespace(name="材质输出", type="OUTPUT_MATERIAL")
        wave = SimpleNamespace(inputs={"Scale": SimpleNamespace(default_value=None)}, outputs={"Fac": object()})
        stops = [SimpleNamespace(), SimpleNamespace()]
        tones = SimpleNamespace(inputs={"Fac": object()}, outputs={"Color": object()},
                                color_ramp=SimpleNamespace(elements=stops))
        nodes = MagicMock()
        nodes.__iter__.side_effect = lambda: iter([output, surface])
        nodes.get.side_effect = {node.name: node for node in (output, surface)}.get
        nodes.new.side_effect = {"ShaderNodeTexWave": wave, "ShaderNodeValToRGB": tones}.__getitem__
        links = Mock()
        paint = SimpleNamespace(node_tree=SimpleNamespace(nodes=nodes, links=links))
        wall = SimpleNamespace(data=SimpleNamespace(materials=[object()]))
        data = SimpleNamespace(materials=SimpleNamespace(new=Mock(return_value=paint)))

        with patch.object(student_objects.bpy, "data", data, create=True):
            material_bench._paint_back_wall(wall)

        nodes.get.assert_not_called()
        self.assertEqual(wall.data.materials, [paint])
        self.assertEqual(inputs["Roughness"].default_value, .94)
        self.assertEqual(inputs["Emission Strength"].default_value, .55)
        self.assertEqual(wave.inputs["Scale"].default_value, 3.5)
        self.assertEqual([stop.position for stop in stops], [.15, .85])
        self.assertEqual(links.new.call_count, 3)
        links.new.assert_any_call(wave.outputs["Fac"], tones.inputs["Fac"])
        links.new.assert_any_call(tones.outputs["Color"], inputs["Base Color"])
        links.new.assert_any_call(tones.outputs["Color"], inputs["Emission Color"])

    def test_reads_material_through_the_active_localized_output(self):
        inputs = {name: SimpleNamespace(default_value=value, is_linked=False) for name, value in
                  (("Base Color", (.3, .3, .3, 1)), ("Roughness", .75),
                   ("Metallic", .25), ("Transmission Weight", .5))}
        shader = SimpleNamespace(name="原理化 BSDF", type="BSDF_PRINCIPLED", inputs=inputs)
        inactive = SimpleNamespace(name="材质输出", type="OUTPUT_MATERIAL", is_active_output=False)
        socket = SimpleNamespace(is_linked=True, links=[SimpleNamespace(from_node=shader)])
        active = SimpleNamespace(name="材质输出.001", type="OUTPUT_MATERIAL", is_active_output=True,
                                 inputs={"Surface": socket})
        material = SimpleNamespace(use_nodes=True, node_tree=SimpleNamespace(nodes=[inactive, shader, active]))
        obj = SimpleNamespace(data=SimpleNamespace(polygons=[SimpleNamespace(material_index=0)]),
                              material_slots=[SimpleNamespace(material=material)])

        result = student_objects.material_readback(obj)

        self.assertIsNotNone(result)
        self.assertEqual(result["roughness"], .75)
        self.assertEqual(result["metallic"], .25)
        self.assertEqual(result["transmission"], .5)


class GuideHudTests(unittest.TestCase):
    def test_monochrome_palette_preserves_text_hierarchy(self):
        for color in (guide_hud.CHARCOAL, guide_hud.EDGE, guide_hud.TITLE,
                      guide_hud.BODY, guide_hud.GRAPHITE):
            self.assertEqual(color[:3], (color[0],) * 3)
        self.assertGreater(guide_hud.TITLE[0], guide_hud.BODY[0])
        self.assertGreater(guide_hud.BODY[0], guide_hud.GRAPHITE[0])
        self.assertGreater(guide_hud.GRAPHITE[0] - guide_hud.CHARCOAL[0], .5)

    def test_wraps_chinese_without_orphaning_punctuation_or_shortcuts(self):
        self.assertEqual(guide_hud.wrap_text("选中物体，按 Shift + D。", 12, len),
                         ["选中物体，按", "Shift + D。"])
        self.assertEqual(guide_hud.wrap_text("选中「陶罐」。", 5, len), ["选中「陶", "罐」。"])

    def test_wraps_a_long_unbroken_token(self):
        self.assertEqual(guide_hud.wrap_text("123456789", 4, len), ["1234", "5678", "9"])

    def test_places_expanded_and_collapsed_guide_away_from_gizmo_and_sidebar(self):
        guide = {"unitTitle": "03 透视", "stepNumber": 2, "totalSteps": 4, "title": "转到两点透视",
                 "tips": ["点选建筑方盒，按 N 修改旋转。", "观察窗带向两侧收拢。"]}
        measure = lambda size, value: len(value) * size
        (x, y, width, height), rows = guide_hud.hud_layout(guide, 1500, 900, 270, 1, measure)
        self.assertGreaterEqual(x, 690)
        self.assertEqual(x + width, 1166)
        self.assertGreater(y, 450)
        self.assertEqual(y + height, 852)
        self.assertEqual(sum("•" in row[3] for row in rows), 2)
        _, compact = guide_hud.hud_layout(guide, 1500, 900, 270, 1, measure, collapsed=True)
        self.assertEqual(len(compact), 1)
        self.assertIn("转到两点透视", compact[0][3])
        self.assertIsNone(guide_hud.hud_layout(guide, 500, 350, 200, 1, measure))

    def test_restores_guidance_even_when_a_native_capture_fails(self):
        area = SimpleNamespace(tag_redraw=lambda: None)
        with patch.object(guide_hud, "_guide", {"title": "临时隐藏"}):
            with self.assertRaises(RuntimeError), guide_hud.without_guide(area):
                self.assertTrue(guide_hud._suppressed)
                raise RuntimeError("capture failed")
            self.assertFalse(guide_hud._suppressed)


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
