import { StudioReference } from "./creation-sheet";
import type { ReactNode } from "react";
import type { DoStep } from "./unified-do-steps";

// 网页解释工具的用途。数值、操作顺序和风格差异由 Blender 随行小窗带练。
const commands: Record<string, ReactNode> = {
  select: <>用<kbd>鼠标左键</kbd>选中物体，右上角的大纲视图会同步高亮它的名称。</>,
  front: <>按住中键拖动，观察球与方体的遮挡变化。按<kbd>小键盘 1</kbd>回到正面检查。</>,
  side: <><kbd>小键盘 3</kbd>切到右视图。在大纲视图隐藏「右墙」，按住 Shift 和中键平移视图，让球回到画面中央。</>,
  top: <><kbd>小键盘 7</kbd>从正上方看台面，比较物体的前后距离。</>,

  "composition-00-place": <>立方体用<kbd>G</kbd>移动，球用左侧「移动」工具拖箭头。红、绿、蓝分别对应 X、Y、Z 轴。</>,
  "composition-01-how-big": <>选中相机，在「镜头」里调焦距。机位不变时，焦距越长，主体占的画面越大。</>,
  "composition-02-where": <>选中主相机，在画框内比较留白。按<kbd>R</kbd>再按<kbd>Z</kbd>调左右，按 R 再连按两次 X 调上下。</>,

  "perspective-01-face": <>选中建筑，按<kbd>Alt + R</kbd>清除旋转，看屋顶两条退深边汇向同一点。</>,
  "perspective-02-corner": <><kbd>R</kbd>再按<kbd>Z</kbd>让建筑绕竖轴转动，观察两侧窗沿分别朝哪里收拢。</>,
  "perspective-03-pitch": <>按住<kbd>鼠标中键</kbd>上下拖动，让墙角延长线交在画面里的红点上。</>,
  "perspective-04-ortho": <>若有相机框，按<kbd>小键盘 0</kbd>退出。显示「用户透视」时按<kbd>小键盘 5</kbd>，比较正交视图中远近窗户的大小。</>,

  "structure-01-lamp-frame": <><kbd>Shift + A</kbd>添加网格。先选灯杆，按住 Shift 依次选灯罩、底座，按<kbd>Ctrl + P</kbd>选「物体（保持变换）」。</>,
  "structure-02-jar": <>编辑模式下，<kbd>Ctrl + R</kbd>给罐身加环线，<kbd>S</kbd>调粗细，<kbd>I</kbd>内插顶面，<kbd>E</kbd>向下挤出罐口。</>,
  "structure-03-book": <>应用缩放后按 Tab 编辑。按主键盘<kbd>2</kbd>选边，Alt + A 取消全选，选书顶面左侧长棱后按<kbd>Ctrl + B</kbd>倒角。</>,
  "structure-04-bull": <><kbd>Shift + A</kbd>添加经纬球，用 S 调宽，再按 S、Z 拉长瓶身。添加柱体做瓶颈，从正面和侧面检查接缝。</>,

  "light-01-shadow-tile": <><kbd>G</kbd>移动灯光，再按<kbd>X</kbd>左右移动，按<kbd>Y</kbd>前后移动，按<kbd>Z</kbd>改变高度。</>,
  "move-light": <>选中主光，按<kbd>G</kbd>再按<kbd>X</kbd>把灯移到方块右侧。按 G 再按 Z 降低灯位，观察三个面的明暗。</>,
  "mark-planes": <>没看到相机框时按<kbd>小键盘 0</kbd>。点「重新读取画面」，依次点亮面、灰面、暗面和投影。</>,
  "light-04-kinds": <>点光半径设为 0.01 米，点「记录点光」。原位切换面光，尺寸设为 0.3 米，再点「检查这一步」。</>,
  "light-06-real-source": <>主光降低约 0.2 米。侧窗用面光 40 瓦（Hex F3F9FF），台灯用点光 80 瓦（Hex FFEDD3）。</>,
  "light-07-contrast": <>主光保持 40 瓦。点辅光的绿色灯泡，「柔和反光」填 20 瓦，「高反差戏剧」填 6 瓦。</>,

  "material-01-value": <>选中陶罐，打开「材质 / 表(曲)面」，点「基础色」色块，选 HSV，将明度 V 调到 0.35 或更低。</>,
  "material-02-roughness": <>在「材质 / 表(曲)面」把「糙度」向右拖到 0.60 或更高，观察罐肩的亮斑怎样散开。</>,
  "material-03-metal": <>在「材质 / 表(曲)面」将「金属度」从 0 调到 1，观察罐身映出的明暗条带。</>,
  "material-04-glass": <>在材质属性中向下滚动，展开「高光」下方的「透射」，将「权重」调到 1。按<kbd>Z</kbd>选「渲染」。</>,
  "material-05-assign": <>糙度　陶罐 0.70 · 金属球 0.25 · 玻璃杯 0.10。仅金属球的金属度和玻璃杯的透射权重为 1，其余为 0。</>,

  "space-01-layers": <><kbd>G</kbd>再按<kbd>Y</kbd>沿纵深移动静物。中键拖到斜上方看间距，再按小键盘 0 比较前后遮挡。</>,
  "space-02-overlap": <><kbd>G</kbd>再按<kbd>X</kbd>横移前景书，从留缝到相切，再遮住罐底。观察哪条轮廓中断了，让书挡住罐身下部，露出完整罐口。</>,
  "space-03-depth-of-field": <>选主相机，点绿色相机图标，启用「景深」，光圈值调到 2.8。用「聚焦到物体」旁的吸管先选书，再选陶罐。</>,
  "space-04-mark-layers": <>没看到相机框时按<kbd>小键盘 0</kbd>。点「重新读取画面」，依次点书封、罐肚和瓶肩。</>,
  "space-05-finish": <>点打印机图标定画幅。选主相机，按 <kbd>G</kbd> 再按两次 <kbd>Z</kbd>，向下移动鼠标拉远相机。通过后按 <kbd>F12</kbd>，在渲染窗口选「图像 / 另存为」。</>,

};

export function PracticeGuide({ step }: { step: DoStep }) {
  if (step.unit === "creation") return <StudioReference />;
  return <div className="udo-guide-copy"><p className="udo-guide-actions">{commands[step.stepId]}</p></div>;
}
