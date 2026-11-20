# S2 视口性能基准

P0-08 交付。方案 §6.5 与 §6.12 要求：标准场景（200 对象、3 盏阴影灯、1080p 持续交互）在集显上 ≥30fps，并对照实例化、按需渲染与质量分档的收益。

## 基准场景

- 200 个形体：box／sphere／cylinder 三类混合，20 列 × 10 行网格，各自随机 Y 轴朝向。
- 3 盏带阴影的平行光（强度 2.3／0.6／0.6），阴影贴图 1024²，正交阴影相机 ±20。
- 80×80 地面接收阴影，背景纯色 `#343e49`，环境光 0.8。
- 画布 1920×1080，`dpr=1`，无抗锯齿以外的后处理。
- 相机每帧绕场景旋转 1.2 弧度，保证持续重绘。

## 测量方法

1. 页面加载后等待 1.5s 预热，再记录 5.5s 的 `requestAnimationFrame` 帧间隔（跳过首帧）。
2. 用 `WEBGL_debug_renderer_info` 读取真实 GPU，并校验绘制缓冲为 1920×1080。
3. 统计帧数、平均帧率、p95 帧时间与 draw call 数。
4. 由 Playwright 驱动本机 Chrome（`channel: "chrome"`，有头模式，ANGLE D3D11），避免 headless 落到 SwiftShader 软渲染。

## 环境

| 项         | 值                                                         |
| ---------- | ---------------------------------------------------------- |
| OS         | Windows 10 教育版 10.0.19045                               |
| GPU        | NVIDIA GeForce RTX 2070，驱动 32.0.16.1091                 |
| 图形后端   | ANGLE (NVIDIA, GeForce RTX 2070, Direct3D11 vs_5_0 ps_5_0) |
| 浏览器     | Google Chrome 157.0.8103.78（Playwright 1.65.1 驱动）      |
| 运行时     | Node.js 24.19.0、pnpm 11.25.0                              |
| three／r3f | three 0.170.0、@react-three/fiber 8.18.0                   |

## 结果

| 场景          | 说明                          | draw calls | 采样帧 | 平均 fps | p95 帧时间 |
| ------------- | ----------------------------- | ---------- | ------ | -------- | ---------- |
| meshesHigh    | 每对象一个 mesh，1024² 软阴影 | 201        | 240    | 59.84    | 17.2 ms    |
| instancesHigh | 按形体实例化，1024² 软阴影    | 4          | 240    | 59.95    | 16.9 ms    |
| demandHigh    | 实例化 + 按需渲染             | 4          | 241    | 60.04    | 16.9 ms    |
| demandLow     | 实例化 + 按需渲染 + 512² 阴影 | 4          | 240    | 59.95    | 16.8 ms    |
| demandIdle    | 实例化 + 按需渲染，机位静止   | 0          | 0      | —        | —          |

截图：`docs/spikes/s2-1080p.jpg`（demandHigh 场景，200 形体、地面软阴影正常）。

## 判读

- 离散 GPU 上四组动态场景都稳定贴着垂直同步上限（≈60fps），帧时间 p95 在 17ms 内，远超 30fps 门禁，离门禁还有约一倍余量。
- 实例化把 draw call 从 201 降到 4，帧率几乎不变：200 对象量级下瓶颈不在提交次数，而在片元与阴影采样。实例化的价值是给低端 GPU 和后续更大场景留余量，不是当前帧率的来源。
- 按需渲染在机位静止时产出 0 帧，渲染开销归零；这与方案要求的「按需渲染」一致，也是集显上省电、省 CPU 的主要手段。
- 质量分档（512² vs 1024² 阴影）在本机不可测差异，都被垂直同步吃掉。要证明分档有效，必须在集显设备上复跑，或改用 GPU timer 采集。

## 缺口

1. **集显门禁未闭合**：本机只有 RTX 2070 与 Oray 虚拟显示器，无集显。验收标准的「集显 1080p ≥30fps」尚未取证，需在集显设备上用同一脚本复跑，届时把结果补入上表。
2. 垂直同步封顶导致余量不可测。若要量化余量，应加 `--disable-frame-rate-limit` 或改用 `EXT_disjoint_timer_query`，但两者都不能替代集显实测。
3. headless 模式会退化到 SwiftShader 软渲染，数字不可作数，脚本默认有头运行，`HEADLESS=1` 仅供冒烟。
4. P0-08 只交付最小视口与基准：变换控件、构图线、双画幅（9:16）切换归 P0-11 的切片界面；形体 `params` 的字段映射待契约 `TODO(CONFIRM)` 落定后接入，当前用固定默认尺寸。

## 复现

```sh
pnpm --filter @sketch/viewport spike:build
pnpm --filter @sketch/viewport spike:preview          # 另开终端保持运行
pnpm --filter @sketch/viewport spike:measure -- ../../docs/spikes/s2-1080p.jpg
```

脚本要求本机装有 Chrome；无 Chrome 时改用 `channel: "msedge"` 或此前手动安装的 Playwright Chromium。

## P0-13 · React 19 栈复测

本机有头 Chrome 157.0.8103.78，RTX 2070／ANGLE D3D11，1920×1080。React 19.3.1、three 0.187.0、r3f 9.8.2、drei 10.7.9。冻结锁安装和检查通过，pnpm why -r react three 各检出 1 个版本。

| 场景          | mean fps | p95 ms | 采样帧 | 当前 draw calls |
| ------------- | -------: | -----: | -----: | --------------: |
| meshesHigh    |    59.95 |   16.8 |    240 |             801 |
| instancesHigh |    59.90 |   17.1 |    240 |              13 |
| demandHigh    |    59.95 |   16.8 |    241 |              13 |
| demandLow     |    59.95 |   16.9 |    240 |              13 |
| demandIdle    |        — |      — |      0 |               0 |

three 0.170 在阴影渲染后清零计数，0.187 在阴影渲染前清零。两代调用数需按不同统计范围解读。本机动态帧率贴近垂直同步上限，仍无集显验收。十形体、三类灯和阴影画廊实测无页面异常，实际截图保存在 Sage 的 P0-13 测试记录。
