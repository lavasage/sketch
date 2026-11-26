"""课堂自建静物及衬布。素材默认是石膏色，可切换保留的真实材质。"""

from pathlib import Path

import bpy

ASSET_ATTR = "sketch_asset_id"
ASSETS = {
    "asset-vase": "花瓶",
    "asset-pottery-jar": "陶罐",
    "asset-wine-bottle": "酒瓶",
    "asset-glass": "玻璃杯",
    "asset-bowl": "碗",
    "asset-apple": "苹果",
    "asset-pear": "梨",
    "asset-book": "书",
    "asset-candlestick": "蜡烛与烛台",
    "asset-wooden-box": "木箱",
    "asset-cloth-fold": "平铺折边衬布",
    "asset-cloth-drop": "垂褶衬布",
}
ASSET_DIR = Path(__file__).resolve().with_name("still-life-assets")


def load_object(asset_id, collection):
    if asset_id not in ASSETS:
        raise ValueError("找不到这件课堂素材。")
    file = ASSET_DIR / (asset_id + ".blend")
    with bpy.data.libraries.load(str(file), link=False) as (source, target):
        if "SketchAsset" not in source.objects:
            raise ValueError("找不到课堂素材对象。")
        target.objects = ["SketchAsset"]
    obj = target.objects[0]
    if obj is None or obj.get(ASSET_ATTR) != asset_id:
        raise ValueError("课堂素材身份不匹配。")
    obj.name = ASSETS[asset_id]
    collection.objects.link(obj)
    return obj


def insert(asset_id, context):
    if context.mode != "OBJECT":
        raise ValueError("请在物体模式下选择课堂素材。")
    obj = load_object(asset_id, context.collection)
    obj.location = context.scene.cursor.location
    # 轮询计时器开练时没有区域上下文；可选对象属于当前视图层。
    for selected in context.view_layer.objects:
        if selected.select_get(view_layer=context.view_layer):
            selected.select_set(False, view_layer=context.view_layer)
    obj.select_set(True)
    context.view_layer.objects.active = obj
    return obj


def set_real_material(obj, real):
    if obj is None or obj.get(ASSET_ATTR) not in ASSETS:
        raise ValueError("请先选中一件课堂素材。")
    originals = obj["sketch_real_materials"]
    plaster = obj["sketch_plaster"]
    for index in range(len(obj.data.materials)):
        original = originals.get(str(index))
        if original is not None:
            obj.data.materials[index] = original if real else plaster
