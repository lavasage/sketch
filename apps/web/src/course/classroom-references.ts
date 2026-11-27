import assets from "./reference-materials.json";

export type ReferenceGroup = {
  title: string;
  ids: ReadonlyArray<keyof typeof assets>;
};

const groupsByUnit: Partial<Record<string, readonly ReferenceGroup[]>> = {
  composition: [{ title: "观察留白与视觉落点", ids: ["CMP-01", "CMP-02"] }],
  perspective: [
    { title: "找画面中的消失方向", ids: ["PER-01", "PER-02"] },
    { title: "斜置方体的三组方向", ids: ["PER-03"] },
  ],
  structure: [{ title: "从轴线和基本形看结构", ids: ["STR-01"] }],
  space: [{ title: "用遮挡与边缘读出前后关系", ids: ["SPC-01", "SPC-02"] }],
  creation: [{ title: "从起稿到成画", ids: ["PRC-01"] }],
};

export function referenceImage(id: keyof typeof assets) {
  return `/blender-lessons/references/${assets[id].image}`;
}

export function referenceCaption(id: keyof typeof assets) {
  const asset = assets[id];
  return `${asset.title} · ${asset.creator} · ${asset.license}`;
}

export function isReferenceId(id: string): id is keyof typeof assets {
  return Object.prototype.hasOwnProperty.call(assets, id);
}

export function classroomReferenceGroups(unitId: string) {
  return groupsByUnit[unitId] ?? [];
}
