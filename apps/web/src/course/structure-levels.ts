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
  "structure-01-lamp-frame": [
    { terms: ["base-dimensions"] },
    { terms: ["rod-dimensions", "proportion"] },
    {
      terms: ["contact", "axis"],
      pendingNote: "穿进底座时只提示接缝错开。顶视图和侧视图再看有没有穿插。",
    },
  ],
  "structure-02-jar": [
    { setup: true },
    { terms: ["profile"] },
    { terms: ["dimensions"] },
    {
      imageCheck: true,
      pendingNote: "口腔待看图确认。俯斜近图要能看到口沿凹进去；外形合格的实心罐也要留下这句。",
    },
  ],
  "structure-03-book": [
    { terms: ["dimensions"] },
    {
      terms: ["bevelled"],
      pendingNote: "有倒角只说明边上圆了。书脊是不是那条边要看侧视图，这里不判书脊正确。",
    },
    {
      imageCheck: true,
      pendingNote: "封皮阶差待看图确认。斜侧近图要能看到封面比书芯略大。",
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

export function structureLevels(): Array<GuideLevel & { courseUnit: "structure" }> {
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
      steps.push({
        id: "assemble",
        title: "第 4 步 · 灯杆设为底座的子级",
        goal: "选中灯杆，按住 Shift 再选底座，Ctrl+P 设为子级。不要合并成一个网格。",
        hint: "Ctrl+P → 物体。合并之后杆和底座分不开，这一步不算通过。",
        terms: ["parented"],
        setupRoles: ["lamp-rod"],
      });
    }
    if (level.id === "structure-02-jar") {
      const image = steps.pop();
      steps.push({
        id: "smooth",
        title: "第 4 步 · 平滑着色",
        goal: "在物体模式右键，选平滑着色。每个面都要平滑。",
        hint: "右键 → 平滑着色。还有平的面就不算收尾完成。",
        terms: ["smooth"],
        setupRoles: ["jar"],
      });
      if (image) steps.push({ ...image, title: "第 5 步 · 顶面内插再向下挤出成罐口" });
    }
    return { ...level, steps };
  });
  return [...levels, bullLevel()] as Array<GuideLevel & { courseUnit: "structure" }>;
}

function bullLevel(): GuideLevel & { courseUnit: "structure" } {
  const scoring = officialScoring.get("structure-04-bull");
  if (!scoring?.terms) throw new Error("缺少 structure-04-bull 的判分配置");
  return {
    id: "structure-04-bull",
    courseUnit: "structure",
    title: "《公牛图》反向练习",
    goal: "选一件台上的静物，用不超过三个还没有角色的基本体概括它，并写一句为什么。",
    scene: { groundPlaneZ: 0, objects: {} },
    scoring,
    steps: [
      {
        id: "summarize",
        title: "用不超过三个基本体概括",
        goal: "新加一到三个基本体，外框接近所选静物，并写明为什么。",
        hint: "已经有角色的台灯、陶罐、书和构图方盒不计数。",
        terms: ["count", "fit"],
        summary: true,
      },
    ],
  };
}
