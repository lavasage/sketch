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
      { before: "在右上角列表点「主相机」。鼠标回到视口，没看到相机画框就按", kbd: ["小键盘 0"], after: "看取景。" },
      { before: `点绿色相机图标，打开「镜头」，把「焦距」填为 ${lens} 毫米。${observation}看清后点检查。` },
    ],
  };
}

function position(id: string, label: string, degrees: number, space: string): Option {
  const brief = `把方盒和球放在画面${label}的位置。${space}边多留一点空白，上下留得一样宽。`;
  return {
    id, label, intent: [id, "even"], brief, thumbnail: `02-3-${id}.jpg`,
    demoCaption: `静物${label} · ${space}侧留白（相机旋转 Z = ${degrees}°）`,
    walkthrough: [
      { before: "在右上角列表点「主相机」。鼠标回到视口，没看到相机画框就按", kbd: ["小键盘 0"], after: "看取景。" },
      { before: `按 N 打开「条目 → 变换」。在「旋转」里，X 填 75.5°、Y 填 0°、Z 填 ${degrees}°。看静物${space}边留出的空白，再看上下是否一样宽，然后检查。` },
    ],
  };
}

const groups: Partial<Record<string, StyleGroup>> = {
  "composition-01-how-big": {
    prompt: "我要保留的构图风格",
    options: [
      { id: "balanced", label: "均衡", intent: "balanced" },
      framing("open", "疏朗", 42, "方盒和球看起来小了，两件加起来约占画面一成，四周留下大片空白。"),
      framing("full", "饱满", 94, "方盒和球看起来大了，两件加起来约占画面六成，四边还能看到完整轮廓。"),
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
          { before: "在右上角列表点「主光」。回视口按", kbd: ["N"], after: "打开「条目 → 变换」。在「位置」里，X 填 0.05、Y 填 -0.25、Z 填 0.47。" },
          { before: "点绿色灯泡图标，选「点光」，功率填 80 瓦。点「颜色」选 RGB。R 填 1.00、G 填 0.85、B 填 0.65，灯光就带一点暖黄。" },
          { before: "鼠标回到视口，没看到相机框就按小键盘 0。先找最亮的面，再看影子落在哪一边，点检查。" },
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
          { before: "让主光保持 40 瓦。在右上角列表点「辅光」，点绿色灯泡图标，把「功率」填为 6 瓦，4～8 瓦都可以。" },
          { before: "鼠标回到视口，没看到相机框就按", kbd: ["小键盘 0"], after: "。再看方盒背光的那一面，反光变弱后，和亮面的区别更明显。看清后检查。" },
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
