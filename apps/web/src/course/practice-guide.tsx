import { StudioReference } from "./creation-sheet";
import type { ReactNode } from "react";
import type { DoStep } from "./unified-do-steps";

// 网页解释工具的用途。数值、操作顺序和风格差异由 Blender 随行小窗带练。
const commands: Record<string, ReactNode> = {
  select: <>用<kbd>鼠标左键</kbd>选中物体，右上角的大纲视图会同步高亮它的名称。</>,
  front: <><kbd>小键盘 1</kbd>切到前视图，比较物体的左右位置和高低。</>,
  side: <><kbd>小键盘 3</kbd>切到右视图。点击大纲视图中的眼睛图标，可隐藏或显示墙面。</>,
  top: <><kbd>小键盘 7</kbd>从正上方看台面，比较物体的前后距离。</>,

  "composition-00-place": <>立方体用<kbd>G</kbd>移动，球用左侧「移动」工具拖箭头。红、绿、蓝分别对应 X、Y、Z 轴。</>,
  "composition-01-how-big": <>选中相机，在「镜头」里调焦距。机位不变时，焦距越长，主体占的画面越大。</>,
  "composition-02-where": <><kbd>小键盘 0</kbd>查看取景。选中主相机，按<kbd>R</kbd>再按<kbd>Z</kbd>旋转相机，改变左右留白。</>,

  "perspective-01-face": <>选中建筑，按<kbd>Alt + R</kbd>清除旋转，看屋顶两条退深边汇向同一点。</>,
  "perspective-02-corner": <><kbd>R</kbd>再按<kbd>Z</kbd>让建筑绕竖轴转动，观察两侧窗沿分别朝哪里收拢。</>,
  "perspective-03-pitch": <>按住<kbd>鼠标中键</kbd>上下拖动，让墙角延长线交在画面里的红点上。</>,
  "perspective-04-ortho": <><kbd>小键盘 0</kbd>退出相机视图后，按<kbd>小键盘 5</kbd>切换透视与正交，比较远近两端的大小。</>,

  "structure-01-lamp-frame": <><kbd>Shift + A</kbd>添加网格，<kbd>S</kbd>缩放，<kbd>G</kbd>移动。最后选底座，按<kbd>Ctrl + P</kbd>设为父级。</>,
  "structure-02-jar": <>编辑模式下，<kbd>Ctrl + R</kbd>给罐身加环线，<kbd>S</kbd>调粗细，<kbd>I</kbd>内插顶面，<kbd>E</kbd>向下挤出罐口。</>,
  "structure-03-book": <><kbd>Ctrl + A</kbd>应用缩放。进入编辑模式，按<kbd>2</kbd>切到选边，选中书脊后用<kbd>Ctrl + B</kbd>倒角。</>,
  "structure-04-bull": <><kbd>Shift + A</kbd>添加经纬球和柱体。按<kbd>小键盘 1</kbd>从正面比较瓶身和瓶颈的比例。</>,

  "light-01-shadow-tile": <><kbd>G</kbd>移动灯光，再按<kbd>X</kbd>左右移动，按<kbd>Y</kbd>前后移动，按<kbd>Z</kbd>改变高度。</>,
  "move-light": <>选中主光，按<kbd>G</kbd>再按<kbd>X</kbd>把灯移到方块右侧。按 G 再按 Z 降低灯位，观察三个面的明暗。</>,
  "mark-planes": <><kbd>小键盘 0</kbd>查看取景。网页读取画面后，依次点亮面、灰面、暗面和投影。</>,
  "light-04-kinds": <>点光半径设为 0.01 米，点「记录点光」。原位切换面光，尺寸设为 0.3 米，再点「检查这一步」。</>,
  "light-06-real-source": <>主光降低约 0.2 米。侧窗用面光 40 瓦（Hex F3F9FF），台灯用点光 80 瓦（Hex FFEDD3）。</>,
  "light-07-contrast": <>主光保持 40 瓦。点辅光的绿色灯泡，「柔和反光」填 20 瓦，「高反差戏剧」填 6 瓦。</>,

  "material-01-value": <>选中陶罐，打开「材质 → 表(曲)面」，点「基础色」旁的色块调整明度。</>,
  "material-02-roughness": <>在「材质 → 表(曲)面」把「糙度」向右拖到 0.60 或更高，观察罐肩的亮斑怎样散开。</>,
  "material-03-metal": <>在「材质 → 表(曲)面」调整「金属度」，观察罐身映出的环境变化。</>,
  "material-04-glass": <>在材质属性中向下滚动，展开「高光」下方的「透射」，将「权重」拖过中点。按<kbd>Z</kbd>选「渲染」。</>,
  "material-05-assign": <>逐件调整糙度和金属度。向下滚动，展开「高光」下方的「透射」，调整「权重」。</>,

  "space-01-layers": <><kbd>G</kbd>再按<kbd>Y</kbd>沿纵深移动静物，按<kbd>小键盘 0</kbd>回到相机视图比较远近。</>,
  "space-02-overlap": <><kbd>G</kbd>再按<kbd>X</kbd>横移前景书，从留缝到相切，再遮住罐底。观察哪条轮廓中断了，让书挡住罐身下部，露出完整罐口。</>,
  "space-03-depth-of-field": <>在相机属性里开启「景深」，用「聚焦到物体」旁的吸管选择焦点。</>,
  "space-04-mark-layers": <><kbd>小键盘 0</kbd>查看取景。网页读取画面后，从近到远点选物体内部，避开边缘。</>,
  "space-05-finish": <>点打印机图标定画幅。选主相机，按 <kbd>G</kbd> 再按两次 <kbd>Z</kbd> 拉远。通过后按 <kbd>F12</kbd>，在渲染窗口选「图像 → 另存为」。</>,

};

export function PracticeGuide({ step }: { step: DoStep }) {
  if (step.unit === "creation") return <StudioReference />;
  return <div className="udo-guide-copy"><p className="udo-guide-actions">{commands[step.stepId]}</p></div>;
}
