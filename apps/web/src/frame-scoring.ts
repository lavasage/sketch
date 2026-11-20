/**
 * 取景判分（P0-36「走进画室」「构图」）的网页侧实现。
 *
 * 函数体逐字搬运自 docs/design/levels/tools/{score,score-frame}.mjs（判分口径唯一权威），
 * 只去掉 node:fs/path/url 依赖与命令行入口；算法一字未改，保证网页与参考实现同结果。
 * 快照的 cameras / views 段属协议 v0.2 增量，由 Dev-Blender 落地；协议未就绪时网页用
 * 同源样例做判分验证，真机接入后直接喂连接器快照。
 */

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];

export type WorldTransform = {
  location: Vec3;
  rotationQuaternion: Quat;
  scale: Vec3;
};

/** 网页侧扩展快照：cameras / views 为 v0.2 增量，连接器落地前可缺省。 */
export type FrameSnapshot = {
  objects: Record<string, WorldTransform>;
  cameras?: Record<string, { lens: number; sensorWidth: number; aspect: number }>;
  views?: Array<{ viewRotation: Quat; viewLocation: Vec3; viewDistance: number }>;
  [key: string]: unknown;
};

export type SceneObject = {
  bounds?:
    | { halfExtents?: Vec3 | undefined; radius?: number | undefined; kind?: string | undefined }
    | undefined;
};
export type FrameScene = { objects: Record<string, SceneObject> };

const add = (a: number[], b: number[]) => [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];
const sub = (a: number[], b: number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const round = (v: number, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const DEG = 180 / Math.PI;

/** 四元数 [w, x, y, z] 旋转向量。 */
export function rotate(q: number[], v: number[]) {
  const [w, x, y, z] = q as [number, number, number, number];
  const t = [
    2 * (y! * v[2]! - z! * v[1]!),
    2 * (z! * v[0]! - x! * v[2]!),
    2 * (x! * v[1]! - y! * v[0]!),
  ];
  return [
    v[0]! + w! * t[0]! + (y! * t[2]! - z! * t[1]!),
    v[1]! + w! * t[1]! + (z! * t[0]! - x! * t[2]!),
    v[2]! + w! * t[2]! + (x! * t[1]! - y! * t[0]!),
  ];
}

/** 由快照变换 + 关卡声明的本地包围盒，算世界坐标 8 角。 */
export function worldCorners(object: WorldTransform, bounds?: SceneObject["bounds"]) {
  const half =
    bounds?.radius !== undefined
      ? [bounds.radius, bounds.radius, bounds.radius]
      : (bounds?.halfExtents ?? [0.5, 0.5, 0.5]);
  const out: number[][] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const local = [
          sx * half[0]! * object.scale[0]!,
          sy * half[1]! * object.scale[1]!,
          sz * half[2]! * object.scale[2]!,
        ];
        out.push(add(object.location, rotate(object.rotationQuaternion, local)));
      }
  return out;
}

/** 相机相对基向量。 */
export function cameraBasis(camera: WorldTransform) {
  const q = camera.rotationQuaternion;
  return {
    forward: rotate(q, [0, 0, -1]),
    right: rotate(q, [1, 0, 0]),
    up: rotate(q, [0, 1, 0]),
  };
}

/** 差距 d 经 full / zero 线性折算为 0–1 命中度。 */
export function falloff(d: number, full: number, zero: number) {
  if (d <= full) return 1;
  if (d >= zero) return 0;
  return clamp01(1 - (d - full) / (zero - full));
}

/** 把世界点投到相机画框 [u,v]：左下 (0,0)、右上 (1,1)。点在背后返回 null。 */
export function projectToFrame(
  point: number[],
  camera: WorldTransform,
  intrinsics: { lens: number; sensorWidth: number; aspect: number },
) {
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
export function subjectFrameBox(
  snapshot: FrameSnapshot,
  scene: FrameScene,
  subjects: string[],
  cameraId: string,
) {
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
      minU = Math.min(minU, p[0]!);
      maxU = Math.max(maxU, p[0]!);
      minV = Math.min(minV, p[1]!);
      maxV = Math.max(maxV, p[1]!);
    }
  }
  return { minU, minV, maxU, maxV, behind };
}

/** 视口状态 → 眼睛位置与视线方向。 */
export function viewEye(view: { viewRotation: Quat; viewLocation: Vec3; viewDistance: number }) {
  const back = rotate(view.viewRotation, [0, 0, view.viewDistance]);
  return {
    eye: add(view.viewLocation, back),
    forward: rotate(view.viewRotation, [0, 0, -1]),
  };
}

function subjectCentroid(snapshot: FrameSnapshot, subjects: string[]) {
  const c = [0, 0, 0];
  for (const id of subjects) {
    const l = snapshot.objects[id]!.location;
    c[0]! += l[0]! / subjects.length;
    c[1]! += l[1]! / subjects.length;
    c[2]! += l[2]! / subjects.length;
  }
  return c;
}

/** 三个观察位置绕静物的水平方位两两最小差（度）。 */
export function viewsMinSeparation(
  views: Array<{ viewRotation: Quat; viewLocation: Vec3; viewDistance: number }>,
  centroid: number[],
) {
  const az = views.map((view) => {
    const d = sub(viewEye(view).eye, centroid);
    return Math.atan2(d[1]!, d[0]!) * DEG;
  });
  let min = 360;
  for (let i = 0; i < az.length; i++)
    for (let j = i + 1; j < az.length; j++) {
      const diff = Math.abs(((az[i]! - az[j]! + 540) % 360) - 180);
      min = Math.min(min, diff);
    }
  return views.length < 2 ? 0 : min;
}

/** 视线对准静物中心的视图占比。 */
export function viewsFramed(
  views: Array<{ viewRotation: Quat; viewLocation: Vec3; viewDistance: number }>,
  centroid: number[],
  maxOffAxis: number,
) {
  if (!views.length) return 0;
  const ok = views.filter((view) => {
    const { eye, forward } = viewEye(view);
    const d = sub(centroid, eye);
    const cos = dot(d, forward) / Math.hypot(...d);
    return Math.acos(Math.min(1, Math.max(-1, cos))) * DEG <= maxOffAxis;
  });
  return ok.length / views.length;
}

type ScoringTerm = {
  id: string;
  kind: "band" | "atLeast";
  quantity: string;
  weight: number;
  hard?: boolean;
  full?: number;
  zero?: number;
  min?: number;
  target?: number;
  tol?: number;
  subjects?: string[];
  camera?: string;
  minViews?: number;
  maxOffAxis?: number;
};

/** 可判分量。 */
export function frameQuantity(
  name: string,
  term: ScoringTerm,
  ctx: { snapshot: FrameSnapshot; scene: FrameScene },
) {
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

export function frameTermDistance(
  term: ScoringTerm,
  ctx: { snapshot: FrameSnapshot; scene: FrameScene },
) {
  const v = frameQuantity(term.quantity, term, ctx);
  if (Number.isNaN(v)) return { d: Infinity, value: null };
  if (term.kind === "atLeast") return { d: Math.max(0, (term.min ?? 0) - v), value: round(v) };
  if (term.kind === "band")
    return { d: Math.max(0, Math.abs(v - (term.target ?? 0)) - (term.tol ?? 0)), value: round(v) };
  throw new Error(`未知判分项 ${term.kind}`);
}

export type FrameLevel = {
  id: string;
  scene?: FrameScene;
  scoring: {
    terms: ScoringTerm[];
    passScore: number;
    hardFloor?: number;
    stars: Array<{ stars: number; minScore: number; title?: string }>;
  };
  [key: string]: unknown;
};

/** 单关判分，汇总规则与参考实现一致。 */
export function scoreFrameLevel(level: FrameLevel, snapshot: FrameSnapshot) {
  const ctx = { snapshot, scene: level.scene ?? { objects: {} } };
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

/** 关卡 + 单元模板 → 自足配置。 */
export function resolveFrameLevel(
  unit: { template: { objects: Record<string, SceneObject> } },
  level: FrameLevel,
): FrameLevel {
  return {
    ...level,
    scene: { objects: { ...unit.template.objects, ...(level.scene?.objects ?? {}) } },
  };
}

/** 把补丁合到快照；cameras 与 views 整段替换。 */
export function applyFramePatch(
  snapshot: FrameSnapshot,
  patch: Record<string, unknown>,
): FrameSnapshot {
  const next = structuredClone(snapshot) as FrameSnapshot;
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === "cameras") next.cameras = { ...(next.cameras ?? {}), ...(value as object) };
    else if (key === "views") next.views = value as NonNullable<FrameSnapshot["views"]>;
    else
      next.objects[key] = {
        location: [0, 0, 0],
        rotationQuaternion: [1, 0, 0, 0],
        scale: [1, 1, 1],
        ...(next.objects[key] ?? {}),
        ...(value as object),
      };
  }
  return next;
}
