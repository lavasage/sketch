import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UnitPage } from "./unit-page";
import { describe, expect, it } from "vitest";
import { findUnit, units } from "./course-data";
import { stepPages } from "./unit-sequence";
import { PracticeGuide } from "./practice-guide";
import { guideText, unifiedDoSteps } from "./unified-do-steps";
import { plansForUnit } from "../exercises/plan";
import { resetProgress, type ResetableStorage } from "../classroom/reset-progress";

const openDoUnits = units.map((unit) => unit.id);
const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) => readFileSync(join(here, ...parts), "utf8");

const workspaceTsx = read("unified-do-workspace.tsx");
const workspaceCss = read("unified-do-workspace.css");
const unitPageTsx = read("unit-page.tsx");
const prepareToolsTsx = read("..", "classroom", "prepare-tools.tsx");

const CHINESE = /[\u4e00-\u9fa5]/u;
const JARGON = /IMG-|独立图号|subject-cube|subject-sphere|stepId|lessonId|groundPlaneZ|viewportCardinal|蓝图|待接入/u;

describe("REQ-012 每个单元只有一页「练」", () => {
  it("31 张实练操作卡逐步引用各自的真实 JPEG，保留分开和轻挡两种示范", () => {
    const counts = [4, 3, 4, 4, 6, 5, 5, 1];
    const checkJpeg = (file: string) => {
      const bytes = readFileSync(join(here, "../../public/blender-lessons/levels/practice", file));
      expect(bytes.readUInt16BE(0), file).toBe(0xffd8);
      expect(bytes.readUInt16BE(bytes.length - 2), file).toBe(0xffd9);
    };
    expect(units).toHaveLength(counts.length);
    for (const [u, unit] of units.entries()) {
      const steps = unifiedDoSteps(unit.id);
      expect(steps).toHaveLength(counts[u]!);
      const html = renderToStaticMarkup(createElement(UnitPage, { unit, step: "practice", page: 0, practiceStep: 0 }));
      if (unit.id === "creation") {
        expect(html).toContain("创作手记");
        expect(html).toContain("知识与指令回顾");
        expect(html).not.toMatch(/第 1 步|打勾|检查这一步|已完成 0/);
        continue;
      }
      for (const [i, step] of steps.entries()) {
        const file = `${String(u + 1).padStart(2, "0")}-${i + 1}.jpg`;
        expect(step.thumbnail).toBe(file);
        checkJpeg(file);
        if (file === "07-2.jpg") {
          expect(step.apartThumbnail).toBe("07-2-apart.jpg");
          checkJpeg(step.apartThumbnail!);
        }
        expect(html).toContain(`aria-label="放大第 ${i + 1} 步参考示范图"`);
        expect(html).toContain(`<img src="${import.meta.env.BASE_URL}blender-lessons/levels/practice/${step.apartThumbnail ?? file}"`);
      }
    }
  });

  it("八个开放单元都收敛为单页统一工作区，计划练习仍保留在课程清单里", () => {
    for (const unitId of openDoUnits) {
      const unit = findUnit(unitId);
      expect(unit, unitId).toBeTruthy();
      expect(stepPages(unit!, "practice")).toEqual([{ step: "practice" }]);
      expect(unifiedDoSteps(unitId).length).toBeGreaterThan(0);
    }
  });

  it("步骤从现有练习规划派生：lessonId 与 stepId 都对得上配置", () => {
    for (const unitId of openDoUnits) {
      const plans = plansForUnit(unitId);
      const liveLessonIds = new Set(plans.map((plan) => plan.lessonId));
      for (const step of unifiedDoSteps(unitId)) {
        expect(liveLessonIds.has(step.lessonId), `${unitId} ${step.lessonId}`).toBe(true);
        const plan = plans.find((item) => item.lessonId === step.lessonId)!;
        if (plan.stepIds?.length) {
          expect(plan.stepIds.includes(step.stepId), `${step.lessonId}:${step.stepId}`).toBe(
            true,
          );
        } else {
          expect(step.stepId).toBe(step.lessonId);
        }
      }
    }
  });
});

describe("REQ-012 每一步都讲得清、看得见", () => {
  it("每个步骤都有中文标题、简短说明、零基础操作详解、快捷键胶囊与参考小图", () => {
    for (const unitId of openDoUnits) {
      for (const step of unifiedDoSteps(unitId)) {
        const label = `${unitId}/${step.lessonId}/${step.stepId}`;
        expect(step.title, label).toMatch(CHINESE);
        expect(step.brief.length, label).toBeGreaterThan(4);
        expect(step.brief.length, label).toBeLessThanOrEqual(60);
        expect(step.walkthrough.length, label).toBeGreaterThanOrEqual(2);
        const keys = step.walkthrough.flatMap((action) => action.kbd ?? []);
        expect(keys.length, label).toBeGreaterThan(0);
        expect(step.thumbTag, label).toMatch(CHINESE);
        expect(step.thumbnail, label).toBeTruthy();
      }
    }
  });

  it("步骤文案不出现内部键名、开发口吻或工程图号", () => {
    for (const unitId of openDoUnits) {
      for (const step of unifiedDoSteps(unitId)) {
        const text = [
          step.title,
          step.brief,
          step.thumbTag,
          ...step.walkthrough.flatMap((action) => [
            action.before,
            action.after ?? "",
            ...(action.kbd ?? []),
          ]),
        ].join(" ");
        expect(text, `${unitId}/${step.stepId}`).not.toMatch(JARGON);
      }
    }
  });

  it("只有光影「三大面」的第二步需要图上标注", () => {
    const annotate = openDoUnits.flatMap((unitId) =>
      unifiedDoSteps(unitId)
        .filter((step) => step.annotate)
        .map((step) => `${step.lessonId}:${step.stepId}`),
    );
    expect(annotate).toEqual([
      "light-04-three-planes:mark-planes",
      "space-04-mark-layers:space-04-mark-layers",
    ]);
  });
});

describe("REQ-012 工作区与页面接线", () => {
  it("每个步骤卡右侧都渲染参考小图，点开有灯箱放大", () => {
    expect(workspaceTsx).toContain("<StepThumbnail full step={zoom.step} overlapIntent={overlapIntent} />");
    expect(workspaceTsx).toContain("udo-step-thumb");
    expect(workspaceTsx).toContain("udo-lightbox");
    expect(workspaceTsx).toContain("第 ${index + 1} 步 · ${step.title}");
  });

  it("右栏有当前步操作详解、实机作答框与检查按钮，且不露出工程口吻", () => {
    expect(workspaceTsx).toContain("Blender 指令");
    expect(workspaceTsx).toContain("重试打开");
    expect(workspaceTsx).not.toContain("连接本地 Blender");
    expect(workspaceTsx).toContain("我的画面");
    expect(workspaceTsx).toContain("检查这一步");
    for (const unit of units) {
      for (const step of unifiedDoSteps(unit.id)) {
        const html = renderToStaticMarkup(createElement(PracticeGuide, { step }));
        expect(html.replace(/<[^>]+>/g, ""), step.title).not.toBe("");
        expect(html).not.toContain("在「尺寸」里");
      }
    }
    const lamp = unifiedDoSteps("structure")[0]!;
    const html = renderToStaticMarkup(createElement(PracticeGuide, { step: lamp }));
    expect(html).toContain("<kbd>Shift + A</kbd>");
    expect(html).toContain("<kbd>Ctrl + P</kbd>");
    expect(html).not.toContain("0.015");
    const tips = lamp.walkthrough.map(guideText).join(" ");
    expect(tips).toContain("虚线圈");
    expect(tips).not.toMatch(/填入|0\.015|位置 X/);
    expect(workspaceTsx).not.toMatch(/IMG-|独立图号|subject-cube/);
  });

  it("八个开放单元的「练」页都进入统一工作区，只有当前练习可以写回状态", () => {
    for (const unit of units) {
      const steps = unifiedDoSteps(unit.id);
      const practiceStep = steps.length - 1;
      const html = renderToStaticMarkup(createElement(UnitPage, { unit, step: "practice", page: 0, practiceStep, progress: { completedUnits: [], passedLessons: [], stageIndex: 0, ledger: undefined, limits: { [unit.id]: practiceStep } } }));
      if (unit.id === "creation") { expect(html).toContain("自由创作台"); continue; }
      expect(html).toContain(`aria-label="${unit.title} 分步实练"`);
      expect(html).toContain(`<h1 class="udo-title">${steps[practiceStep]!.title}</h1>`);
    }
    expect(unitPageTsx).toMatch(/<UnifiedDoWorkspace\b[^>]*onArchived=\{refreshProgress\}/);
    expect(workspaceTsx).toContain('place?.unitId === unit.id && place.step === "practice"');
  });

  it("固定画布内给示范小图和文字留出宽度，步骤卡不使用纵向滚动", () => {
    expect(workspaceCss).toContain("grid-template-columns: 480px minmax(0, 1fr)");
    expect(workspaceCss).not.toContain("overflow-y: auto");
    expect(workspaceCss).not.toContain("overflow-y: scroll");
    expect(workspaceCss).toMatch(/\.udo-steps\s*\{[^}]*overflow: hidden/);
  });
});

describe("REQ-012 重置学习进度", () => {
  function fakeStorage(entries: Record<string, string>): ResetableStorage & { all: () => string[] } {
    const data = new Map(Object.entries(entries));
    return {
      get length() {
        return data.size;
      },
      key(index: number) {
        return [...data.keys()][index] ?? null;
      },
      getItem(key: string) {
        return data.get(key) ?? null;
      },
      removeItem(key: string) {
        data.delete(key);
      },
      all: () => [...data.keys()],
    };
  }

  it("调用 /progress/reset，并清空 Sketch 课程键而保留连接器配置", async () => {
    const calls: Array<{ path: string; body?: Record<string, unknown> }> = [];
    const storage = fakeStorage({
      "sketch.look.studio": "1",
      "sketch.steps.structure-01-lamp-frame": "{}",
      "sketch.do.done.light": "[]",
      "sketch.connector.origin": "http://127.0.0.1:47821",
      "other.key": "keep",
    });

    const outcome = await resetProgress(async (path, body) => {
      calls.push(body === undefined ? { path } : { path, body });
      return { ok: true };
    }, storage);

    expect(calls).toEqual([{ path: "/progress/reset", body: { requestId: expect.any(String) } }]);
    expect(storage.all()).toEqual(["sketch.connector.origin", "other.key"]);
    expect(storage.getItem("sketch.look.studio")).toBeNull();
    expect(storage.getItem("sketch.connector.origin")).toBe("http://127.0.0.1:47821");
    expect(outcome.connectorOk).toBe(true);
    expect(outcome.cleared).toBe(3);
    expect(outcome.message).toContain("学习进度已重置");
  });

  it("连接器未确认时保留网页记录，重试沿用同一个请求编号", async () => {
    const storage = fakeStorage({ "sketch.predict.studio": "0" });
    const requests: unknown[] = [];
    const outcome = await resetProgress(async (_path, body) => {
      requests.push(body);
      throw new Error("connector down");
    }, storage);
    expect(storage.getItem("sketch.predict.studio")).toBe("0");
    expect(outcome.connectorOk).toBe(false);
    expect(outcome.message).toContain("网页记录已保留");
    await expect(resetProgress(async (_path, body) => {
      requests.push(body);
      return {};
    }, storage)).resolves.toMatchObject({ connectorOk: false, cleared: 0 });
    expect(storage.getItem("sketch.predict.studio")).toBe("0");
    await expect(resetProgress(async (_path, body) => {
      requests.push(body);
      return { ok: true };
    }, storage)).resolves.toMatchObject({ connectorOk: true, cleared: 1 });
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[2]).toEqual(requests[0]);
    expect(storage.getItem("sketch.predict.studio")).toBeNull();
  });

  it("准备工具页提供页内两步确认，不使用 window.confirm", () => {
    expect(prepareToolsTsx).toContain("学习进度与本地缓存");
    expect(prepareToolsTsx).toContain("重置学习进度");
    expect(prepareToolsTsx).toContain("确认清空全部学习进度、答题记录与本机作业画面缓存吗");
    expect(prepareToolsTsx).toContain("resetProgress");
    expect(prepareToolsTsx).not.toContain("window.confirm");
    expect(prepareToolsTsx).not.toContain("作业画面不受影响");
    expect(prepareToolsTsx).not.toContain("MCP");
  });
});
