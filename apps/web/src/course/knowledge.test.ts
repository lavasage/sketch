import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  evidenceFromAnswers,
  evidenceFromHomework,
  evidenceState,
  lessonTitle,
  lookQuestionId,
  readCachedAnswers,
  masteryEvidence,
  newestEvidence,
  recordAnswerEvidence,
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
  vi.stubGlobal("window", {
    location: { hostname: "localhost", search: "" },
    localStorage: memoryStorage(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const shadowLesson = "light-01-shadow-tile";

describe("知识证据 · 判分归档", () => {
  const point = "sketch.light.cast-shadow";
  const row: HomeworkEvidenceSource = {
    lessonId: shadowLesson,
    attemptId: "att-1",
    commandId: "cmd-1",
    homeworkId: "hw-1",
    savedAt: "2026-11-20T00:00:00Z",
    passed: true,
    terms: [
      { id: "cover", hit: 1 },
      { id: "tip-band", hit: 1 },
    ],
  };
  it("同一次检查重试只留一条已达成的归档凭据", () => {
    const evidence = evidenceFromHomework([row, { ...row }]);
    expect(evidence).toHaveLength(1);
    expect(evidenceState(masteryEvidence(point, evidence))).toBe("evidenced");
  });
  it("同一尝试的独立命令留下两份可区分的作业", () => {
    const second = { ...row, commandId: "cmd-2", homeworkId: "hw-2" };
    const evidence = evidenceFromHomework([row, second]);
    expect(evidence.map((item) => [item.commandId, item.homeworkId])).toEqual([
      ["cmd-1", "hw-1"],
      ["cmd-2", "hw-2"],
    ]);
  });
  it("即便练习总判通过，缺少命中的判分项仍是待改进", () => {
    const evidence = evidenceFromHomework([
      {
        ...row,
        terms: [
          { id: "cover", hit: 1 },
          { id: "tip-band", hit: 0.4 },
        ],
      },
    ]);
    expect(evidenceState(masteryEvidence(point, evidence))).toBe("attempted");
  });
  it("归档只采纳知识树声明的判分项", () => {
    const evidence = evidenceFromHomework([
      { ...row, terms: [...row.terms!, { id: "unrelated", hit: 0 }] },
    ]);
    expect(masteryEvidence(point, evidence)?.terms?.map((term) => term.id)).toEqual([
      "cover",
      "tip-band",
    ]);
  });
  it("没有任何知识点声明的作业不会生成凭据", () => {
    expect(evidenceFromHomework([{ ...row, lessonId: "no-such-lesson" }])).toEqual([]);
  });
  it("重复归档保留真实作业 ID、检查时刻和同一次原图", () => {
    const archive = { ...row, frameUrl: "/frames/cmd-1" };
    const evidence = evidenceFromHomework([archive, archive]);
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      homeworkId: "hw-1",
      commandId: "cmd-1",
      at: row.savedAt,
      frameUrl: archive.frameUrl,
    });
  });
  it("旧版画室三拍的组合回执仍可读回且不重复记录", () => {
    const archive = {
      ...row,
      lessonId: "studio-01-walk-around",
      commandId: "cap-1+cap-2+cap-3",
      terms: [
        { id: "spread", hit: 1 },
        { id: "framed", hit: 1 },
      ],
    };
    const evidence = evidenceFromHomework([archive, archive]);
    expect(evidence).toHaveLength(1);
    expect(evidenceState(masteryEvidence("sketch.studio.viewpoint", evidence))).toBe("evidenced");
  });
});

describe("知识证据 · 「看」作答取证", () => {
  it("答错记为做过未过关；揭晓后的改选不覆盖首答，改对也不变已取证", () => {
    recordAnswerEvidence({ unitId: "light", choice: 0, answer: 2 });
    expect(
      evidenceState(masteryEvidence("sketch.light.value-structure", readCachedAnswers())),
    ).toBe("attempted");

    recordAnswerEvidence({ unitId: "light", choice: 2, answer: 2 });
    const answers = readCachedAnswers().filter((e) => e.pointId === "sketch.light.value-structure");
    expect(answers).toHaveLength(1);
    expect(answers[0]?.choice).toBe(0);
    expect(
      evidenceState(masteryEvidence("sketch.light.value-structure", readCachedAnswers())),
    ).toBe("attempted");
  });

  it("首答答对则记为已取证，之后的重答不改变证据", () => {
    recordAnswerEvidence({ unitId: "light", choice: 2, answer: 2 });
    recordAnswerEvidence({ unitId: "light", choice: 0, answer: 2 });
    expect(
      evidenceState(masteryEvidence("sketch.light.value-structure", readCachedAnswers())),
    ).toBe("evidenced");
    expect(
      readCachedAnswers().filter((e) => e.pointId === "sketch.light.value-structure"),
    ).toHaveLength(1);
  });

  it("未作答的知识点保持待补，不伪造证据", () => {
    recordAnswerEvidence({ unitId: "light", choice: 1, answer: 1 });
    expect(evidenceState(masteryEvidence("sketch.light.contrast", readCachedAnswers()))).toBe(
      "pending",
    );
    expect(masteryEvidence("sketch.light.contrast", readCachedAnswers())).toBeUndefined();
  });
});

describe("知识证据 · 连接器作答推证据（P0-46 第二批 E2）", () => {
  const record = (overrides: Record<string, unknown> = {}) => ({
    questionId: "light:candle-study",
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
    expect(lookQuestionId("light")).toBe("light:candle-study");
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
  it("已发布的混合缓存只恢复观察首答，浏览器评分不能代替正式归档", async () => {
    const answer = {
      pointId: "sketch.light.value-structure",
      kind: "answer",
      at: "2026-11-19T00:00:00Z",
      questionId: "light:candle-study",
      choice: 0,
      answer: 2,
      passed: false,
    };
    const fakeScore = {
      pointId: "sketch.light.cast-shadow",
      kind: "score",
      at: answer.at,
      passed: true,
    };
    window.localStorage.setItem(
      "sketch.knowledge.v1",
      JSON.stringify({ version: 1, evidence: [fakeScore, answer] }),
    );
    expect(readCachedAnswers()).toEqual([answer]);
    const send = vi
      .fn()
      .mockResolvedValue(new Response("{}", { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", send);
    await recordAnswerEvidence({ unitId: "light", choice: 2, answer: 2 });
    expect(JSON.parse(send.mock.calls[0]![1].body)).toEqual({
      questionId: "light:candle-study",
      unitId: "light",
      choice: 0,
      answer: 2,
    });
    expect(readCachedAnswers()).toEqual([answer]);
  });

  it("存储内容损坏时视为无证据，不抛错", () => {
    const storage = memoryStorage();
    storage.setItem("sketch.knowledge.v1", "{not json");
    vi.stubGlobal("window", { localStorage: storage });
    expect(readCachedAnswers()).toEqual([]);
    expect(evidenceState(masteryEvidence("sketch.light.cast-shadow", readCachedAnswers()))).toBe(
      "pending",
    );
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
