# @sketch/editor-core

工作流 A 的纯逻辑编辑状态，使用 Zustand vanilla store 和 Immer。依赖 v0.1 场景模型。所有编辑经命令进入 store，持久化和视口由各自工作流处理。

```ts
import { AddObject, createEditorStore, TransformObjects } from "@sketch/editor-core";

const store = createEditorStore(initialScene);
store.getState().execute(AddObject(object));
store.getState().execute(TransformObjects({ [object.id]: nextTransform }, dragId));
store.getState().undo();
```

- `createEditorStore(scene)` 返回 Zustand `StoreApi`。从 `getState()` 读取 `scene`、`canUndo`、`canRedo`，通过 `subscribe` 监听。使用 `execute`、`undo`、`redo`、`reset` 更新。
- `AddObject(object)` 添加对象并维护顶层顺序。已有 ID、未知父对象或未知材质引用不会进入历史。
- `TransformObjects(transforms, mergeKey?)` 接收对象 ID 到完整变换的映射。按手势生成独立键，只有连续且目标集相同的命令合并。
- `SetMaterial(objectId, material)` 接受材质对象、已有材质 ID 或 `null`，分别写入并赋值、引用、清除绑定。写入共享材质会影响引用该 ID 的所有对象。
- `RemoveObject(objectId)` 删除对象和其后代，保留可共享的材质。撤销恢复对象、顺序和原引用。
- 未产生变更的命令返回 `false`，不占历史也不清除重做栈。执行新变更会清除重做栈。用 `reset(scene)` 载入另一份快照并清空历史。

命令须为同步纯函数，通过 `do(scene)` 返回新快照，并通过 `undo(scene, before)` 恢复快照。可选 `merge(next)` 返回从合并前的快照执行即可重放最终结果的命令。

从根目录运行 `pnpm --filter @sketch/editor-core typecheck` 和 `pnpm exec vitest run --configLoader runner packages/editor-core`。
