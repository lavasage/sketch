"""给光影模板写稳定角色标签与模板身份。

用法（在仓库根目录）：
    blender -b apps/web/public/blender-lessons/light.blend --python extensions/sketch_classroom/tools/tag_template.py

写三样东西，都是自定义属性，不改几何、材质和灯参数：
    场景：sketch_template_id = "light"，sketch_template_version = 1
    对象：sketch_role = key-light / camera-main / shape-cube / shape-sphere
"""

import sys

import bpy

TEMPLATE_ID = "light"
TEMPLATE_VERSION = 1

# 只按出厂显示名认一次，之后一律用标签，学生改名字也不影响。
ROLE_BY_NAME = {
    "Key Light": "key-light",
    "Camera": "camera-main",
    "Cube": "shape-cube",
    "Sphere": "shape-sphere",
}


def main():
    scene = bpy.context.scene
    scene["sketch_template_id"] = TEMPLATE_ID
    scene["sketch_template_version"] = TEMPLATE_VERSION

    tagged = {}
    for name, role in ROLE_BY_NAME.items():
        obj = bpy.data.objects.get(name)
        if obj is None:
            print("MISSING %s" % name)
            return 1
        obj["sketch_role"] = role
        tagged[role] = obj.name

    # 清掉可能残留的第二个标签，避免扩展报 duplicate_role。
    for obj in bpy.data.objects:
        role = obj.get("sketch_role")
        if role and tagged.get(role) != obj.name:
            del obj["sketch_role"]
            print("CLEARED duplicate role %s on %s" % (role, obj.name))

    bpy.ops.wm.save_mainfile()
    print("TAGGED %s v%s" % (TEMPLATE_ID, TEMPLATE_VERSION))
    for role, name in sorted(tagged.items()):
        print("  %-14s <- %s" % (role, name))
    print("SAVED %s" % bpy.data.filepath)
    return 0


if __name__ == "__main__":
    sys.exit(main())
