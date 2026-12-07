import { afterEach, expect, it, vi } from "vitest";
import { creationSubmission, restoreDraft, type CreationDraft } from "./creation-sheet";

const draft: CreationDraft = {
  selection: "custom", custom: "  午后窗边  ", reflection: "我把主光移到侧面，让长影强调安静的午后。",
  selfAssessment: ["光影层次清楚"],
};

afterEach(() => vi.unstubAllGlobals());

it("自主勾选前三步只记录选定的主题", () => {
  expect(creationSubmission("theme", draft, "", false)).toEqual({ theme: "午后窗边" });
  for (const step of ["compose", "contrast"]) {
    expect(creationSubmission(step, draft, "已打勾的主题", false)).toEqual({ theme: "已打勾的主题" });
  }
  expect(() => creationSubmission("theme", { ...draft, custom: " " }, "", false)).toThrow("选择或自拟主题");
});

it("作品必须具备同次练习的主题、三步完成记录、自评和一句话", () => {
  const submit = (overrides: Partial<CreationDraft> = {}, theme = "午后窗边", ready = true) =>
    creationSubmission("submit", { ...draft, ...overrides }, theme, ready);
  expect(() => submit({}, "")).toThrow("主题");
  expect(() => submit({}, "午后窗边", false)).toThrow("前三步");
  expect(() => submit({ selfAssessment: [] })).toThrow("素描自评");
  expect(() => submit({ reflection: "  " })).toThrow("一句话");
  expect(submit()).toEqual({ theme: "午后窗边", reflection: draft.reflection, selfAssessment: draft.selfAssessment });
});

it("旧草稿保留文字，新草稿按练习独立恢复自评", () => {
  vi.stubGlobal("localStorage", { getItem: (key: string) => {
    if (key.endsWith(".saved")) return JSON.stringify(draft);
    if (key.endsWith(".old")) return JSON.stringify({ ...draft, selfAssessment: undefined });
    return null;
  } });
  expect(restoreDraft("saved")).toEqual(draft);
  expect(restoreDraft("old")).toEqual({ ...draft, selfAssessment: [] });
  expect(restoreDraft("fresh")).toMatchObject({ selection: "", reflection: "", selfAssessment: [] });
});
