import spec from "../../../../docs/design/levels/structure-calibration-terms.json";
import type { GuideLevel, SetupObject } from "./practice-score";

/**
 * 结构三关按 Dev-Blender 已定稿的标定转换成步骤卡。
 * 位置和尺寸用现有摆放核对。环切、剖面、倒角、内插读不到网格，只展示要求，不算通过。
 * 正式场景文件仍由连接器用 lessonId 打开。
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
  failHint?: string;
};

type RawLevel = {
  id: string;
  title: string;
  goal: string;
  steps: RawStep[];
};

function dimensionsOf(precise: Precise | undefined): number[] | undefined {
  if (!precise) return undefined;
  if (precise.dimensions) return precise.dimensions;
  if (precise.diameter !== undefined && precise.height !== undefined) {
    return [precise.diameter, precise.diameter, precise.height];
  }
  return undefined;
}

function fieldsOf(precise: Precise | undefined): string[] {
  const fields: string[] = [];
  if (precise?.location) fields.push("location");
  if (dimensionsOf(precise)) fields.push("dimensions");
  return fields;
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

export function structureLevels(): Array<GuideLevel & { courseUnit: "structure" }> {
  return (spec.levels as RawLevel[]).map((level) => ({
    id: level.id,
    courseUnit: "structure" as const,
    title: level.title,
    goal: level.goal,
    setup: { objects: objectsOf(level.steps) },
    steps: level.steps.map((step, index) => {
      const fields = fieldsOf(step.precise);
      const keys = (step.keys ?? []).join(" · ");
      return {
        id: `${level.id}-${index + 1}`,
        title: `第 ${index + 1} 步 · ${step.action}`,
        goal: step.verify ?? step.action,
        hint: keys,
        setupRoles: [step.object],
        // 标定位置是台面相对坐标，快照里是世界坐标，先不拿绝对位置判通过。
        ...(fields.includes("dimensions")
          ? { setupFields: ["dimensions"] }
          : {
              pendingNote: fields.includes("location")
                ? `${step.verify ?? step.action}。位置要按这一次台面换算，网页还不能拿绝对坐标判通过。`
                : `${step.verify ?? step.action}。网页还读不到网格，这一步不能判通过。`,
            }),
      };
    }),
  }));
}
