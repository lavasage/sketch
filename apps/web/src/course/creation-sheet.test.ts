import { afterEach, expect, it, vi } from "vitest";
import { creationSubmission, restoreDraft } from "./creation-sheet";

const draft = { theme: " 午后 ", title: " 斜阳 ", notes: "构思不入册", reflection: "我用侧光拉长了影子。" };
afterEach(() => vi.unstubAllGlobals());

it("主题、作品名和文字自评分开入册，构思留在本机", () => {
  expect(creationSubmission(draft)).toEqual({ theme: "午后", title: "斜阳", reflection: draft.reflection });
  expect(() => creationSubmission({ ...draft, theme: " " })).toThrow("主题");
  expect(() => creationSubmission({ ...draft, title: "" })).toThrow("命名");
  expect(() => creationSubmission({ ...draft, reflection: " " })).toThrow("自评");
});

it("独立恢复手记", () => {
  vi.stubGlobal("localStorage", { getItem: (key: string) => key.endsWith(".saved") ? JSON.stringify(draft) : null });
  expect(restoreDraft("saved")).toEqual(draft);
  expect(restoreDraft("fresh").notes).toBe("");
});
