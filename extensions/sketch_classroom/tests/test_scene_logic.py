"""Exercise the shipped Python logic with only standard-library fixtures."""

from copy import deepcopy
from importlib import import_module
from itertools import pairwise, product
from math import cos, hypot, pi, radians, sin
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch


def load_plugin_modules():
    # Import the production submodules without starting the add-on's __init__.py.
    package = ModuleType("sketch_classroom_under_test")
    package.__path__ = [str(Path(__file__).resolve().parents[1])]
    stubs = {
        name: ModuleType(name)
        for name in (
            "bpy", "bpy_extras", "bpy_extras.view3d_utils", "mathutils",
            "numpy", "blf", "gpu", "gpu_extras", "gpu_extras.batch",
        )
    }
    stubs[package.__name__] = package
    stubs["bpy"].context = SimpleNamespace(scene=None)
    stubs["bpy_extras.view3d_utils"].location_3d_to_region_2d = None
    stubs["mathutils"].Quaternion = stubs["mathutils"].Vector = None
    stubs["gpu_extras.batch"].batch_for_shader = None
    names = (
        "frame", "mesh_analysis", "detect", "roles", "student_objects",
        "guide_hud", "material_bench", "perspective_model",
    )
    with patch.dict(sys.modules, stubs):
        return [import_module(f"{package.__name__}.{name}") for name in names]


frame, mesh_analysis, detect, roles, student_objects, guide_hud, material_bench, perspective_model = load_plugin_modules()


class PerspectiveStartTests(unittest.TestCase):
    def test_first_one_point_open_is_skewed_but_reopening_keeps_the_students_rotation(self):
        model = Mock()
        model.get.return_value = perspective_model.MODEL_ROLE
        scene = MagicMock()
        scene.objects = [model]
        scene.get.side_effect = {}.get
        view_objects = MagicMock()
        view_objects.__iter__.return_value = iter((model,))
        context = SimpleNamespace(view_layer=SimpleNamespace(objects=view_objects, update=Mock()),
                                  window_manager=SimpleNamespace(windows=[]))
        with patch.object(perspective_model.bpy, "context", context):
            perspective_model.prepare_exercise(scene, "perspective-01-face")
            self.assertAlmostEqual(model.rotation_euler.z, radians(18))
            scene.get.side_effect = {"sketch_lesson_id": "perspective-01-face"}.get
            model.rotation_euler.z = 0
            perspective_model.prepare_exercise(scene, "perspective-01-face")
            self.assertEqual(model.rotation_euler.z, 0)

    def test_each_step_selects_the_box_and_orbit_steps_hide_the_right_wall(self):
        model, other, wall = Mock(), Mock(), Mock()
        model.get.return_value = perspective_model.MODEL_ROLE
        scene = MagicMock()
        scene.objects = [model]
        scene.get.side_effect = {"sketch_lesson_id": "perspective-02-corner",
                                 perspective_model.ROOM_OBJECTS_ATTR: {"wall-right": wall}}.get
        view_objects = MagicMock(active=other)
        view_objects.__iter__.side_effect = lambda: iter((model, other))
        layer = SimpleNamespace(objects=view_objects, update=Mock())
        context = SimpleNamespace(view_layer=layer, window_manager=SimpleNamespace(windows=[]))
        with patch.object(perspective_model.bpy, "context", context):
            for lesson in ("perspective-01-face", "perspective-02-corner", "perspective-03-pitch",
                           "perspective-04-ortho"):
                with self.subTest(lesson=lesson):
                    perspective_model.prepare_exercise(scene, lesson)
                    other.select_set.assert_called_with(False, view_layer=layer)
                    model.select_set.assert_called_with(True, view_layer=layer)
                    self.assertIs(layer.objects.active, model)
                    if lesson in ("perspective-03-pitch", "perspective-04-ortho"):
                        wall.hide_set.assert_called_once_with(True)
                        wall.hide_set.reset_mock()
                    else:
                        wall.hide_set.assert_not_called()


class MaterialNodesTests(unittest.TestCase):
    def test_old_striped_wall_is_restored_and_only_one_display_sheet_is_created(self):
        plain = object()
        wall = SimpleNamespace(data=SimpleNamespace(materials=[object()]))
        members = {"backdrop": wall, "wall-left": SimpleNamespace(active_material=plain)}
        scene, sheet = MagicMock(), MagicMock()
        mesh = SimpleNamespace(materials=[])
        objects = SimpleNamespace(new=Mock(return_value=sheet))
        with patch.object(material_bench, "display_paper_mesh", return_value=mesh), \
             patch.object(material_bench.bpy, "data", SimpleNamespace(objects=objects), create=True), \
             patch.object(material_bench, "_make_principled_material", return_value=object()):
            for _ in range(2):
                material_bench._prepare_backdrop(scene, members)
        self.assertEqual(wall.data.materials, [plain])
        self.assertIs(members[material_bench.PAPER_ROLE], sheet)
        scene.collection.objects.link.assert_called_once_with(sheet)

    def test_reads_material_through_the_active_localized_output(self):
        values = {
            "Base Color": (.3, .3, .3, 1), "Roughness": .75,
            "Metallic": .25, "Transmission Weight": .5,
        }
        inputs = {name: SimpleNamespace(default_value=value, is_linked=False) for name, value in values.items()}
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
    material_guide = {
        "unitTitle": "06 材质", "stepNumber": 5, "totalSteps": 5, "title": "给三件静物分别配材质",
        "tips": [
            "用 鼠标左键 选「陶罐」，在材质属性设糙度 0.70、金属度 0、透射权重 0。",
            "选「金属球」，打开红色棋盘球「材质 / 表面」，填金属度 1、糙度 0.25、透射权重 0。",
            "另选「玻璃杯」，在它的材质填金属度 0、糙度 0.10，在「透射」里填权重 1。看三种质感后检查。",
        ],
    }
    structure_guide = {
        "unitTitle": "04 结构", "stepNumber": 1, "totalSteps": 4, "title": "搭出完整台灯",
        "tips": [
            "鼠标移回三维视口，按 Shift + A 选网格中的立方体作底座。按 N 展开侧栏，尺寸填 0.14/0.14/0.03，位置填 0/-0.12/0.015（三栏依次为 X/Y/Z）。",
            "移回视口，同法加柱体作灯杆：尺寸 0.03/0.03/0.20，位置 0/-0.12/0.13。再加锥体作灯罩：尺寸 0.16/0.16/0.10，位置 0/-0.12/0.25。",
            "在视口先点灯杆，按住 Shift 加选灯罩、底座。最后点底座，让它成为活动物体。",
            "按 Ctrl + P 选「物体 (保持变换)」。按 G 移动底座，确认三件一起动，按 Esc 归位后检查。",
        ],
    }

    @staticmethod
    def measure(size, value):
        return size * sum(.6 if char.isascii() else 1 for char in value)

    def assert_complete_tips(self, rows, expected):
        tips = []
        for _, _, _, text, color in rows:
            if color == guide_hud.BODY:
                if text.startswith("•  "):
                    tips.append("")
                tips[-1] += "".join(text.lstrip("• ").split())
        self.assertEqual(tips, ["".join(tip.split()) for tip in expected])

    def test_monochrome_palette_preserves_text_hierarchy(self):
        for color in (guide_hud.CHARCOAL, guide_hud.EDGE, guide_hud.TITLE,
                      guide_hud.BODY, guide_hud.GRAPHITE):
            self.assertEqual(color[:3], (color[0],) * 3)
        self.assertGreater(guide_hud.TITLE[0], guide_hud.BODY[0])
        self.assertGreater(guide_hud.BODY[0], guide_hud.GRAPHITE[0])
        self.assertGreater(guide_hud.GRAPHITE[0] - guide_hud.CHARCOAL[0], .5)

    def test_wraps_chinese_punctuation_shortcuts_and_long_tokens(self):
        cases = (
            ("选中物体，按 Shift + D。", 12, ["选中物体，按", "Shift + D。"]),
            ("选中「陶罐」。", 5, ["选中「陶", "罐」。"]),
            ("123456789", 4, ["1234", "5678", "9"]),
        )
        for text, width, expected in cases:
            with self.subTest(text=text, width=width):
                self.assertEqual(guide_hud.wrap_text(text, width, len), expected)

    def test_material_note_is_smaller_and_follows_operations(self):
        guide = {"unitTitle": "06 材质", "stepNumber": 5, "totalSteps": 5, "title": "配材质",
                 "tips": ["选中静物。", "* 材质栏为空时，点「新建」。", "调整糙度。"]}
        _, rows = guide_hud.hud_layout(guide, 1440, 800, 0, 1, lambda size, text: len(text) * size)
        operations = [row for row in rows if row[3].startswith("•")]
        self.assertEqual(len(operations), 2)
        note = next(row for row in rows if row[3].startswith("*"))
        self.assertLess(note[2], operations[-1][2])
        self.assertLess(note[1], operations[-1][1])
        self.assertEqual(note[4], guide_hud.GRAPHITE)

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
        for message, color in [("已通过", guide_hud.MINT), ("未通过 · 把主光移到右侧", guide_hud.GOLD)]:
            guide.update(feedback=message, action="下一步" if message == "已通过" else "检查这一步")
            _, rows = guide_hud.hud_layout(guide, 1500, 900, 270, 1, measure)
            self.assertEqual(rows[2][3:], (message, color))
            self.assertIn(guide["action"], rows[-1][3])
        self.assertIsNone(guide_hud.hud_layout(guide, 30, 20, 0, 1, measure))

    def test_required_material_and_structure_tips_fit_in_typical_viewports(self):
        viewports = (
            (1280, 720, 1), (1366, 768, 1), (1440, 900, 1),
            (1920, 1080, 1), (1000, 540, 1), (1086, 590, 1.25),
        )
        guides = self.material_guide, self.structure_guide
        for guide, (width, height, scale), sidebar in product(guides, viewports, (0, 270)):
            with self.subTest(unit=guide["unitTitle"], width=width, height=height, sidebar=sidebar):
                (x, y, w, h), rows = self.layout(guide, width, height, sidebar, scale)
                self.assert_complete_tips(rows, guide["tips"])
                self.assertGreaterEqual(y, height * .28)
                self.assertLess(x + w, width - sidebar)
                self.assertLess(y + h, height)
                self.assertFalse(any("还有" in row[3] for row in rows))

    def layout(self, guide, width, height, sidebar=0, scale=1, *, collapsed=False, overlap=0):
        return guide_hud.hud_layout(
            guide, width, height, sidebar, scale, self.measure, collapsed, overlap
        )

    def test_short_viewport_counts_omitted_tips_and_never_draws_partial_tips(self):
        for guide, height in product((self.material_guide, self.structure_guide), (100, 300)):
            with self.subTest(unit=guide["unitTitle"], height=height):
                (_, y, _, h), rows = self.layout(guide, 1366, height)
                shown = sum(row[3].startswith("•  ") for row in rows)
                self.assertLess(shown, len(guide["tips"]))
                self.assert_complete_tips(rows, guide["tips"][:shown])
                text = "".join(row[3] for row in rows)
                self.assertIn(f"还有 {len(guide['tips']) - shown} 条必做项", text)
                self.assertIn("请按 N 在右侧『课堂』查看全部", text)
                self.assertGreaterEqual(y, 0)
                self.assertLess(y + h, height)

    def test_narrow_viewport_wraps_a_short_notice_with_count_and_shortcut(self):
        (_, y, _, h), rows = self.layout(self.structure_guide, 100, 72)
        self.assert_complete_tips(rows, [])
        self.assertGreater(len(rows), 1)
        self.assertEqual("".join("".join(row[3].split()) for row in rows), "还有4条必做，按N查看")
        self.assertGreaterEqual(y, 0)
        self.assertLess(y + h, 72)

    def test_top_margin_survives_long_tips_and_notice_fallback(self):
        guide = dict(self.structure_guide, tips=["旋转并观察建筑方盒。" * 24] * 3)
        viewports = product((72, 100, 260, 768, 1080), (1, 1.25, 2), (0, 60), (False, True))
        for height, scale, overlap, collapsed in viewports:
            with self.subTest(height=height, scale=scale, overlap=overlap, collapsed=collapsed):
                layout = self.layout(
                    guide, 1080, height, 240, scale, collapsed=collapsed, overlap=overlap
                )
                if layout is None:
                    self.assertLess(height - overlap, round(48 * scale) + 10)
                    continue
                (_, bottom, _, card_height), rows = layout
                ceiling = height - max(overlap, min(round(48 * scale), height // 6))
                self.assertLessEqual(bottom + card_height, ceiling)
                self.assertGreaterEqual(bottom, 0)
                for _, baseline, size, _, _ in rows:
                    self.assertLessEqual(baseline + size, ceiling)

    def test_restores_guidance_even_when_a_native_capture_fails(self):
        area = SimpleNamespace(tag_redraw=lambda: None)
        with patch.object(guide_hud, "_guide", {"title": "临时隐藏"}):
            with self.assertRaises(RuntimeError), guide_hud.without_guide(area):
                self.assertTrue(guide_hud._suppressed)
                raise RuntimeError("capture failed")
            self.assertFalse(guide_hud._suppressed)


class CropBoxTests(unittest.TestCase):
    def test_scaled_and_clipped_pixel_coordinates(self):
        cases = (
            ((1600, 1200), (800, 600), (80, 40, 640, 480), (2, 2),
             {"x": 160, "y": 80, "w": 1280, "h": 960}),
            ((400, 300), (400, 300), (-10, 240, 450, 100), (1, 1),
             {"x": 0, "y": 240, "w": 400, "h": 60}),
        )
        for image, window, area, scale, expected in cases:
            with self.subTest(area=area, scale=scale):
                self.assertEqual(frame._crop_box(image, window, area, scale), expected)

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
        for vertices, edges, radius in (([], [], 0.0), ([(-1, 0, 2), (1, 0, 2)], [(0, 1)], 1.0)):
            with self.subTest(radius=radius):
                self.assertEqual(mesh_analysis.radial_profile(vertices, edges), [radius] * 17)

    def test_flat_cap_and_inset_only_have_no_recessed_rim(self):
        def ring(radius, height):
            return [(radius, 0, height), (-radius, 0, height),
                    (0, radius, height), (0, -radius, height)]

        outer = ring(.075, 0) + ring(.075, .20)
        inset = ring(.060, .20)
        profile = [.075] * 17
        for inner, recessed in (([], False), (inset, False), (inset + ring(.060, .18), True)):
            with self.subTest(vertices=len(inner)):
                self.assertEqual(mesh_analysis.has_recessed_rim(outer + inner, profile), recessed)

    def test_spine_only_detects_left_upper_long_bevel(self):
        left = [(-.08, -.11, .009), (-.08, .11, .009), (-.074, .11, .015), (-.074, -.11, .015)]
        right = [(-x, y, z) for x, y, z in left]
        vertices = left + right + [(-.08, -.11, -.015), (.08, .11, -.015)]
        for indices, left_spine in (((0, 1, 2, 3), True), ((4, 5, 6, 7), False), ((0, 3, 7, 4), False)):
            with self.subTest(indices=indices):
                mesh = SimpleNamespace(polygons=[SimpleNamespace(vertices=indices)])
                self.assertEqual(mesh_analysis.has_left_spine(mesh, vertices), left_spine)

    def test_spine_supports_multi_segment_bevel_and_rejects_other_edges(self):
        def beveled_box(segments, *, flip_x=False, flip_z=False, with_bottom=False, all_edges=False):
            w = 0.006
            loop = []
            for corner in range(4):
                start = pi * corner / 2
                x_sign, z_sign = ((1, 1), (-1, 1), (-1, -1), (1, -1))[corner]
                if segments and (corner == 1 or (corner == 2 and with_bottom) or all_edges):
                    for i in range(segments + 1):
                        t = start + pi * i / (2 * segments)
                        loop.append((x_sign * (0.08 - w) + w * cos(t),
                                     z_sign * (0.015 - w) + w * sin(t)))
                else:
                    loop.append((0.08 * x_sign, 0.015 * z_sign))
            sx = -1 if flip_x else 1
            sz = -1 if flip_z else 1
            loop = [(x * sx, z * sz) for x, z in loop]
            if sx * sz < 0:
                loop.reverse()
            n = len(loop)
            y = 0.11 - w if all_edges else 0.11
            vertices = [(x, -y, z) for x, z in loop] + [(x, y, z) for x, z in loop]
            polygons = []
            edges = tuple(pairwise((*range(n), 0)))
            for i, j in edges:
                dx, dz = (end - start for start, end in zip(loop[i], loop[j]))
                edge_len = hypot(dx, dz)
                polygons.append(
                    SimpleNamespace(
                        index=len(polygons),
                        vertices=(i, j, j + n, i + n),
                        normal=(dz / edge_len, 0.0, -dx / edge_len),
                    )
                )
            for sign, side_start in ((-1, 0), (1, n)):
                if all_edges:
                    # The eight profile points meet four inset cap corners through
                    # four short edge bevels and four triangular corner faces.
                    cap_start = len(vertices)
                    vertices.extend((x, sign * 0.11, z) for x, z in (
                        (0.08 - w, 0.015 - w), (-0.08 + w, 0.015 - w),
                        (-0.08 + w, -0.015 + w), (0.08 - w, -0.015 + w),
                    ))
                    for i, j in edges:
                        cap_i, cap_j = cap_start + i // 2, cap_start + j // 2
                        face = (side_start + i, side_start + j, cap_j)
                        if cap_i != cap_j:
                            face += (cap_i,)
                        polygons.append(SimpleNamespace(vertices=face))
                    cap = tuple(range(cap_start, cap_start + 4))
                else:
                    cap = tuple(range(side_start, side_start + n))
                polygons.append(SimpleNamespace(index=len(polygons), vertices=cap, normal=(0.0, sign, 0.0)))
            return SimpleNamespace(polygons=polygons), vertices

        for segments, bottom in product((1, 2, 3, 4), (False, True)):
            with self.subTest(segments=segments, with_bottom=bottom):
                mesh, vertices = beveled_box(segments, with_bottom=bottom)
                if not bottom:
                    self.assertTrue(mesh_analysis.has_chamfer(mesh))
                self.assertTrue(mesh_analysis.has_left_spine(mesh, vertices))

        for name, kwargs in (
            ("unbeveled", {"segments": 0}),
            ("bottom_left", {"segments": 2, "flip_z": True}),
            ("right_edge", {"segments": 2, "flip_x": True}),
            ("all_twelve_edges", {"segments": 1, "all_edges": True}),
        ):
            with self.subTest(case=name):
                mesh, vertices = beveled_box(**kwargs)
                self.assertFalse(mesh_analysis.has_left_spine(mesh, vertices))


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


class RoleObject:
    def __init__(self, name, role):
        self.name = name
        self.get = {roles.ROLE_ATTR: role}.get


class SceneFixture(dict):
    def __init__(self, objects, **properties):
        super().__init__(properties)
        self.objects = objects


class RoleTests(unittest.TestCase):
    def test_uses_template_tag_and_ignores_duplicate_outside_membership(self):
        key = RoleObject("我改过灯名", "key-light")
        outsider = RoleObject("Key Light", "key-light")
        untagged = RoleObject("Camera", None)
        scene = SceneFixture([key, outsider, untagged], sketch_studio_objects={"main": key})
        with patch.object(roles.bpy.context, "scene", scene):
            self.assertIs(roles.find_role("key-light"), key)
            with self.assertRaises(roles.RoleError) as missing:
                roles.find_role("camera-main")
        self.assertEqual(missing.exception.code, "object_missing")

    def test_duplicate_reserved_role_is_rejected(self):
        scene = SceneFixture([RoleObject("One", "key-light"), RoleObject("Two", "key-light")],
                             sketch_template_version=1)
        with patch.object(roles.bpy.context, "scene", scene), self.assertRaises(roles.RoleError) as duplicate:
            roles.role_index()
        self.assertEqual(duplicate.exception.code, "duplicate_role")

    def test_template_identity_resolves_only_supported_version(self):
        scene = SceneFixture([], sketch_template_id="light", sketch_template_version=1)
        with patch.object(roles.bpy.context, "scene", scene):
            self.assertEqual(roles.template_document(), {"templateId": "light", "templateVersion": 1})
            scene["sketch_template_version"] = 99
            self.assertIsNone(roles.template_document())

    def test_student_primitive_name_resolution(self):
        cases = (("圆柱体.002", "cylinder"), ("UV Sphere.001", "uv_sphere"), ("Ico Sphere", "uv_sphere"), ("Sphere Lamp", None))
        for name, primitive in cases:
            with self.subTest(name=name):
                result = student_objects.named_primitive(name)
                if primitive is None:
                    self.assertIsNone(result)
                else:
                    self.assertEqual(result, primitive)

    def test_primitive_type_adversarial_wrong_geometry_and_arbitrary_names(self):
        def make_obj(name, v_count, face_counts):
            verts = [SimpleNamespace() for _ in range(v_count)]
            polys = []
            for sides, cnt in face_counts.items():
                for _ in range(cnt):
                    polys.append(SimpleNamespace(vertices=tuple(range(sides))))
            return SimpleNamespace(name=name, data=SimpleNamespace(vertices=verts, polygons=polys), get=lambda _k, d=None: d)

        # 反向 1：错误几何体使用正确名称（立方体改名 Sphere/经纬球/Cone）绝不能误判为目标几何体
        self.assertEqual(student_objects.primitive_type(make_obj("Sphere", 8, {4: 6})), "cube")
        self.assertEqual(student_objects.primitive_type(make_obj("经纬球", 8, {4: 6})), "cube")
        self.assertEqual(student_objects.primitive_type(make_obj("Cone", 8, {4: 6})), "cube")
        self.assertEqual(student_objects.primitive_type(make_obj("Cube", 33, {3: 32, 32: 1})), "cone")
        self.assertEqual(student_objects.primitive_type(make_obj("UV Sphere", 64, {4: 32, 32: 2})), "cylinder")
        # 反向 2：细分方盒/自定义错误网格改名 Sphere，不得冒充球体
        self.assertEqual(student_objects.primitive_type(make_obj("Sphere", 26, {4: 24})), "unknown")

        # 正向 1：正确几何体任意命名（含默认经纬球、棱角球 Icosphere、自定义段数球/圆柱/圆锥）均可准确识别
        self.assertEqual(student_objects.primitive_type(make_obj("随便起的名_01", 8, {4: 6})), "cube")
        self.assertEqual(student_objects.primitive_type(make_obj("物体A", 482, {3: 64, 4: 448})), "uv_sphere")
        self.assertEqual(student_objects.primitive_type(make_obj("我的自建球", 42, {3: 80})), "uv_sphere")
        self.assertEqual(student_objects.primitive_type(make_obj("低模球", 114, {3: 32, 4: 96})), "uv_sphere")
        self.assertEqual(student_objects.primitive_type(make_obj("灯柱子", 32, {4: 16, 16: 2})), "cylinder")
        self.assertEqual(student_objects.primitive_type(make_obj("自定义灯罩", 17, {3: 16, 16: 1})), "cone")

        # 复杂替代建模（如整合并挤出的单网格台灯）：不误判为任意基本体，交给上层判分走暂无法评价/人工复核
        self.assertEqual(student_objects.primitive_type(make_obj("台灯整体", 120, {4: 118, 6: 2})), "unknown")

    def test_material_readback_supports_static_nodes_and_rejects_unreadable_textures(self):
        def make_socket(val, linked_node=None):
            if linked_node is None:
                return SimpleNamespace(is_linked=False, default_value=val, links=[])
            return SimpleNamespace(is_linked=True, default_value=val, links=[SimpleNamespace(from_node=linked_node)])

        rgb_node = SimpleNamespace(type="RGB", outputs=[SimpleNamespace(default_value=(0.2, 0.8, 0.4, 1.0))])
        val_node = SimpleNamespace(type="VALUE", outputs=[SimpleNamespace(default_value=0.35)])
        bsdf = SimpleNamespace(
            type="BSDF_PRINCIPLED",
            inputs={
                "Base Color": make_socket((0, 0, 0, 1), rgb_node),
                "Roughness": make_socket(0.5, val_node),
                "Metallic": make_socket(0.9),
                "Transmission Weight": make_socket(0.0),
            },
        )
        out = SimpleNamespace(type="OUTPUT_MATERIAL", is_active_output=True, inputs={"Surface": make_socket(None, bsdf)})
        mat = SimpleNamespace(use_nodes=True, node_tree=SimpleNamespace(nodes=[out, bsdf]))
        poly = SimpleNamespace(material_index=0, area=1.0)
        obj = SimpleNamespace(data=SimpleNamespace(polygons=[poly]), material_slots=[SimpleNamespace(material=mat), SimpleNamespace(material=None)])
        read = student_objects.material_readback(obj)
        self.assertEqual(read, {"value": 0.8, "roughness": 0.35, "metallic": 0.9, "transmission": 0.0})

        # 反向测试：连了无法静态求值的纹理节点时，应返回 None 而非编造数值
        tex_node = SimpleNamespace(type="TEX_IMAGE", outputs=[SimpleNamespace(default_value=(1, 1, 1, 1))])
        bsdf.inputs["Base Color"] = make_socket((0, 0, 0, 1), tex_node)
        self.assertIsNone(student_objects.material_readback(obj))
