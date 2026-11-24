/** 从场景快照里收集物体名字，供「认一认」对照 Blender 大纲。 */

const skipRoles = new Set(["camera-main", "key-light", "fill-light"]);

function named(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

export type StudioObject = { role: string; name: string };

/** 认一认这一次检查读到的选中情况。旧快照没有 studioObservation 时走名字提示。 */
export type Recognition = {
  message: string;
  /** 新快照里确实点中了预置静物。旧快照为 true，避免把还没有这个字段的插件卡住。 */
  selected: boolean;
  names: string[];
};

function studioObjects(value: unknown): StudioObject[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const role = (item as { role?: unknown }).role;
    const name = (item as { name?: unknown }).name;
    if (typeof role !== "string" || !role.trim()) return [];
    const label = typeof name === "string" && name.trim() ? name.trim() : role.trim();
    return [{ role: role.trim(), name: label }];
  });
}

/** 优先读 studioObservation；没有这个字段时退回物体名字列表。 */
export function recognizeSelection(snapshot: unknown): Recognition {
  const observation =
    snapshot && typeof snapshot === "object"
      ? (snapshot as { studioObservation?: unknown }).studioObservation
      : undefined;
  if (observation && typeof observation === "object") {
    const objects = studioObjects((observation as { objects?: unknown }).objects);
    const names = objects.map((item) => item.name);
    const selectedRole = (observation as { selectedRole?: unknown }).selectedRole;
    const roster = names.length ? `可以点：${names.join("、")}。` : "点方体、球体、圆柱或圆锥。";
    if (typeof selectedRole !== "string" || !selectedRole.trim()) {
      return { selected: false, names, message: `还没有选中静物。${roster}` };
    }
    const found = objects.find((item) => item.role === selectedRole);
    if (found) return { selected: true, names, message: `当前选中：${found.name}。` };
    return {
      selected: false,
      names,
      message: `当前选中的不是台上的静物。${roster}`,
    };
  }
  const names = objectNames(snapshot);
  return {
    selected: true,
    names,
    message: names.length
      ? `大纲里应能对上：${names.join("、")}。点选一件时，亮起的就是它的名字。`
      : "点选一件物体，大纲里亮起的就是它的名字。",
  };
}

/** 对照页用来判断前后参数有没有变的读数。命中分相同但读数不同，不算没变化。 */
export function sceneReadings(snapshot: unknown): Record<string, string | number | boolean | null> {
  if (!snapshot || typeof snapshot !== "object") return {};
  const record = snapshot as {
    cameraAlignDeg?: unknown;
    cameras?: Record<string, { aspect?: unknown; dof?: { focus?: unknown; aperture?: unknown; enabled?: unknown } }>;
    added?: Array<{ role?: unknown; material?: Record<string, unknown> }>;
  };
  const readings: Record<string, string | number | boolean | null> = {};
  const camera = record.cameras?.["camera-main"];
  const dof = camera?.dof;
  if (dof) {
    if (dof.focus !== undefined && dof.focus !== null) readings.focus = String(dof.focus);
    if (typeof dof.aperture === "number") readings.aperture = dof.aperture;
    if (dof.enabled !== undefined) readings.dofEnabled = Boolean(dof.enabled);
  }
  if (typeof camera?.aspect === "number") readings.aspect = camera.aspect;
  if (typeof record.cameraAlignDeg === "number") readings.align = record.cameraAlignDeg;
  for (const object of record.added ?? []) {
    if (!object.material) continue;
    const role = typeof object.role === "string" && object.role ? object.role : "object";
    for (const key of ["value", "roughness", "metallic", "transmission"]) {
      const value = object.material[key];
      if (typeof value === "number") readings[`${role}.${key}`] = value;
    }
  }
  return readings;
}

export function objectNames(snapshot: unknown): string[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const record = snapshot as { added?: unknown; outside?: unknown; objects?: unknown };
  const names: string[] = [];
  if (Array.isArray(record.added)) {
    for (const item of record.added) {
      const name = named(item);
      if (name) names.push(name);
    }
  }
  if (Array.isArray(record.outside)) {
    for (const item of record.outside) {
      const name = named(item);
      if (name) names.push(name);
    }
  }
  if (record.objects && typeof record.objects === "object") {
    for (const [role, value] of Object.entries(record.objects)) {
      if (skipRoles.has(role)) continue;
      const name = named(value);
      if (name) names.push(name);
    }
  }
  return [...new Set(names)];
}
