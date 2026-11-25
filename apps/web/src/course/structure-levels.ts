import modeling from "../../../../docs/design/levels/modeling.levels.json";
import spec from "../../../../docs/design/levels/structure-calibration-terms.json";
import type { GuideLevel, SetupObject } from "./practice-score";

/**
 * 步骤文案来自已定稿的结构标定，判分项来自 modeling.levels.json。
 * 位置用快照里的台面相对坐标。口腔、书脊和封皮阶差只看图，不记成通过。
 */

const ROLE_LABEL: Record<string, string> = {
  "lamp-base": "底座",
  "lamp-rod": "灯杆",
  jar: "陶罐",
  book: "书",
};

type Precise = {
  dimensions?: number[];
  location?: number[];
  diameter?: number;
  height?: number;
};

type RawStep = {
  object: string;
  action: string;
  precise?: Precise;
  keys?: string[];
  verify?: string;
};

type RawLevel = {
  id: string;
  title: string;
  goal: string;
  steps: RawStep[];
};

type StepPlan = {
  terms?: string[];
  setup?: boolean;
  imageCheck?: boolean;
  pendingNote?: string;
};

const PLANS: Record<string, StepPlan[]> = {
  "structure-02-jar": [
    { setup: true },
    {
      setup: true,
      pendingNote: "先确认罐身已加好两圈环切线，下一步缩放出罐肚与收口后再核对剖面。",
    },
    { terms: ["profile", "dimensions"] },
    {
      imageCheck: true,
      pendingNote: "罐口内凹待查看。俯斜近图要能看到口沿凹进去；外形合格的实心罐也要留下这句。",
    },
  ],
  "structure-03-book": [
    { terms: ["dimensions"] },
    {
      terms: ["bevelled"],
      pendingNote: "有倒角只说明边上圆了。查看书脊位置与封面高差请核对侧视图。",
    },
    {
      imageCheck: true,
      pendingNote: "查看书脊位置与封面高差。斜侧近图要能看到封面比书芯略大。",
    },
  ],
};

const IMAGE_NOTES: Record<string, string[]> = {
  "structure-01-lamp-frame": ["穿进底座时只提示接缝错开。顶视图和侧视图再看有没有穿插。"],
  "structure-02-jar": ["口腔待看图确认。俯斜近图要能看到口沿凹进去。"],
  "structure-03-book": [
    "书脊是不是那条边要看侧视图，这里不判书脊正确。",
    "封皮阶差待看图确认。斜侧近图要能看到封面比书芯略大。",
  ],
};

function dimensionsOf(precise: Precise | undefined): number[] | undefined {
  if (!precise) return undefined;
  if (precise.dimensions) return precise.dimensions;
  if (precise.diameter !== undefined && precise.height !== undefined) {
    return [precise.diameter, precise.diameter, precise.height];
  }
  return undefined;
}

function objectsOf(steps: RawStep[]): SetupObject[] {
  const byRole = new Map<string, SetupObject>();
  for (const step of steps) {
    const current = byRole.get(step.object) ?? {
      role: step.object,
      label: ROLE_LABEL[step.object] ?? step.object,
    };
    const dimensions = dimensionsOf(step.precise);
    byRole.set(step.object, {
      ...current,
      ...(step.precise?.location ? { location: step.precise.location } : {}),
      ...(dimensions ? { dimensions } : {}),
      ...(step.object === "lamp-base"
        ? { tolerance: { location: 0.02, dimensions: 0.01 } }
        : {}),
    });
  }
  return [...byRole.values()];
}

type OfficialLevel = { id: string; scoring?: GuideLevel["scoring"] };

const officialScoring = new Map(
  (modeling.levels as OfficialLevel[])
    .filter((level) => level.id.startsWith("structure-"))
    .map((level) => [level.id, level.scoring]),
);

export function structureLevels(): Array<
  GuideLevel & { courseUnit: "structure"; hints: Array<{ text: string }> }
> {
  const levels = (spec.levels as RawLevel[]).map((level) => {
    const scoring = officialScoring.get(level.id);
    if (!scoring?.terms) throw new Error(`缺少 ${level.id} 的判分配置`);
    return {
      id: level.id,
      courseUnit: "structure" as const,
      title: level.title,
      goal: level.goal,
      setup: { objects: objectsOf(level.steps) },
      scene: { groundPlaneZ: 0, objects: {} },
      imageNotes: IMAGE_NOTES[level.id] ?? [],
      scoring,
      steps: level.steps.map((step, index) => {
        const plan = PLANS[level.id]?.[index] ?? {};
        return {
          id: `${level.id}-${index + 1}`,
          title: `第 ${index + 1} 步 · ${step.action}`,
          goal: step.verify ?? step.action,
          hint: (step.keys ?? []).join(" · "),
          setupRoles: [step.object],
          ...(plan.terms ? { terms: plan.terms } : {}),
          ...(plan.setup ? { setupFields: ["dimensions"] } : {}),
          ...(plan.imageCheck ? { imageCheck: true } : {}),
          ...(plan.pendingNote ? { pendingNote: plan.pendingNote } : {}),
        };
      }),
    };
  }).map((level) => {
    const steps = [...(level.steps ?? [])];
    if (level.id === "structure-01-lamp-frame") {
      return {
        ...level,
        steps: [
          {
            id: "structure-01-lamp-frame-1",
            title: "第 1 步 · 建底座并落稳台面",
            goal: "加立方体，尺寸 0.14 × 0.14 × 0.03，位置 X 0、Y -0.12、Z 0.015（底面落稳台面）。",
            hint: "物体模式按 Shift+A 选网格中的立方体 · 按 N 打开视口右侧栏 · 改「尺寸」（非缩放）X 0.14 / Y 0.14 / Z 0.03 · 改「位置」X 0 / Y -0.12 / Z 0.015",
            setupRoles: ["lamp-base"],
            setupFields: ["location", "dimensions"],
            terms: ["base-dimensions", "base-location"],
          },
          {
            id: "structure-01-lamp-frame-2",
            title: "第 2 步 · 建灯杆并对心接实",
            goal: "加圆柱，直径 0.03（3 厘米）、高 0.20，位置 X 0、Y -0.12、Z 0.13（杆底落到座顶且居中）。",
            hint: "按 Shift+A 选网格中的圆柱 · N 面板改「尺寸」X 0.03 / Y 0.03 / Z 0.20 · 改「位置」X 0 / Y -0.12 / Z 0.13 · 可按小键盘 7 顶视图核对居中",
            setupRoles: ["lamp-rod"],
            terms: ["rod-dimensions", "proportion", "contact", "axis"],
            pendingNote: "穿进底座时只提示接缝错开。顶视图和侧视图再看有没有穿插。",
          },
          {
            id: "assemble",
            title: "第 3 步 · 灯杆设为底座的子级",
            goal: "让底座带着灯杆一起移动，底座和灯杆仍能各自选中。",
            hint: "先点选灯杆，再按住 Shift 加选底座，按 Ctrl+P 选「物体」。不要合并成一个网格。",
            terms: ["parented"],
            setupRoles: ["lamp-rod"],
          },
        ],
      };
    }
    if (level.id === "structure-02-jar") {
      const image = steps.pop();
      steps.push({
        id: "smooth",
        title: "第 4 步 · 平滑着色",
        goal: "让罐身的明暗过渡更连贯，再从斜上方看口沿和凹入。",
        hint: "回到物体模式，选中陶罐后点鼠标右键，选「平滑着色」。",
        terms: ["smooth"],
        setupRoles: ["jar"],
      });
      if (image) steps.push({ ...image, title: "第 5 步 · 顶面内插再向下挤出成罐口" });
    }
    return { ...level, steps };
  });
  return [...levels, bullLevel()].map((level) => ({
    ...level,
    hints: [] as Array<{ text: string }>,
  }));
}

function bullLevel(): GuideLevel & { courseUnit: "structure" } {
  const scoring = officialScoring.get("structure-04-bull");
  if (!scoring?.terms) throw new Error("缺少 structure-04-bull 的判分配置");
  return {
    id: "structure-04-bull",
    courseUnit: "structure",
    title: "用基本体概括静物",
    goal: "看《公牛图》怎样简化形体。选台上一件静物，用一到三个新加的基本体保留它最明显的形状。",
    scene: { groundPlaneZ: 0, objects: {} },
    scoring,
    steps: [
      {
        id: "summarize",
        title: "用一到三个基本体概括静物",
        goal: "新加一到三个基本体，外框接近所选静物，并点选你保留的主要体块。",
        hint: "已经有角色的台灯、陶罐、书和构图方盒不计数。",
        terms: ["count", "fit"],
        summary: true,
      },
    ],
  };
}
