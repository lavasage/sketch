import assets from "./reference-materials.json";

export function referencePlate(id: keyof typeof assets) {
  const { image, title, creator, license } = assets[id];
  return {
    src: `${import.meta.env.BASE_URL}blender-lessons/references/${image}`,
    credit: `${title} · ${creator} · ${license}`,
  };
}

export function isReferenceId(id: string): id is keyof typeof assets {
  return Object.prototype.hasOwnProperty.call(assets, id);
}
