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

import { checkAdjust, checkSetup, DEGREES, fromEulerDeg, snapshotObject } from "./score-placement.mjs";
import { meshQuantity, profileDifference } from "./score-mesh.mjs";

import {
  azimuthElevation, cameraBasis, clamp01, dot, halfExtents, litRatio, norm, planarDistance,
  projectToFrame, rotate, shadowTip, sub, tileCoverage,
  viewsFramed, viewsMinSeparation, worldCorners,
} from "./score-geometry.mjs";

export { checkAdjust, checkSetup };
export {
  azimuthElevation, cameraBasis, clipToRect, litRatio, polygonArea, projectToFrame, projectToPlane, rotate,
  shadowPolygon, shadowTip, tileCoverage, viewsFramed, viewsMinSeparation, worldCorners, convexHull, viewEye,
} from "./score-geometry.mjs";

const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const MAIN_CAMERA = "camera-main";
const DEFAULT_SUBJECTS = ["shape-cube", "shape-sphere"];
const cameraIdOf = (term) => term.camera ?? MAIN_CAMERA;
const within = (value, min, max) => value >= min && value <= max;
const span = (low, high) => Math.max(0, Math.min(high, 1) - Math.max(low, 0));
const rangeOverlap = (aMin, aMax, bMin, bMax) =>
  span(Math.max(aMin, bMin), Math.min(aMax, bMax));
const outOfFrame = ({ behind, minU, minV, maxU, maxV }) =>
  behind || minU < 0 || minV < 0 || maxU > 1 || maxV > 1;
const angleBetween = (a, b) =>
  Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) * DEGREES;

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

/** 取景类可判分量；`views.*` 由学生「拍一张」的观察算，`frame.*` 由相机投影算。 */
export function frameQuantity(name, term, ctx) {
  const { snapshot, scene } = ctx;
  const subjects = term.subjects ?? ctx.subjects ?? DEFAULT_SUBJECTS;
  const camera = cameraIdOf(term);
  if (name === "frame.clearSubjects") {
    return Number(subjects.every((role) => !subjectObstructed(snapshot, scene, subjects, role, camera)));
  }
  if (name === "frame.overlap") {
    const [front, back] = term.of;
    const a = subjectFrameBox(snapshot, scene, [front], camera);
    const b = subjectFrameBox(snapshot, scene, [back], camera);
    if ([a, b].some(outOfFrame)) return NaN;
    const view = need(snapshot, camera);
    const { forward } = cameraBasis(view);
    if (dot(sub(worldPlacement(snapshot, back).location, worldPlacement(snapshot, front).location), forward) <= 0) return NaN;
    const backArea = span(b.minU, b.maxU) * span(b.minV, b.maxV);
    const area =
      rangeOverlap(a.minU, a.maxU, b.minU, b.maxU) * rangeOverlap(a.minV, a.maxV, b.minV, b.maxV);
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
  "camera-main", "key-light", "fill-light", "shape-cube", "shape-sphere", "shape-cylinder", "shape-cone",
  "ground", "backdrop", "table", "table-base", "drape", "support", "wall-left", "wall-right", "target-tile", "limit-line",
]);

function isCubeLike(object) {
  return Boolean(object && (object.primitive === "cube" || /立方体|cube|方盒|木箱/i.test(String(object.name ?? "").toLowerCase())));
}

function normalizeAddedObject(item) {
  const box = item.tableBounds ?? item.bounds;
  const hasFullBox = Array.isArray(box?.min) && box.min.length === 3 && Array.isArray(box?.max) && box.max.length === 3;
  const rawLoc = item.tableLocation ?? item.location;
  const originOutsideBox =
    hasFullBox &&
    Array.isArray(rawLoc) &&
    rawLoc.length === 3 &&
    [0, 1, 2].some((axis) => rawLoc[axis] < box.min[axis] - 1e-4 || rawLoc[axis] > box.max[axis] + 1e-4);
  const originAtZero = Array.isArray(rawLoc) && rawLoc.length === 3 && Math.hypot(...rawLoc) < 1e-4;
  const center =
    hasFullBox && originAtZero && originOutsideBox
      ? [0, 1, 2].map((axis) => (box.min[axis] + box.max[axis]) / 2)
      : null;
  return {
    ...item,
    location: center ?? rawLoc,
    scale: item.scale ?? [1, 1, 1],
    rotationQuaternion:
      item.rotationQuaternion ?? fromEulerDeg(item.rotationDeg ?? [0, 0, 0]),
  };
}

function resolveObject(snapshot, id) {
  const direct = snapshotObject(snapshot, id);
  if (direct) return direct;
  if (id !== "subject-cube") return undefined;
  const candidate = snapshot.added?.find(isCubeLike) ?? snapshot.outside?.find(isCubeLike);
  if (candidate) return normalizeAddedObject(candidate);
  const entry = Object.entries(snapshot.objects ?? {}).find(([key, value]) =>
    !STATIC_OBJECT_KEYS.has(key) && value && isCubeLike({ ...value, name: value.name ?? key }),
  );
  return entry && normalizeAddedObject(entry[1]);
}

const recoveryAdvice = new Map([
  ["subject-cube", "画面里找不到练习方盒了，请在 Blender 按 Ctrl+Z 撤销删除，或点『重新开始这个练习』恢复方盒"],
  ["perspective-box", "画面里找不到建筑方盒。请在 Blender 按 Ctrl+Z 撤销删除，或点「重新开始这个练习」恢复方盒模型"],
]);

class MissingObject extends Error {
  constructor(role, message) {
    super(message ?? recoveryAdvice.get(role) ?? `场景里还没有${ROLE_LABELS[role] ?? role}，请先添加或打开本关练习。`);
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
  return numberOrNaN(snapshot.objects?.[id]?.light?.energy);
}

const ROOM_LIGHT_IDS = new Set(["key-light", "fill-light"]);

/** 真实光源关：学生新加了灯就读那盏，否则退回主光。 */
function scoredLightId(snapshot, requested) {
  if (requested && requested !== "student-or-key") return requested;
  return Object.keys(snapshot.lights ?? {}).find(id => !ROOM_LIGHT_IDS.has(id)) ?? "key-light";
}

function lightObject(snapshot, id) {
  const placed = snapshotObject(snapshot, id);
  if (placed?.location) return placed;
  const record = snapshot.lights?.[id];
  if (!Array.isArray(record?.location)) return placed ?? null;
  return { location: record.location, ...defaultTransform() };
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

const defaultTransform = () => ({ rotationQuaternion: [1, 0, 0, 0], scale: [1, 1, 1] });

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
    const obj = (next.objects[id] ??= defaultTransform());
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

function unassignedParts(snapshot, primitives) {
  const kinds = new Set(primitives ?? ["cube", "uv_sphere", "cylinder", "cone"]);
  return (snapshot.added ?? []).filter((object) => kinds.has(object.primitive)
    && object.role == null && object.renderVisible !== false);
}

function structurePart(snapshot, role) {
  const label = ROLE_LABELS[role];
  if (snapshot.outside?.some(item => item.role === role))
    throw new MissingObject(role, label + "超出台面范围，用 G 移回台面或按 S 缩小。");
  const matches = snapshot.added?.filter(item => item.role === role) ?? [];
  if (matches.length !== 1 || matches[0].renderVisible === false)
    throw new MissingObject(role, "请在大纲视图里确认有一个可见的" + label + "。");
  return normalizeAddedObject(matches[0]);
}

function tableBounds(object) {
  if (object.tableBounds?.min && object.tableBounds?.max) return object.tableBounds;
  const corners = worldCorners(object);
  return {
    min: [0, 1, 2].map(axis => Math.min(...corners.map(point => point[axis]))),
    max: [0, 1, 2].map(axis => Math.max(...corners.map(point => point[axis]))),
  };
}

function structureGroupBounds(snapshot) {
  const parts = unassignedParts(snapshot).map(part => tableBounds(normalizeAddedObject(part)));
  if (!parts.length) return null;
  return {
    min: [0, 1, 2].map(axis => Math.min(...parts.map(part => part.min[axis]))),
    max: [0, 1, 2].map(axis => Math.max(...parts.map(part => part.max[axis]))),
  };
}

const cameraReadback = (snapshot, term) => snapshot.cameras?.[cameraIdOf(term)];
const selectedLight = (snapshot, term) => snapshot.lights?.[scoredLightId(snapshot, term.light ?? term.object)];
const numberOrNaN = (value) => typeof value === "number" ? value : NaN;

const relativeAxis = [0, 1, 2];
const rangeOnAxes = (getValues) => relativeAxis.map(axis => {
  const values = getValues(axis);
  return [Math.min(...values), Math.max(...values)];
});
const projectedShadowTip = (term, { snapshot, bounds, planeZ }, object) =>
  shadowTip(object, bounds(term.object), need(snapshot, term.light).location, planeZ);

const viewportMode =
  (mode, requireObject = false) =>
  (term, { snapshot }) => {
    if (requireObject && term.object) need(snapshot, term.object);
    return Number(snapshot.viewport === mode);
  };

function pairContact(term, { snapshot, bounds, name }) {
  const [upper, lower] = term.of;
  const [a, b] = [upper, lower].map(role => {
    const corners = worldCorners(need(snapshot, role), bounds(role));
    return rangeOnAxes(axis => corners.map(corner => corner[axis]));
  });
  const vertical = b[2][1] - a[2][0];
  if (name === "pair.verticalOverlap") return vertical;
  const gap = axis => Math.max(0, a[axis][0] - b[axis][1], b[axis][0] - a[axis][1]);
  return Math.hypot(gap(0), gap(1), -vertical);
}

function placementPart(snapshot, guide, role) {
  const target = guide.objects.find((item) => item.role === role);
  const name = role === "subject-sphere" ? "经纬球" : "立方体";
  const visibleAdded = (snapshot.added ?? []).filter((item) => item.renderVisible !== false);
  const sameKind = visibleAdded.filter((item) => item.primitive === target.primitive);
  if (sameKind.length > 1)
    throw new MissingObject(role, `请只留一个${name}。`);
  const byRole = visibleAdded.find((item) => item.role === role);
  if (byRole) {
    if (byRole.primitive && byRole.primitive !== target.primitive)
      throw new MissingObject(role, `请使用正确的${name}几何体，不要用其他形体替代。`);
    return normalizeAddedObject(byRole);
  }
  if (sameKind.length === 1) return normalizeAddedObject(sameKind[0]);
  const outside = (snapshot.outside ?? []).filter((item) => item.role === role || item.primitive === target.primitive);
  if (outside.length)
    throw new MissingObject(role, `${name}太大或偏出了台面，按 S 缩小或用 G 移回台面。`);
  throw new MissingObject(role, `请保留一个可见的${name}。需要新建时按 Shift+A，在「网格」中选${name}。`);
}

function worldSpanDimensions(actual) {
  if (
    Array.isArray(actual.dimensions) &&
    actual.dimensions.length === 3 &&
    actual.dimensions.every((v) => typeof v === "number" && Number.isFinite(v) && v > 1e-6)
  ) {
    return actual.dimensions;
  }
  const box = actual.tableBounds ?? actual.bounds;
  if (box?.min && box?.max) {
    return [0, 1, 2].map((axis) => Math.max(0, box.max[axis] - box.min[axis]));
  }
  return actual.dimensions;
}

// 轮廓来自开练时下发的同一份配置，数值以台面中心为原点。
const quantities = {
  "object.guideShape": (term, ctx) => {
    const target = ctx.lampGuide.objects.find(item => item.role === term.object);
    const label = ROLE_LABELS[term.object];
    const sameKind = obj => obj.primitive === target.primitive;
    const visibleSameKind = (ctx.snapshot.added ?? []).filter(obj => obj.renderVisible !== false && sameKind(obj));
    if (visibleSameKind.length > 1)
      throw new MissingObject(term.object, "找到多个同类部件，请只保留一个" + label + "。");
    const actual = resolveObject(ctx.snapshot, term.object);
    if (!actual) {
      if (ctx.snapshot.outside?.some(obj => obj.role === term.object || sameKind(obj)))
        throw new MissingObject(term.object, label + "超出台面范围，按 S 缩小或用 G 移回台面。");
      throw new MissingObject(term.object, "请确认" + label + "在台面内并保持可见。");
    }
    if (actual.renderVisible === false)
      throw new MissingObject(term.object, "请确认" + label + "保持可见。");
    if (target.primitive && actual.primitive && actual.primitive !== target.primitive)
      throw new MissingObject(term.object, label + "需要使用正确的几何体，不能用其他形体替代。");
    // 只有上下不对称的圆锥灯罩需校验直立朝向，避免倒扣；对称底座与灯杆允许等效旋转。
    if (target.primitive === "cone" && rotate(actual.rotationQuaternion, [0, 0, 1])[2] < .995) return 1;
    const dims = worldSpanDimensions(actual);
    return Math.max(...target.dimensions.map((size, i) => Math.abs(dims[i] / size - 1)));
  },
  "object.placementShape": (term, { snapshot, sceneGuide }) => {
    const target = sceneGuide.objects.find((item) => item.role === term.object);
    const actual = placementPart(snapshot, sceneGuide, term.object);
    const dimensions = worldSpanDimensions(actual);
    if (Math.max(...dimensions) / Math.min(...dimensions) > term.maxAspect) return 1;
    return Math.max(...target.dimensions.map((size, i) => Math.abs(dimensions[i] / size - 1)));
  },
  "object.structureShape": (term, { snapshot, sceneGuide }) => {
    const target = sceneGuide.objects.find(item => item.role === term.object);
    const actual = structurePart(snapshot, term.object);
    if (rotate(actual.rotationQuaternion, [0, 0, 1])[2] < .985) return 1;
    return Math.max(...target.dimensions.map((size, axis) => Math.abs(actual.dimensions[axis] / size - 1)));
  },
  "object.guideRadius": (term, ctx) => {
    if (ctx.sceneGuide?.kind === "placement") {
      const target = ctx.sceneGuide.objects.find((item) => item.role === term.object);
      const object = placementPart(ctx.snapshot, ctx.sceneGuide, term.object);
      return planarDistance(object.location, target.location) / target.radius;
    }
    if (ctx.sceneGuide?.kind === "structure") {
      const target = ctx.sceneGuide.objects.find(item => item.role === term.object);
      return planarDistance(structurePart(ctx.snapshot, term.object).location, target.location) / target.radius;
    }
    const target = ctx.lampGuide.objects.find(item => item.role === term.object);
    return planarDistance(need(ctx.snapshot, term.object).location, target.location) / ctx.lampGuide.radius;
  },
  "pair.primitiveClearance": (term, { snapshot, sceneGuide }) => {
    const [box, sphere] = term.of.map((role) => placementPart(snapshot, sceneGuide, role));
    // Measure clearance to the oriented cube, using the near-sphere's largest radius.
    const [w, x, y, z] = box.rotationQuaternion;
    const center = rotate([w, -x, -y, -z], sub(sphere.location, box.location));
    const gap = center.map((value, i) => Math.max(0, Math.abs(value) - box.dimensions[i] / 2));
    return Math.hypot(...gap) - Math.max(...sphere.dimensions) / 2;
  },
  "object.bottomHeight": (term, { snapshot }) => {
    const obj = need(snapshot, term.object);
    return obj.tableBounds?.min[2] ?? Math.min(...worldCorners(obj).map(point => point[2]));
  },
  "depth.order": (term, { snapshot }) => {
    const camera = need(snapshot, cameraIdOf(term));
    const { forward } = cameraBasis(camera);
    const distances = term.of.map((role) =>
      dot(sub(worldPlacement(snapshot, role).location, camera.location), forward),
    );
    return Number(
      distances.every(
        (value, index) => value > 0 && (index === 0 || value > distances[index - 1] + (term.minGap ?? 1e-6)),
      ),
    );
  },
  "view.faceAngle": (term, { snapshot }) => {
    const camera = need(snapshot, cameraIdOf(term));
    const obj = need(snapshot, term.object);
    const face = rotate(obj.rotationQuaternion, [0, -1, 0]);
    const direction = sub(camera.location, obj.location);
    if (Math.hypot(...face.slice(0, 2)) < 1e-6 || Math.hypot(...direction.slice(0, 2)) < 1e-6) {
      return NaN;
    }
    return angleBetween([face[0], face[1], 0], [direction[0], direction[1], 0]);
  },
  "camera.pitch": (term, { snapshot }) => {
    if (term.object) need(snapshot, term.object);
    const {
      forward: [x, y, z],
    } = cameraBasis(need(snapshot, cameraIdOf(term)));
    return Math.atan2(-z, Math.hypot(x, y)) * DEGREES;
  },
  "view.verticalPoint": (term, { snapshot }) => {
    need(snapshot, term.object);
    if (snapshot.viewport !== "PERSP" || !snapshot.viewportRotation) return NaN;
    const down = rotate(snapshot.viewportRotation, [0, 0, -1])[2] < 0;
    return Number(down && snapshot.verticalPointVisible === true);
  },
  "view.buildingInFrame": (term, { snapshot }) => {
    need(snapshot, term.object);
    return Number(snapshot.perspectiveSubjectVisible === true);
  },
  "view.orthographic": viewportMode("ORTHO", true),
  "view.subjectVisible": (term, { snapshot }) => {
    need(snapshot, term.object);
    return snapshot.orthographicSubjectVisible === undefined ? NaN : Number(snapshot.orthographicSubjectVisible);
  },
  "view.camera": viewportMode("CAMERA"),
  "view.cardinal": (term, { snapshot }) => snapshot.viewportCardinal === (term.cardinal ?? "front") ? 1 : 0,
  "view.wallRightHidden": (_term, { snapshot }) => {
    const visible = snapshot.studioObservation?.wallRightVisible;
    return typeof visible === "boolean" ? Number(!visible) : NaN;
  },
  "camera.aspect": (term, { snapshot }) => numberOrNaN(cameraReadback(snapshot, term)?.aspect),
  "camera.align": (_term, { snapshot }) => numberOrNaN(snapshot.cameraAlignDeg),
  "camera.dofEnabled": (term, { snapshot }) => cameraReadback(snapshot, term)?.dof?.enabled ? 1 : 0,
  "camera.aperture": (term, { snapshot }) => numberOrNaN(cameraReadback(snapshot, term)?.dof?.aperture),
  "camera.focus": (term, { snapshot }) => Number(cameraReadback(snapshot, term)?.dof?.focus === term.focus),
  "object.parent": (term, { snapshot }) => Number(need(snapshot, term.object).parent === term.parent),
  "object.location": (term, { snapshot }) => {
    const obj = need(snapshot, term.object);
    if (!Array.isArray(obj.location) || !Array.isArray(term.location)) return NaN;
    return Math.max(
      ...obj.location.map((value, index) => Math.abs(value - term.location[index])),
    );
  },
  "object.tableBottom": (term, { snapshot, sceneGuide }) => {
    if (sceneGuide?.kind === "placement")
      return placementPart(snapshot, sceneGuide, term.object).tableBounds?.min?.[2] ?? NaN;
    if (sceneGuide?.kind === "structure")
      return tableBounds(structurePart(snapshot, term.object)).min[2];
    const object = need(snapshot, term.object);
    if (sceneGuide?.kind === "layers" && object.renderVisible === false)
      throw new MissingObject(term.object, `在大纲视图中显示${ROLE_LABELS[term.object]}，再检查贴台。`);
    return object.tableBounds?.min?.[2] ?? NaN;
  },
  "group.count": (term, { snapshot }) => unassignedParts(snapshot, term.primitives).length,
  "group.guideFit": (_term, { snapshot, sceneGuide }) => {
    const actual = structureGroupBounds(snapshot);
    if (!actual) return 0;
    const target = sceneGuide.objects;
    const body = target.find(item => item.role === "vase-body");
    const size = [0, 1, 2].map(axis =>
      Math.max(...target.map(item => item.location[axis] + item.dimensions[axis] / 2))
      - Math.min(...target.map(item => item.location[axis] - item.dimensions[axis] / 2)));
    const center = actual.min.map((value, axis) => (value + actual.max[axis]) / 2);
    return Number(planarDistance(center, body.location) <= body.radius + 1e-6
      && size.every((value, axis) => Math.abs((actual.max[axis] - actual.min[axis]) / value - 1) <= .35));
  },
  "group.tableBottom": (_term, { snapshot }) => structureGroupBounds(snapshot)?.min[2] ?? NaN,
  "group.vaseShape": (_term, { snapshot }) => {
    const parts = unassignedParts(snapshot, ["uv_sphere", "cylinder", "cone"]);
    return Number(
      parts.some((body) =>
        parts.some((neck) => {
          if (body === neck) return false;
          const [bx, by, bz] = body.tableLocation ?? body.location;
          const [nx, ny, nz] = neck.tableLocation ?? neck.location;
          const [bw, bd, bh] = body.dimensions;
          const [nw, nd, nh] = neck.dimensions;
          const gap = nz - nh / 2 - (bz + bh / 2);
          return (
            nw <= bw * 0.75 &&
            nd <= bd * 0.75 &&
            nz > bz + bh / 3 &&
            Math.abs(nx - bx) <= bw / 4 &&
            Math.abs(ny - by) <= bd / 4 &&
            within(gap, -bh * .30, .005)
          );
        }),
      ),
    );
  },
  "group.fit": (term, { snapshot }) => {
    const parts = unassignedParts(snapshot, term.primitives);
    const asset = (snapshot.added ?? []).find(
      (object) => object.role === term.object,
    ) ?? (snapshot.added ?? []).find(
      (object) => object.primitive === term.object,
    );
    if (!parts.length || !asset?.dimensions || !(asset.tableLocation ?? asset.location)) return NaN;
    const box = (object) => {
      const explicit = object.tableBounds ?? object.bounds;
      if (explicit?.min && explicit?.max) {
        return relativeAxis.map(axis => [explicit.min[axis], explicit.max[axis]]);
      }
      const center = object.tableLocation ?? object.location;
      return relativeAxis.map(axis => [center[axis] - object.dimensions[axis] / 2, center[axis] + object.dimensions[axis] / 2]);
    };
    const boxes = parts.map(box);
    const target = box(asset);
    target[0] = target[0].map((edge) => edge + (term.offsetX ?? 0));
    return Math.max(...target.flatMap(([low, high], axis) => [
      Math.abs(Math.min(...boxes.map((item) => item[axis][0])) - low),
      Math.abs(Math.max(...boxes.map((item) => item[axis][1])) - high),
    ]));
  },
  "light.hardShadow": (_term, { snapshot, pointShadow: previous }) => {
    const hard = previous?.lights?.["key-light"];
    if (!hard || hard.type !== "POINT" || !(hard.energy >= 1 && within(hard.size, 0, 0.02))) return 0;
    const nearVec = (a, b, tol) =>
      Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((v, i) => Math.abs(v - b[i]) <= tol);
    const subject = (state) => state.added?.find((item) => item.role === "subject-cube");
    const a = subject(previous), b = subject(snapshot);
    return Number(
      previous.attemptId === snapshot.attemptId &&
      nearVec(hard.location, snapshot.lights?.["key-light"]?.location, 0.15) &&
      (!a || !b || (nearVec(a.location, b.location, 0.05) && nearVec(a.dimensions, b.dimensions, 0.05)))
    );
  },
  "light.softShadow": (_term, { snapshot }) => {
    const soft = snapshot.lights?.["key-light"];
    return Number(soft?.type === "AREA" && soft.energy >= 1 && soft.size >= 0.25);
  },
  "light.type": (term, { snapshot }) => {
    const record = selectedLight(snapshot, term);
    return { POINT: 0, SUN: 1, SPOT: 2, AREA: 3 }[record?.type] ?? NaN;
  },
  "light.energy": (term, { snapshot }) => lightEnergy(snapshot, scoredLightId(snapshot, term.light ?? term.object)),
  "light.size": (term, { snapshot }) => numberOrNaN(selectedLight(snapshot, term)?.size),
  "light.warmth": (term, { snapshot }) => {
    const color = selectedLight(snapshot, term)?.color;
    return Array.isArray(color) ? color[0] - color[2] : NaN;
  },
  "light.displacement": (term, { snapshot }) => {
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
  },
  "light.aim": (term, { snapshot }) => {
    const lightId = scoredLightId(snapshot, term.light);
    const light = lightObject(snapshot, lightId);
    const forward = snapshot.lights?.[lightId]?.direction;
    if (!light || !forward) return NaN;
    if (snapshot.lights[lightId].type === "POINT") return 0;
    const toSubject = sub(worldPlacement(snapshot, term.subject).location, light.location);
    if (Math.hypot(...toSubject) < 1e-6) return NaN;
    return angleBetween(forward, toSubject);
  },
  "light.fillShare": (term, { snapshot }) => {
    const key = snapshot.lights?.[term.key]?.energy;
    const fill = snapshot.lights?.[term.fill]?.energy;
    return key > 0 && fill >= 0 ? fill / key : NaN;
  },
  ...Object.fromEntries(["value", "roughness", "metallic", "transmission"].map(key => [
    "material." + key, (term, { snapshot }) => {
      const host = snapshotObject(snapshot, term.object) ?? (term.object === "cup"
        ? snapshot.added?.find(object => object.primitive === "asset-glass" || object.role === "cup") : null);
      return numberOrNaN(host?.material?.[key]);
    },
  ])),
  "material.assigned": (_term, { snapshot }) => (snapshot.added ?? []).filter((object) => object.material).length,
  "material.matches": (term, { snapshot }) => {
    const object = snapshotObject(snapshot, term.object);
    const material = object?.material;
    if (!material || object.renderVisible === false) return 0;
    return Number(Object.entries(term.parameters).every(([key, { min, max }]) =>
      Number.isFinite(material[key]) && within(material[key], min ?? 0, max ?? 1)
    ));
  },
  "material.distinct": (term, { snapshot }) => {
    const materials = term.of.map((role) => snapshotObject(snapshot, role)?.material);
    return new Set(materials.filter(Boolean).map(({ value, roughness, metallic, transmission }) =>
      [value, roughness, metallic, transmission].join("/")
    )).size;
  },
  "pair.contact": pairContact,
  "pair.verticalOverlap": pairContact,
  "pair.axisAligned": (term, { snapshot }) => {
    const [a, b] = term.of.map((role) => need(snapshot, role).location);
    return planarDistance(a, b);
  },
  "object.proportion": (term, { snapshot, bounds }) => {
    const obj = need(snapshot, term.object);
    const half = halfExtents(bounds(term.object));
    const dimensions =
      obj.dimensions ?? half.map((value, i) => 2 * value * Math.abs(obj.scale[i]));
    const [a, b] = (term.axes ?? ["z", "x"]).map(
      (axis) => dimensions[["x", "y", "z"].indexOf(axis)],
    );
    return b > 0 ? a / b : NaN;
  },
  ...Object.fromEntries(["x", "y"].map((axis, index) => [
    "shadowTip." + axis, (term, ctx) => {
      const tip = projectedShadowTip(term, ctx, need(ctx.snapshot, term.object));
      if (!tip) throw new Error("影子尖不存在：灯与角点同高");
      return tip[index];
    },
  ])),
  shadowLength: (term, ctx) => {
    const object = need(ctx.snapshot, term.object);
    return planarDistance(projectedShadowTip(term, ctx, object), object.location);
  },
  ...Object.fromEntries(["azimuth", "elevation"].map(axis => [
    "key." + axis, (term, { snapshot }) => {
      const lightId = scoredLightId(snapshot, term.light);
      const light = lightObject(snapshot, lightId);
      if (!light) throw new MissingObject(lightId);
      return azimuthElevation(light.location, worldPlacement(snapshot, term.subject).location,
        need(snapshot, cameraIdOf(term)))[axis];
    },
  ])),
  keyFillRatio: (term, { snapshot }) =>
    lightEnergy(snapshot, term.key ?? "key-light") / lightEnergy(snapshot, term.fill ?? "fill-light"),
  sphereLit: (term, { snapshot }) => litRatio(need(snapshot, term.object).location,
    need(snapshot, term.light).location, need(snapshot, cameraIdOf(term)).location),
};

/**
 * 把配置里的 quantity 名解析成数值。所有量都只由快照数值决定。
 */
export function quantity(name, term, ctx) {
  // 取景类分量（走进画室、构图）单独一组，算法在 frameQuantity 里。
  if (name.startsWith("views.") || name.startsWith("frame.")) {
    return frameQuantity(name, term, ctx);
  }
  const { snapshot, scene } = ctx;
  if (name.startsWith("mesh.")) return meshQuantity(name, term, ctx.sceneGuide?.kind === "structure"
    ? structurePart(snapshot, term.object) : need(snapshot, term.object));
  const safeScene = scene ?? {};
  const bounds = (id) => safeScene.objects?.[id]?.bounds;
  const planeZ = safeScene.groundPlaneZ ?? 0;
  if (!Object.hasOwn(quantities, name)) throw new Error(`未知可判分量 ${name}`);
  const evaluate = quantities[name];
  return evaluate(term, { snapshot, bounds, planeZ, name, lampGuide: ctx.lampGuide, sceneGuide: ctx.sceneGuide, get pointShadow() { return ctx.pointShadow; } });
}

/** ---------- 计分 ---------- */

/** 差距 d 经 full / zero 线性折算为 0–1 命中度。 */
export function falloff(d, full, zero) {
  if (d <= full) return 1;
  if (d >= zero) return 0;
  return clamp01(1 - (d - full) / (zero - full));
}

function shadowInputs(term, { snapshot, scene }) {
  return [need(snapshot, term.object), scene.objects[term.object]?.bounds, need(snapshot, term.light).location];
}

const numericDistance = {
  band(value, { target, tol = 0, scale }) {
    const deviation = scale === "log2" ? Math.abs(Math.log2(value / target)) : Math.abs(value - target);
    const d = Math.max(0, deviation - (tol ?? 0));
    return { d, direction: d > 0 ? (value < target ? "low" : "high") : undefined };
  },
  atLeast(value, { min, max }) {
    const low = min === undefined ? 0 : Math.max(0, min - value);
    const high = max === undefined ? 0 : Math.max(0, value - max);
    return { d: Math.max(low, high), direction: low > 0 ? "low" : high > 0 ? "high" : undefined };
  },
};

/**
 * 单项差距。三种 kind：
 *   coverage    格子被影子盖住的比例；d = 1 - 覆盖率
 *   band        可判分量落在 [target-tol, target+tol] 内为满命中，超出后线性衰减
 *   tipDistance 影子尖到定点（或矩形中心）的世界距离
 */
export function termDistance(term, ctx) {
  switch (term.kind) {
    case "coverage": {
      const [object, bounds, light] = shadowInputs(term, ctx);
      const coverage = tileCoverage(object, bounds, light, term.rect, ctx.scene.groundPlaneZ ?? 0);
      return { d: 1 - coverage, value: round(coverage) };
    }
    case "band":
    case "atLeast": {
      const value = quantity(term.quantity, term, ctx);
      if (!Number.isFinite(value)) return { d: Infinity, value: null };
      const { d, direction } = numericDistance[term.kind](value, term);
      return { d, value: round(value), direction };
    }
    case "tipDistance": {
      const tip = shadowTip(...shadowInputs(term, ctx), ctx.scene.groundPlaneZ ?? 0);
      return {
        d: planarDistance(tip, term.point),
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
        ? (subjects ?? DEFAULT_SUBJECTS)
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
  for (const [index, id] of selected.entries()) {
    const option = groups[index]?.options.find((item) => item.id === id);
    if (!option) throw new Error(`当前关卡没有意图 ${id}`);
    for (const [term, patch] of Object.entries(option.overrides)) {
      overrides.set(term, { ...overrides.get(term), ...patch });
    }
  }
  return level.scoring.terms.map((term) => {
    const patch = overrides.get(term.id);
    const replacesRange = term.kind === "atLeast" && (patch?.min !== undefined || patch?.max !== undefined);
    if (!patch) return term;
    return { ...term, ...(replacesRange && { min: undefined, max: undefined }), ...patch };
  });
}

function termMetric(term, ctx, reasons) {
  try {
    return termDistance(term, ctx);
  } catch (error) {
    if (!(error instanceof MissingObject)) throw error;
    const role = recoveryAdvice.has(error.role) ? ROLE_LABELS[error.role] : error.role;
    if (!reasons.some((issue) => issue.role === role)) {
      reasons.push({ role, code: "object_missing", reason: error.message, detail: error.message });
    }
    return { d: Infinity, value: null };
  }
}

const distanceDirection = new Map([["coverage", "low"], ["tipDistance", "high"]]);
const centimeterQuantity = /^(pair\.(contact|axisAligned)|mesh\.(profile|dimensions)|object\.(location|bottomHeight)|group\.fit)$/;

function evaluateTerm(term, ctx, adjust, intentId) {
  const roles = adjust?.issues.length && termRoles(term, ctx.subjects);
  const reasons = roles ? adjust.issues.filter(({ role }) => roles.includes(role)) : [];
  const metric = termMetric(term, ctx, reasons);
  const { d, value } = metric;
  const profile =
    term.quantity === "mesh.profile"
      ? profileDifference(snapshotObject(ctx.snapshot, term.object)?.mesh, term.profile)
      : null;
  const direction = metric.direction ?? (d > 0 ? distanceDirection.get(term.kind) : undefined);
  const hit = reasons.length ? 0 : falloff(d, term.full ?? 0, term.zero ?? 1);
  const missingDetail = reasons.find((issue) => issue.code === "object_missing")?.detail;
  const { advice } = term;
  const resolvedAdvice = missingDetail ?? (direction && advice?.[direction]) ??
    (value === null ? advice?.missing : undefined) ??
    (hit < 1 ? advice?.default ?? reasons[0]?.detail : undefined);
  return {
    id: term.id,
    label: term.label,
    kind: term.kind,
    weight: term.weight,
    hard: Boolean(term.hard),
    value,
    distance: Number.isFinite(d) ? round(d) : null,
    ...(Number.isFinite(d) && centimeterQuantity.test(term.quantity ?? "")
      ? { deltaCm: round(d * 100, 2) } : {}),
    hit: round(hit, 4),
    ...(reasons.length ? { reasons } : {}),
    ...(profile ? { profile } : {}),
    ...(direction && (advice || intentId !== undefined) ? { direction } : {}),
    ...(resolvedAdvice ? { advice: resolvedAdvice } : {}),
    ...(missingDetail ? { reason: missingDetail, detail: missingDetail } : {}),
  };
}

export function scoreBand(score100) {
  if (score100 === null || !Number.isFinite(score100)) return "ungraded";
  if (score100 >= 90) return "excellent";
  if (score100 >= 75) return "good";
  if (score100 >= 60) return "pass";
  return "below";
}

export function toPercentScore(score) {
  if (score === null || !Number.isFinite(score)) return null;
  return Math.max(0, Math.min(100, Math.round(score * 100)));
}

/** 单关判分。输出 0–1 兼容分与权威百分制（0–100），无法自动评价时不记低分。 */
export function scoreLevel(level, snapshot, { initialSnapshot, pointShadow, intentId, stepId } = {}) {
  if (level.id === "space-05-finish" && intentId === undefined) {
    const aspect = snapshot.cameras?.["camera-main"]?.aspect;
    intentId = aspect < 1 ? "portrait" : "landscape";
  }
  const subjects = level.setup?.objects?.map(({ role }) => role);
  const ctx = {
    snapshot,
    lampGuide: level.lampGuide,
    sceneGuide: level.sceneGuide,
    pointShadow,
    scene: level.scene ?? { groundPlaneZ: 0, objects: {} },
    subjects: subjects?.length ? subjects : undefined,
  };
  const termsForLevel = termsForIntent(level, intentId);
  const step = stepId === undefined ? undefined : level.steps?.find((item) => item.id === stepId);
  if (stepId !== undefined && !step) throw new Error(`当前关卡没有步骤 ${stepId}`);
  const stepTerms = step && new Set(step.terms ?? []);
  const scoringTerms = termsForLevel.filter((term) => stepTerms ? stepTerms.has(term.id) : !term.stepOnly);
  const adjust = level.adjust ? checkAdjust(level, snapshot, initialSnapshot) : undefined;
  if (!scoringTerms.length) {
    const setup = level.setup ? checkSetup(level.setup, snapshot) : undefined;
    if (setup || (stepId === undefined && level.scoring.terms.some((term) => term.stepOnly))) {
      const passed = setup ? setup.passed && (adjust?.passed ?? true) : adjust?.passed ?? false;
      const ratio = setup && setup.items.length
        ? setup.items.filter((item) => item.ok).length / setup.items.length
        : Number(passed);
      const score100 = toPercentScore(passed ? 1 : Math.min(0.59, ratio));
      return {
        levelId: level.id, score: Number(passed), score100, gradeStatus: "graded", band: scoreBand(score100),
        passed, hardOk: passed,
        stars: passed ? level.scoring.stars.length : 0, terms: [],
        ...(setup ? { setup } : {}), ...(adjust ? { adjust } : {}),
      };
    }
  }
  const terms = scoringTerms.map((term) => evaluateTerm(term, ctx, adjust, intentId));
  const wsum = terms.reduce((s, t) => s + t.weight, 0);
  const weightedTotal = wsum ? terms.reduce((s, t) => s + t.weight * t.hit, 0) / wsum : 0;
  // A check with no score weight protects the exercise without raising its existing scores.
  const total = Math.min(weightedTotal, ...terms.filter((t) => t.hard && t.weight === 0).map((t) => t.hit));
  const floor = level.scoring.hardFloor ?? 0.6;
  const hardOk = terms.every((t) => !t.hard || t.hit >= floor);
  const passed = total >= level.scoring.passScore && hardOk && (adjust?.passed ?? true);
  const stars = passed ? level.scoring.stars.filter((s) => total >= s.minScore).length : 0;
  // 若场景里存在学生创建的可见物体，但所有指标都因缺少对象映射而无法测量（value === null），
  // 归为「暂无法评价」而非给学生记 0 分，允许继续学习或请教师复核。
  const hasVisibleStudentObjects = (snapshot.added ?? []).some((item) => item.renderVisible !== false);
  const allUnmeasurable = terms.length > 0 && terms.every((t) => t.value === null && t.reasons?.some((r) => r.code === "object_missing"));
  const ungraded = hasVisibleStudentObjects && allUnmeasurable;
  const rawScore100 = toPercentScore(total);
  // 严格以 60 分为界：若硬性底线未满足或整体脱离有效范围（!passed），百分制封顶 59 分，保证分数与等级严格一致。
  const score100 = ungraded ? null : passed ? Math.max(60, rawScore100) : Math.min(59, rawScore100);
  const gradeStatus = ungraded ? "ungraded" : "graded";
  return {
    levelId: level.id,
    score: round(total, 4),
    score100,
    gradeStatus,
    band: scoreBand(score100),
    ...(ungraded ? { ungradedReason: "检测到自定义建模或非标准物体，系统暂时无法自动评分，不计低分；可继续下一步或请教师复核。" } : {}),
    passed,
    hardOk,
    stars,
    terms,
    ...(adjust ? { adjust } : {}),
    ...(intentId === undefined ? {} : { intentId }),
  };
}

// 浏览器包也会 import 这个模块。命令行入口不能在加载时碰 process 或 node: 内置模块。
if (typeof process !== "undefined" && Array.isArray(process.argv)) {
  const { fileURLToPath } = await import("node:url");
  const { resolve } = await import("node:path");
  const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  const args = isMain ? process.argv.slice(2) : [];
  if (args[0] === "--self-test") {
    const { selfTest } = await import("./score-geometry-self-test.mjs");
    selfTest();
  } else if (args.length === 2) {
    const { readFileSync } = await import("node:fs");
    const [levels, snapshot] = args.map((path) => JSON.parse(readFileSync(path, "utf8")));
    for (const level of levels.levels) {
      const r = scoreLevel(level, snapshot);
      console.log(`${level.id.padEnd(22)} score=${r.score} passed=${r.passed} stars=${r.stars}`);
      for (const t of r.terms)
        console.log(`   ${t.id.padEnd(14)} hit=${t.hit} value=${JSON.stringify(t.value)}`);
    }
  }
}
