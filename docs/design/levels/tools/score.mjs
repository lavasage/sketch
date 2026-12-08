/**
 * 关卡判分参考实现（P0-28 · 光影单元）。
 *
 * 这是「判分口径」的唯一权威实现：Blender 插件（P0-24）、网页外壳（P0-27）与
 * MCP 工具层（P0-29）必须与它逐项一致。它只读协议快照里的场景数值
 * （对象世界变换、灯的 energy／size、相机位姿），不做渲染或像素比对，
 * 因此三方在任何机器上都会得到同一结果。
 *
 * 对象 id 沿用本机连接协议 v0.1 的稳定 id：key-light / fill-light / camera-main /
 * shape-cube / shape-sphere / ground。
 *
 * 用法：
 *   node score.mjs <levels.json> <snapshot.json>      对一个快照跑全部关卡
 *   node score.mjs --self-test                        跑内置用例
 *
 * 无第三方依赖。
 */

import {
  checkAdjust,
  checkSetup,
  DEGREES,
  fromEulerDeg,
  snapshotObject,
} from "./score-placement.mjs";
import { meshQuantity, profileDifference } from "./score-mesh.mjs";

export { checkAdjust, checkSetup };

/** ---------- 向量与四元数（数组形式，与协议快照一致） ---------- */

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l < 1e-12 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
};
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;

/** 四元数 [w, x, y, z] 旋转向量。 */
export function rotate(q, v) {
  const [w, x, y, z] = q;
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [
    v[0] + w * t[0] + (y * t[2] - z * t[1]),
    v[1] + w * t[1] + (z * t[0] - x * t[2]),
    v[2] + w * t[2] + (x * t[1] - y * t[0]),
  ];
}

/** ---------- 包围盒 ---------- */

/**
 * 由快照变换 + 关卡配置里声明的本地包围盒，算世界坐标 8 角。
 * bounds 三种写法：{ halfExtents:[hx,hy,hz] }、{ radius:r }（球，取立方包围盒）。
 */
export function worldCorners(object, bounds) {
  const { location, rotationQuaternion: q, scale } = object;
  const half =
    object.dimensions?.map((value) => value / 2) ??
    (bounds?.radius !== undefined
      ? [bounds.radius, bounds.radius, bounds.radius]
      : (bounds?.halfExtents ?? [0.5, 0.5, 0.5]));
  const out = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const local = [sx * half[0] * scale[0], sy * half[1] * scale[1], sz * half[2] * scale[2]];
        out.push(add(location, rotate(q, local)));
      }
  return out;
}

/** ---------- 投影与影子 ---------- */

/** 世界点沿「灯 → 点」投到 z=planeZ；点与灯同高时返回 null。 */
export function projectToPlane(point, lightPosition, planeZ = 0) {
  const dz = lightPosition[2] - point[2];
  if (Math.abs(dz) < 1e-6) return null;
  const t = (lightPosition[2] - planeZ) / dz;
  return [
    lightPosition[0] + t * (point[0] - lightPosition[0]),
    lightPosition[1] + t * (point[1] - lightPosition[1]),
    planeZ,
  ];
}

/** Andrew 单调链，返回逆时针凸包。 */
export function convexHull(points) {
  const pts = points
    .map((p) => [p[0], p[1]])
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0)
      lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0
    )
      upper.pop();
    upper.push(pts[i]);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** 几何影子多边形：包围盒 8 角投影后的凸包。 */
export function shadowPolygon(object, bounds, lightPosition, planeZ = 0) {
  const projected = worldCorners(object, bounds)
    .map((c) => projectToPlane(c, lightPosition, planeZ))
    .filter(Boolean);
  return convexHull(projected);
}

/** 影子尖端：投影点中距物体底面中心最远者，与学生眼里的「影子最远点」一致。 */
export function shadowTip(object, bounds, lightPosition, planeZ = 0) {
  const base = [object.location[0], object.location[1]];
  let best = null;
  let bestD = -1;
  for (const c of worldCorners(object, bounds)) {
    const p = projectToPlane(c, lightPosition, planeZ);
    if (!p) continue;
    const d = Math.hypot(p[0] - base[0], p[1] - base[1]);
    if (d > bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

const cutX = (a, b, x) => [x, a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1])];
const cutY = (a, b, y) => [a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), y];

/** Sutherland–Hodgman：凸多边形裁到轴对齐矩形。 */
export function clipToRect(poly, rect) {
  const [cx, cy] = rect.center;
  const hw = rect.size[0] / 2;
  const hh = rect.size[1] / 2;
  const edges = [
    { inside: (p) => p[0] >= cx - hw, cut: (a, b) => cutX(a, b, cx - hw) },
    { inside: (p) => p[0] <= cx + hw, cut: (a, b) => cutX(a, b, cx + hw) },
    { inside: (p) => p[1] >= cy - hh, cut: (a, b) => cutY(a, b, cy - hh) },
    { inside: (p) => p[1] <= cy + hh, cut: (a, b) => cutY(a, b, cy + hh) },
  ];
  let out = poly.slice();
  for (const edge of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i += 1) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const curIn = edge.inside(cur);
      const prevIn = edge.inside(prev);
      if (curIn) {
        if (!prevIn) out.push(edge.cut(prev, cur));
        out.push(cur);
      } else if (prevIn) {
        out.push(edge.cut(prev, cur));
      }
    }
    if (out.length === 0) return [];
  }
  return out;
}

/** 格子被影子盖住的比例（0–1）。这是学生看到的那件事。 */
export function tileCoverage(object, bounds, lightPosition, rect, planeZ = 0) {
  const shadow = shadowPolygon(object, bounds, lightPosition, planeZ);
  if (shadow.length < 3) return 0;
  const clipped = clipToRect(shadow, rect);
  if (clipped.length < 3) return 0;
  return clamp01(polygonArea(clipped) / (rect.size[0] * rect.size[1]));
}

/** ---------- 相机相对角度 ---------- */

export function cameraBasis(camera) {
  const q = camera.rotationQuaternion;
  return {
    forward: rotate(q, [0, 0, -1]),
    right: rotate(q, [1, 0, 0]),
    up: rotate(q, [0, 1, 0]),
  };
}

/** 主光相对「相机 → 主体」轴的水平方位角（画面右为正）与仰角（度）。 */
export function azimuthElevation(lightPosition, subjectPosition, camera) {
  const { forward, right } = cameraBasis(camera);
  const fh = norm([forward[0], forward[1], 0]);
  const rh = norm([right[0], right[1], 0]);
  const v = sub(lightPosition, subjectPosition);
  const vh = [v[0], v[1], 0];
  return {
    azimuth: (Math.atan2(dot(vh, rh), -dot(vh, fh)) * 180) / Math.PI,
    elevation: (Math.atan2(v[2], Math.hypot(vh[0], vh[1])) * 180) / Math.PI,
  };
}

/** 球面可见受光面积占比：(1 + d·v) / 2，d 指向灯，v 指向相机。 */
export function litRatio(subjectPosition, lightPosition, cameraPosition) {
  const d = norm(sub(lightPosition, subjectPosition));
  const v = norm(sub(cameraPosition, subjectPosition));
  return clamp01((1 + dot(d, v)) / 2);
}

/** ---------- 取景：把静物投到画框上（「走进画室」「构图」） ---------- */

const DEG = 180 / Math.PI;

/**
 * 把世界点投到相机画框，返回 [u, v]：左下角 (0,0)，右上角 (1,1)。
 * 新快照直接用 Blender 的实际取景界限；旧快照按默认 AUTO 适配。
 * 点在相机背后时返回 null。
 */
export function projectToFrame(point, camera, intrinsics) {
  const { forward, right, up } = cameraBasis(camera);
  const v = sub(point, camera.location);
  const z = dot(v, forward);
  if (z <= 1e-6) return null;
  const projection = intrinsics.projection;
  if (projection) {
    const depth = projection.type === "ORTHO" ? 1 : z;
    return [right, up].map((axis, index) => {
      const [low, high] = [projection.min[index], projection.max[index]];
      return (dot(v, axis) / depth - low) / (high - low);
    });
  }
  const k = intrinsics.lens / (intrinsics.sensorWidth / 2);
  const aspect = intrinsics.aspect;
  const x = (dot(v, right) / z) * k / Math.min(1, aspect);
  const y = (dot(v, up) / z) * k * Math.max(1, aspect);
  return [(x + 1) / 2, (y + 1) / 2];
}

/** 静物组在画框里的投影包围盒；任何角点在相机背后时 behind=true。 */
export function subjectFrameBox(snapshot, scene, subjects, cameraId) {
  const camera = need(snapshot, cameraId);
  const intrinsics = snapshot.cameras?.[cameraId];
  if (!camera || !intrinsics) throw new Error(`快照缺少相机 ${cameraId} 的位姿或焦距`);
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  let behind = false;
  for (const id of subjects) {
    const obj = worldPlacement(snapshot, id);
    if (obj.renderVisible === false) {
      behind = true;
      continue;
    }
    // Added meshes may put the origin on their support plane. The centre of Blender's
    // transformed bound box is also the centre of its measured world-axis extents.
    const corners = obj.bounds
      ? worldCorners({ ...obj, location: obj.bounds.min.map((v, i) => (v + obj.bounds.max[i]) / 2) })
      : worldCorners(obj, scene?.objects?.[id]?.bounds);
    for (const corner of corners) {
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

/** 视口状态 → 眼睛位置与视线方向。Blender 视口：眼睛在 viewLocation 沿视图 +Z 退 viewDistance。 */
export function viewEye(view) {
  const back = rotate(view.viewRotation, [0, 0, view.viewDistance]);
  return {
    eye: add(view.viewLocation, back),
    forward: rotate(view.viewRotation, [0, 0, -1]),
  };
}

/** 静物组的重心：三个观察位置的方位都绕它算。 */
export function subjectCentroid(snapshot, subjects) {
  const c = [0, 0, 0];
  for (const id of subjects) {
    const l = need(snapshot, id).location;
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
  for (let i = 0; i < az.length; i++) {
    for (let j = i + 1; j < az.length; j++) {
      const diff = Math.abs(((az[i] - az[j] + 540) % 360) - 180);
      min = Math.min(min, diff);
    }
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

/** 取景类可判分量；`views.*` 由学生「拍一张」的观察算，`frame.*` 由相机投影算。 */
export function frameQuantity(name, term, ctx) {
  const { snapshot, scene } = ctx;
  const subjects = term.subjects ?? ctx.subjects ?? ["shape-cube", "shape-sphere"];
  const camera = term.camera ?? "camera-main";
  if (name === "frame.clearSubjects") {
    return Number(subjects.every((role) => !subjectObstructed(snapshot, scene, subjects, role, camera)));
  }
  if (name === "frame.overlap") {
    const [front, back] = term.of;
    const a = subjectFrameBox(snapshot, scene, [front], camera);
    const b = subjectFrameBox(snapshot, scene, [back], camera);
    if ([a, b].some(box => box.behind || box.minU < 0 || box.minV < 0 || box.maxU > 1 || box.maxV > 1)) return NaN;
    const view = need(snapshot, camera);
    const { forward } = cameraBasis(view);
    if (dot(sub(worldPlacement(snapshot, back).location, worldPlacement(snapshot, front).location), forward) <= 0) return NaN;
    const span = (low, high) => Math.max(0, Math.min(high, 1) - Math.max(low, 0));
    const backArea = span(b.minU, b.maxU) * span(b.minV, b.maxV);
    const gap = Math.max(b.minU - a.maxU, a.minU - b.maxU);
    if (term.signedGap && gap > 0) return -gap / (b.maxU - b.minU);
    const area =
      span(Math.max(a.minU, b.minU), Math.min(a.maxU, b.maxU)) *
      span(Math.max(a.minV, b.minV), Math.min(a.maxV, b.maxV));
    if (term.clearTop && area > 0 && a.maxV > b.maxV - term.clearTop * (b.maxV - b.minV)) return NaN;
    return backArea > 0 ? area / backArea : NaN;
  }
  if (name.startsWith("views.")) {
    const views = snapshot.views ?? [];
    const centroid = subjectCentroid(snapshot, subjects);
    if (name === "views.minSeparation") return viewsMinSeparation(views, centroid);
    if (name === "views.framed") {
      return views.length >= (term.minViews ?? 3)
        ? viewsFramed(views, centroid, term.maxOffAxis ?? 20)
        : 0;
    }
  }
  const box = subjectFrameBox(snapshot, scene, subjects, camera);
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

function subjectObstructed(snapshot, scene, subjects, role, cameraId) {
  const camera = need(snapshot, cameraId);
  const intrinsics = snapshot.cameras[cameraId];
  const { forward } = cameraBasis(camera);
  const depth = (point) => dot(sub(point, camera.location), forward);
  const target = worldPlacement(snapshot, role);
  const box = subjectFrameBox(snapshot, scene, [role], cameraId);
  return [...(snapshot.added ?? []), ...(snapshot.outside ?? [])].some((item) => {
    if (subjects.includes(item.role) || item.renderVisible === false || !item.dimensions) return false;
    const { min, max } = item.bounds ?? {};
    const corners = min && max
      ? [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z) => [x, y, z])))
      : worldCorners({ ...normalizeAddedObject(item), location: item.location });
    if (Math.min(...corners.map(depth)) >= depth(target.location)) return false;
    const points = corners.map((point) => projectToFrame(point, camera, intrinsics)).filter(Boolean);
    if (!points.length) return false;
    const [u, v] = [0, 1].map((axis) => points.map((point) => point[axis]));
    const overlapU = Math.min(1, box.maxU, Math.max(...u)) - Math.max(0, box.minU, Math.min(...u));
    const overlapV = Math.min(1, box.maxV, Math.max(...v)) - Math.max(0, box.minV, Math.min(...v));
    return overlapU > 0 && overlapV > 0 && overlapU * overlapV > 0.01 * (box.maxU - box.minU) * (box.maxV - box.minV);
  });
}

/** ---------- 可判分量的解析 ---------- */

const ROLE_LABELS = {
  "subject-cube": "练习方盒",
  "perspective-box": "建筑方盒",
  "subject-sphere": "球体",
  "lamp-base": "台灯底座",
  "lamp-rod": "台灯灯杆",
  "lamp-shade": "圆锥灯罩",
  jar: "陶罐",
  book: "书",
  cup: "玻璃杯",
  front: "前景静物",
  middle: "中景物体",
  back: "后景静物",
  "key-light": "主光",
  "fill-light": "辅光",
  "camera-main": "相机",
};

const STATIC_OBJECT_KEYS = new Set([
  "camera-main",
  "key-light",
  "fill-light",
  "shape-cube",
  "shape-sphere",
  "shape-cylinder",
  "shape-cone",
  "ground",
  "backdrop",
  "table",
  "table-base",
  "drape",
  "support",
  "wall-left",
  "wall-right",
  "target-tile",
  "limit-line",
]);

function isCubeLike(object) {
  if (!object) return false;
  if (object.primitive === "cube") return true;
  const name = String(object.name ?? "").toLowerCase();
  return (
    name.includes("立方体") ||
    name.includes("cube") ||
    name.includes("方盒") ||
    name.includes("木箱")
  );
}

function normalizeAddedObject(item) {
  return {
    ...item,
    location: item.tableLocation ?? item.location,
    scale: item.scale ?? [1, 1, 1],
    rotationQuaternion:
      item.rotationQuaternion ?? fromEulerDeg(item.rotationDeg ?? [0, 0, 0]),
  };
}

function resolveObject(snapshot, id) {
  const direct = snapshotObject(snapshot, id);
  if (direct) return direct;
  if (id === "subject-cube") {
    const added = snapshot.added ?? [];
    const outside = snapshot.outside ?? [];
    const candidate = added.find(isCubeLike) ?? outside.find(isCubeLike);
    if (candidate) return normalizeAddedObject(candidate);
    for (const [key, value] of Object.entries(snapshot.objects ?? {})) {
      if (STATIC_OBJECT_KEYS.has(key) || !value) continue;
      if (isCubeLike({ ...value, name: value.name ?? key })) {
        return normalizeAddedObject(value);
      }
    }
  }
  return undefined;
}

const MISSING_SUBJECT_CUBE_GUIDANCE =
  "画面里找不到练习方盒了，请在 Blender 按 Ctrl+Z 撤销删除，或点『重新开始这个练习』恢复方盒";

class MissingObject extends Error {
  constructor(role) {
    super(
      role === "subject-cube"
        ? MISSING_SUBJECT_CUBE_GUIDANCE
        : role === "perspective-box"
          ? "画面里找不到建筑方盒。请在 Blender 按 Ctrl+Z 撤销删除，或点「重新开始这个练习」恢复方盒模型"
          : `场景里还没有${ROLE_LABELS[role] ?? role}，请先添加或打开本关练习。`,
    );
    this.role = role;
  }
}

function need(snapshot, id) {
  const o = resolveObject(snapshot, id);
  if (!o) throw new MissingObject(id);
  return o;
}

function worldPlacement(snapshot, role) {
  const object = need(snapshot, role);
  const added = snapshot.added?.find((item) => item.role === role);
  return added ? { ...object, location: added.location } : object;
}

function lightEnergy(snapshot, id) {
  const fromLights = snapshot.lights?.[id]?.energy;
  if (typeof fromLights === "number") return fromLights;
  const inline = snapshot.objects?.[id]?.light?.energy;
  if (typeof inline === "number") return inline;
  return NaN;
}

const ROOM_LIGHT_IDS = new Set(["key-light", "fill-light"]);

/** 真实光源关：学生新加了灯就读那盏，否则退回主光。 */
function scoredLightId(snapshot, requested) {
  if (requested && requested !== "student-or-key") return requested;
  const added = Object.keys(snapshot.lights ?? {}).filter((id) => !ROOM_LIGHT_IDS.has(id));
  return added[0] ?? "key-light";
}

function lightObject(snapshot, id) {
  const placed = snapshotObject(snapshot, id);
  if (placed?.location) return placed;
  const record = snapshot.lights?.[id];
  if (!Array.isArray(record?.location)) return placed ?? null;
  return {
    location: record.location,
    rotationQuaternion: [1, 0, 0, 0],
    scale: [1, 1, 1],
  };
}

/**
 * 把关卡与单元模板合成一份自足配置：模板给出包围盒与地面高度，
 * 关卡给出可操作对象、判分项与覆盖值。
 */
export function resolveLevel(unit, level) {
  return {
    ...level,
    scene: {
      groundPlaneZ: unit.template.groundPlaneZ ?? 0,
      objects: { ...unit.template.objects, ...(level.scene?.objects ?? {}) },
      overrides: level.scene?.overrides ?? {},
      overlays: level.scene?.overlays ?? [],
    },
    template: unit.template,
  };
}

/**
 * 把一组覆盖值（关卡 overrides 或参考解）应用到快照上，返回新快照。
 * 覆盖值形如 { "fill-light": { light: { energy: 660 } }, "key-light": { location: [..] } }。
 */
export function applyPatch(snapshot, patch) {
  const next = structuredClone(snapshot);
  next.lights = next.lights ?? {};
  for (const [id, changes] of Object.entries(patch ?? {})) {
    // 取景类的两段整段替换：相机内参按相机 id 合并，「拍一张」的观察列表整段换掉。
    if (id === "cameras") {
      next.cameras = { ...(next.cameras ?? {}), ...(changes ?? {}) };
      continue;
    }
    if (id === "views") {
      next.views = changes ?? [];
      continue;
    }
    const obj = (next.objects[id] = next.objects[id] ?? {
      rotationQuaternion: [1, 0, 0, 0],
      scale: [1, 1, 1],
    });
    for (const [key, value] of Object.entries(changes)) {
      if (key === "light") {
        next.lights[id] = { ...(next.lights[id] ?? {}), ...value };
        obj.light = { ...(obj.light ?? {}), ...value };
      } else {
        obj[key] = value;
      }
    }
  }
  return next;
}

/**
 * 把配置里的 quantity 名解析成数值。所有量都只由快照数值决定。
 */
export function quantity(name, term, ctx) {
  // 取景类分量（走进画室、构图）单独一组，算法在 frameQuantity 里。
  if (name.startsWith("views.") || name.startsWith("frame.")) {
    return frameQuantity(name, term, ctx);
  }
  const { snapshot, scene } = ctx;
  if (name.startsWith("mesh.")) return meshQuantity(name, term, need(snapshot, term.object));
  const safeScene = scene ?? {};
  const bounds = (id) => safeScene.objects?.[id]?.bounds;
  const planeZ = safeScene.groundPlaneZ ?? 0;
  switch (name) {
    case "depth.order": {
      const camera = need(snapshot, term.camera ?? "camera-main");
      const { forward } = cameraBasis(camera);
      const distances = term.of.map((role) =>
        dot(sub(worldPlacement(snapshot, role).location, camera.location), forward),
      );
      return Number(
        distances.every(
          (value, index) => value > 0 && (index === 0 || value > distances[index - 1] + 1e-6),
        ),
      );
    }
    case "view.faceAngle": {
      const camera = need(snapshot, term.camera ?? "camera-main");
      const obj = need(snapshot, term.object);
      const face = rotate(obj.rotationQuaternion, [0, -1, 0]);
      const direction = sub(camera.location, obj.location);
      if (Math.hypot(...face.slice(0, 2)) < 1e-6 || Math.hypot(...direction.slice(0, 2)) < 1e-6) {
        return NaN;
      }
      const cosine = dot(norm([face[0], face[1], 0]), norm([direction[0], direction[1], 0]));
      return Math.acos(Math.max(-1, Math.min(1, cosine))) * DEGREES;
    }
    case "camera.pitch": {
      if (term.object) need(snapshot, term.object);
      const {
        forward: [x, y, z],
      } = cameraBasis(need(snapshot, term.camera ?? "camera-main"));
      return Math.atan2(Math.abs(z), Math.hypot(x, y)) * DEGREES;
    }
    case "view.orthographic":
      if (term.object) need(snapshot, term.object);
      return snapshot.viewport === "ORTHO" ? 1 : 0;
    case "view.subjectVisible":
      need(snapshot, term.object);
      return snapshot.orthographicSubjectVisible === undefined ? NaN : Number(snapshot.orthographicSubjectVisible);
    case "view.camera":
      return Number(snapshot.viewport === "CAMERA");
    case "view.cardinal":
      return snapshot.viewportCardinal === (term.cardinal ?? "front") ? 1 : 0;
    case "view.wallRightHidden": {
      const visible = snapshot.studioObservation?.wallRightVisible;
      return typeof visible === "boolean" ? Number(!visible) : NaN;
    }
    case "camera.aspect": {
      const aspect = snapshot.cameras?.[term.camera ?? "camera-main"]?.aspect;
      return typeof aspect === "number" ? aspect : NaN;
    }
    case "camera.align":
      return typeof snapshot.cameraAlignDeg === "number" ? snapshot.cameraAlignDeg : NaN;
    case "camera.dofEnabled":
      return snapshot.cameras?.[term.camera ?? "camera-main"]?.dof?.enabled ? 1 : 0;
    case "camera.aperture": {
      const aperture = snapshot.cameras?.[term.camera ?? "camera-main"]?.dof?.aperture;
      return typeof aperture === "number" ? aperture : NaN;
    }
    case "camera.focus": {
      const focus = snapshot.cameras?.[term.camera ?? "camera-main"]?.dof?.focus;
      return focus === term.focus ? 1 : 0;
    }
    case "object.parent": {
      const child = need(snapshot, term.object);
      return child.parent === term.parent ? 1 : 0;
    }
    case "object.location": {
      const obj = need(snapshot, term.object);
      if (!Array.isArray(obj.location) || !Array.isArray(term.location)) return NaN;
      return Math.max(
        ...obj.location.map((value, index) => Math.abs(value - term.location[index])),
      );
    }
    case "object.tableBottom": {
      const object = need(snapshot, term.object);
      return object.tableBounds?.min?.[2] ?? NaN;
    }
    case "group.count": {
      const kinds = new Set(term.primitives ?? ["cube", "uv_sphere", "cylinder", "cone"]);
      return (snapshot.added ?? []).filter(
        (object) => kinds.has(object.primitive) && object.role == null,
      ).length;
    }
    case "group.vaseShape": {
      const curved = new Set(["uv_sphere", "cylinder", "cone"]);
      const parts = (snapshot.added ?? []).filter((object) => object.role == null && curved.has(object.primitive));
      return Number(parts.some((body) => parts.some((neck) => {
        if (body === neck) return false;
        const [bx, by, bz] = body.tableLocation ?? body.location;
        const [nx, ny, nz] = neck.tableLocation ?? neck.location;
        const [bw, bd, bh] = body.dimensions;
        const [nw, nd, nh] = neck.dimensions;
        const gap = nz - nh / 2 - (bz + bh / 2);
        return nw <= bw * 0.75 && nd <= bd * 0.75 && nz > bz + bh / 3 &&
          Math.abs(nx - bx) <= bw / 4 && Math.abs(ny - by) <= bd / 4 &&
          gap >= -0.025 && gap <= 0.015;
      })));
    }
    case "group.fit": {
      const kinds = new Set(term.primitives ?? ["cube", "uv_sphere", "cylinder", "cone"]);
      const parts = (snapshot.added ?? []).filter(
        (object) => kinds.has(object.primitive) && object.role == null,
      );
      const asset = (snapshot.added ?? []).find(
        (object) => object.role === term.object,
      ) ?? (snapshot.added ?? []).find(
        (object) => object.primitive === term.object,
      );
      if (!parts.length || !asset?.dimensions || !(asset.tableLocation ?? asset.location)) return NaN;
      const box = (object) => {
        const explicit = object.tableBounds ?? object.bounds;
        if (explicit?.min && explicit?.max) {
          return [0, 1, 2].map((axis) => [explicit.min[axis], explicit.max[axis]]);
        }
        const center = object.tableLocation ?? object.location;
        return [0, 1, 2].map((axis) => [
          center[axis] - object.dimensions[axis] / 2,
          center[axis] + object.dimensions[axis] / 2,
        ]);
      };
      const boxes = parts.map(box);
      const target = box(asset);
      const offsetX = term.offsetX ?? 0;
      target[0] = target[0].map((edge) => edge + offsetX);
      return Math.max(
        ...[0, 1, 2].map((axis) =>
          Math.max(
            Math.abs(Math.min(...boxes.map((item) => item[axis][0])) - target[axis][0]),
            Math.abs(Math.max(...boxes.map((item) => item[axis][1])) - target[axis][1]),
          ),
        ),
      );
    }
    case "light.hardShadow": {
      const previous = ctx.pointShadow;
      const hard = previous?.lights?.["key-light"];
      if (!hard || hard.type !== "POINT" || !(hard.energy >= 1 && hard.size >= 0 && hard.size <= 0.02)) return 0;
      const camera = "camera-main";
      const same = (a, b) => a != null && JSON.stringify(a) === JSON.stringify(b);
      const subject = (state) => state.added?.find((item) => item.role === "subject-cube");
      const a = subject(previous), b = subject(snapshot);
      return Number(previous.attemptId === snapshot.attemptId && previous.viewport === "CAMERA" &&
        snapshot.viewport === "CAMERA" && same(previous.objects?.[camera], snapshot.objects?.[camera]) &&
        same(previous.cameras?.[camera], snapshot.cameras?.[camera]) &&
        same(hard.location, snapshot.lights?.["key-light"]?.location) &&
        same(a?.location, b?.location) && same(a?.dimensions, b?.dimensions) && same(a?.rotationDeg, b?.rotationDeg));
    }
    case "light.softShadow": {
      const soft = snapshot.lights?.["key-light"];
      return Number(soft?.type === "AREA" && soft.energy >= 1 && soft.size >= 0.25);
    }
    case "light.type": {
      const record = snapshot.lights?.[scoredLightId(snapshot, term.light ?? term.object)];
      return { POINT: 0, SUN: 1, SPOT: 2, AREA: 3 }[record?.type] ?? NaN;
    }
    case "light.energy":
      return lightEnergy(snapshot, scoredLightId(snapshot, term.light ?? term.object));
    case "light.size": {
      const size = snapshot.lights?.[scoredLightId(snapshot, term.light ?? term.object)]?.size;
      return typeof size === "number" ? size : NaN;
    }
    case "light.warmth": {
      const color = snapshot.lights?.[scoredLightId(snapshot, term.light ?? term.object)]?.color;
      return Array.isArray(color) ? color[0] - color[2] : NaN;
    }
    case "light.displacement": {
      const lightId = scoredLightId(snapshot, term.light ?? term.object ?? "key-light");
      const light = lightObject(snapshot, lightId);
      if (!light?.location) throw new MissingObject(lightId);
      const origin = term.origin;
      if (!Array.isArray(origin) || origin.length < 3) return NaN;
      return Math.hypot(
        light.location[0] - origin[0],
        light.location[1] - origin[1],
        light.location[2] - origin[2],
      );
    }
    case "light.aim": {
      const lightId = scoredLightId(snapshot, term.light);
      const light = lightObject(snapshot, lightId);
      const forward = snapshot.lights?.[lightId]?.direction;
      if (!light || !forward) return NaN;
      if (snapshot.lights[lightId].type === "POINT") return 0;
      const toSubject = sub(worldPlacement(snapshot, term.subject).location, light.location);
      if (Math.hypot(...toSubject) < 1e-6) return NaN;
      return Math.acos(Math.max(-1, Math.min(1, dot(norm(forward), norm(toSubject))))) * DEGREES;
    }
    case "light.fillShare": {
      const key = snapshot.lights?.[term.key]?.energy;
      const fill = snapshot.lights?.[term.fill]?.energy;
      return key > 0 && fill >= 0 ? fill / key : NaN;
    }
    case "material.value":
    case "material.roughness":
    case "material.metallic":
    case "material.transmission": {
      const key = name.slice("material.".length);
      const named = snapshotObject(snapshot, term.object);
      const host =
        named ??
        (term.object === "cup"
          ? (snapshot.added ?? []).find(
              (object) => object.primitive === "asset-glass" || object.role === "cup",
            )
          : null);
      const value = host?.material?.[key];
      return typeof value === "number" ? value : NaN;
    }
    case "material.assigned":
      return (snapshot.added ?? []).filter((object) => object.material).length;
    case "material.matches": {
      const object = snapshotObject(snapshot, term.object);
      const material = object?.material;
      if (!material || object.renderVisible === false) return 0;
      return Number(Object.entries(term.parameters).every(([key, { min, max }]) =>
        Number.isFinite(material[key]) && material[key] >= (min ?? 0) && material[key] <= (max ?? 1)
      ));
    }
    case "material.distinct": {
      const materials = term.of.map((role) => snapshotObject(snapshot, role)?.material);
      return new Set(materials.filter(Boolean).map(({ value, roughness, metallic, transmission }) =>
        [value, roughness, metallic, transmission].join("/")
      )).size;
    }
    case "pair.contact":
    case "pair.verticalOverlap": {
      const [upper, lower] = term.of;
      const [a, b] = [upper, lower].map((role) => {
        const corners = worldCorners(need(snapshot, role), bounds(role));
        return [0, 1, 2].map((axis) => {
          const values = corners.map((corner) => corner[axis]);
          return [Math.min(...values), Math.max(...values)];
        });
      });
      if (name === "pair.verticalOverlap") return b[2][1] - a[2][0];
      const gap = (axis) => Math.max(0, a[axis][0] - b[axis][1], b[axis][0] - a[axis][1]);
      return Math.hypot(gap(0), gap(1), a[2][0] - b[2][1]);
    }
    case "pair.axisAligned": {
      const [a, b] = term.of.map((role) => need(snapshot, role).location);
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    }
    case "object.proportion": {
      const obj = need(snapshot, term.object);
      const box = bounds(term.object);
      const half =
        box?.radius !== undefined
          ? [box.radius, box.radius, box.radius]
          : (box?.halfExtents ?? [0.5, 0.5, 0.5]);
      const dimensions =
        obj.dimensions ?? half.map((value, i) => 2 * value * Math.abs(obj.scale[i]));
      const [a, b] = (term.axes ?? ["z", "x"]).map(
        (axis) => dimensions[["x", "y", "z"].indexOf(axis)],
      );
      return b > 0 ? a / b : NaN;
    }
    case "shadowTip.x":
    case "shadowTip.y": {
      const obj = need(snapshot, term.object);
      const tip = shadowTip(obj, bounds(term.object), need(snapshot, term.light).location, planeZ);
      if (!tip) throw new Error("影子尖不存在：灯与角点同高");
      return name.endsWith("x") ? tip[0] : tip[1];
    }
    case "shadowLength": {
      const obj = need(snapshot, term.object);
      const tip = shadowTip(obj, bounds(term.object), need(snapshot, term.light).location, planeZ);
      return Math.hypot(tip[0] - obj.location[0], tip[1] - obj.location[1]);
    }
    case "key.azimuth":
    case "key.elevation": {
      const lightId = scoredLightId(snapshot, term.light);
      const light = lightObject(snapshot, lightId);
      if (!light) throw new MissingObject(lightId);
      const { azimuth, elevation } = azimuthElevation(
        light.location,
        worldPlacement(snapshot, term.subject).location,
        need(snapshot, term.camera ?? "camera-main"),
      );
      return name.endsWith("azimuth") ? azimuth : elevation;
    }
    case "keyFillRatio":
      return (
        lightEnergy(snapshot, term.key ?? "key-light") /
        lightEnergy(snapshot, term.fill ?? "fill-light")
      );
    case "sphereLit":
      return litRatio(
        need(snapshot, term.object).location,
        need(snapshot, term.light).location,
        need(snapshot, term.camera ?? "camera-main").location,
      );
    default:
      throw new Error(`未知可判分量 ${name}`);
  }
}

/** ---------- 计分 ---------- */

/** 差距 d 经 full / zero 线性折算为 0–1 命中度。 */
export function falloff(d, full, zero) {
  if (d <= full) return 1;
  if (d >= zero) return 0;
  return clamp01(1 - (d - full) / (zero - full));
}

/**
 * 单项差距。三种 kind：
 *   coverage    格子被影子盖住的比例；d = 1 - 覆盖率
 *   band        可判分量落在 [target-tol, target+tol] 内为满命中，超出后线性衰减
 *   tipDistance 影子尖到定点（或矩形中心）的世界距离
 */
export function termDistance(term, ctx) {
  switch (term.kind) {
    case "coverage": {
      const cov = tileCoverage(
        need(ctx.snapshot, term.object),
        ctx.scene.objects[term.object]?.bounds,
        need(ctx.snapshot, term.light).location,
        term.rect,
        ctx.scene.groundPlaneZ ?? 0,
      );
      return { d: 1 - cov, value: round(cov) };
    }
    case "band": {
      const v = quantity(term.quantity, term, ctx);
      if (!Number.isFinite(v)) return { d: Infinity, value: null };
      const dev =
        term.scale === "log2" ? Math.abs(Math.log2(v / term.target)) : Math.abs(v - term.target);
      const d = Math.max(0, dev - (term.tol ?? 0));
      return {
        d,
        value: round(v),
        direction: d > 0 ? (v < term.target ? "low" : "high") : undefined,
      };
    }
    case "atLeast": {
      // 意图可以只给一端，也可以同时限制两端。
      const v = quantity(term.quantity, term, ctx);
      if (!Number.isFinite(v)) return { d: Infinity, value: null };
      const below = term.min === undefined ? 0 : Math.max(0, term.min - v);
      const above = term.max === undefined ? 0 : Math.max(0, v - term.max);
      return {
        d: Math.max(below, above),
        value: round(v),
        direction: below > 0 ? "low" : above > 0 ? "high" : undefined,
      };
    }
    case "tipDistance": {
      const tip = shadowTip(
        need(ctx.snapshot, term.object),
        ctx.scene.objects[term.object]?.bounds,
        need(ctx.snapshot, term.light).location,
        ctx.scene.groundPlaneZ ?? 0,
      );
      return {
        d: Math.hypot(tip[0] - term.point[0], tip[1] - term.point[1]),
        value: [round(tip[0], 2), round(tip[1], 2)],
      };
    }
    default:
      throw new Error(`未知判分项 ${term.kind}`);
  }
}

function termRoles(term, subjects) {
  const { quantity: name = "" } = term;
  const usesCamera = /^(frame\.|view\.|depth\.|camera\.|key\.(azimuth|elevation)$|sphereLit$)/.test(
    name,
  );
  return [
    term.object,
    term.subject,
    term.light,
    term.camera,
    term.key,
    term.fill,
    ...(usesCamera && !term.camera ? ["camera-main"] : []),
    ...(term.of ?? []),
    ...(term.subjects ??
      (/^(views\.|frame\.)/.test(name) && !term.of
        ? (subjects ?? ["shape-cube", "shape-sphere"])
        : [])),
    ...(name === "keyFillRatio" ? [term.key ?? "key-light", term.fill ?? "fill-light"] : []),
  ];
}

function termsForIntent(level, intentId) {
  if (intentId === undefined) return level.scoring.terms;
  const groups = Array.isArray(level.intents) ? level.intents : [level.intents];
  const selected = Array.isArray(intentId) ? intentId : [intentId];
  if (selected.length !== groups.length) throw new Error("每组意图须选一项");
  const overrides = new Map();
  for (const [index, group] of groups.entries()) {
    const option = group?.options.find((item) => item.id === selected[index]);
    if (!option) throw new Error(`当前关卡没有意图 ${selected[index]}`);
    for (const [id, patch] of Object.entries(option.overrides)) {
      overrides.set(id, { ...overrides.get(id), ...patch });
    }
  }
  return level.scoring.terms.map((term) => {
    const patch = overrides.get(term.id);
    if (!patch) return term;
    if (term.kind === "atLeast" && (patch.min !== undefined || patch.max !== undefined)) {
      return { ...term, min: undefined, max: undefined, ...patch };
    }
    return { ...term, ...patch };
  });
}

/** 单关判分。 */
export function scoreLevel(level, snapshot, { initialSnapshot, pointShadow, intentId, stepId } = {}) {
  if (level.id === "space-05-finish" && intentId === undefined) {
    const aspect = snapshot.cameras?.["camera-main"]?.aspect;
    intentId = aspect < 1 ? "portrait" : "landscape";
  }
  const subjects = level.setup?.objects?.map(({ role }) => role);
  const ctx = {
    snapshot,
    pointShadow,
    scene: level.scene ?? { groundPlaneZ: 0, objects: {} },
    subjects: subjects?.length ? subjects : undefined,
  };
  let scoringTerms = termsForIntent(level, intentId);
  if (stepId !== undefined) {
    const step = (level.steps ?? []).find((item) => item.id === stepId);
    if (!step) throw new Error(`当前关卡没有步骤 ${stepId}`);
    const ids = new Set(step.terms ?? []);
    scoringTerms = scoringTerms.filter((term) => ids.has(term.id));
  } else {
    scoringTerms = scoringTerms.filter((term) => !term.stepOnly);
  }
  const adjust = level.adjust ? checkAdjust(level, snapshot, initialSnapshot) : undefined;
  if (!scoringTerms.length && level.setup) {
    const setup = checkSetup(level.setup, snapshot);
    const passed = setup.passed && (adjust?.passed ?? true);
    return {
      levelId: level.id,
      score: Number(passed),
      passed,
      hardOk: passed,
      stars: passed ? level.scoring.stars.length : 0,
      terms: [],
      setup,
      ...(adjust ? { adjust } : {}),
    };
  }
  if (
    !scoringTerms.length &&
    stepId === undefined &&
    level.scoring.terms.some((term) => term.stepOnly)
  ) {
    const passed = adjust?.passed ?? false;
    return {
      levelId: level.id,
      score: Number(passed),
      passed,
      hardOk: passed,
      stars: passed ? level.scoring.stars.length : 0,
      terms: [],
      ...(adjust ? { adjust } : {}),
    };
  }
  const terms = scoringTerms.map((term) => {
    let reasons = [];
    if (adjust?.issues.length) {
      const roles = termRoles(term, ctx.subjects);
      reasons = adjust.issues.filter((issue) => roles.includes(issue.role));
    }
    let metric = { d: Infinity, value: null };
    try {
      metric = termDistance(term, ctx);
    } catch (error) {
      if (!(error instanceof MissingObject)) throw error;
      const displayRole = ["subject-cube", "perspective-box"].includes(error.role)
        ? ROLE_LABELS[error.role]
        : error.role;
      if (!reasons.some((issue) => issue.role === displayRole)) {
        const missingDetail = error.message;
        reasons.push({
          role: displayRole,
          code: "object_missing",
          reason: missingDetail,
          detail: missingDetail,
        });
      }
    }
    const { d, value } = metric;
    const profile =
      term.quantity === "mesh.profile"
        ? profileDifference(snapshotObject(snapshot, term.object)?.mesh, term.profile)
        : null;
    const direction =
      metric.direction ??
      (d > 0 && term.kind === "coverage"
        ? "low"
        : d > 0 && term.kind === "tipDistance"
          ? "high"
          : undefined);
    const hit = reasons.length ? 0 : falloff(d, term.full ?? 0, term.zero ?? 1);
    const missingDetail = reasons.find((issue) => issue.code === "object_missing")?.detail;
    const resolvedAdvice =
      missingDetail ?? (term.advice && direction ? term.advice[direction] : undefined) ??
      (value === null ? term.advice?.missing : undefined) ??
      (hit < 1 ? term.advice?.default ?? reasons[0]?.detail : undefined);
    return {
      id: term.id,
      label: term.label,
      kind: term.kind,
      weight: term.weight,
      hard: Boolean(term.hard),
      value,
      distance: Number.isFinite(d) ? round(d) : null,
      ...(Number.isFinite(d) &&
      /^(pair\.(contact|axisAligned)|mesh\.(profile|dimensions)|object\.location|group\.fit)$/.test(
        term.quantity ?? "",
      )
        ? { deltaCm: round(d * 100, 2) }
        : {}),
      hit: round(hit, 4),
      ...(reasons.length ? { reasons } : {}),
      ...(profile ? { profile } : {}),
      ...(direction && (term.advice || intentId !== undefined) ? { direction } : {}),
      ...(resolvedAdvice ? { advice: resolvedAdvice } : {}),
      ...(missingDetail ? { reason: missingDetail, detail: missingDetail } : {}),
    };
  });
  const wsum = terms.reduce((s, t) => s + t.weight, 0);
  const weightedTotal = wsum ? terms.reduce((s, t) => s + t.weight * t.hit, 0) / wsum : 0;
  // A check with no score weight protects the exercise without raising its existing scores.
  const total = Math.min(weightedTotal, ...terms.filter((t) => t.hard && t.weight === 0).map((t) => t.hit));
  const floor = level.scoring.hardFloor ?? 0.6;
  const hardOk = terms.every((t) => !t.hard || t.hit >= floor);
  const passed = total >= level.scoring.passScore && hardOk && (adjust?.passed ?? true);
  const stars = passed ? level.scoring.stars.filter((s) => total >= s.minScore).length : 0;
  return {
    levelId: level.id,
    score: round(total, 4),
    passed,
    hardOk,
    stars,
    terms,
    ...(adjust ? { adjust } : {}),
    ...(intentId === undefined ? {} : { intentId }),
  };
}

/** ---------- 自检 ---------- */

const BASE = {
  objects: {
    "camera-main": {
      location: [1.3, -9.4, 4.3],
      rotationQuaternion: [0.82169, 0.56479, 0.0433, 0.063],
      scale: [1, 1, 1],
    },
    "shape-cube": {
      location: [-2, 0.7, 0.8],
      rotationQuaternion: [1, 0, 0, 0],
      scale: [0.8, 0.8, 0.8],
    },
    "shape-sphere": {
      location: [0.55, 0.15, 1.0],
      rotationQuaternion: [1, 0, 0, 0],
      scale: [1, 1, 1],
    },
    "key-light": {
      location: [-3, -3.2, 4.9],
      rotationQuaternion: [0.85942, 0.3552, -0.14046, -0.33986],
      scale: [1, 1, 1],
      light: { energy: 1320, size: 1.2 },
    },
    "fill-light": {
      location: [2, -2, 4.8],
      rotationQuaternion: [0.89133, 0.24308, 0.10069, 0.3692],
      scale: [1, 1, 1],
      light: { energy: 130, size: 4 },
    },
  },
};

function selfTest() {
  const failures = [];
  const check = (name, cond, detail) => {
    if (!cond) failures.push(`${name} → ${detail}`);
  };

  // 投影：立方体底面角点投影后不动；顶面角点按 t 放大
  const p0 = projectToPlane([-2.8, -0.1, 0], [-3, -3.2, 4.9]);
  check(
    "底面角点不动",
    Math.abs(p0[0] + 2.8) < 1e-9 && Math.abs(p0[1] + 0.1) < 1e-9,
    JSON.stringify(p0),
  );
  const p1 = projectToPlane([-2.8, -0.1, 1.6], [-3, -3.2, 4.9]);
  const t = 4.9 / (4.9 - 1.6);
  check(
    "顶面角点按 t 投影",
    Math.abs(p1[0] - (-3 + t * 0.2)) < 1e-9 && Math.abs(p1[1] - (-3.2 + t * 3.1)) < 1e-9,
    JSON.stringify(p1),
  );

  // 影子多边形面积应大于等于底面投影面积
  const poly = shadowPolygon(
    BASE.objects["shape-cube"],
    { halfExtents: [1, 1, 1] },
    [-3, -3.2, 4.9],
  );
  check("影子多边形顶点数 ≥ 4", poly.length >= 4, String(poly.length));
  check("影子面积 > 底面", polygonArea(poly) > 1.6 * 1.6, String(polygonArea(poly)));

  // 覆盖率：整块影子里的格子应满分，远处格子应 0
  const inside = tileCoverage(
    BASE.objects["shape-cube"],
    { halfExtents: [1, 1, 1] },
    [-3, -3.2, 4.9],
    {
      center: [-1.0, 2.4],
      size: [1.0, 0.9],
    },
  );
  check("格子在影子内 cover=1", Math.abs(inside - 1) < 1e-9, String(inside));
  const outside = tileCoverage(
    BASE.objects["shape-cube"],
    { halfExtents: [1, 1, 1] },
    [-3, -3.2, 4.9],
    {
      center: [3.0, -1.0],
      size: [1.0, 1.0],
    },
  );
  check("格子在影子外 cover=0", outside === 0, String(outside));

  // 方位角：出厂状态主光在画面左侧
  const base = { ...BASE, objects: { ...BASE.objects } };
  const az = azimuthElevation(
    base.objects["key-light"].location,
    base.objects["shape-cube"].location,
    base.objects["camera-main"],
  );
  check("出厂方位角为负（画面左）", az.azimuth < 0 && az.azimuth > -30, JSON.stringify(az));
  check("出厂仰角约 45°", Math.abs(az.elevation - 45.5) < 1, JSON.stringify(az));

  // 受光比例：灯与相机同向时为 1
  const front = litRatio([0, 0, 1], [0.01, 0.01, 30], [0, 0, 10]);
  check("正面受光接近 1", front > 0.99, String(front));
  const back = litRatio([0, 0, 1], [0, 0, -30], [0, 0, 10]);
  check("背面受光接近 0", back < 0.01, String(back));

  // 归一化与裁剪：影子裁到格子后面积不超过格子
  const clipped = clipToRect(poly, { center: [-1.0, 2.4], size: [1.0, 0.9] });
  check(
    "裁剪面积 ≤ 格子面积",
    polygonArea(clipped) <= 1.0 * 0.9 + 1e-9,
    String(polygonArea(clipped)),
  );

  if (failures.length > 0) {
    console.error(`自检失败 ${failures.length} 项：`);
    for (const f of failures) console.error("  -", f);
    process.exitCode = 1;
  } else {
    console.log("自检通过：8 项几何与判分断言");
  }
}

// 浏览器包也会 import 这个模块。命令行入口不能在加载时碰 process 或 node: 内置模块。
const runningInNode = typeof process !== "undefined" && Array.isArray(process.argv);
if (runningInNode) {
  const { fileURLToPath } = await import("node:url");
  const { resolve } = await import("node:path");
  const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  const args = isMain ? process.argv.slice(2) : [];
  if (args[0] === "--self-test") {
    selfTest();
  } else if (args.length === 2) {
    const { readFileSync } = await import("node:fs");
    const levels = JSON.parse(readFileSync(args[0], "utf8"));
    const snapshot = JSON.parse(readFileSync(args[1], "utf8"));
    for (const level of levels.levels) {
      const r = scoreLevel(level, snapshot);
      console.log(`${level.id.padEnd(22)} score=${r.score} passed=${r.passed} stars=${r.stars}`);
      for (const t of r.terms)
        console.log(`   ${t.id.padEnd(14)} hit=${t.hit} value=${JSON.stringify(t.value)}`);
    }
  }
}
