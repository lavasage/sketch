import previews from "./previews.json";

const files: Record<string, string> = previews;
const base = `${import.meta.env.BASE_URL}blender-lessons/`;

// src remains the original for zoom, offline fallback and older embedded browsers.
export function previewFor(src: string | undefined) {
  if (!src?.startsWith(base)) return undefined;
  const file = files[src.slice(base.length)];
  return file ? `${base}previews/${file} 1x` : undefined;
}

export function retryOriginal(image: HTMLImageElement) {
  if (!image.hasAttribute("srcset")) return false;
  image.removeAttribute("srcset");
  return true;
}
