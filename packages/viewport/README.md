# viewport

职责为渲染与交互。由工作流 B 负责。

当前交付最小视口（P0-08）：把冻结的场景快照渲染成可交互画面，并附 S2 性能基准。变换控件、构图线与双画幅切换在 P0-11 的切片界面里接入。

## 接口

```tsx
import { SceneViewport } from "@sketch/viewport";

<SceneViewport scene={scene} selectedId={selectedId} onSelect={setSelectedId} />;
```

- `scene`：`@sketch/scene-schema` 的冻结快照，只读。组件不写回场景，改动一律经 `@sketch/editor-core` 的命令。
- `selectedId`／`onSelect`：选中态由调用方持有；点击形体回传 id，点空白回传 `undefined`。
- 渲染特性：单色／PBR 两种材质模式、方向／点／聚光三种光型与阴影、地面与网格、`frameloop="demand"` 按需渲染、同类型形体共用一份 geometry。

## 基准

`spike/` 是 S2 性能基准，用 200 形体加 3 盏阴影灯在 1080p 下测帧时间，对照实例化、按需渲染与质量分档。方法、数字与缺口见 [S2 视口性能基准](../../docs/S2-viewport-benchmark.md)。

```sh
pnpm --filter @sketch/viewport spike:build
pnpm --filter @sketch/viewport spike:preview
pnpm --filter @sketch/viewport spike:measure -- ../../docs/spikes/s2-1080p.jpg
```

## 约束

- 形体尺寸暂用固定默认值。`primitive.params` 的字段与单位是契约里的 `TODO(CONFIRM)`，未定前不接。
- 不引 UI 面板与业务预置场景，这些属工作流 C 与切片任务。
- 只依赖 `three` 与 `@react-three/*`；`editor-core`、`scene-schema` 不反向依赖本包。
