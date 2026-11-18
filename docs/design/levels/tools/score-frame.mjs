/**
 * 取景判分参考实现（P0-31 · 「走进画室」「构图」单元）。
 *
 * 与 score.mjs 同一口径：只读协议快照里的数值（对象世界变换、相机焦距、
 * 学生拍下的视图状态），用针孔相机把静物包围盒投到画框上计算，不做渲染比对。
 * P0-36 落地时并入 score.mjs 与 level-format.schema.json。
 *
 * 新增判分项 kind：
 *   band     quantity ∈ frame.fill / frame.balanceX / frame.marginMin /
 *                       frame.bottomMinusTop / views.minSeparation / views.framed
 *   atLeast  可判分量 ≥ min 为满命中，低于 min 后按 full／zero 衰减
 *
 * 快照新增（协议 v0.2 增量，见 P0-36）：
 *   cameras["camera-main"] = { lens, sensorWidth, aspect }
 *   views = [{ viewRotation:[w,x,y,z], viewLocation:[x,y,z], viewDistance }]  学生「拍一张」时读回的视口状态
 *
 * 用法：
 *   node score-frame.mjs <levels.json> <snapshot.json>
 *   node score-frame.mjs --self-test
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cameraBasis, falloff, rotate, worldCorners } from "./score.mjs";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const DEG = 180 / Math.PI;

/** ---------- 相机投影 ---------- */

/**
 * 把世界点投到相机画框，返回 [u, v]：左下角 (0,0)，右上角 (1,1)。
 * 传感器适配取 Blender 默认 AUTO：横幅画面按传感器宽度定水平视角。
 * 点在相机背后时返回 null。
 */
export function projectToFrame(point, camera, intrinsics) {
  const { forward, right, up } = cameraBasis(camera);
  const v = sub(point, camera.location);
  const z = dot(v, forward);
  if (z <= 1e-6) return null;
  const k = intrinsics.lens / (intrinsics.sensorWidth / 2);
  const x = (dot(v, right) / z) * k;
  const y = (dot(v, up) / z) * k * intrinsics.aspect;
  return [(x + 1) / 2, (y + 1) / 2];
}

/** 静物组在画框里的投影包围盒；任何角点在相机背后时 behind=true。 */
export function subjectFrameBox(snapshot, scene, subjects, cameraId) {
  const camera = snapshot.objects[cameraId];
  const intrinsics = snapshot.cameras?.[cameraId];
  if (!camera || !intrinsics) throw new Error(`快照缺少相机 ${cameraId} 的位姿或焦距`);
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  let behind = false;
  for (const id of subjects) {
    const obj = snapshot.objects[id];
    if (!obj) throw new Error(`快照缺少对象 ${id}`);
    for (const corner of worldCorners(obj, scene.objects[id]?.bounds)) {
      const p = projectToFrame(corner, camera, intrinsics);
      if (!p) {
        behind = true;
        continue;
      }
      minU = Math.min(minU, p[0]);
      maxU = Math.max(maxU, p[0]);
      minV = Math.min(minV, p[1]);
      maxV = Math.max(maxV, p[1]);
    }
  }
  return { minU, minV, maxU, maxV, behind };
}

/** ---------- 视图（学生拍下的观察位置） ---------- */

/** 视口状态 → 眼睛位置与视线方向。Blender 视口：眼睛在 viewLocation 沿视图 +Z 退 viewDistance。 */
export function viewEye(view) {
  const back = rotate(view.viewRotation, [0, 0, view.viewDistance]);
  return {
    eye: add(view.viewLocation, back),
    forward: rotate(view.viewRotation, [0, 0, -1]),
  };
}

function subjectCentroid(snapshot, subjects) {
  const c = [0, 0, 0];
  for (const id of subjects) {
    const l = snapshot.objects[id].location;
    c[0] += l[0] / subjects.length;
    c[1] += l[1] / subjects.length;
    c[2] += l[2] / subjects.length;
  }
  return c;
}

/** 三个观察位置绕静物的水平方位两两最小差（度）。 */
export function viewsMinSeparation(views, centroid) {
  const az = views.map((view) => {
    const d = sub(viewEye(view).eye, centroid);
    return Math.atan2(d[1], d[0]) * DEG;
  });
  let min = 360;
  for (let i = 0; i < az.length; i++)
    for (let j = i + 1; j < az.length; j++) {
      const diff = Math.abs(((az[i] - az[j] + 540) % 360) - 180);
      min = Math.min(min, diff);
    }
  return views.length < 2 ? 0 : min;
}

/** 视线对准静物中心（偏角 ≤ maxOffAxis）的视图占比。 */
export function viewsFramed(views, centroid, maxOffAxis) {
  if (!views.length) return 0;
  const ok = views.filter((view) => {
    const { eye, forward } = viewEye(view);
    const d = sub(centroid, eye);
    const cos = dot(d, forward) / Math.hypot(...d);
    return Math.acos(Math.min(1, Math.max(-1, cos))) * DEG <= maxOffAxis;
  });
  return ok.length / views.length;
}

/** ---------- 可判分量 ---------- */

export function frameQuantity(name, term, ctx) {
  const { snapshot, scene } = ctx;
  const subjects = term.subjects ?? ["shape-cube", "shape-sphere"];
  if (name.startsWith("views.")) {
    const views = snapshot.views ?? [];
    const centroid = subjectCentroid(snapshot, subjects);
    if (name === "views.minSeparation") return viewsMinSeparation(views, centroid);
    if (name === "views.framed")
      return views.length >= (term.minViews ?? 3)
        ? viewsFramed(views, centroid, term.maxOffAxis ?? 20)
        : 0;
  }
  const box = subjectFrameBox(snapshot, scene, subjects, term.camera ?? "camera-main");
  if (box.behind) return name === "frame.marginMin" ? -1 : NaN;
  const top = 1 - box.maxV;
  const bottom = box.minV;
  const left = box.minU;
  const right = 1 - box.maxU;
  switch (name) {
    case "frame.fill":
      return Math.max(0, box.maxU - box.minU) * Math.max(0, box.maxV - box.minV);
    case "frame.balanceX":
      return (box.minU + box.maxU) / 2 - 0.5;
    case "frame.marginMin":
      return Math.min(top, bottom, left, right);
    case "frame.bottomMinusTop":
      return bottom - top;
    default:
      throw new Error(`未知可判分量 ${name}`);
  }
}

export function frameTermDistance(term, ctx) {
  const v = frameQuantity(term.quantity, term, ctx);
  if (Number.isNaN(v)) return { d: Infinity, value: null };
  if (term.kind === "atLeast") return { d: Math.max(0, term.min - v), value: round(v) };
  if (term.kind === "band")
    return { d: Math.max(0, Math.abs(v - term.target) - (term.tol ?? 0)), value: round(v) };
  throw new Error(`未知判分项 ${term.kind}`);
}

/** 单关判分，汇总规则与 score.mjs 的 scoreLevel 一致。 */
export function scoreFrameLevel(level, snapshot) {
  const ctx = { snapshot, scene: level.scene };
  const terms = level.scoring.terms.map((term) => {
    const { d, value } = frameTermDistance(term, ctx);
    const hit = falloff(d, term.full ?? 0, term.zero ?? 1);
    return {
      id: term.id,
      kind: term.kind,
      weight: term.weight,
      hard: Boolean(term.hard),
      value,
      distance: round(d),
      hit: round(hit, 4),
    };
  });
  const wsum = terms.reduce((s, t) => s + t.weight, 0);
  const total = terms.reduce((s, t) => s + t.weight * t.hit, 0) / wsum;
  const floor = level.scoring.hardFloor ?? 0.6;
  const hardOk = terms.every((t) => !t.hard || t.hit >= floor);
  const passed = total >= level.scoring.passScore && hardOk;
  const stars = passed ? level.scoring.stars.filter((s) => total >= s.minScore).length : 0;
  return { levelId: level.id, score: round(total, 4), passed, hardOk, stars, terms };
}

/** 关卡 + 单元模板 → 自足配置；与 score.mjs 的 resolveLevel 同形。 */
export function resolveFrameLevel(unit, level) {
  return {
    ...level,
    scene: { objects: { ...unit.template.objects, ...(level.scene?.objects ?? {}) } },
  };
}

/** 把补丁（起点覆盖值或参考解）合到快照上；cameras 与 views 整段替换。 */
export function applyFramePatch(snapshot, patch) {
  const next = structuredClone(snapshot);
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === "cameras") next.cameras = { ...(next.cameras ?? {}), ...value };
    else if (key === "views") next.views = value;
    else next.objects[key] = { ...(next.objects[key] ?? {}), ...value };
  }
  return next;
}

/** 按配置跑全部关卡：起点必须不过关，参考解必须三星，参考解扰动后必须掉星。 */
export function checkUnit(doc, baseSnapshot) {
  const problems = [];
  const rows = [];
  for (const raw of doc.levels) {
    const level = resolveFrameLevel(doc, raw);
    const start = scoreFrameLevel(level, applyFramePatch(baseSnapshot, raw.start));
    const solved = scoreFrameLevel(level, applyFramePatch(baseSnapshot, raw.solution));
    const nudged = scoreFrameLevel(level, applyFramePatch(baseSnapshot, raw.nudged));
    rows.push({ id: raw.id, start, solved, nudged });
    if (start.passed) problems.push(`${raw.id} 起点就过关了`);
    if (solved.stars !== 3) problems.push(`${raw.id} 参考解只有 ${solved.stars} 星`);
    if (nudged.stars >= 3) problems.push(`${raw.id} 参考解扰动后仍三星，阈值过松`);
  }
  return { problems, rows };
}

/** ---------- 命令行 ---------- */

function report(rows) {
  for (const { id, start, solved, nudged } of rows) {
    console.log(
      `${id}  起点 ${start.score}（${start.stars}★）  参考解 ${solved.score}（${solved.stars}★）  扰动 ${nudged.score}（${nudged.stars}★）`,
    );
    for (const t of solved.terms) console.log(`    ${t.id}: ${JSON.stringify(t.value)}`);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const args = isMain ? process.argv.slice(2) : [];
if (args[0] === "--self-test") {
  const here = new URL("..", import.meta.url);
  const doc = JSON.parse(readFileSync(new URL("studio-frame.levels.json", here), "utf8"));
  const base = JSON.parse(
    readFileSync(new URL("tools/fixtures/light-template.json", here), "utf8"),
  );
  base.cameras = { "camera-main": { lens: 50, sensorWidth: 36, aspect: 4 / 3 } };
  const { problems, rows } = checkUnit(doc, base);
  report(rows);
  if (problems.length) {
    console.error("\n不通过：\n- " + problems.join("\n- "));
    process.exit(1);
  }
  console.log("\n全部通过");
} else if (args.length === 2) {
  const doc = JSON.parse(readFileSync(args[0], "utf8"));
  const snap = JSON.parse(readFileSync(args[1], "utf8"));
  for (const raw of doc.levels)
    console.log(JSON.stringify(scoreFrameLevel(resolveFrameLevel(doc, raw), snap), null, 2));
}
