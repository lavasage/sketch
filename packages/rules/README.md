# @sketch/rules

工作流 A 的验收规则 DSL，输入 v0.1 场景与已知类型的 JSON 规则，输出通过与否。调用方需在接收外部配置时验证规则结构。

```ts
import { evaluateRule } from "@sketch/rules";

const passed = evaluateRule(
  {
    id: "shapes",
    label: "至少使用三种基础形体",
    expr: { op: "gte", left: { fn: "distinctPrimitiveTypes" }, right: 3 },
  },
  scene,
);
```

- `countObjects` 统计对象表的记录，包含组。 `distinctPrimitiveTypes` 统计基础形体的不同类型。
- `countLights` 统计灯光，`{ fn: "hasLightType", args: ["directional"] }` 检查指定类型。
- `{ fn: "hasCamera", args: ["16:9"] }` 检查对应画幅是否有书签。可用画幅为 `16:9`／`9:16` 或对应场景键 `landscape`／`portrait`。
- 数值比较支持 `eq`、`ne`、`gte`、`gt`、`lte`、`lt`。可用 `and`、`or` 的非空 `args` 和 `not` 的 `arg` 组合规则。

从根目录运行 `pnpm --filter @sketch/rules typecheck` 和 `pnpm exec vitest run --configLoader runner packages/rules`。
