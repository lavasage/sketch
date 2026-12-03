import type { DoStep, DoWalkthrough } from "./unified-do-steps";

type Option = {
  id: string;
  label: string;
  intent: string | string[];
} & (
  | { brief: string; walkthrough: readonly DoWalkthrough[]; thumbnail: string; demoCaption: string }
  | { walkthrough?: never }
);

type StyleGroup = { prompt: string; options: readonly Option[] };

function framing(id: string, label: string, lens: number, observation: string): Option {
  return {
    id, label, intent: id, brief: observation, thumbnail: `02-2-${id}.jpg`,
    demoCaption: `${label}取景 · ${lens} mm`,
    walkthrough: [
      { before: "在大纲点「主相机」，鼠标移回视口。若未见相机画框，按小键盘", kbd: ["0"], after: "进入相机视角。" },
      { before: `在绿色相机图标「数据 → 镜头 → 焦距」填 ${lens} 毫米。${observation}点「检查这一步」留图。` },
    ],
  };
}

function position(id: string, label: string, degrees: number, space: string): Option {
  const brief = `让静物${label}，${space}边留出更多空白。上下仍留得一样宽。`;
  return {
    id, label, intent: [id, "even"], brief, thumbnail: `02-3-${id}.jpg`,
    demoCaption: `静物${label} · ${space}侧留白（相机旋转 Z = ${degrees}°）`,
    walkthrough: [
      { before: "在大纲点「主相机」，鼠标移回视口。若未见相机画框，按小键盘", kbd: ["0"], after: "进入相机视角。" },
      { before: "按", kbd: ["N"], after: `在「条目 → 变换」填旋转 X=75.5°、Y=0°、Z=${degrees}°。${brief}点检查留图。` },
    ],
  };
}

const groups: Partial<Record<string, StyleGroup>> = {
  "composition-01-how-big": {
    prompt: "我要保留的构图风格",
    options: [
      { id: "balanced", label: "均衡", intent: "balanced" },
      framing("open", "疏朗", 42, "让方盒和球完整入框，合占画面约一成，四周留下大片空白。"),
      framing("full", "饱满", 94, "让方盒和球合占画面约六成，靠近纸边，仍能看全轮廓。"),
    ],
  },
  "composition-02-where": {
    prompt: "我要保留的构图风格",
    options: [
      { id: "center", label: "居中", intent: ["center", "even"] },
      position("left", "偏左", -6, "右"),
      position("right", "偏右", 11, "左"),
    ],
  },
  "light-06-real-source": {
    prompt: "我要保留的光源",
    options: [
      { id: "window", label: "侧窗冷光", intent: "window" },
      {
        id: "desk-lamp", label: "台灯暖光", intent: "desk-lamp", thumbnail: "05-5-desk-lamp.jpg",
        demoCaption: "暖光台灯 · 点光 80 W，观察亮面和投影转向",
        brief: "从近处打来一束台灯暖光，看看方盒的受光面和投影转向哪一边。",
        walkthrough: [
          { before: "在大纲点「主光」，鼠标移回视口，按", kbd: ["N"], after: "在「条目 → 变换」填位置 X=0.05、Y=-0.25、Z=0.47。" },
          { before: "点绿色灯泡「数据」，选「点光」，功率填 80 瓦。点「颜色」选 RGB，填 R=1.00、G=0.85、B=0.65，调出台灯的暖色温。" },
          { before: "若未见相机框，按小键盘", kbd: ["0"], after: "进入相机视角。观察亮面和投影换到了哪一侧，再点检查。" },
        ],
      },
    ],
  },
  "light-07-contrast": {
    prompt: "我要保留的明暗",
    options: [
      { id: "soft", label: "柔和反光", intent: "soft" },
      {
        id: "strong", label: "高反差戏剧", intent: "strong", thumbnail: "05-6-strong.jpg",
        demoCaption: "主光 40 W · 辅光 6 W，观察背光面如何变暗",
        brief: "主光保持 40 瓦，减少辅光，看看背光面的反光还剩多少。",
        walkthrough: [
          { before: "在大纲点「辅光」，点绿色灯泡「数据」。把「功率」填为 6 瓦（4～8 瓦均可），主光仍为 40 瓦。" },
          { before: "若未见相机框，按小键盘", kbd: ["0"], after: "进入相机视角。盯住方盒背光面，看原先较亮的反光怎样沉下去，再点检查留图。" },
        ],
      },
    ],
  },
};

export function practiceStyleGroup(lessonId?: string) {
  return lessonId ? groups[lessonId] : undefined;
}

export function styleFromRecord(lessonId?: string, intent?: string | string[]) {
  return practiceStyleGroup(lessonId)?.options.find(option =>
    Array.isArray(option.intent)
      ? Array.isArray(intent) && option.intent.length === intent.length && option.intent.every((id, i) => id === intent[i])
      : option.intent === intent,
  );
}

export function styledStep(step: DoStep, option?: Option): DoStep {
  if (!option?.walkthrough) return step;
  return {
    ...step, walkthrough: option.walkthrough, brief: option.brief,
    thumbnail: option.thumbnail, thumbTag: option.label + "示范",
    demoCaption: option.demoCaption,
  };
}
