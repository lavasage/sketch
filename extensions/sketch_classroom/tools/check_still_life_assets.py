"""QA：从结构画室添加整批素材，确认真实材质、石膏和网格回读。"""

import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import roles, still_life

SESSION = "9a2af6b7-332e-4199-88e7-899cf2d133ea"
ATTEMPT = "e0bd6550-e6e4-48ce-9c08-f326225319b9"


def check():
    assert bpy.context.scene.get("sketch_asset_library")
    assert len(still_life.ASSETS) == 12
    for asset in still_life.ASSETS:
        file = still_life.ASSET_DIR / (asset + ".blend")
        assert file.stat().st_size < 2 * 1024 * 1024
        obj = still_life.insert(asset, bpy.context)
        assert obj.get("sketch_asset_license") == "CC0-1.0"
        assert abs(min(vertex.co.z for vertex in obj.data.vertices)) < 1e-6
        plaster = obj["sketch_plaster"]
        assert all(value == plaster for value in obj.data.materials)
        still_life.set_real_material(obj, True)
        assert all(value != plaster for value in obj.data.materials)
        for material in (*obj.data.materials, plaster):
            surface = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            for color in (material.diffuse_color, surface.inputs["Base Color"].default_value):
                assert color[0] == color[1] == color[2], (asset, material.name, color[:])
        still_life.set_real_material(obj, False)
        assert all(value == plaster for value in obj.data.materials)
        snap = roles.snapshot(SESSION, ATTEMPT)
        row = next(item for item in snap["added"] if item["name"] == obj.name)
        assert row["primitive"] == asset and row["mesh"]["vertexCount"] > 0
        assert len(row["mesh"]["profile"]) == 17
        print(f"{asset}: {file.stat().st_size} bytes, {row['mesh']['vertexCount']} vertices")
        bpy.data.objects.remove(obj, do_unlink=True)


if __name__ == "__main__":
    check()
