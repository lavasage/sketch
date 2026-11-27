import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { findPlan } from "../exercises/plan";
import { isGraduationWork } from "../exercises/creation";
import { createLiveBackend } from "../exercises/backend";
import { listHomework, requestLocal, type HomeworkEntry, type ViewportStatus } from "../blender-classroom-live";
import { hasPendingExternalReset, readProgressResetMarker } from "../classroom/reset-progress";
import { useBlenderConnection } from "./topbar";
import { practiceWindow } from "../prepare-launch";
import type { ConnectionStatus } from "../connection-diagnosis";
import type { AttemptRef, CheckResult, ImageMark, StepCapture } from "../exercises/contracts";
import { imageStateOf, originalShotOf } from "../homework-image";
import { useRenderWatch } from "../render-watch";
import type { Unit } from "./course-data";
import { CreationSheet, creationTheme, restoreDraft, type CreationDraft } from "./creation-sheet";
import { LocalImage } from "./local-image";
import { evidenceFromHomework, previousMiss } from "./knowledge";
import { findKnowledgePoint } from "./knowledge-tree";
import { KnowledgeReceipt } from "./knowledge-receipt";
import { placeFromHash, practiceHash, rememberReconnect } from "./resume-page";
import { creationPoseKeys, unifiedDoSteps, type DoDiagram, type DoStep } from "./unified-do-steps";
import "./unified-do-workspace.css";

const DEFAULT_MARKS: ReadonlyArray<Pick<ImageMark, "label" | "kind">> = [
  { label: "亮面", kind: "point" },
  { label: "灰面", kind: "point" },
  { label: "暗面", kind: "point" },
  { label: "投影", kind: "rect" },
];

/** 需要意图参数的关卡在统一实练工作区中的默认意图，严格对齐连接器与判分契约。 */
const DEFAULT_INTENT: Record<string, string | string[]> = {
  "composition-01-how-big": "balanced",
  "composition-02-where": ["center", "even"],
  "light-06-real-source": "window",
  "light-07-contrast": "soft",
  "space-02-overlap": "apart",
};

/** 标注点之间最小间距（按画幅归一化坐标计），防止把全部标点叠在同一个小区域里蒙混过关。 */
const MIN_MARK_GAP = 0.03;

function marksSpreadValid(marks: readonly ImageMark[]): boolean {
  for (let i = 0; i < marks.length; i += 1) {
    const a = marks[i]!;
    const ax = a.kind === "rect" && a.size ? a.at[0] + a.size[0] / 2 : a.at[0];
    const ay = a.kind === "rect" && a.size ? a.at[1] + a.size[1] / 2 : a.at[1];
    for (let j = i + 1; j < marks.length; j += 1) {
      const b = marks[j]!;
      const bx = b.kind === "rect" && b.size ? b.at[0] + b.size[0] / 2 : b.at[0];
      const by = b.kind === "rect" && b.size ? b.at[1] + b.size[1] / 2 : b.at[1];
      if (Math.hypot(ax - bx, ay - by) < MIN_MARK_GAP) return false;
    }
  }
  return true;
}

function marksSpecOf(step: DoStep | undefined): ReadonlyArray<Pick<ImageMark, "label" | "kind">> {
  return step?.annotateLabels?.length ? step.annotateLabels : DEFAULT_MARKS;
}

const currentKey = (unitId: string) => `sketch.do.current.${unitId}`;
const doneKey = (unitId: string) => `sketch.do.done.${unitId}`;
const marksKey = (unitId: string, step: DoStep) =>
  `sketch.do.marks.${unitId}.${step.lessonId}.${step.stepId}`;
const stepKey = (step: DoStep) => `${step.lessonId}:${step.stepId}`;

type AnswerPhoto = {
  url?: string | undefined;
  capture?: StepCapture | undefined;
  annotation?: CheckResult["annotation"];
  legacy?: boolean;
  finalRender?: boolean;
};

function readCurrent(unitId: string, count: number): number {
  try {
    const raw = window.localStorage.getItem(currentKey(unitId));
    const index = raw === null ? 0 : Number(raw);
    return Number.isInteger(index) && index >= 0 && index < count ? index : 0;
  } catch {
    return 0;
  }
}

function readDone(unitId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(doneKey(unitId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function writeDone(unitId: string, done: Set<string>) {
  try {
    window.localStorage.setItem(doneKey(unitId), JSON.stringify([...done]));
  } catch {
    // 本机存储不可用时，本次页面内的勾选仍然有效。
  }
}

function readMarks(unitId: string, step: DoStep, frameId?: string): ImageMark[] {
  if (!frameId) return [];
  try {
    const raw = window.localStorage.getItem(marksKey(unitId, step));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { frameId?: unknown; marks?: unknown };
    return parsed?.frameId === frameId && Array.isArray(parsed.marks) ? parsed.marks as ImageMark[] : [];
  } catch {
    return [];
  }
}

function writeMarks(unitId: string, step: DoStep, frameId: string, marks: ImageMark[]) {
  try {
    window.localStorage.setItem(marksKey(unitId, step), JSON.stringify({ frameId, marks }));
  } catch {
    // 同上，标记只保留在页面里。
  }
}

function stepEntryOf(entries: readonly HomeworkEntry[] | undefined, step: DoStep) {
  return entries?.find((entry) => entry.stepId === step.stepId);
}

function realPhoto(entry: HomeworkEntry | undefined): string | undefined {
  return originalShotOf(entry).url;
}

/** 检查结果的三态文案：通过、待调整、还没检查。 */
function evalCopy(step: DoStep, index: number, entry: HomeworkEntry | undefined, result: CheckResult | undefined) {
  if (step.lessonId === "creation-01" && step.stepId === "submit" && entry?.passed &&
      (!result || result.homeworkId === entry.homeworkId) && !isGraduationWork(entry)) {
    return { ok: false, title: "作品文件待补交", desc: "成绩仍在，成图或创作文件已找不到。请从这份静物重新渲染并提交。" };
  }
  const passed = Boolean(result?.score?.passed ?? entry?.passed);
  if (passed) {
    return {
      ok: true,
      title: `第 ${index + 1} 步已到位 · ${step.title}`,
      desc: step.lessonId === "creation-01" && step.stepId === "submit"
        ? "成图和创作文件已收入我的画册。" : "可以接着做下一步。",
    };
  }
  if (result?.score || entry) {
    const failedTerms = (result?.score?.terms ?? entry?.terms ?? []).filter((term) => term.hit < 1);
    const advices = failedTerms
      .map((term) => {
        const advice = "advice" in term && typeof term.advice === "string" ? term.advice.trim() : "";
        const label = "label" in term && typeof term.label === "string" ? term.label.trim()
          : findPlan(step.lessonId)?.terms?.find((spec) => spec.id === term.id)?.label ?? "";
        if (advice && label && !advice.includes(label)) return `${label}：${advice}`;
        return advice || (label ? `「${label}」还没达标` : "");
      })
      .filter(Boolean);
    return {
      ok: false,
      title: `第 ${index + 1} 步还差一点 · ${step.title}`,
      desc:
        advices.length > 0
          ? advices.join("；")
          : "还没有达到本步要求，请逐条核对上方「当前操作详解」的按键与数值后再点「检查这一步」。",
    };
  }
  return {
    ok: false,
    title: `第 ${index + 1} 步待完成 · ${step.title}`,
    desc: step.brief,
  };
}

/** 一步的参考示范小图；全部内联绘制，放大后仍然清晰。 */
function StepDiagram({ kind }: { kind: DoDiagram }) {
  const ink = "#24211e";
  const paper = "#e8e1d4";
  const well = "#d4cab8";
  const white = "#f9f6f0";
  const blue = "#2c5b82";
  const red = "#c64528";
  const text = (x: number, y: number, value: string, color = blue, size = 10) => (
    <text x={x} y={y} fontSize={size} fill={color} fontWeight={700}>
      {value}
    </text>
  );
  const table = (
    <>
      <polygon points="16,84 144,84 154,64 6,64" fill={well} stroke="#837a6d" strokeWidth="1" />
    </>
  );
  const cube = (x: number, y: number, w: number, h: number) => (
    <>
      <rect x={x} y={y} width={w} height={h} fill={white} stroke={ink} strokeWidth="1.6" />
      <polygon
        points={`${x},${y} ${x + 14},${y - 12} ${x + w + 14},${y - 12} ${x + w},${y}`}
        fill="#ffffff"
        stroke={ink}
        strokeWidth="1.3"
      />
      <polygon
        points={`${x + w},${y} ${x + w + 14},${y - 12} ${x + w + 14},${y + h - 12} ${x + w},${y + h}`}
        fill="#dcd3c4"
        stroke={ink}
        strokeWidth="1.3"
      />
    </>
  );
  const sphere = (cx: number, cy: number, r: number, fill = "#f2eee5") => (
    <circle cx={cx} cy={cy} r={r} fill={fill} stroke={ink} strokeWidth="1.5" />
  );
  const frame = (x: number, y: number, w: number, h: number) => (
    <rect x={x} y={y} width={w} height={h} fill="none" stroke={ink} strokeWidth="1.5" />
  );

  let body: ReactNode;
  switch (kind) {
    case "studio-front":
    case "studio-oblique":
    case "studio-side": {
      const cx = kind === "studio-front" ? 46 : kind === "studio-oblique" ? 62 : 92;
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {sphere(66, 50, 16)}
          {cube(82, 34, 34, 30)}
          <path d={`M ${cx} 94 Q 80 8 ${cx + 34} ${kind === "studio-front" ? 72 : 40}`} fill="none" stroke={red} strokeWidth="1.4" strokeDasharray="4 3" />
          <circle cx={cx} cy="92" r="3" fill={red} />
          {text(8, 18, kind === "studio-front" ? "正面观察位" : kind === "studio-oblique" ? "斜侧面观察位" : "侧面观察位", red)}
        </>
      );
      break;
    }
    case "identify":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(30, 44, 28, 26)}
          {sphere(88, 56, 16)}
          <rect x="25" y="39" width="38" height="36" fill="none" stroke={blue} strokeWidth="1.4" strokeDasharray="3 2" />
          <path d="M 96 26 L 62 40" stroke={red} strokeWidth="1.4" />
          <circle cx="96" cy="26" r="3" fill={red} />
          {text(6, 18, "点选物体看名字", blue)}
        </>
      );
      break;
    case "ortho-front":
    case "ortho-side":
    case "ortho-top":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {kind === "ortho-top" ? (
            <>
              <rect x="32" y="22" width="96" height="62" fill="#f5f1e9" stroke="#b8af9f" />
              <rect x="46" y="42" width="26" height="24" fill="none" stroke={ink} strokeWidth="1.5" />
              <circle cx="96" cy="54" r="12" fill="none" stroke={ink} strokeWidth="1.5" />
            </>
          ) : (
            <>
              {table}
              {cube(52, 42, 36, 32)}
              {kind === "ortho-side" ? <circle cx="46" cy="58" r="14" fill="none" stroke={ink} strokeWidth="1.5" /> : null}
              <line x1="80" y1="20" x2="80" y2="90" stroke={blue} strokeWidth="1" strokeDasharray="3 2" />
            </>
          )}
          {text(8, 18, kind === "ortho-front" ? "前视图" : kind === "ortho-side" ? "右视图" : "顶视图", blue)}
        </>
      );
      break;
    case "place":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(30, 46, 32, 28)}
          {sphere(102, 58, 17)}
          <line x1="66" y1="32" x2="82" y2="32" stroke={red} strokeWidth="1.4" />
          <line x1="66" y1="28" x2="66" y2="36" stroke={red} strokeWidth="1.4" />
          <line x1="82" y1="28" x2="82" y2="36" stroke={red} strokeWidth="1.4" />
          {text(66, 24, "留空隙", red, 9)}
        </>
      );
      break;
    case "focal":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {frame(18, 20, 124, 68)}
          {cube(52, 46, 24, 22)}
          {sphere(92, 58, 12)}
          <path d="M 26 58 L 39 58" stroke={blue} strokeWidth="1.4" />
          <path d="M 121 58 L 134 58" stroke={blue} strokeWidth="1.4" />
          {text(8, 16, "只改焦距看留白", blue, 9)}
        </>
      );
      break;
    case "camera":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {frame(18, 20, 124, 68)}
          {cube(88, 44, 26, 24)}
          <path d="M 30 54 Q 64 30 118 46" fill="none" stroke={blue} strokeWidth="1.3" strokeDasharray="4 3" />
          {text(8, 16, "只转相机找位置", blue, 9)}
        </>
      );
      break;
    case "box-add":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(52, 40, 46, 34)}
          {text(8, 18, "24×16×14 厘米", red, 9)}
        </>
      );
      break;
    case "box-size":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          <line x1="12" y1="76" x2="150" y2="76" stroke={blue} strokeWidth="1.4" strokeDasharray="4 3" />
          {cube(54, 44, 44, 32)}
          <line x1="126" y1="32" x2="126" y2="76" stroke={red} strokeWidth="1.2" />
          <circle cx="126" cy="76" r="2.6" fill={red} />
          {text(100, 30, "Z = 0.07", red, 9)}
          {text(14, 94, "盒底贴住静物台", blue, 9)}
        </>
      );
      break;
    case "creation-pose": {
      const jar = (
        <g stroke={ink} strokeWidth="1.5" fill={white}>
          <path d="M -8 -32 Q -8 -27 -13 -21 Q -19 -10 -10 -1 Q 0 2 10 -1 Q 19 -10 13 -21 Q 8 -27 8 -32 Z" />
          <ellipse cy="-32" rx="8" ry="2.5" />
        </g>
      );
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {text(6, 14, `① ${creationPoseKeys.lift.join(" → ")} · 抬高`, blue, 10)}
          {text(6, 29, `② ${creationPoseKeys.tilt.join(" → ")} · 侧倾 15°`, red, 10)}
          <path d="M 9 90 H 151" stroke={ink} />
          <g transform="translate(44 77)">{jar}</g>
          <path d="M 22 89 V 77 m -3 4 l 3 -4 3 4" fill="none" stroke={blue} strokeWidth="1.5" />
          <g transform="translate(109 77) rotate(15)">{jar}</g>
          <path d="M 109 77 V 39" stroke={blue} strokeDasharray="3 2" />
          <path d="M 109 77 l 10 -37" stroke={red} strokeWidth="1.5" />
        </>
      );
      break;
    }
    case "box-angle":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {frame(18, 20, 124, 68)}
          {cube(64, 42, 34, 30)}
          <line x1="30" y1="40" x2="60" y2="56" stroke={blue} strokeWidth="1.2" />
          <path d="M 54 44 A 16 16 0 0 1 62 53" fill="none" stroke={red} strokeWidth="1.3" />
          {text(8, 16, "夹角 < 5°", red, 9)}
        </>
      );
      break;
    case "box-corner":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {/* 视平线（y=24）与左右消失点（14,24 / 146,24），t=1/2 与 t=1/3 严格整数共线，偏差 0 px */}
          <line x1="6" y1="24" x2="154" y2="24" stroke="#575148" strokeWidth="1.1" />
          <circle cx="14" cy="24" r="2.6" fill={red} />
          <circle cx="146" cy="24" r="2.6" fill={red} />
          <line x1="14" y1="24" x2="80" y2="48" stroke={blue} strokeWidth="0.9" strokeDasharray="3 2" />
          <line x1="14" y1="24" x2="80" y2="82" stroke={blue} strokeWidth="0.9" strokeDasharray="3 2" />
          <line x1="146" y1="24" x2="80" y2="48" stroke={blue} strokeWidth="0.9" strokeDasharray="3 2" />
          <line x1="146" y1="24" x2="80" y2="82" stroke={blue} strokeWidth="0.9" strokeDasharray="3 2" />
          <line x1="14" y1="24" x2="113" y2="36" stroke={blue} strokeWidth="0.7" strokeDasharray="2 2" opacity="0.65" />
          <line x1="146" y1="24" x2="47" y2="36" stroke={blue} strokeWidth="0.7" strokeDasharray="2 2" opacity="0.65" />
          {/* 成角立方体：全部顶点均为精确整数解 (80,48)-(80,82), (47,36)-(47,53), (113,36)-(113,53), (80,32) */}
          <polygon points="80,48 47,36 80,32 113,36" fill="#ffffff" stroke={ink} strokeWidth="1.3" />
          <polygon points="47,36 80,48 80,82 47,53" fill="#f7f3eb" stroke={ink} strokeWidth="1.5" />
          <polygon points="80,48 113,36 113,53 80,82" fill="#dcd3c4" stroke={ink} strokeWidth="1.5" />
          {text(8, 16, "左消失点", red, 8)}
          {text(114, 16, "右消失点", red, 8)}
          {text(44, 96, "两组棱双向收敛", blue, 9)}
        </>
      );
      break;
    case "box-pitch":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          <line x1="10" y1="46" x2="150" y2="46" stroke="#837a6d" strokeWidth="1" strokeDasharray="4 3" />
          {cube(54, 48, 44, 30)}
          <path d="M 76 92 L 76 66" stroke={red} strokeWidth="1.4" />
          <polygon points="76,62 71,70 81,70" fill={red} />
          {text(8, 18, "俯仰 > 15°", red, 9)}
        </>
      );
      break;
    case "ortho-compare":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          <rect x="10" y="22" width="66" height="64" fill="#f5f1e9" stroke="#b8af9f" />
          <line x1="20" y1="36" x2="56" y2="34" stroke={blue} strokeWidth="1.2" />
          <line x1="20" y1="48" x2="56" y2="42" stroke={blue} strokeWidth="1.2" />
          <line x1="20" y1="60" x2="56" y2="50" stroke={blue} strokeWidth="1.2" />
          <rect x="84" y="22" width="66" height="64" fill="#f5f1e9" stroke="#b8af9f" />
          <line x1="94" y1="36" x2="130" y2="36" stroke={ink} strokeWidth="1.2" />
          <line x1="94" y1="48" x2="130" y2="48" stroke={ink} strokeWidth="1.2" />
          <line x1="94" y1="60" x2="130" y2="60" stroke={ink} strokeWidth="1.2" />
          {text(10, 18, "透视", blue, 9)}
          {text(84, 18, "正交", ink, 9)}
        </>
      );
      break;
    case "lamp":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          <rect x="56" y="70" width="48" height="10" fill="#e4dccd" stroke={ink} strokeWidth="1.4" />
          <rect x="76" y="40" width="8" height="30" fill="#f0ebe1" stroke={ink} strokeWidth="1.3" />
          <polygon points="54,40 106,40 96,22 64,22" fill="#f7f3eb" stroke={ink} strokeWidth="1.3" />
          <line x1="80" y1="20" x2="80" y2="82" stroke={blue} strokeWidth="1" strokeDasharray="3 2" />
          {text(8, 18, "底座 + 灯杆对齐", blue, 9)}
        </>
      );
      break;
    case "jar":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          <path d="M 64 26 Q 46 46 56 72 Q 60 80 80 80 Q 100 80 104 72 Q 114 46 96 26 Z" fill="#f7f3eb" stroke={ink} strokeWidth="1.5" />
          <ellipse cx="80" cy="26" rx="16" ry="5" fill="#ffffff" stroke={ink} strokeWidth="1.3" />
          <ellipse cx="80" cy="28" rx="10" ry="3" fill="#e2d8c7" stroke={ink} strokeWidth="1" />
          <line x1="80" y1="18" x2="80" y2="84" stroke={blue} strokeWidth="1" strokeDasharray="3 2" />
          {text(8, 18, "鼓肚 + 收口", blue, 9)}
        </>
      );
      break;
    case "book":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          <polygon points="42,50 112,42 126,54 56,62" fill="#f7f3eb" stroke={ink} strokeWidth="1.5" />
          <polygon points="42,50 56,62 56,70 42,58" fill="#dcd3c4" stroke={ink} strokeWidth="1.3" />
          <polygon points="56,62 126,54 126,62 56,70" fill="#e4dccd" stroke={ink} strokeWidth="1.3" />
          <line x1="56" y1="62" x2="126" y2="54" stroke={red} strokeWidth="2.5" strokeLinecap="round" />
          {text(8, 18, "沿红色长边倒角", red, 9)}
        </>
      );
      break;
    case "primitives":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(26, 46, 26, 24)}
          {sphere(74, 60, 14)}
          <path d="M 100 44 L 118 44 L 126 72 L 92 72 Z" fill="#f0ebe1" stroke={ink} strokeWidth="1.3" />
          {text(8, 18, "1–3 个基本体", blue, 9)}
        </>
      );
      break;
    case "light-move":
    case "light-planes":
    case "light-kind":
    case "light-preset":
    case "light-contrast": {
      const showLabels = kind === "light-planes";
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(52, 44, 44, 32)}
          {showLabels && (
            <>
              <rect x="52" y="44" width="14" height="32" fill="#f3ede2" stroke="none" />
              <rect x="66" y="44" width="12" height="32" fill="#cfc6b6" stroke="none" />
              <rect x="78" y="44" width="18" height="32" fill="#8f887c" stroke="none" />
              {text(36, 40, "亮面", red, 9)}
              {text(62, 40, "灰面", blue, 9)}
              {text(86, 40, "暗面", ink, 9)}
              {text(100, 96, "投影", blue, 9)}
            </>
          )}
          {kind === "light-kind" ? (
            <>
              <circle cx="36" cy="26" r="7" fill="#f6e7b8" stroke={ink} strokeWidth="1.2" />
              <circle cx="120" cy="26" r="12" fill="#f6e7b8" stroke={ink} strokeWidth="1.2" opacity="0.8" />
              <line x1="36" y1="34" x2="52" y2="44" stroke="#d9a441" strokeWidth="1.2" />
              <line x1="120" y1="38" x2="96" y2="46" stroke="#d9a441" strokeWidth="1.2" />
              {text(20, 100, "点光 · 硬投影", blue, 9)}
              {text(98, 100, "面光 · 软投影", blue, 9)}
            </>
          ) : (
            <>
              <circle cx="34" cy="24" r="8" fill="#f6e7b8" stroke={ink} strokeWidth="1.2" />
              <line x1="39" y1="30" x2="56" y2="46" stroke="#d9a441" strokeWidth="1.2" />
              <polygon points="100,76 124,76 132,86 92,86" fill="rgba(0,0,0,0.18)" />
              {text(8, 18, kind === "light-preset" ? "窗光从侧面来" : "亮 · 灰 · 暗", blue, 9)}
            </>
          )}
        </>
      );
      break;
    }
    case "value":
    case "roughness":
    case "metal":
    case "glass":
    case "assign": {
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {kind === "value" ? (
            <>
              {sphere(58, 54, 18, "#b9b0a1")}
              {sphere(100, 54, 18, "#6e685f")}
              {text(36, 88, "浅", blue, 9)}
              {text(84, 88, "深", blue, 9)}
            </>
          ) : kind === "roughness" ? (
            <>
              {sphere(56, 54, 18)}
              <ellipse cx="50" cy="46" rx="5" ry="3" fill="#ffffff" stroke="#cfc5b4" />
              {sphere(102, 54, 18, "#e4dccd")}
              <ellipse cx="94" cy="46" rx="11" ry="6" fill="#f7f3eb" stroke="#cfc5b4" opacity="0.8" />
              {text(28, 88, "光滑", blue, 9)}
              {text(78, 88, "粗糙", blue, 9)}
            </>
          ) : kind === "metal" ? (
            <>
              {sphere(80, 54, 22, "#cfd6dc")}
              <path d="M 64 44 Q 80 34 96 44" fill="none" stroke="#ffffff" strokeWidth="2" />
              <path d="M 62 62 Q 80 74 98 62" fill="none" stroke="#8b98a5" strokeWidth="2" />
              {text(8, 18, "映出周围的明暗", blue, 9)}
            </>
          ) : kind === "glass" ? (
            <>
              <line x1="20" y1="60" x2="140" y2="60" stroke="#8b98a5" strokeWidth="1.2" strokeDasharray="3 2" />
              <path d="M 60 26 L 100 26 L 94 78 L 66 78 Z" fill="rgba(226,236,242,0.55)" stroke={ink} strokeWidth="1.4" />
              <line x1="64" y1="44" x2="96" y2="44" stroke="#8b98a5" strokeWidth="1" strokeDasharray="3 2" />
              {text(8, 18, "背景线透出来", blue, 9)}
            </>
          ) : (
            <>
              {sphere(40, 56, 15, "#e9e2d5")}
              {cube(62, 46, 26, 24)}
              <path d="M 102 40 L 122 40 L 130 72 L 94 72 Z" fill="rgba(226,236,242,0.6)" stroke={ink} strokeWidth="1.3" />
              {text(20, 92, "石膏", blue, 9)}
              {text(64, 92, "陶", blue, 9)}
              {text(98, 92, "玻璃", blue, 9)}
            </>
          )}
        </>
      );
      break;
    }
    case "layer-front":
    case "layer-middle":
    case "layer-back": {
      const active = kind === "layer-front" ? 0 : kind === "layer-middle" ? 1 : 2;
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          <g opacity={active === 0 ? 1 : 0.45}>{cube(32, 52, 30, 26)}</g>
          <g opacity={active === 1 ? 1 : 0.45}>{sphere(84, 62, 15)}</g>
          <g opacity={active === 2 ? 1 : 0.45}>
            <path d="M 104 46 L 122 46 L 130 78 L 96 78 Z" fill="#f0ebe1" stroke={ink} strokeWidth="1.3" />
          </g>
          <rect
            x={active === 0 ? 28 : active === 1 ? 66 : 92}
            y="34"
            width={active === 0 ? 38 : active === 1 ? 36 : 42}
            height="48"
            fill="none"
            stroke={red}
            strokeWidth="1.3"
            strokeDasharray="3 2"
          />
          {text(8, 18, active === 0 ? "前景 · 最近" : active === 1 ? "中景 · 错开" : "后景 · 最远", red, 9)}
        </>
      );
      break;
    }
    case "overlap":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(34, 46, 34, 30)}
          {sphere(78, 60, 18)}
          <line x1="68" y1="54" x2="94" y2="54" stroke={red} strokeWidth="1.4" />
          <line x1="68" y1="50" x2="68" y2="58" stroke={red} strokeWidth="1.4" />
          <line x1="94" y1="50" x2="94" y2="58" stroke={red} strokeWidth="1.4" />
          {text(8, 18, "只横移前景", red, 9)}
        </>
      );
      break;
    case "dof":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(30, 44, 36, 32)}
          <circle cx="106" cy="60" r="18" fill="#e4dccd" stroke="#9c958a" strokeWidth="1.3" strokeDasharray="2 3" />
          <line x1="30" y1="34" x2="66" y2="34" stroke={red} strokeWidth="1.4" />
          {text(8, 18, "前景实 · 远景虚", red, 9)}
        </>
      );
      break;
    case "mark-layers":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(30, 48, 30, 26)}
          {sphere(82, 60, 15)}
          <path d="M 102 44 L 120 44 L 128 76 L 94 76 Z" fill="#f0ebe1" stroke={ink} strokeWidth="1.3" />
          <rect x="24" y="40" width="42" height="42" fill="none" stroke="#c64528" strokeWidth="1.3" />
          <rect x="66" y="42" width="34" height="38" fill="none" stroke="#36598c" strokeWidth="1.3" />
          <rect x="92" y="36" width="42" height="46" fill="none" stroke="#2e6b4a" strokeWidth="1.3" />
          {text(26, 36, "前", red, 9)}
          {text(68, 38, "中", blue, 9)}
          {text(96, 32, "后", "#2e6b4a", 9)}
        </>
      );
      break;
    case "finish":
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {frame(22, 20, 116, 66)}
          {table}
          {cube(54, 44, 26, 22)}
          {sphere(96, 56, 12)}
          <line x1="22" y1="20" x2="36" y2="20" stroke={red} strokeWidth="2" />
          <line x1="22" y1="20" x2="22" y2="34" stroke={red} strokeWidth="2" />
          {text(8, 16, "16:9 画幅", red, 9)}
        </>
      );
      break;
    default:
      body = (
        <>
          <rect width="160" height="104" fill={paper} />
          {table}
          {cube(58, 44, 44, 32)}
        </>
      );
  }
  return (
    <svg viewBox="0 0 160 104" role="img" aria-label="本步参考示范" preserveAspectRatio="xMidYMid meet">
      {body}
    </svg>
  );
}

/**
 * REQ-012 统一分步实练工作区：一个单元一张「练」页，所有步骤在页内切换。
 *
 * 左栏给出要求与每步参考小图；右栏给出当前步零基础操作详解、本步实机作答框与检查按钮。
 * 固定 1920×1080 画布内零内滚：左栏步骤卡为紧凑单行信息，右栏只在预留框里换内容。
 */
export function UnifiedDoWorkspace({ unit, practiceStep, onArchived }: { unit: Unit; practiceStep?: number | undefined; onArchived: () => void }) {
  const steps = useMemo(() => unifiedDoSteps(unit.id), [unit.id]);
  const lessons = useMemo(() => [...new Set(steps.map((step) => step.lessonId))], [steps]);
  const [backend] = useState(createLiveBackend);
  const attempts = useRef(new Map<string, AttemptRef>());
  const activeBlenderLesson = useRef<{ lessonId: string; windowId: string | null } | undefined>(undefined);
  const openingPromises = useRef(new Map<string, Promise<AttemptRef>>());
  const opening = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);
  const resetMarker = useRef(readProgressResetMarker());
  const pending = useRef(false);
  const operationLesson = useRef<string | undefined>(undefined);
  const stepIndex = practiceStep ?? readCurrent(unit.id, steps.length);
  const connection = useBlenderConnection();
  const [scene, setScene] = useState<{ step: string; windowId: string; ready: boolean; error?: string }>();
  const [done, setDone] = useState<Set<string>>(() => readDone(unit.id));
  const [homework, setHomework] = useState<Record<string, HomeworkEntry[]>>({});
  const [creationAttempt, setCreationAttempt] = useState("");
  const [creationDraft, setCreationDraft] = useState<{ attemptId: string; value: CreationDraft }>();
  const [results, setResults] = useState<Record<string, CheckResult>>({});
  const [captures, setCaptures] = useState<Record<string, StepCapture>>({});
  const [draft, setDraft] = useState<{ frameId: string; marks: ImageMark[] }>();
  const [activeMarkSlot, setActiveMarkSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState<"open" | "retake" | "check">();
  const [feedback, setFeedback] = useState<{ step: string; message: string; error?: boolean }>();
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [imageBox, setImageBox] = useState<{ url: string; left: number; top: number; width: number; height: number }>();
  const [reloadTick, setReloadTick] = useState(0);
  const [zoom, setZoom] = useState<{ title: string; step?: DoStep; image?: string }>();
  const lightboxRef = useRef<HTMLDivElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lightboxOpenerRef = useRef<HTMLElement | null>(null);

  function openZoom(next: { title: string; step?: DoStep; image?: string }, trigger?: HTMLElement | null) {
    lightboxOpenerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setZoom(next);
  }

  function closeZoom() {
    setZoom(undefined);
  }

  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!zoom || !dialog) return;
    const opener = lightboxOpenerRef.current;
    lightboxCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeZoom();
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = [
        ...dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const inside = dialog.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      lightboxOpenerRef.current = null;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [zoom]);

  // readCurrent validates the saved index. Every published unit has practice cards.
  const current = steps[stepIndex]!;
  const currentStepKey = stepKey(current);
  const latestStep = useRef(currentStepKey);
  latestStep.current = currentStepKey;
  const latestLesson = useRef(current.lessonId);
  latestLesson.current = current.lessonId;

  function isCurrentSession() {
    const place = placeFromHash(window.location.hash);
    return mounted.current && !hasPendingExternalReset() &&
      resetMarker.current === readProgressResetMarker() &&
      place?.unitId === unit.id && place.step === "practice";
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!isCurrentSession()) return;
    try {
      window.localStorage.setItem(currentKey(unit.id), String(stepIndex));
    } catch {
      // 存不下位置不影响当次浏览。
    }
  }, [unit.id, stepIndex]);

  function bindAttempt(attempt: AttemptRef) {
    if (attempt.lessonId === "creation-01" && isCurrentSession()) {
      if (attempts.current.get(attempt.lessonId)?.attemptId !== attempt.attemptId) {
        setCaptures({});
        setResults({});
        setCreationDraft((previous) => previous?.attemptId === ""
          ? { attemptId: attempt.attemptId, value: previous.value }
          : previous);
      }
      setCreationAttempt(attempt.attemptId);
    }
    attempts.current.set(attempt.lessonId, attempt);
    return attempt;
  }

  function ensureOpened(lessonId: string, manual = false): Promise<AttemptRef> {
    const inflight = openingPromises.current.get(lessonId);
    if (inflight) return inflight;
    const task = opening.current.catch(() => undefined).then(async () => {
        const status = await requestLocal<ConnectionStatus>(`/status?lessonId=${encodeURIComponent(lessonId)}`);
        if (!isCurrentSession() || (latestLesson.current !== lessonId && operationLesson.current !== lessonId)) {
          throw new Error("已切换步骤。");
        }
        if (!practiceWindow(status)) throw new Error("请先连接本地 Blender，再继续练习。");
        const windowId = status.extension?.selection?.sessionId ?? status.extension?.target?.sessionId ?? null;
        const active = activeBlenderLesson.current;
        const compositionSwitch = lessonId.startsWith("composition-") && active?.lessonId !== lessonId;
        if (status.attempt?.state === "connected" && !compositionSwitch) {
          const attempt = attempts.current.get(lessonId) ??
            { attemptId: status.attempt.attemptId, lessonId, source: "preset" as const };
          if (attempt.attemptId === status.attempt.attemptId) {
            activeBlenderLesson.current = { lessonId, windowId };
            return bindAttempt(attempt);
          }
        }
        if (!manual && active?.lessonId === lessonId && active.windowId === windowId) {
          if (status.extension?.target?.online === false || status.extension?.state === "offline") {
            throw new Error("选定的 Blender 窗口暂时离线。请回到该窗口，连接后再试。");
          }
          throw new Error("请切回该步的课堂练习，或点「在 Blender 中练习」。");
        }
        const attempt = await backend.open(lessonId);
        activeBlenderLesson.current = { lessonId, windowId };
        return bindAttempt(attempt);
      })
      .finally(() => {
        openingPromises.current.delete(lessonId);
      });
    openingPromises.current.set(lessonId, task);
    opening.current = task;
    return task;
  }

  useEffect(() => {
    const windowId = connection.windowId;
    setScene(undefined);
    if (!windowId) return;
    let live = true;
    void ensureOpened(current.lessonId).then(
      async (attempt) => {
        if (!live || !isCurrentSession()) return;
        setScene({ step: currentStepKey, windowId, ready: true });
        const capture = await backend.restoreCapture({
          attemptId: attempt.attemptId, lessonId: current.lessonId,
          stepId: current.stepId, annotate: Boolean(current.annotate),
        }).catch(() => undefined);
        if (live && isCurrentSession() && capture) {
          setCaptures((previous) => ({ ...previous, [currentStepKey]: capture }));
        }
      },
      (cause: unknown) => {
        if (live && isCurrentSession()) setScene({ step: currentStepKey, windowId, ready: false,
          error: cause instanceof Error ? cause.message : "请回到 Blender 查看当前工程后再试。" });
      },
    );
    return () => { live = false; };
  }, [backend, currentStepKey, connection.windowId]);

  useEffect(() => {
    let active = true;
    void Promise.allSettled(
      lessons.map(async (lessonId) => [lessonId, await listHomework(lessonId, { strict: true })] as const),
    ).then((pairs) => {
      if (!active || !isCurrentSession()) return;
      setHomework((previous) => {
        const next = { ...previous };
        for (const pair of pairs) if (pair.status === "fulfilled") next[pair.value[0]] = pair.value[1];
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [lessons, reloadTick]);

  const pendingRender = Object.values(homework).some((list) =>
    list.some((entry) => imageStateOf(entry) === "rendering"),
  );
  useRenderWatch(pendingRender, () => setReloadTick((tick) => tick + 1));

  const currentMarkSpecs = marksSpecOf(current);
  const creating = unit.id === "creation";
  const practiceEntries = creating
    ? homework["creation-01"]?.filter((item) => item.attemptId === creationAttempt)
    : homework[current.lessonId];
  const entry = stepEntryOf(practiceEntries, current);
  const savedTheme = practiceEntries?.find((item) => item.stepId === "theme" && item.passed)?.creation?.theme ?? "";
  const savedReflection = practiceEntries?.find((item) => item.stepId === "submit" && item.passed)?.creation?.reflection ?? "";
  const sheet = useMemo(() => creationDraft && creationDraft.attemptId === creationAttempt
    ? creationDraft.value : restoreDraft(creationAttempt, savedTheme, savedReflection),
  [creationDraft, creationAttempt, savedTheme, savedReflection]);

  function editSheet(value: CreationDraft) {
    setCreationDraft({ attemptId: creationAttempt, value });
    if (creationAttempt) {
      try { localStorage.setItem(`sketch.do.creation.${creationAttempt}`, JSON.stringify(value)); }
      catch { /* 本次界面内仍可继续填写。 */ }
    }
  }

  function stepPassed(step: DoStep) {
    if (creating) {
      const result = results[stepKey(step)];
      const saved = practiceEntries?.some((item) => item.stepId === step.stepId &&
        (step.stepId === "submit" ? isGraduationWork(item) : item.passed));
      return Boolean(saved || (result?.score?.passed &&
        !practiceEntries?.some((item) => item.homeworkId === result.homeworkId)));
    }
    return done.has(stepKey(step)) || Boolean(stepEntryOf(homework[step.lessonId], step)?.passed);
  }
  const exactEntries = practiceEntries?.filter((item) => item.stepId === current.stepId) ?? [];
  const legacyEntry = practiceEntries?.find((item) => !item.stepId && realPhoto(item));
  const lastCheckResult = results[currentStepKey];
  const checkedHomework = lastCheckResult?.homework ?? entry;
  const earned = checkedHomework ? evidenceFromHomework([checkedHomework]).filter(item => item.passed) : [];
  const earlier = earned.length ? evidenceFromHomework(exactEntries) : [];
  const capture = captures[currentStepKey];
  const liveCapture = capture?.image.url && capture.commandId !== lastCheckResult?.homeworkId &&
    !exactEntries.some((item) => item.commandId === capture.commandId) ? capture : undefined;
  const latestGradeAt = lastCheckResult?.checkedAt ?? entry?.savedAt;
  const savedPhoto: AnswerPhoto = { url: lastCheckResult?.image.url, annotation: lastCheckResult?.annotation };
  const freshPhoto: AnswerPhoto = { url: liveCapture?.image.url, capture: liveCapture };
  const archivedPhotos: AnswerPhoto[] = exactEntries.map((item) => ({
    url: realPhoto(item), annotation: item.annotation,
  }));
  const captureIsNewer = !liveCapture?.capturedAt || !latestGradeAt || liveCapture.capturedAt > latestGradeAt;
  const finalPhoto: AnswerPhoto = { url: entry && isGraduationWork(entry) ? entry.creation?.renderUrl : undefined, finalRender: true };
  const checkedPhotos = [finalPhoto, savedPhoto, ...archivedPhotos];
  const currentPhoto = [
    ...(captureIsNewer ? [freshPhoto, ...checkedPhotos] : [...checkedPhotos, freshPhoto]),
    { url: realPhoto(legacyEntry), legacy: Boolean(legacyEntry) },
  ].find((photo) => photo.url && !failedImages.has(photo.url));
  const shotUrl = currentPhoto?.url;
  const displayedBox = shotUrl && imageBox?.url === shotUrl ? imageBox : undefined;
  const frameForMarks = current.annotate && currentPhoto?.capture?.annotationMissing?.length === 0
    ? currentPhoto.capture.frameId
    : undefined;
  const renderedMarks = currentPhoto?.annotation?.marks ?? [];
  const marks = frameForMarks && draft?.frameId === frameForMarks ? draft.marks : [];

  useEffect(() => {
    if (!frameForMarks) {
      setDraft(undefined);
      return;
    }
    setDraft({ frameId: frameForMarks, marks: readMarks(unit.id, current, frameForMarks) });
    setActiveMarkSlot(null);
  }, [unit.id, currentStepKey, frameForMarks]);

  const progress = Math.round((steps.filter(stepPassed).length / steps.length) * 100);
  const evaluation = evalCopy(current, stepIndex, entry, lastCheckResult);
  const placedLabels = new Set(marks.map((item) => item.label));
  const nextUnplacedIndex = currentMarkSpecs.findIndex((spec) => !placedLabels.has(spec.label));
  const targetMarkIndex =
    activeMarkSlot !== null && activeMarkSlot >= 0 && activeMarkSlot < currentMarkSpecs.length
      ? activeMarkSlot
      : nextUnplacedIndex;
  const targetMarkSpec = targetMarkIndex >= 0 ? currentMarkSpecs[targetMarkIndex] : undefined;
  const allMarksPlaced = currentMarkSpecs.every((spec) => placedLabels.has(spec.label));
  const marksDistinct = marksSpreadValid(marks);
  const canMark = Boolean(frameForMarks && displayedBox);
  const annotateReady = !current.annotate || (canMark && allMarksPlaced && marksDistinct);

  function markDone(step: DoStep) {
    if (!isCurrentSession()) return;
    setDone((previous) => {
      if (previous.has(stepKey(step))) return previous;
      const next = new Set(previous);
      next.add(stepKey(step));
      writeDone(unit.id, next);
      return next;
    });
  }

  async function runStepOperation(mode: "open" | "retake" | "check") {
    const windowId = connection.windowId;
    if (!windowId || pending.current || !isCurrentSession()) return;
    const step = current;
    const key = stepKey(step);
    const setStatus = (message: string, error = false) => {
      if (isCurrentSession() && latestStep.current === key) setFeedback({ step: key, message, error });
    };
    pending.current = true;
    operationLesson.current = step.lessonId;
    setBusy(mode);
    setFeedback(undefined);
    if (mode === "open") setScene(undefined);
    try {
      const attempt = await ensureOpened(step.lessonId, mode === "open");
      if (!isCurrentSession()) return;
      if (mode === "open") {
        setScene({ step: key, windowId, ready: true });
        const viewport = await requestLocal<ViewportStatus>("/viewport", { mode: "detached", focus: true });
        setStatus(
          viewport.desktopReady && viewport.desktop?.foreground === true
            ? "Blender 已切到前台，可以动手了。"
            : "练习已打开。请从任务栏切到刚才选定的 Blender 窗口，再把鼠标移进三维视图。",
        );
        return;
      }
      if (mode === "retake") {
        const next = await backend.retake({
          attemptId: attempt.attemptId,
          lessonId: step.lessonId,
          stepId: step.stepId,
          annotate: Boolean(step.annotate),
        });
        if (!isCurrentSession()) return;
        if (!next?.image.url) {
          setStatus("这次没取到画面。请打开选定的 Blender 窗口，确保三维视图可见后再试。", true);
          return;
        }
        setCaptures((previous) => ({ ...previous, [key]: next }));
        return;
      }
      if (step.annotate && (!annotateReady || !frameForMarks || liveCapture?.attemptId !== attempt.attemptId)) {
        setStatus("请重新读取本步画面，并在新图上重新标记。", true);
        return;
      }
      let creation;
      if (creating) {
        if (creationAttempt !== attempt.attemptId) {
          setStatus("已连接这份创作，请核对题目后再检查。");
          return;
        }
        const theme = step.stepId === "theme" ? creationTheme(sheet) : savedTheme;
        const reflection = sheet.reflection.trim();
        if (!theme) {
          setStatus("请先在第 1 步选好题目并点检查。", true);
          return;
        }
        if (step.stepId === "submit") {
          if (!steps.slice(0, -1).every(stepPassed)) {
            setStatus("请先完成这份作品的前三步，再渲染提交。", true);
            return;
          }
          if (!reflection) {
            setStatus("请在创作手记里写下你的调整和看见的变化。", true);
            return;
          }
        }
        creation = { theme, ...(step.stepId === "submit" ? { reflection } : {}) };
      }
      const defaultIntent = DEFAULT_INTENT[step.lessonId];
      const next = await backend.check({
        attemptId: attempt.attemptId,
        lessonId: step.lessonId,
        stepId: step.stepId,
        ...(creation ? { creation } : {}),
        ...(defaultIntent ? { intentId: defaultIntent } : {}),
        ...(frameForMarks && liveCapture
          ? { annotation: { commandId: liveCapture.commandId, frameId: frameForMarks, marks } }
          : {}),
      });
      if (!isCurrentSession()) return;
      setResults((previous) => ({ ...previous, [key]: next }));
      // Preserve the exact receipt even if the background list request is delayed or offline.
      setHomework(previous => ({
        ...previous,
        [step.lessonId]: [next.homework, ...(previous[step.lessonId] ?? []).filter(
          item => item.homeworkId !== next.homeworkId,
        )],
      }));
      if (next.score?.passed) {
        if (!creating) markDone(step);
        onArchived();
      }
      setReloadTick((tick) => tick + 1);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "请确认 Blender 已连接，再试一次。";
      if (mode === "open" && isCurrentSession() && latestStep.current === key) {
        setScene({ step: key, windowId, ready: false, error: message });
      }
      setStatus(message, true);
    } finally {
      pending.current = false;
      operationLesson.current = undefined;
      if (isCurrentSession()) setBusy(undefined);
    }
  }

  function placeMark(event: MouseEvent<HTMLButtonElement>) {
    if (!canMark || busy || !targetMarkSpec || !frameForMarks || !isCurrentSession()) return;
    const box = event.currentTarget.querySelector("img")?.getBoundingClientRect();
    if (!box || event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) return;
    const at: [number, number] = [
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    ];
    const placed: ImageMark =
      targetMarkSpec.kind === "rect"
        ? {
            label: targetMarkSpec.label,
            kind: "rect",
            at: [Math.max(0, Math.min(0.84, at[0] - 0.08)), Math.max(0, Math.min(0.9, at[1] - 0.05))],
            size: [0.16, 0.1],
          }
        : { label: targetMarkSpec.label, kind: "point", at };
    updateMarks([...marks.filter((item) => item.label !== targetMarkSpec.label), placed]);
  }

  function updateMarks(next: ImageMark[]) {
    if (!frameForMarks || !isCurrentSession()) return;
    setDraft({ frameId: frameForMarks, marks: next });
    setActiveMarkSlot(null);
    writeMarks(unit.id, current, frameForMarks, next);
    setFeedback(undefined);
  }

  const status = feedback?.step === currentStepKey ? feedback : undefined;
  const hasGrade = Boolean(lastCheckResult?.score || entry);
  const savedImage = lastCheckResult?.image.url ?? realPhoto(entry);
  const photoFailed = Boolean(capture?.image.url && failedImages.has(capture.image.url)) ||
    Boolean(savedImage && failedImages.has(savedImage));
  const selectedScene = scene?.step === currentStepKey && scene.windowId === connection.windowId ? scene : undefined;
  const preparing = Boolean(connection.windowId && !selectedScene);
  const sceneMessage = connection.state === "checking" ? "正在连接…"
    : !connection.windowId ? "等待连接"
    : preparing || (busy === "open" && !selectedScene?.ready) ? "正在准备本步场景…"
    : selectedScene?.ready ? "场景已就绪" : "场景暂未打开";
  const statusMessage = busy === "open" && preparing ? "" : selectedScene?.error ?? (busy === "retake"
    ? "正在读取 Blender 画面…"
    : busy === "check"
      ? creating && current.stepId === "submit" ? "正在渲染并保存作品，请稍候…" : "正在检查这一步…"
      : status?.message ??
        (photoFailed && (!liveCapture?.image.url || shotUrl !== liveCapture.image.url)
          ? `${hasGrade ? "成绩已保存。" : ""}本次画面打不开，请点「重新读取画面」。`
          : currentPhoto?.finalRender
            ? "结业成图和创作文件已保存，可到我的画册下载。"
            : liveCapture && shotUrl === liveCapture.image.url
            ? displayedBox
              ? hasGrade ? "成绩已保存。上方显示刚拍的画面。" : "已读取当前画面。"
              : "正在打开刚拍的画面…"
            : hasGrade
              ? savedImage && displayedBox && shotUrl === savedImage
                ? "本步成绩和画面已保存。"
                : savedImage && shotUrl === savedImage
                  ? "成绩已保存，正在打开画面…"
                  : "成绩已保存。这次没取到画面，可以重新拍。"
              : selectedScene?.ready ? "在 Blender 完成操作后，点「检查这一步」。" : ""));
  const eyebrow = `${String(unit.index + 1).padStart(2, "0")} ${unit.title}`;

  return (
    <section className="udo-root" aria-label={`${unit.title} 分步实练`}>
      <aside className="udo-left">
        <header className="udo-task-head">
          <p className="udo-eyebrow">{eyebrow}</p>
          <h1 className="udo-title">{current.title}</h1>
          <p className="udo-goal">{current.brief}</p>
        </header>

        <section className="udo-steps" aria-label="分步操作与参考示范小图">
          {steps.map((step, index) => {
            const doneHere = stepPassed(step);
            return (
              <div
                key={`${step.lessonId}:${step.stepId}`}
                className={`udo-step-card${index === stepIndex ? " is-active" : ""}${doneHere ? " is-done" : ""}`}
              >
                <button
                  type="button"
                  className="udo-step-copy"
                  aria-current={index === stepIndex ? "step" : undefined}
                  disabled={Boolean(busy)}
                  onClick={() => { window.location.hash = practiceHash(unit.id, index); }}
                >
                  <span className="udo-step-meta">
                    <span className="udo-step-num">{doneHere ? "✓" : index + 1}</span>
                    <span className="udo-step-name">第 {index + 1} 步 · {step.title}</span>
                  </span>
                  <span className="udo-step-brief">{step.brief}</span>
                </button>
                <button
                  type="button"
                  className="udo-step-thumb"
                  aria-label={`放大第 ${index + 1} 步参考示范图`}
                  onClick={(event) => openZoom({ title: `第 ${index + 1} 步 · ${step.title}`, step }, event.currentTarget)}
                >
                  <StepDiagram kind={step.diagram} />
                  <span className="udo-step-tag">{step.thumbTag}</span>
                </button>
              </div>
            );
          })}
        </section>

        <section className="udo-progress" aria-label="进度与评价">
          <div className="udo-progress-row">
            <strong>本单元进度：已完成 {steps.filter(stepPassed).length} / {steps.length} 步</strong>
            <span>完成度：{progress}%</span>
          </div>
          <div className="udo-progress-track" aria-hidden="true">
            <div className="udo-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className={`udo-eval${evaluation.ok ? " is-ok" : ""}`}>
            <p className="udo-eval-title">{evaluation.title}</p>
            {evaluation.ok && earned.length ? earned.map(proof => (
              <KnowledgeReceipt key={proof.pointId} unitId={unit.id} point={findKnowledgePoint(proof.pointId)!}
                evidence={proof} previous={previousMiss(proof, earlier)} />
            )) : <p className="udo-eval-desc">{evaluation.desc}</p>}
          </div>
        </section>
      </aside>

      <section className="udo-right">
        <div className="udo-guide">
          <div className="udo-guide-copy">
            <p className="udo-guide-eyebrow">当前操作详解 · 第 {stepIndex + 1} 步</p>
            <div className="udo-guide-actions">
              {current.walkthrough.map((action, index) => (
                <span key={`${action.before}-${index}`} className="udo-guide-action">
                  <b>{["①", "②", "③", "④"][index] ?? `${index + 1}.`}</b>
                  {action.before}
                  {action.kbd?.map((key) => <kbd key={key}>{key}</kbd>)}
                  {action.after}
                </span>
              ))}
            </div>
          </div>
          <div className="udo-practice-launch">
            <button
              type="button"
              className="udo-primary"
              disabled={Boolean(busy) || preparing || connection.state === "checking"}
              onClick={() => {
                if (connection.windowId) void runStepOperation("open");
                else {
                  rememberReconnect(practiceHash(unit.id, stepIndex));
                  window.location.hash = "#prepare";
                }
              }}
            >
              {connection.windowId ? "在 Blender 中练习" : "连接本地 Blender"}
            </button>
            <span role="status">{sceneMessage}</span>
          </div>
        </div>

        <figure className="udo-answer">
          <div className="udo-answer-head">
            <strong>{currentPhoto?.finalRender ? "我的结业成图" : `第 ${stepIndex + 1} 步作答框`}</strong>
            {currentPhoto?.legacy && <span>本关历史画面</span>}
          </div>
          <div className={`udo-answer-slot${shotUrl ? " is-filled" : ""}`}>
            {shotUrl ? (
              <button
                type="button"
                className={`udo-answer-image${canMark ? " is-annotating" : ""}`}
                onClick={(event) => {
                  if (canMark) {
                    placeMark(event);
                    return;
                  }
                  if (displayedBox) openZoom({ title: currentPhoto?.finalRender ? "放大结业成图" : "放大练习画面", image: shotUrl }, event.currentTarget);
                }}
                aria-label={canMark ? "在画面上点出标记" : "放大练习画面"}
              >
                <LocalImage
                  src={shotUrl}
                  alt={`第 ${stepIndex + 1} 步练习画面`}
                  onFailed={() => setFailedImages((previous) => new Set([...previous, shotUrl]))}
                  onLoaded={(image) => {
                    const photo = image.getBoundingClientRect();
                    const box = image.parentElement?.getBoundingClientRect();
                    if (!box?.width || !box.height) return;
                    setImageBox({
                      url: shotUrl,
                      left: (photo.left - box.left) / box.width,
                      top: (photo.top - box.top) / box.height,
                      width: photo.width / box.width,
                      height: photo.height / box.height,
                    });
                  }}
                />
                {displayedBox && (canMark ? marks : renderedMarks).map((mark, index) => (
                  <span
                    key={`${mark.label}-${index}`}
                    className="udo-mark"
                    data-kind={mark.kind}
                    style={{
                      left: `${(displayedBox.left + mark.at[0] * displayedBox.width) * 100}%`,
                      top: `${(displayedBox.top + mark.at[1] * displayedBox.height) * 100}%`,
                      ...(mark.size
                        ? { width: `${mark.size[0] * displayedBox.width * 100}%`, height: `${mark.size[1] * displayedBox.height * 100}%` }
                        : {}),
                    }}
                  >
                    {`${index + 1} ${mark.label}`}
                  </span>
                ))}
                {!canMark && displayedBox && <span className="udo-answer-zoom">点图放大</span>}
              </button>
            ) : (
              <div className="udo-placeholder">
                <h3>{busy === "retake" ? "正在读取画面" : "这里将显示你的练习画面"}</h3>
                <p>
                  {current.annotate
                    ? "点「重新读取画面」拍下本步视图，再用鼠标左键点出图中的对应位置。"
                    : creating && current.stepId === "submit"
                      ? "写下创作手记，再点「渲染并提交作品」。成图会出现在这里。"
                      : "在 Blender 操作后，点「检查这一步」提交，或点「重新读取画面」先查看。"}
                </p>
              </div>
            )}
          </div>
          {creating && (
            <CreationSheet step={current.stepId} draft={sheet} theme={savedTheme}
              disabled={Boolean(busy) || !creationAttempt} onEdit={editSheet} />
          )}
          {current.annotate && (
            <div className="udo-marks-bar">
              <span className="udo-marks-prompt">
                {!canMark
                  ? liveCapture?.annotationMissing?.length && displayedBox && shotUrl === liveCapture.image.url
                    ? `这张图里看不清「${liveCapture.annotationMissing.join("、")}」。请调好三维视角后重拍。`
                    : shotUrl && !displayedBox
                      ? "正在打开画面…"
                      : "请先点「重新读取画面」，在当前步骤的新图上标记。"
                  : !marksDistinct
                    ? "有标点叠在同一个位置了：请点击下方标签，分别点在画面中对应的不同区域"
                    : targetMarkSpec
                      ? `请用鼠标左键直接点击上方画面中的【${targetMarkSpec.label}】（第 ${Math.min(marks.length + 1, currentMarkSpecs.length)}/${currentMarkSpecs.length} 处）`
                      : `全部 ${currentMarkSpecs.length} 处已标完，点右下角「检查这一步」提交（点标签可重标）`}
              </span>
              <div className="udo-marks">
                {currentMarkSpecs.map((spec, idx) => {
                  const placed = placedLabels.has(spec.label);
                  const active = idx === targetMarkIndex && canMark;
                  return (
                    <button
                      type="button"
                      key={spec.label}
                      className={`udo-mark-chip${active ? " is-active" : ""}`}
                      data-placed={placed || undefined}
                      disabled={!canMark || Boolean(busy)}
                      onClick={() => setActiveMarkSlot(idx)}
                      title={`点击后可在画面上重新标出「${spec.label}」`}
                    >
                      {placed ? `✓ ${spec.label}` : `${idx + 1}. ${spec.label}`}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="udo-link" onClick={() => updateMarks(marks.slice(0, -1))} disabled={!marks.length || Boolean(busy)}>
                撤销上一点
              </button>
              <button type="button" className="udo-link" onClick={() => updateMarks([])} disabled={!marks.length || Boolean(busy)}>
                清空重标
              </button>
            </div>
          )}
        </figure>

        <div className="udo-actions">
          <div className="udo-status" role="status" data-error={Boolean(selectedScene?.error || status?.error || photoFailed) || undefined}>
            {statusMessage}
          </div>
          <div className="udo-action-buttons">
            <button
              type="button"
              className="udo-secondary"
              disabled={Boolean(busy) || !selectedScene?.ready}
              onClick={() => void runStepOperation("retake")}
            >
              重新读取画面
            </button>
            <button
              type="button"
              className="udo-primary"
              disabled={Boolean(busy) || !selectedScene?.ready || !annotateReady}
              onClick={() => void runStepOperation("check")}
            >
              {creating && current.stepId === "submit" ? "渲染并提交作品" : "检查这一步"}
            </button>
          </div>
        </div>
      </section>

      {zoom && (
        <div
          className="udo-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={zoom.title}
          ref={lightboxRef}
          onClick={closeZoom}
        >
          <div className="udo-lightbox-card" onClick={(event) => event.stopPropagation()}>
            <div className="udo-lightbox-head">
              <strong>{zoom.title}</strong>
              <button
                type="button"
                className="udo-secondary"
                ref={lightboxCloseRef}
                onClick={closeZoom}
              >
                收起
              </button>
            </div>
            {zoom.image ? (
              <div className="udo-lightbox-image">
                <LocalImage src={zoom.image} alt={zoom.title} />
              </div>
            ) : zoom.step ? (
              <div className="udo-lightbox-diagram">
                <StepDiagram kind={zoom.step.diagram} />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
