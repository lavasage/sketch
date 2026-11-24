/** 从场景快照里收集物体名字，供「认一认」对照 Blender 大纲。 */

const skipRoles = new Set(["camera-main", "key-light", "fill-light"]);

function named(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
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
