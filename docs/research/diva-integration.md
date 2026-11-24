# DIVA 2022 接入调研

2026-11-17，Sage_Leader 只读查看 `D:\DIVA\Sheencity\DIVA2022`，未启动 DIVA。标注：**已验证**为本次读到的文件或日志，**推测**为据此得出的判断，**待确认**需 DIVA 实测或光辉城市内部资料。

## 软件构成（已验证）

| 组件          | 版本         | 作用                                                                                                           |
| ------------- | ------------ | -------------------------------------------------------------------------------------------------------------- |
| DIVA（Mars）  | 编辑器 4.9.8 | 虚幻 4.27.2 打包程序，界面经内嵌 CEF 浏览器；挂载 69 个插件，含 DIVAPixelStreaming、PathTracer、Datasmith 内容 |
| MarsConvertor | 4.1.3        | 自定义模型转换器，内含 assimp、Draco、SketchUp SDK、openNURBS、GDAL；监听端口配置为 35180                      |
| MpxManager    | 4.1.3        | 工程包管理，带资源 ID 新旧映射表                                                                               |
| DLC           | 约 52 GB     | 5574 个模型、376 个材质、11 个 HDRI 的 `.pak`，以及 5 个示例工程                                               |

自定义模型上限见 `Mars/Content/Config/MarsConfig.json`：文件 50 MB、30 万三角面。

## 可接入的四条路径

### 1. 生成 DIVA 工程存档 `.mpd`（推荐首选）

`.mpd` 是 zip，内容为 `info/*.json`（已验证）：

- `model.json`：`Asset`（素材库 ID 与蓝图名）与 `Inst`（实例）。实例 `Transform` 为 `"x,y,z|旋转|缩放"` 字符串，位置单位为厘米。`Type` 0 为素材库模型，1 为导入模型（带每段 `MaterialId`）。
- `outline.json`：大纲树，含锁定、显隐、父子关系。
- `material.json`：材质实例，`materialParams` 可改颜色、自发光、透明度。
- `environment.json`：后期、镜头（含两点透视、景深）、光追、天空。
- `role_position.json`：初始视角；`scene_snapshot.json`：多场景（机位与显隐）快照。

素材库 `SceneModelsInfo.json` 中有 1 米规格的基础几何体（已验证）：正方体 `Box1m_ZLF_BP`、球体 `Sphere1m_ZLF_BP`、圆柱体 `Cylinder1m_ZLF_BP`、圆锥体 `Cone1m_ZLF_BP`、半球体 `Spherecut10m_ZLF_BP`、倒角正方体 `ChamferBox1m_ZLF_BP`。

**推测**：我们的方体、球体、圆柱、圆锥、半球可直接映射为素材库实例，不需要转换几何。坐标需从米、Y 轴向上换为厘米、Z 轴向上的左手系。圆环、胶囊、棱锥、楔形、平面没有对应素材，走第 2 条路径作为导入模型。

**待确认**：旋转分量顺序；半球体为何是 10 m 规格；各 JSON 的 `Version` 兼容规则；灯光在存档中的存法（示例的 `Inst` 只出现 0、1、5、7 四种类型）；学生机是否已下载对应素材。

### 2. 通过 MarsConvertor 导入 FBX、OBJ 等文件

即 S1 现行路径。转换器二进制中出现 FBX、MAX、OBJ、Datasmith、RVT、ABC、DXF、glTF、SKP、3DS、S3MB、3DM、DAE 等格式名，其中 FBX 出现最多（已验证）。glTF 只出现一次，是否作为正式导入入口**待确认**。导出时需按上限校验三角面数和文件大小。

### 3. DIVA Web SDK 与云渲染

npm 有公开包 `@sheencity/diva-sdk` 1.2.2（2026-08 更新，未声明许可证）。入口为 `new Diva({ uri, apiKey, container })`，传输适配器有三种（已验证类型声明）：

- `CefAdapter`：页面运行在 DIVA 内嵌浏览器中。
- `WebRtcAdapter`：连接 DIVA 云渲染后端的信令地址，即像素流。
- `RayStreamingAdapter`：另一种串流方式。

API 面向数字孪生展示：应用场景快照、播放相机轨迹、天气与时间、模型变换与显隐、POI 等覆盖物、创建灯光。未见上传任意几何的接口。

**推测**：可承担「低配学生在浏览器里看 DIVA 渲染效果」，但需要云渲染后端与 `apiKey`。本机日志中 NVENC 初始化报错。

### 4. 素材与材质目录

`SceneModelsInfo.json`（8260 项）与 `MaterialInfo.json` 给出 ID、名称、标签和缩略图地址。可用于「导出到 DIVA」时把我们的预置材质对应到 DIVA 材质。是否允许外部平台引用这些数据与缩略图**待确认**。

## 不建议接入

- DIVA 与启动器之间的本地 WebSocket 认证通道（启动参数 `-launcher -port`）属内部协议。
- PythonScriptPlugin 虽已挂载，打包后的发行版能否执行 Python **待确认**，不作为接口依赖。
- KBEngine 多人服务、`app-resource-server`（只是本地静态文件服务）与本项目无关。
