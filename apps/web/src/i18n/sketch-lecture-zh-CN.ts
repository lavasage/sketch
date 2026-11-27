import type { LessonId } from "./blender-zh-CN";

type Region = { left: string; top: string; width: string; height: string };
type Observation = {
  label: string;
  image: string;
  alt: string;
  credit: string;
  cue: string;
  region?: Region;
};

type Lecture = {
  heading: string;
  intro: string;
  observations: Observation[];
  choices: string[];
  correct: number;
  explanation: string;
  beforeAnswer?: string;
};

const bull = {
  image: "image29.jpeg",
  alt: "毕加索公牛版画习作中不同程度的形体简化",
  credit: "毕加索《公牛图》系列",
};
const pearl = {
  image: "image32.jpeg",
  alt: "维梅尔《戴珍珠耳环的少女》中的耳环与衣料",
  credit: "维梅尔《戴珍珠耳环的少女》",
};

export const sketchLecture: Record<LessonId, Lecture> = {
  volume: {
    heading: "细节减少以后，体积还在吗？",
    intro: "从《公牛图》找出让形体成立的几条线，再去 Blender 里绕基本形体观察。",
    observations: [
      {
        ...bull,
        label: "看明暗体块",
        cue: "先看躯干最大的明暗块，再看头、肩和四肢怎样连在躯干上。",
        region: { left: "3%", top: "5%", width: "22%", height: "88%" },
      },
      {
        ...bull,
        label: "看结构线",
        cue: "中间的习作把躯干拆成更简单的面。试着沿肩、背、臀走一遍，想象它们怎样转向。",
        region: { left: "28%", top: "5%", width: "45%", height: "88%" },
      },
      {
        ...bull,
        label: "看外轮廓",
        cue: "右侧留下的轮廓、牛角和落地位置仍然提示哪些部分更重、体块怎样连接。",
        region: { left: "77%", top: "5%", width: "21%", height: "88%" },
      },
    ],
    choices: ["圆柱的高度变矮了", "圆形顶面的投影变扁了", "圆柱顶面本身变成椭圆了"],
    correct: 1,
    explanation: "把视线压低时，圆柱顶面在画面里越来越扁。圆柱的实际高度和顶面形状保持不变。",
  },
  perspective: {
    heading: "沿着平行边，看视线在哪里相遇",
    beforeAnswer: "保持头部不动，用手指围成的小取景框依次框住近处和远处的形体。再向前迈一步，看看这两种操作给你的感觉有什么不同。",
    intro: "切换课件里的三组图，先追踪成组的平行边，再在 Blender 里分别改机位和焦距。",
    observations: [
      {
        label: "一点透视",
        image: "image21.png",
        alt: "一点透视中沿深度方向收拢的平行边",
        credit: "透视示意",
        cue: "观察沿纵深伸出去的一组线。画面中的这组线朝同一个消失点收拢。",
      },
      {
        label: "两点透视",
        image: "image22.png",
        alt: "两组水平边分别汇向左右消失点的方体图",
        credit: "透视示意",
        cue: "从方体转角看过去。把左右两组水平边分别延长，找两个消失点。",
      },
      {
        label: "三点透视",
        image: "image23.png",
        alt: "三点透视中竖边也出现汇聚的示例",
        credit: "透视示意",
        cue: "抬头或低头观察时，再追踪竖直边。第三个方向也在画面里收拢。",
      },
    ],
    choices: [
      "会，焦距越长，近处物体相对越大",
      "不变，焦距改变的是取景范围",
      "会，远处物体会更快变大",
    ],
    correct: 1,
    explanation:
      "相机位置固定时，改焦距会一起放大或缩小前后物体。移动相机时，近处和远处到相机的距离比例才会改变。",
  },
  light: {
    heading: "明暗如何让形体站住",
    intro: "用两幅作品找明暗交界，再预测移动主光会怎样改变三维物体的投影。",
    observations: [
      {
        label: "伦勃朗",
        image: "image27.webp",
        alt: "伦勃朗作品中的亮面、轮廓与大面积暗部",
        credit: "伦勃朗明暗案例",
        cue: "找最亮的面和紧挨着它的暗部。注意暗部并未抹去人物的整体轮廓。",
      },
      {
        label: "丢勒《枕头习作》",
        image: "image28.webp",
        alt: "丢勒的枕头习作展示布料折叠和柔和的明暗",
        credit: "丢勒《枕头习作》",
        cue: "沿一条褶皱看明暗如何转折。即使对比柔和，转折仍然能交代凹凸。",
      },
    ],
    choices: ["投影跟着主光一起向同侧移动", "投影留在原地", "投影转向远离主光的一侧"],
    correct: 2,
    explanation:
      "物体挡住从光源射来的光，地面上的投影伸向背离光源的一侧。比较前后图时，先找光源位置，再找投影的方向。",
  },
  material: {
    heading: "同一束光，怎么认出不同表面",
    beforeAnswer: "来回切换观察框，留意亮斑是一下子收住，还是慢慢过渡到暗处。想象把两种表面分别放到同一个球上，再作判断。",
    intro: "从维梅尔的画里观察亮部，再用 Blender 的两个同尺寸球体隔离材质变量。",
    observations: [
      {
        ...pearl,
        label: "观察耳环",
        cue: "找耳环集中、边缘相对清楚的小亮点。",
        region: { left: "58%", top: "51%", width: "10%", height: "8%" },
      },
      {
        ...pearl,
        label: "观察衣料",
        cue: "看黄色袖部较宽的柔和亮区。回到实验时保持灯光和形状，只改粗糙度。",
        region: { left: "41%", top: "68%", width: "31%", height: "26%" },
      },
    ],
    choices: ["高光通常更宽，边缘更柔", "高光通常更小、更锐利", "粗糙度只会改物体的轮廓"],
    correct: 0,
    explanation:
      "表面更粗糙时，反射分散到更多方向，高光通常变宽、边缘变柔。球的轮廓和尺寸保持一致。",
  },
};

type SourcePage = { title: string; summary: string; image?: string; lesson?: LessonId };

export const sourcePages: SourcePage[] = [
  { title: "素描基础", summary: "本课从对形体的观察起步，训练结构判断、空间理解和明暗分析。" },
  {
    title: "素描的定义",
    summary: "课件从广义的单色绘画与狭义的造型训练两个角度介绍素描。",
    image: "image1.png",
  },
  {
    title: "素描的分类",
    summary: "可以按对象、时长、媒介、表现方式和学习目的区分，例如静物、速写或设计素描。",
    image: "image4.png",
  },
  {
    title: "素描与速写",
    summary: "速写常被视为素描的一种，短时间内优先抓住整体和主要特征。",
    image: "image15.png",
  },
  {
    title: "学习素描的意义",
    summary: "通过观察和赏析提高结构认知、造型能力和审美判断。",
    lesson: "volume",
  },
  {
    title: "素描的要素",
    summary: "空间交代远近，结构说明形体如何组成，明暗揭示受光和体积。",
    image: "image16.jpeg",
  },
  {
    title: "空间与作品赏析",
    summary: "课件从安格尔、丢勒和梵高的作品引出线条、造型和空间观察。",
    image: "image18.jpeg",
    lesson: "perspective",
  },
  {
    title: "一点与两点透视",
    summary: "沿画面中有共同方向的平行边寻找消失点。正面和转角观察会看到不同的收拢方向。",
    image: "image21.png",
    lesson: "perspective",
  },
  {
    title: "三点透视",
    summary: "抬头或低头时，画面中的竖直边也可能汇聚。",
    image: "image23.png",
    lesson: "perspective",
  },
  {
    title: "构图",
    summary: "比较同一画面中的主次、形体间距和留白。",
    image: "image24.webp",
    lesson: "perspective",
  },
  {
    title: "明暗与作品赏析",
    summary: "对照伦勃朗与丢勒的案例，观察强对比与柔和转折怎样交代形体。",
    image: "image27.webp",
    lesson: "light",
  },
  {
    title: "结构与《公牛图》",
    summary: "沿毕加索系列习作观察从写实、分面到轮廓提炼，识别保持下来的体块关系。",
    image: "image29.jpeg",
    lesson: "volume",
  },
  {
    title: "名作赏析 · 画面空间",
    summary: "课件以《蒙娜丽莎》和《不相称的婚姻》为例，讨论画面空间、明暗和叙事。",
    image: "image30.jpeg",
  },
  {
    title: "《戴珍珠耳环的少女》",
    summary: "观察耳环亮点、衣料和面部的明暗差异，可衔接 Blender 材质练习。",
    image: "image32.jpeg",
    lesson: "material",
  },
  {
    title: "《最后的晚餐》",
    summary: "从人物的表情、视线和手势看画面如何组织焦点。",
    image: "image34.jpeg",
  },
  {
    title: "梵高的星空作品之一",
    summary: "观察旋转线条和色块怎样形成运动感，练习从整体读节奏。",
    image: "image35.webp",
  },
  {
    title: "《大宫女》",
    summary: "从作品观察形体比例的主动处理，讨论它怎样影响轮廓和画面姿态。",
    image: "image36.jpeg",
  },
  {
    title: "梵高的另一幅夜景",
    summary: "把夜景与前一页作品并看，比较天空、地面和明暗区域怎样分配。",
    image: "image37.jpeg",
  },
  {
    title: "推荐学习网站",
    summary: "原课件列出艺术馆和作品检索站点。离线课中可先使用已随课提供的案例图。",
  },
  { title: "推荐审美学习应用", summary: "原课件列出可用于课外看展、赏析和积累案例的应用。" },
  { title: "推荐自媒体资源", summary: "原课件列出课外可继续查阅的创作者与作品学习资源。" },
];
