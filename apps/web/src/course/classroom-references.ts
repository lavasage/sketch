import assets from "./reference-materials.json";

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
