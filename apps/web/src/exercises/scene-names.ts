/** 从场景快照里收集物体名字，供「认一认」对照 Blender 大纲。 */

const skipRoles = new Set(["camera-main", "key-light", "fill-light"]);

function named(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

export type StudioObject = { role: string; name: string };

export function layerNames(snapshot: unknown): string[] {
  if (!snapshot || typeof snapshot !== "object" || !("added" in snapshot) || !Array.isArray(snapshot.added)) return [];
  const added = snapshot.added;
  return [["front", "前景"], ["middle", "中景"], ["back", "后景"]].flatMap(([role, label]) => {
    const name = named(added.find((item: StudioObject | null) => item?.role === role));
    return name ? [`${label}「${name}」`] : [];
  });
}

/** 认一认这一次检查读到的选中情况。 */
export type Recognition = {
  message: string;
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

/** 用选中角色和台上静物清单核对点选。 */
export function recognizeSelection(snapshot: unknown): Recognition {
  const observation =
    snapshot && typeof snapshot === "object"
      ? (snapshot as { studioObservation?: unknown }).studioObservation
      : undefined;
  if (observation && typeof observation === "object") {
    const { objects: rosterObjects, selectedRole } = observation as {
      objects?: unknown;
      selectedRole?: unknown;
    };
    const objects = studioObjects(rosterObjects);
    const names = objects.map((item) => item.name);
    const roster = names.length ? `可以点：${names.join("、")}。` : "点方体、球体、圆柱或圆锥。";
    if (!Array.isArray(rosterObjects) ||
        (selectedRole !== null && (typeof selectedRole !== "string" || !selectedRole.trim()))) {
      return { selected: false, names, message: `还没读到点选记录。请重新点选后检查。${roster}` };
    }
    if (selectedRole === null) {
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
    selected: false,
    names,
    message: names.length
      ? `还没读到点选记录。请在大纲对照${names.join("、")}，重新点选后检查。`
      : "还没读到点选记录。请点选台上的静物后重新检查。",
  };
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
