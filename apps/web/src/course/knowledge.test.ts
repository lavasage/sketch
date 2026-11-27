import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachHomeworkToEvidence,
  evidenceFromAnswers,
  evidenceFromHomework,
  evidenceState,
  knowledgeState,
  lessonTitle,
  lookQuestionId,
  latestEvidence,
  listEvidence,
  newestEvidence,
  recordAnswerEvidence,
  recordScoreEvidence,
  type HomeworkEvidenceSource,
} from "./knowledge";
import { exercisePlans } from "../exercises/plan";
import { lessonIdsForUnit } from "./knowledge-tree";

/** 内存版 localStorage：测试环境是 node，知识证据模块只读写 window.localStorage。 */
function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
}

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: memoryStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const shadowLesson = "light-01-shadow-tile";

describe("知识证据 · 判分项取证", () => {
  it("同一次检查重复保存只留一条，不重复累计", () => {
    const input = {
      lessonId: shadowLesson,
      attemptId: "att-1",
      commandId: "cmd-1",
      passed: true,
      terms: [
        { id: "cover", hit: 1 },
        { id: "tip-band", hit: 1 },
      ],
    };
    recordScoreEvidence(input);
    recordScoreEvidence(input);
    const castShadow = listEvidence().filter((e) => e.pointId === "sketch.light.cast-shadow");
    expect(castShadow).toHaveLength(1);
    expect(knowledgeState("sketch.light.cast-shadow")).toBe("evidenced");
  });

  it("新的独立检查（新 commandId）才累计为新记录", () => {
    const base = { lessonId: shadowLesson, attemptId: "att-1", passed: true };
    recordScoreEvidence({
      ...base,
      commandId: "cmd-1",
      terms: [
        { id: "cover", hit: 1 },
        { id: "tip-band", hit: 1 },
      ],
    });
    recordScoreEvidence({
      ...base,
      commandId: "cmd-2",
      terms: [
        { id: "cover", hit: 1 },
        { id: "tip-band", hit: 1 },
      ],
    });
    const castShadow = listEvidence().filter((e) => e.pointId === "sketch.light.cast-shadow");
    expect(castShadow).toHaveLength(2);
  });

  it("采纳的判分项有一项未命中，即使整体过关也只记为做过未过关", () => {
    recordScoreEvidence({
      lessonId: shadowLesson,
      attemptId: "att-2",
      commandId: "cmd-1",
      passed: true,
      terms: [
        { id: "cover", hit: 1 },
        { id: "tip-band", hit: 0.4 },
      ],
    });
    expect(knowledgeState("sketch.light.cast-shadow")).toBe("attempted");
    expect(latestEvidence("sketch.light.cast-shadow")?.passed).toBe(false);
  });

  it("只采纳知识树声明的判分项，未声明的项不进证据", () => {
    recordScoreEvidence({
      lessonId: shadowLesson,
      attemptId: "att-3",
      commandId: "cmd-1",
      passed: true,
      terms: [
        { id: "cover", hit: 1 },
        { id: "tip-band", hit: 1 },
        { id: "unrelated", hit: 0 },
      ],
    });
    const evidence = latestEvidence("sketch.light.cast-shadow");
    expect(evidence?.terms?.map((term) => term.id)).toEqual(["cover", "tip-band"]);
  });

  it("没有任何知识点声明的关卡不产生证据", () => {
    recordScoreEvidence({
      lessonId: "no-such-lesson",
      attemptId: "att-4",
      commandId: "cmd-1",
      passed: true,
      terms: [{ id: "cover", hit: 1 }],
    });
    expect(listEvidence()).toHaveLength(0);
  });

  it("归档作业后，作业 ID 补进同一条证据，重复调用不新增", () => {
    recordScoreEvidence({
      lessonId: shadowLesson,
      attemptId: "att-5",
      commandId: "cmd-9",
      passed: true,
      terms: [
        { id: "cover", hit: 1 },
        { id: "tip-band", hit: 1 },
      ],
    });
    attachHomeworkToEvidence("att-5", "cmd-9", "hw-1");
    attachHomeworkToEvidence("att-5", "cmd-9", "hw-1");
    const evidence = listEvidence().filter((e) => e.pointId === "sketch.light.cast-shadow");
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.homeworkId).toBe("hw-1");
  });

  it("画室三拍按观察回执组合取证；同一组回执不重复记录", () => {
    const input = {
      lessonId: "studio-01-walk-around",
      attemptId: "att-6",
      commandId: "cap-1+cap-2+cap-3",
      passed: true,
      terms: [
        { id: "spread", hit: 1 },
        { id: "framed", hit: 1 },
      ],
    };
    recordScoreEvidence(input);
    recordScoreEvidence(input);
    const viewpoint = listEvidence().filter((e) => e.pointId === "sketch.studio.viewpoint");
    expect(viewpoint).toHaveLength(1);
    expect(knowledgeState("sketch.studio.viewpoint")).toBe("evidenced");
  });
});

describe("知识证据 · 「看」作答取证", () => {
  it("答错记为做过未过关；揭晓后的改选不覆盖首答，改对也不变已取证", () => {
    recordAnswerEvidence({ unitId: "light", choice: 0, answer: 2 });
    expect(knowledgeState("sketch.light.value-structure")).toBe("attempted");

    recordAnswerEvidence({ unitId: "light", choice: 2, answer: 2 });
    const answers = listEvidence().filter((e) => e.pointId === "sketch.light.value-structure");
    expect(answers).toHaveLength(1);
    expect(answers[0]?.choice).toBe(0);
    expect(knowledgeState("sketch.light.value-structure")).toBe("attempted");
  });

  it("首答答对则记为已取证，之后的重答不改变证据", () => {
    recordAnswerEvidence({ unitId: "light", choice: 2, answer: 2 });
    recordAnswerEvidence({ unitId: "light", choice: 0, answer: 2 });
    expect(knowledgeState("sketch.light.value-structure")).toBe("evidenced");
    expect(listEvidence().filter((e) => e.pointId === "sketch.light.value-structure")).toHaveLength(
      1,
    );
  });

  it("未作答的知识点保持待补，不伪造证据", () => {
    recordAnswerEvidence({ unitId: "light", choice: 1, answer: 1 });
    expect(knowledgeState("sketch.light.contrast")).toBe("pending");
    expect(latestEvidence("sketch.light.contrast")).toBeUndefined();
  });
});

describe("知识证据 · 连接器作答推证据（P0-46 第二批 E2）", () => {
  const record = (overrides: Record<string, unknown> = {}) => ({
    questionId: "light:look",
    unitId: "light",
    choice: 2,
    answer: 2,
    passed: true,
    answeredAt: "2026-11-20T05:00:00.000Z",
    ...overrides,
  });

  it("连接器的作答记录映射到本单元观察知识点，passed 用连接器的口径", () => {
    const evidence = evidenceFromAnswers("light", [record()]);
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence.every((entry) => entry.kind === "answer")).toBe(true);
    expect(evidence.every((entry) => entry.passed)).toBe(true);
    expect(lookQuestionId("light")).toBe("light:look");
  });

  it("答错时记为做过未过关", () => {
    const [entry] = evidenceFromAnswers("light", [record({ choice: 0, passed: false })]);
    expect(entry && evidenceState(entry)).toBe("attempted");
  });

  it("找不到本单元的作答时不伪造证据", () => {
    expect(
      evidenceFromAnswers("light", [record({ questionId: "studio:look", unitId: "studio" })]),
    ).toEqual([]);
  });
});

describe("知识证据 · 本机读回", () => {
  it("存储内容损坏时视为无证据，不抛错", () => {
    const storage = memoryStorage();
    storage.setItem("sketch.knowledge.v1", "{not json");
    vi.stubGlobal("window", { localStorage: storage });
    expect(listEvidence()).toEqual([]);
    expect(knowledgeState("sketch.light.cast-shadow")).toBe("pending");
  });
});

describe("知识证据 · 连接器作业推证据（P0-25 接口变更）", () => {
  const base: Omit<HomeworkEvidenceSource, "homeworkId" | "terms" | "passed"> = {
    attemptId: "att-h",
    lessonId: shadowLesson,
    commandId: "cmd-h",
    savedAt: "2026-11-20T02:00:00.000Z",
  };

  it("带判分项明细的作业推出知识证据，并挂上 homeworkId", () => {
    const evidence = evidenceFromHomework([
      {
        ...base,
        homeworkId: "hw-1",
        passed: true,
        terms: [
          { id: "cover", hit: 1 },
          { id: "tip-band", hit: 1 },
        ],
      },
    ]);
    const castShadow = evidence.find((e) => e.pointId === "sketch.light.cast-shadow");
    expect(castShadow).toMatchObject({ kind: "score", homeworkId: "hw-1", passed: true });
    expect(castShadow?.at).toBe(base.savedAt);
    expect(evidenceState(castShadow)).toBe("evidenced");
  });

  it("旧作业没有判分项明细，不计证据", () => {
    const evidence = evidenceFromHomework([
      { ...base, homeworkId: "hw-old", passed: true, terms: null },
      { ...base, homeworkId: "hw-old2", passed: true },
    ]);
    expect(evidence).toHaveLength(0);
  });

  it("有一项未命中则只记为做过未过关", () => {
    const [castShadow] = evidenceFromHomework([
      {
        ...base,
        homeworkId: "hw-2",
        passed: true,
        terms: [
          { id: "cover", hit: 1 },
          { id: "tip-band", hit: 0.2 },
        ],
      },
    ]).filter((e) => e.pointId === "sketch.light.cast-shadow");
    expect(evidenceState(castShadow)).toBe("attempted");
  });

  it("评分项缺项时即使只回一项且满分，也只记为做过未过关", () => {
    const [castShadow] = evidenceFromHomework([
      {
        ...base,
        homeworkId: "hw-partial",
        passed: true,
        terms: [{ id: "cover", hit: 1 }],
      },
    ]).filter((e) => e.pointId === "sketch.light.cast-shadow");
    expect(castShadow?.terms?.map((term) => term.id)).toEqual(["cover"]);
    expect(evidenceState(castShadow)).toBe("attempted");
  });

  it("作业所属关卡之外的知识点不计证据", () => {
    const evidence = evidenceFromHomework([
      {
        ...base,
        lessonId: "studio-01-walk-around",
        homeworkId: "hw-3",
        passed: true,
        terms: [
          { id: "spread", hit: 1 },
          { id: "framed", hit: 1 },
        ],
      },
    ]);
    expect(evidence.map((e) => e.pointId)).toEqual(["sketch.studio.viewpoint"]);
  });

  it("同一知识点取最近一条证据", () => {
    const older = evidenceFromHomework([
      {
        ...base,
        homeworkId: "hw-old",
        savedAt: "2026-11-19T02:00:00.000Z",
        passed: true,
        terms: [
          { id: "cover", hit: 1 },
          { id: "tip-band", hit: 1 },
        ],
      },
    ]);
    const newer = evidenceFromHomework([
      {
        ...base,
        homeworkId: "hw-new",
        passed: true,
        terms: [
          { id: "cover", hit: 1 },
          { id: "tip-band", hit: 0 },
        ],
      },
    ]);
    const latest = newestEvidence("sketch.light.cast-shadow", [...older, ...newer]);
    expect(latest?.homeworkId).toBe("hw-new");
    expect(evidenceState(latest)).toBe("attempted");
  });

  it("单元关卡清单来自知识树，按出现顺序去重", () => {
    expect(lessonIdsForUnit("light")).toEqual(["light-01-shadow-tile"]);
    expect(lessonIdsForUnit("studio")).toEqual(["studio-01-walk-around", "studio-02-identify"]);
  });
});

it("知识证据显示实际完成的练习名称", () => {
  for (const plan of exercisePlans) expect(lessonTitle(plan.lessonId)).toBe(plan.title);
});
