import { useSyncExternalStore } from "react";
import { units, type Unit } from "./course-data";

const cma = "克利夫兰艺术博物馆";
const met = "大都会艺术博物馆";
type Work = {
  artist: string;
  title: string;
  date: string;
  medium: string;
  museum: string;
  prompt: string;
  detail: string;
  focus: [number, number];
  ratio: number;
};
const works: Record<string, Work> = {
  studio: {
    artist: "珀蒂让",
    title: "画架前的自画像",
    date: "1897",
    medium: "孔泰笔、炭笔",
    museum: cma,
    prompt: "看画家的视线",
    detail: "画架只露出侧面，画家却正看着你。如果换到画架另一边，哪些轮廓会被挡住？",
    focus: [44, 17],
    ratio: 696 / 900,
  },
  composition: {
    artist: "大卫",
    title: "苏格拉底之死",
    date: "约 1782",
    medium: "黑色粉笔、墨水淡彩",
    museum: met,
    prompt: "看画面重心",
    detail: "人物集中在右半边。用手遮住左上角的空墙再放开，感受这片留白怎样平衡人群。",
    focus: [65, 45],
    ratio: 600 / 391,
  },
  perspective: {
    artist: "瓜尔迪",
    title: "威尼斯圣马可广场",
    date: "1780 年代",
    medium: "墨水、淡彩",
    museum: cma,
    prompt: "追踪透视线",
    detail: "沿广场两侧的屋檐向远处看。现实里平行的边，在画面里怎样逐渐靠近？",
    focus: [43, 78],
    ratio: 1263 / 858,
  },
  structure: {
    artist: "弗勒特纳",
    title: "多面体与柱础",
    date: "1528",
    medium: "墨水、淡彩",
    museum: met,
    prompt: "拆看几何体",
    detail: "从下往上找方形底座、圆柱和多面体。想一想，搭台灯时你也用到了哪些基本形？",
    focus: [57, 27],
    ratio: 381 / 623,
  },
  light: {
    artist: "勒佩尔",
    title: "灯下习作",
    date: "1888",
    medium: "炭笔、擦染",
    museum: cma,
    prompt: "寻找光源",
    detail: "从灯罩下沿看向桌面，再看背光的人物。哪些明暗交界告诉你光是从哪里来的？",
    focus: [59, 33],
    ratio: 1163 / 893,
  },
  material: {
    artist: "盖拉尔",
    title: "金座玻璃罩灯",
    date: "19 世纪",
    medium: "石墨、水粉",
    museum: met,
    prompt: "细看玻璃与金属",
    detail: "玻璃球罩的轮廓几乎融进纸色，金属灯座上却有锐利的亮线。比较两处高光的边缘。",
    focus: [49, 28],
    ratio: 484 / 625,
  },
  space: {
    artist: "克洛德·洛兰",
    title: "阿夸阿切托萨风景",
    date: "约 1645",
    medium: "石墨、棕墨淡彩",
    museum: cma,
    prompt: "分辨远近",
    detail: "从右边的深色树干看到中景水岸，再看最淡的远山。哪里有遮挡？哪里的轮廓最清楚？",
    focus: [72, 55],
    ratio: 1263 / 818,
  },
  creation: {
    artist: "塞尚",
    title: "西瓜与石榴静物",
    date: "1900–1906",
    medium: "石墨、水彩",
    museum: met,
    prompt: "对照我的作品",
    detail: "塞尚让小果实压住大西瓜的一角。回看自己的静物，你想让观众第一眼看到什么？",
    focus: [59, 56],
    ratio: 600 / 401,
  },
};
export const workOf = (unit: Unit) => works[unit.id]!;
export const coverOf = (unit: Unit) =>
  import.meta.env.BASE_URL + "blender-lessons/levels/covers/" + unit.id + ".jpg";
export const creditOf = (unit: Unit) => workOf(unit).artist + "《" + workOf(unit).title + "》";
const key = (id: string) => "sketch.collection.v1." + id;
const changed = "sketch:collection";
function snapshot() {
  try {
    return units
      .filter((u) => localStorage.getItem(key(u.id)) === "1")
      .map((u) => u.id)
      .join(",");
  } catch {
    return "";
  }
}
function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changed, refresh);
  };
}
export function useCollection() {
  const ids = useSyncExternalStore(subscribe, snapshot, () => "");
  return new Set(ids ? ids.split(",") : []);
}
export function collect(unit: Unit) {
  try {
    if (localStorage.getItem(key(unit.id)) === "1") return "existing";
    localStorage.setItem(key(unit.id), "1");
    window.dispatchEvent(new Event(changed));
    return "new";
  } catch {
    return "failed";
  }
}
