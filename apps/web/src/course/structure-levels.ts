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
            hint: "物体模式按 Shift+A 选网格中的立方体 · 按 N 改「尺寸」（非缩放）X 0.14 / Y 0.14 / Z 0.03 · 改「位置」X 0 / Y -0.12 / Z 0.015",
            setupRoles: ["lamp-base"],
            setupFields: ["location", "dimensions"],
            terms: ["base-dimensions", "base-location"],
          },
          {
            id: "structure-01-lamp-frame-2",
            title: "第 2 步 · 加灯杆和灯罩",
            goal: "用圆柱做灯杆，圆锥做灯罩，三件对齐同一中心。",
            hint: "圆柱尺寸 0.03/0.03/0.20，位置 X=0、Y=-0.12、Z=0.13。圆锥尺寸 0.16/0.16/0.10，位置 X=0、Y=-0.12、Z=0.25。",
            setupRoles: ["lamp-rod", "lamp-shade"],
            terms: ["rod-dimensions", "proportion", "contact", "axis", "shade-dimensions", "shade-axis", "shade-joint"],
            pendingNote: "穿进底座时只提示接缝错开。顶视图和侧视图再看有没有穿插。",
          },
          {
            id: "assemble",
            title: "第 3 步 · 让底座带动整盏灯",
            goal: "让底座带着灯杆与灯罩一起移动。",
            hint: "在视口先点灯杆，按住 Shift 依次加选灯罩、底座。最后点底座，按 Ctrl+P 选「物体（保持变换）」。",
            terms: ["parented", "shade-parented"],
            setupRoles: ["lamp-rod", "lamp-shade"],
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
    goal: "看《公牛图》简化形体：用一到三个新加的基本体概括台上的一件静物。",
    scene: { groundPlaneZ: 0, objects: {} },
    scoring,
    steps: [
      {
        id: "summarize",
        title: "用一到三个基本体概括静物",
        goal: "新加 1–3 个基本体贴近所选静物外框，并点选你保留的主要体块。",
        hint: "已经有角色的台灯、陶罐、书和构图方盒不计数。",
        terms: ["count", "fit"],
        summary: true,
      },
    ],
  };
}
