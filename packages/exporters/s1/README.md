# S1 · 场景交换样例

三种交换格式的样例与探针，用于确认 Blender／DIVA 侧能读到什么。完整结论、逐项数据与 DIVA 交测清单见 [S1 Blender 导入首验](../../../docs/S1-blender-report.md)。

| 文件               | 来源                                                 |
| ------------------ | ---------------------------------------------------- |
| `case.json`        | 用例：三个形体 + 一盏点光 + 一台相机                 |
| `create-glb.mjs`   | 用 three 的 `GLTFExporter` 从 `case.json` 生成 GLB   |
| `blender_probe.py` | 由 Blender 导出 OBJ／FBX，再逐个导入空场景并记录结果 |
| `samples/`         | GLB／OBJ＋MTL／FBX 样例与 `blender-results.json`     |

样例以 Y 向上、米为单位；导入 Blender 后按 Z 向上呈现，世界坐标符合 `(x, y, z) → (x, -z, y)`。方体中心 `(1, 0, 0.5)`、尺寸 `1×1×1`，球直径 `1.5`，圆柱高 `2`；GLB 与 FBX 另带点光 `(3, -4, 5)` 与相机 `(5, -7, 4)`、镜头约 `31.26 mm`。

## 复现

```sh
pnpm --filter @sketch/exporters spike:s1:glb     # 场景根目录，重生成 GLB
"/e/Sage/Environment/Sketch/Blender/blender-4.5.16-windows-x64/blender.exe" \
  --background --factory-startup --disable-autoexec --python-exit-code 1 \
  --python packages/exporters/s1/blender_probe.py
```

探针会覆盖 `samples/` 下的 OBJ、FBX 与结果 JSON。2026-11-17 在 Blender 4.5.16 LTS 复跑，结果 JSON 与既有逐字节一致；`sketch-s1.glb` 重跑后哈希不变。OBJ／FBX 的字节会变（`vn` 法线表与 `f` 法线索引重排，数值不变），复跑后 `git checkout -- samples/` 还原即可。
