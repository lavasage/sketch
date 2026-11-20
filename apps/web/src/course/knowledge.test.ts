import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachHomeworkToEvidence,
  knowledgeState,
  latestEvidence,
  listEvidence,
  recordAnswerEvidence,
  recordScoreEvidence,
} from "./knowledge";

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
  it("答错记为做过未过关，同一题重答只更新那一条", () => {
    recordAnswerEvidence({ unitId: "light", choice: 0, answer: 2 });
    expect(knowledgeState("sketch.light.value-structure")).toBe("attempted");

    recordAnswerEvidence({ unitId: "light", choice: 2, answer: 2 });
    const answers = listEvidence().filter((e) => e.pointId === "sketch.light.value-structure");
    expect(answers).toHaveLength(1);
    expect(knowledgeState("sketch.light.value-structure")).toBe("evidenced");
  });

  it("未作答的知识点保持待补，不伪造证据", () => {
    recordAnswerEvidence({ unitId: "light", choice: 1, answer: 1 });
    expect(knowledgeState("sketch.light.contrast")).toBe("pending");
    expect(latestEvidence("sketch.light.contrast")).toBeUndefined();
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
