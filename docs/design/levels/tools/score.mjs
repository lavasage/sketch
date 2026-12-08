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

function unassignedParts(snapshot, primitives) {
  const kinds = new Set(primitives ?? ["cube", "uv_sphere", "cylinder", "cone"]);
  return (snapshot.added ?? []).filter((object) => kinds.has(object.primitive) && object.role == null);
}

const cameraReadback = (snapshot, term) => snapshot.cameras?.[term.camera ?? "camera-main"];
const selectedLight = (snapshot, term) => snapshot.lights?.[scoredLightId(snapshot, term.light ?? term.object)];
const numberOrNaN = (value) => typeof value === "number" ? value : NaN;

// Aliases share a single measurement when they differ only by the reported axis or field.
const quantities = new Map([
  [["depth.order"], (term, { snapshot }) => {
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
  }],
  [["view.faceAngle"], (term, { snapshot }) => {
    const camera = need(snapshot, term.camera ?? "camera-main");
    const obj = need(snapshot, term.object);
    const face = rotate(obj.rotationQuaternion, [0, -1, 0]);
    const direction = sub(camera.location, obj.location);
    if (Math.hypot(...face.slice(0, 2)) < 1e-6 || Math.hypot(...direction.slice(0, 2)) < 1e-6) {
      return NaN;
    }
    const cosine = dot(norm([face[0], face[1], 0]), norm([direction[0], direction[1], 0]));
    return Math.acos(Math.max(-1, Math.min(1, cosine))) * DEGREES;
  }],
  [["camera.pitch"], (term, { snapshot }) => {
    if (term.object) need(snapshot, term.object);
    const {
      forward: [x, y, z],
    } = cameraBasis(need(snapshot, term.camera ?? "camera-main"));
    return Math.atan2(Math.abs(z), Math.hypot(x, y)) * DEGREES;
  }],
  [["view.orthographic"], (term, { snapshot }) => {
    if (term.object) need(snapshot, term.object);
    return snapshot.viewport === "ORTHO" ? 1 : 0;
  }],
  [["view.subjectVisible"], (term, { snapshot }) => {
    need(snapshot, term.object);
    return snapshot.orthographicSubjectVisible === undefined ? NaN : Number(snapshot.orthographicSubjectVisible);
  }],
  [["view.camera"], (_term, { snapshot }) => Number(snapshot.viewport === "CAMERA")],
  [["view.cardinal"], (term, { snapshot }) => snapshot.viewportCardinal === (term.cardinal ?? "front") ? 1 : 0],
  [["view.wallRightHidden"], (_term, { snapshot }) => {
    const visible = snapshot.studioObservation?.wallRightVisible;
    return typeof visible === "boolean" ? Number(!visible) : NaN;
  }],
  [["camera.aspect"], (term, { snapshot }) => numberOrNaN(cameraReadback(snapshot, term)?.aspect)],
  [["camera.align"], (_term, { snapshot }) => numberOrNaN(snapshot.cameraAlignDeg)],
  [["camera.dofEnabled"], (term, { snapshot }) => cameraReadback(snapshot, term)?.dof?.enabled ? 1 : 0],
  [["camera.aperture"], (term, { snapshot }) => numberOrNaN(cameraReadback(snapshot, term)?.dof?.aperture)],
  [["camera.focus"], (term, { snapshot }) => Number(cameraReadback(snapshot, term)?.dof?.focus === term.focus)],
  [["object.parent"], (term, { snapshot }) => Number(need(snapshot, term.object).parent === term.parent)],
  [["object.location"], (term, { snapshot }) => {
    const obj = need(snapshot, term.object);
    if (!Array.isArray(obj.location) || !Array.isArray(term.location)) return NaN;
    return Math.max(
      ...obj.location.map((value, index) => Math.abs(value - term.location[index])),
    );
  }],
  [["object.tableBottom"], (term, { snapshot }) => need(snapshot, term.object).tableBounds?.min?.[2] ?? NaN],
  [["group.count"], (term, { snapshot }) => unassignedParts(snapshot, term.primitives).length],
  [["group.vaseShape"], (_term, { snapshot }) => {
    const kinds = new Set(["uv_sphere", "cylinder", "cone"]);
    const parts = (snapshot.added ?? []).filter((object) => object.role == null && kinds.has(object.primitive));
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
  }],
  [["group.fit"], (term, { snapshot }) => {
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
  }],
  [["light.hardShadow"], (_term, { snapshot, pointShadow }) => {
    const previous = pointShadow;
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
  }],
  [["light.softShadow"], (_term, { snapshot }) => {
    const soft = snapshot.lights?.["key-light"];
    return Number(soft?.type === "AREA" && soft.energy >= 1 && soft.size >= 0.25);
  }],
  [["light.type"], (term, { snapshot }) => {
    const record = selectedLight(snapshot, term);
    return { POINT: 0, SUN: 1, SPOT: 2, AREA: 3 }[record?.type] ?? NaN;
  }],
  [["light.energy"], (term, { snapshot }) => lightEnergy(snapshot, scoredLightId(snapshot, term.light ?? term.object))],
  [["light.size"], (term, { snapshot }) => numberOrNaN(selectedLight(snapshot, term)?.size)],
  [["light.warmth"], (term, { snapshot }) => {
    const color = selectedLight(snapshot, term)?.color;
    return Array.isArray(color) ? color[0] - color[2] : NaN;
  }],
  [["light.displacement"], (term, { snapshot }) => {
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
  }],
  [["light.aim"], (term, { snapshot }) => {
    const lightId = scoredLightId(snapshot, term.light);
    const light = lightObject(snapshot, lightId);
    const forward = snapshot.lights?.[lightId]?.direction;
    if (!light || !forward) return NaN;
    if (snapshot.lights[lightId].type === "POINT") return 0;
    const toSubject = sub(worldPlacement(snapshot, term.subject).location, light.location);
    if (Math.hypot(...toSubject) < 1e-6) return NaN;
    return Math.acos(Math.max(-1, Math.min(1, dot(norm(forward), norm(toSubject))))) * DEGREES;
  }],
  [["light.fillShare"], (term, { snapshot }) => {
    const key = snapshot.lights?.[term.key]?.energy;
    const fill = snapshot.lights?.[term.fill]?.energy;
    return key > 0 && fill >= 0 ? fill / key : NaN;
  }],
  [["material.value", "material.roughness", "material.metallic", "material.transmission"], (term, { snapshot, name }) => {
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
  }],
  [["material.assigned"], (_term, { snapshot }) => (snapshot.added ?? []).filter((object) => object.material).length],
  [["material.matches"], (term, { snapshot }) => {
    const object = snapshotObject(snapshot, term.object);
    const material = object?.material;
    if (!material || object.renderVisible === false) return 0;
    return Number(Object.entries(term.parameters).every(([key, { min, max }]) =>
      Number.isFinite(material[key]) && material[key] >= (min ?? 0) && material[key] <= (max ?? 1)
    ));
  }],
  [["material.distinct"], (term, { snapshot }) => {
    const materials = term.of.map((role) => snapshotObject(snapshot, role)?.material);
    return new Set(materials.filter(Boolean).map(({ value, roughness, metallic, transmission }) =>
      [value, roughness, metallic, transmission].join("/")
    )).size;
  }],
  [["pair.contact", "pair.verticalOverlap"], (term, { snapshot, bounds, name }) => {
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
  }],
  [["pair.axisAligned"], (term, { snapshot }) => {
    const [a, b] = term.of.map((role) => need(snapshot, role).location);
    return planarDistance(a, b);
  }],
  [["object.proportion"], (term, { snapshot, bounds }) => {
    const obj = need(snapshot, term.object);
    const half = halfExtents(bounds(term.object));
    const dimensions =
      obj.dimensions ?? half.map((value, i) => 2 * value * Math.abs(obj.scale[i]));
    const [a, b] = (term.axes ?? ["z", "x"]).map(
      (axis) => dimensions[["x", "y", "z"].indexOf(axis)],
    );
    return b > 0 ? a / b : NaN;
  }],
  [["shadowTip.x", "shadowTip.y"], (term, { snapshot, bounds, planeZ, name }) => {
    const obj = need(snapshot, term.object);
    const tip = shadowTip(obj, bounds(term.object), need(snapshot, term.light).location, planeZ);
    if (!tip) throw new Error("影子尖不存在：灯与角点同高");
    return name.endsWith("x") ? tip[0] : tip[1];
  }],
  [["shadowLength"], (term, { snapshot, bounds, planeZ }) => {
    const obj = need(snapshot, term.object);
    const tip = shadowTip(obj, bounds(term.object), need(snapshot, term.light).location, planeZ);
    return planarDistance(tip, obj.location);
  }],
  [["key.azimuth", "key.elevation"], (term, { snapshot, name }) => {
    const lightId = scoredLightId(snapshot, term.light);
    const light = lightObject(snapshot, lightId);
    if (!light) throw new MissingObject(lightId);
    const { azimuth, elevation } = azimuthElevation(
      light.location,
      worldPlacement(snapshot, term.subject).location,
      need(snapshot, term.camera ?? "camera-main"),
    );
    return name.endsWith("azimuth") ? azimuth : elevation;
  }],
  [["keyFillRatio"], (term, { snapshot }) => {
    return (
      lightEnergy(snapshot, term.key ?? "key-light") /
      lightEnergy(snapshot, term.fill ?? "fill-light")
    );
  }],
  [["sphereLit"], (term, { snapshot }) => {
    return litRatio(
      need(snapshot, term.object).location,
      need(snapshot, term.light).location,
      need(snapshot, term.camera ?? "camera-main").location,
    );
  }],
].flatMap(([names, evaluate]) => names.map((name) => [name, evaluate])));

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
  const evaluate = quantities.get(name);
  if (!evaluate) throw new Error(`未知可判分量 ${name}`);
  return evaluate(term, { snapshot, bounds, planeZ, name, get pointShadow() { return ctx.pointShadow; } });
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

function bandError(value, term) {
  const deviation = term.scale === "log2"
    ? Math.abs(Math.log2(value / term.target))
    : Math.abs(value - term.target);
  const d = Math.max(0, deviation - (term.tol ?? 0));
  return { d, direction: d > 0 ? (value < term.target ? "low" : "high") : undefined };
}

function rangeError(value, term) {
  const below = term.min === undefined ? 0 : Math.max(0, term.min - value);
  const above = term.max === undefined ? 0 : Math.max(0, value - term.max);
  return { d: Math.max(below, above), direction: below > 0 ? "low" : above > 0 ? "high" : undefined };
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
      const [object, bounds, light] = shadowInputs(term, ctx);
      const coverage = tileCoverage(object, bounds, light, term.rect, ctx.scene.groundPlaneZ ?? 0);
      return { d: 1 - coverage, value: round(coverage) };
    }
    case "band":
    case "atLeast": {
      const value = quantity(term.quantity, term, ctx);
      if (!Number.isFinite(value)) return { d: Infinity, value: null };
      const { d, direction } = term.kind === "band" ? bandError(value, term) : rangeError(value, term);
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

function evaluateTerm(term, ctx, adjust, intentId) {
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
      ? profileDifference(snapshotObject(ctx.snapshot, term.object)?.mesh, term.profile)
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
  if (!scoringTerms.length) {
    const setup = level.setup ? checkSetup(level.setup, snapshot) : undefined;
    if (setup || (stepId === undefined && level.scoring.terms.some((term) => term.stepOnly))) {
      const passed = setup ? setup.passed && (adjust?.passed ?? true) : adjust?.passed ?? false;
      return {
        levelId: level.id, score: Number(passed), passed, hardOk: passed,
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

// 浏览器包也会 import 这个模块。命令行入口不能在加载时碰 process 或 node: 内置模块。
const runningInNode = typeof process !== "undefined" && Array.isArray(process.argv);
if (runningInNode) {
  const { fileURLToPath } = await import("node:url");
  const { resolve } = await import("node:path");
  const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  const args = isMain ? process.argv.slice(2) : [];
  if (args[0] === "--self-test") {
    const { selfTest } = await import("./score-geometry-self-test.mjs");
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
