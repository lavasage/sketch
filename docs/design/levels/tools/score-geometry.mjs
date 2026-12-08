/** Scoring geometry in Blender world, view, and normalized frame coordinates. */

/** ---------- 向量与四元数（数组形式，与协议快照一致） ---------- */

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l < 1e-12 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
};
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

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

export const halfExtents = (bounds) => bounds?.radius !== undefined
  ? [bounds.radius, bounds.radius, bounds.radius]
  : bounds?.halfExtents ?? [0.5, 0.5, 0.5];

export const planarDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * 由快照变换 + 关卡配置里声明的本地包围盒，算世界坐标 8 角。
 * bounds 三种写法：{ halfExtents:[hx,hy,hz] }、{ radius:r }（球，取立方包围盒）。
 */
export function worldCorners(object, bounds) {
  const { location, rotationQuaternion: q, scale } = object;
  const half =
    object.dimensions?.map((value) => value / 2) ??
    halfExtents(bounds);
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
  const chain = (ordered) => {
    const hull = [];
    for (const point of ordered) {
      while (hull.length >= 2 && cross(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
      hull.push(point);
    }
    hull.pop();
    return hull;
  };
  return chain(pts).concat(chain(pts.reverse()));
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

/** 视口状态 → 眼睛位置与视线方向。Blender 视口：眼睛在 viewLocation 沿视图 +Z 退 viewDistance。 */
export function viewEye(view) {
  const back = rotate(view.viewRotation, [0, 0, view.viewDistance]);
  return {
    eye: add(view.viewLocation, back),
    forward: rotate(view.viewRotation, [0, 0, -1]),
  };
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
