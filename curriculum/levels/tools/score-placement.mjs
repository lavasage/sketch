/** 参数摆放与微调的数值检查，与取景判分共用世界坐标。 */

export const DEGREES = 180 / Math.PI;
const AXES = ["x", "y", "z"];
const EPSILON = 1e-7;
const DEFAULT_TOLERANCE = { location: 0.05, dimensions: 0.05, rotationDeg: 2, lens: 0.1 };

export function fromEulerDeg([x, y, z]) {
  const [cx, cy, cz] = [x, y, z].map((angle) => Math.cos(angle / (2 * DEGREES)));
  const [sx, sy, sz] = [x, y, z].map((angle) => Math.sin(angle / (2 * DEGREES)));
  return [
    cx * cy * cz + sx * sy * sz,
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
  ];
}

function toEulerDeg([w, x, y, z]) {
  return [
    Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * DEGREES,
    Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x)))) * DEGREES,
    Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * DEGREES,
  ];
}

function rotationDistance(a, b) {
  const cos = Math.abs(a.reduce((sum, component, axis) => sum + component * b[axis], 0));
  return 2 * Math.acos(Math.min(1, cos / (Math.hypot(...a) * Math.hypot(...b)))) * DEGREES;
}

const NAME_HINTS = {
  "subject-cube": ["立方体", "cube"],
  "subject-sphere": ["球体", "球", "sphere"],
};

/** 先认已经绑上角色、但穿出练习区的物体，再认还没绑角色的同名物体。 */
function namedStandIn(snapshot, role) {
  const boundOutside = (snapshot.outside ?? []).find((object) => object?.role === role);
  if (boundOutside) return { object: boundOutside, outOfBounds: true };
  const hints = NAME_HINTS[role];
  if (!hints) return undefined;
  const match = (object) => {
    const name = String(object?.name ?? "").toLowerCase();
    return object?.role !== role && hints.some((hint) => name.includes(hint.toLowerCase()));
  };
  for (const [items, outOfBounds] of [[snapshot.added, false], [snapshot.outside, true]]) {
    const object = items?.find(match);
    if (object) return { object, outOfBounds };
  }
}

function sizeNearTarget(dimensions, target) {
  if (!Array.isArray(dimensions) || !Array.isArray(target)) return false;
  return target.every((goal, index) => {
    const value = dimensions[index];
    return Number.isFinite(value) && Number.isFinite(goal) && goal !== 0 &&
      Math.abs(value - goal) / Math.abs(goal) <= 0.35;
  });
}

export function snapshotObject(snapshot, role) {
  const added = snapshot.added?.find((object) => object.role === role);
  if (added) {
    const box = added.tableBounds ?? added.bounds;
    const rawLoc = added.tableLocation ?? added.location;
    const hasFullBox = Array.isArray(box?.min) && box.min.length === 3 && Array.isArray(box?.max) && box.max.length === 3;
    const originAtZero = Array.isArray(rawLoc) && rawLoc.length === 3 && Math.hypot(...rawLoc) < 1e-4;
    const boundsCenter = hasFullBox && originAtZero
      ? [0, 1, 2].map((axis) => (box.min[axis] + box.max[axis]) / 2)
      : null;
    return {
      ...added,
      location: boundsCenter ?? rawLoc,
      scale: [1, 1, 1],
      rotationQuaternion: fromEulerDeg(added.rotationDeg ?? [0, 0, 0]),
    };
  }
  return snapshot.objects?.[role];
}

function setupParameters(setup) {
  const parameters = [...(setup.objects ?? [])];
  if (setup.camera) parameters.push({ ...setup.camera, role: "camera-main" });
  if (setup.light) parameters.push({ ...setup.light, role: "key-light" });
  return parameters;
}

function compare(row) {
  const { field, value, target, tolerance } = row;
  const difference = value === null ? null : value - target;
  const delta =
    field === "rotationDeg" && difference !== null
      ? ((((difference + 180) % 360) + 360) % 360) - 180
      : difference;
  return { ...row, delta, ok: delta !== null && Math.abs(delta) <= tolerance + EPSILON };
}

/** 每个轴独立比较，delta 带方向，缺值用 null。 */
export function checkSetup(setup, snapshot, { roles, fields } = {}) {
  const items = [];
  for (const target of setupParameters(setup ?? {})) {
    const { role } = target;
    if (roles && !roles.includes(role)) continue;
    let actual = snapshotObject(snapshot, role);
    const named = actual ? undefined : namedStandIn(snapshot, role);
    const clippedButSized =
      Boolean(named?.outOfBounds) && sizeNearTarget(named.object.dimensions, target.dimensions);
    if (clippedButSized) {
      actual = {
        ...named.object,
        primitive: named.object.primitive ?? target.primitive,
        location: named.object.tableLocation ?? named.object.location,
      };
    }
    if (target.primitive && target.primitive !== actual?.primitive) {
      const isOut = Boolean(named?.outOfBounds) && !clippedButSized;
      items.push({
        role,
        field: "primitive",
        value: actual?.primitive ?? named?.object?.primitive ?? null,
        target: target.primitive,
        ok: false,
        ...(isOut ? { outOfBounds: true } : named ? { standIn: true } : {}),
        ...(Array.isArray(named?.object?.dimensions)
          ? { actualDimensions: named.object.dimensions }
          : {}),
      });
    }
    for (const field of ["location", "dimensions", "rotationDeg"]) {
      if (!target[field] || (fields && !fields.includes(field))) continue;
      const values =
        field === "rotationDeg" && actual?.rotationQuaternion
          ? (actual.rotationDeg ?? toEulerDeg(actual.rotationQuaternion))
          : actual?.[field];
      const tolerance = target.tolerance?.[field] ?? DEFAULT_TOLERANCE[field];
      items.push(...AXES.map((axis, index) => compare({
        role, field, axis, value: values?.[index] ?? null, target: target[field][index], tolerance,
      })));
    }
    if (target.lens !== undefined && (!fields || fields.includes("lens"))) {
      items.push(compare({ role, field: "lens", value: snapshot.cameras?.[role]?.lens ?? null,
        target: target.lens, tolerance: target.tolerance?.lens ?? DEFAULT_TOLERANCE.lens }));
    }
  }
  return { passed: items.every((item) => item.ok), items };
}

/** 微调的中心取摆放目标。未给目标的相机或灯光位姿取尝试的初始快照。 */
export function checkAdjust(level, snapshot, initialSnapshot) {
  const targets = new Map(
    setupParameters(level.setup ?? {}).map((target) => [target.role, target]),
  );
  const issues = [];
  const operable = level.adjust?.operable;
  if (operable) {
    for (const item of checkSetup(level.setup, snapshot).items) {
      if (item.ok || operable.includes(item.role)) continue;
      issues.push({
        role: item.role,
        field: item.field,
        ...(item.axis ? { axis: item.axis } : {}),
        code: item.value === null ? "object_missing" : "not_operable",
        value: item.value,
        target: item.target,
        delta: item.delta,
      });
    }
  }
  for (const [role, limit] of Object.entries(level.adjust?.limits ?? {})) {
    const current = snapshotObject(snapshot, role);
    if (!current) {
      issues.push({ role, code: "object_missing" });
      continue;
    }
    const target = targets.get(role);
    // A shared exercise file can first open on a different card with another camera pose.
    const initial = level.start?.[role] ?? (initialSnapshot && snapshotObject(initialSnapshot, role));
    function compareLimit(field, value, max, min = 0) {
      if (value === undefined || !Number.isFinite(value)) {
        issues.push({ role, field, code: "baseline_missing" });
      } else if (value > max + EPSILON || value < min - EPSILON) {
        issues.push({
          role,
          field,
          code: "out_of_range",
          value,
          min,
          max,
          direction: value < min ? "low" : "high",
        });
      }
    }
    const measurements = {
      maxOffset: () => {
        const center = target?.location ?? initial?.location;
        return center && Math.hypot(...center.map((value, i) => current.location[i] - value));
      },
      rotateDeg: () => {
        const rotation = target?.rotationDeg ? fromEulerDeg(target.rotationDeg) : initial?.rotationQuaternion;
        return rotation && rotationDistance(rotation, current.rotationQuaternion);
      },
      maxDimensionDelta: () => {
        const size = target?.dimensions ?? initial?.dimensions;
        return size && current.dimensions && Math.max(...size.map((value, i) => Math.abs(current.dimensions[i] - value)));
      },
    };
    for (const [field, measure] of Object.entries(measurements)) {
      if (limit[field] !== undefined) compareLimit(field, measure(), limit[field]);
    }
    if (limit.lens)
      compareLimit("lens", snapshot.cameras?.[role]?.lens, limit.lens[1], limit.lens[0]);
  }
  return { passed: issues.length === 0, issues };
}
