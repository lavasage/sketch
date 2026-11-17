# @sketch/scene-schema

依据方案 §4 M1、§6.4、§6.6 和 §6.12，提供共享场景 JSON 的 Zod 校验、TypeScript 类型和版本迁移入口。当前为契约审阅稿。依赖仅限 Zod。

## 接口

- `SceneSchema` 和 `Scene` 用于校验、读取、保存场景快照。对象、灯光、材质、相机、环境和渲染设置的校验器与类型也可单独使用。
- `CURRENT_SCHEMA_VERSION` 是快照格式版本。`migrateScene` 检查版本、依次应用已登记的迁移、用当前 schema 校验结果。初版的迁移表为空。历史版本需要在表中提供显式迁移，未知未来版本报错。
- `cameras.landscape` 和 `cameras.portrait` 分别保存 16:9 与 9:16 构图书签。提交时的双画幅要求由验收规则处理。
- `animation` 预留空对象。贴图资产 ID 也作为模型占位。时间轴、贴图上传与渲染行为属于各自工作流。

```ts
import { migrateScene } from "@sketch/scene-schema";

const scene = migrateScene(JSON.parse(snapshotJson));
console.log(scene.cameras.landscape.bookmarks.length);
```

从仓库根目录运行 `pnpm --filter @sketch/scene-schema typecheck` 和 `pnpm exec vitest run --configLoader runner packages/scene-schema`。

完整的 [双画幅 JSON 样例](examples/dual-camera.scene.json) 可用于联调。单测直接读取同一份 JSON，覆盖两个画幅各自的活动相机和当前版本的迁移入口。样例参数仅供审阅。

冻结前对照 §4 确认 8 个相机机位的上限按画幅还是按整个场景计算。结构校验与提交规则分层。草稿须包含两个画幅的相机集合，允许空书签，双画幅提交要求由验收规则处理。

## 生成 JSON Schema（审阅草案）

`createSceneJsonSchema()` 从当前 Zod 校验器返回 JSON Schema Draft 2020-12 对象。生成用现有依赖的 `zod/v4` 子路径，沿用锁文件。版本迁移和 Zod 运行时错误由 `migrateScene` 管理。JSON Schema 表达当前版本的 JSON 结构约束。

在 Node.js 24 和已安装依赖的仓库根目录预览生成结果：

```sh
node --input-type=module -e 'import { createSceneJsonSchema } from "./packages/scene-schema/src/index.ts"; console.log(JSON.stringify(createSceneJsonSchema(), null, 2));'
```

输出文件位置和 OpenAPI 引用由传输契约审阅决定。生成物接入后，CI 应从校验器重新生成并检查差异。

Draft 2020-12 三元组显式生成长度为 3 的约束。Zod v4 校验映射前会略过名为 `__proto__` 的自有键。为保持 v3 对 JSON 快照的行为，映射先用同一 value schema 校验该键的值，再交给 record 清理该键。生成器使用校验器的输出结构，映射的 `additionalProperties` 仍引用同一 value schema。局部 AJV 实验对比了 19 组 v3、v4 和生成 Schema 的接受结果，也核对了两版运行时解析值和迁移错误类型。采用新版 Zod 的调用方应避免依赖详细异常文本和 ZodError 运行时类的身份。

## 审阅中的 wire 约定

| 待确认                             | 当前草案                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TODO(CONFIRM) 快照版本、错误与演进 | 起始 `schemaVersion` 为整数 `1`，独立于三件套 `v0.1` 标签。结构拒绝未知字段，未来版本及缺少迁移的历史版本显式报错。                                                                   |
| TODO(CONFIRM) ID 与引用            | 非空字符串 ID。当前做结构检查。确认 key/id 一致性、父子关系与环、根顺序、材质和活动相机引用的校验层级后再补语义检查。导入对象资产引用暂未定义，`kind: "imported"` 只保留公共字段。    |
| TODO(CONFIRM) 形体与坐标           | 形体 wire 枚举见 `PrimitiveTypeSchema`，参数为有限数值字典。待确定各形体参数名称与范围、旋转单位及顺序、坐标系手性及接受的缩放范围。GLB 目标按 §6.6 使用米和 Y 轴朝上。               |
| TODO(CONFIRM) 材质                 | 两种模式用 `mode` 区分，颜色用 `#RRGGBB`，明度用 0–10 档，粗糙度、金属度、不透明度用 0–1。待确认色彩空间、透明与自发光的单位和表达方式，以及 P1 贴图槽。                              |
| TODO(CONFIRM) 灯光                 | 角色为主光、辅光、轮廓光的可选枚举，强度为非负数，色温暂用 K，方位与仰角暂用角度。待确认强度单位、方向基准及各光型专有参数。                                                          |
| TODO(CONFIRM) 相机                 | 暂用 `position`、`target` 和毫米焦距，书签数组可空，暂按每画幅最多 8 个，可选活动书签 ID。待确认书签上限范围、无书签保存语义、传感器基准、上方向与景深占位。                          |
| TODO(CONFIRM) 环境与渲染           | 背景为纯色或上下渐变，HDRI 是字符串引用，雾效暂用颜色与密度，地面是阴影接收面开关。待确认引用方式、密度及曝光度量。默认柔阴影由创作入口写入新场景，校验器要求快照提供明确的阴影模式。 |
| TODO(CONFIRM) Timeline             | 无数据或空对象。未来版本加入轨道与关键帧前，先定义迁移。                                                                                                                              |
