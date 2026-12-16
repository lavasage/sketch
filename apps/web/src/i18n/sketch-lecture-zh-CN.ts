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
    beforeAnswer: "固定机位。只把主相机的焦距从短调长，对照近处和远处物体的大小比例、平行边收拢的方向。",
    intro: "切换课件里的三组图，先追踪成组的平行边，再在 Blender 里固定机位，只改焦距观察。",
    observations: [
      {
        label: "一点透视",
        image: "axis-1.svg",
        alt: "一点透视中沿深度方向收拢的平行边",
        credit: "透视示意",
        cue: "沿走廊顶角和墙脚的虚线看，四条线汇向同一点。",
      },
      {
        label: "两点透视",
        image: "axis-2.svg",
        alt: "两组水平边分别汇向左右消失点的方体图",
        credit: "透视示意",
        cue: "从方体转角看过去。把左右两组水平边分别延长，找两个消失点。",
      },
      {
        label: "三点透视",
        image: "axis-3.svg",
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
    beforeAnswer: "切换两幅作品，留意亮斑是一下子收住，还是慢慢过渡到暗处。想象把两种表面分别放到同一个球上，再作判断。",
    intro: "比较杯沿与布褶的亮边。回到 Blender，用两个同样大小的球验证你的判断。",
    observations: [
      {
        image: "glassware.jpg",
        alt: "赫达静物画中玻璃杯表面的高光",
        credit: "赫达《牡蛎、银杯与玻璃器皿》",
        label: "玻璃",
        cue: "找高脚杯上的白色反光，留意亮斑的边缘。",
        region: { left: "53%", top: "13%", width: "18%", height: "32%" },
      },
      {
        image: "drapery.jpg",
        alt: "夏凡纳画笔下布褶的明暗变化",
        credit: "皮维·德·夏凡纳《衣褶习作》",
        label: "织物",
        cue: "沿布褶看过去，亮部怎样过渡到较暗的褶缝？",
        region: { left: "9%", top: "40%", width: "48%", height: "21%" },
      },
    ],
    choices: ["高光通常更宽，边缘更柔", "高光通常更小、更锐利", "糙度只会改物体的轮廓"],
    correct: 0,
    explanation:
      "表面更粗糙时，反射分散到更多方向，高光通常变宽、边缘变柔。球的轮廓和尺寸保持一致。",
  },
};
