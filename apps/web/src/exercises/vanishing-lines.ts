import type { OverlayLine } from "./contracts";

type Vec3 = [number, number, number];
type Vec2 = [number, number];

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** 四元数 [w, x, y, z]，与判分里的相机坐标系一致：视线是局部 -Z。 */
function rotate(q: [number, number, number, number], v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  const t: Vec3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [
    v[0] + w * t[0] + (y * t[2] - z * t[1]),
    v[1] + w * t[1] + (z * t[0] - x * t[2]),
    v[2] + w * t[2] + (x * t[1] - y * t[0]),
  ];
}

function project(
  world: number[],
  origin: Vec3,
  forward: Vec3,
  right: Vec3,
  up: Vec3,
  halfW: number,
  halfH: number,
): Vec2 | null {
  const rel = sub(world as Vec3, origin);
  const depth = dot(rel, forward);
  if (depth < 1e-4) return null;
  return [
    0.5 + dot(rel, right) / depth / (2 * halfW),
    0.5 - dot(rel, up) / depth / (2 * halfH),
  ];
}

/** 把线段两端延长到画面边上，方便看它们是否收到同一个点。 */
function extendToFrame(a: Vec2, b: Vec2): [Vec2, Vec2] | undefined {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1e-4) return undefined;
  const hits: number[] = [];
  if (Math.abs(dx) > 1e-8) hits.push(-a[0] / dx, (1 - a[0]) / dx);
  if (Math.abs(dy) > 1e-8) hits.push(-a[1] / dy, (1 - a[1]) / dy);
  const points = hits
    .map((t) => [a[0] + t * dx, a[1] + t * dy] as Vec2)
    .filter((point) => point[0] >= -0.02 && point[0] <= 1.02 && point[1] >= -0.02 && point[1] <= 1.02);
  if (points.length < 2) return undefined;
  return [points[0]!, points[points.length - 1]!];
}

function edgeGroup(from: number[], to: number[]): string {
  const dx = Math.abs(to[0]! - from[0]!);
  const dy = Math.abs(to[1]! - from[1]!);
  const dz = Math.abs(to[2]! - from[2]!);
  if (dz >= dx && dz >= dy) return "竖直边";
  if (dx >= dy) return "左右边";
  return "纵深边";
}

/** 把快照里方盒的棱投到回图上，并延长到画面边。没有相机或棱时返回空。 */
export function vanishingOverlay(snapshot: unknown): OverlayLine[] {
  const snap = snapshot as {
    objects?: Record<string, { location?: number[]; rotationQuaternion?: number[] }>;
    cameras?: Record<string, { lens?: number; sensorWidth?: number; aspect?: number }>;
    added?: Array<{ edges?: number[][][] }>;
  };
  const camera = snap.objects?.["camera-main"];
  const intr = snap.cameras?.["camera-main"];
  const quaternion = camera?.rotationQuaternion;
  if (!camera?.location || camera.location.length < 3 || !quaternion || quaternion.length < 4) return [];
  if (!intr?.lens || !intr.sensorWidth) return [];
  const q: [number, number, number, number] = [
    quaternion[0] ?? 1,
    quaternion[1] ?? 0,
    quaternion[2] ?? 0,
    quaternion[3] ?? 0,
  ];
  const forward = rotate(q, [0, 0, -1]);
  const right = rotate(q, [1, 0, 0]);
  const up = rotate(q, [0, 1, 0]);
  const halfW = intr.sensorWidth / 2 / intr.lens;
  const halfH = halfW / (intr.aspect || 4 / 3);
  const lines: OverlayLine[] = [];
  for (const object of snap.added ?? []) {
    for (const edge of object.edges ?? []) {
      const start = edge[0];
      const end = edge[1];
      if (!start || !end) continue;
      const a = project(start, camera.location as Vec3, forward, right, up, halfW, halfH);
      const b = project(end, camera.location as Vec3, forward, right, up, halfW, halfH);
      if (!a || !b) continue;
      const extended = extendToFrame(a, b);
      if (!extended) continue;
      lines.push({ group: edgeGroup(start, end), from: extended[0], to: extended[1] });
    }
  }
  return lines;
}
