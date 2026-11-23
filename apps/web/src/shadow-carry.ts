import type { Snapshot } from "../../../services/local-connector/src/protocol";

/**
 * P0-56 承接：在第 2 单元摆好的静物会被光影单元沿用，台面红格与主光起点
 * 随方体位置整体平移，快照用可选 `shadowOffset` 记下这段位移。
 *
 * 判分口径与 Dev-Blender 的参考实现一致：把参考形体与主光的位置减回原坐标，
 * 仍按原来的红格坐标判覆盖，反馈里的「越线」才是学生看到的那条线。
 * 只平移 `shape-cube` 与 `key-light`；其他物体与机位不动（机位由 preservedTransform 单独守）。
 * 没有该字段、或字段不是三个有限数时原样返回，老练习与老作业不受影响。
 */
export function unshiftCarried(snapshot: Snapshot): Snapshot {
  const offset = (snapshot as Snapshot & { shadowOffset?: unknown }).shadowOffset;
  if (!isOffset(offset)) return snapshot;
  const objects = { ...snapshot.objects };
  for (const role of ["shape-cube", "key-light"] as const) {
    const object = objects[role];
    if (!object) continue;
    objects[role] = {
      ...object,
      location: [
        object.location[0] - offset[0],
        object.location[1] - offset[1],
        object.location[2] - offset[2],
      ],
    };
  }
  return { ...snapshot, objects };
}

function isOffset(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}
