import {
  SRGBColorSpace,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
} from "three";

type Size = { width: number; height: number };
type Options = { tileSize?: number; maxRawBytes?: number };

export async function renderTiles(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  { width, height }: Size,
  { tileSize = 1024, maxRawBytes = Infinity }: Options = {},
) {
  const started = performance.now();
  const tileWidth = Math.min(width, tileSize);
  const tileHeight = Math.min(height, tileSize);
  const pixelBytes = (width * height + tileWidth * tileHeight * 2) * 4;
  if (pixelBytes > maxRawBytes) throw new RangeError("Export pixel memory budget exceeded.");
  const output = new OffscreenCanvas(width, height);
  const ctx = output.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D is unavailable.");
  const target = new WebGLRenderTarget(tileWidth, tileHeight);
  target.texture.colorSpace = SRGBColorSpace;
  const oldTarget = renderer.getRenderTarget();
  const oldView = camera.view ? { ...camera.view } : null;
  const oldAspect = camera.aspect;
  let tiles = 0;
  try {
    for (let y = 0; y < height; y += tileSize) {
      for (let x = 0; x < width; x += tileSize) {
        const w = Math.min(tileWidth, width - x);
        const h = Math.min(tileHeight, height - y);
        target.setSize(w, h);
        camera.setViewOffset(width, height, x, y, w, h);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        const pixels = new Uint8Array(w * h * 4);
        renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
        if (renderer.getContext().isContextLost())
          throw new Error("WebGL context lost during export.");
        const image = ctx.createImageData(w, h);
        const stride = w * 4;
        for (let row = 0; row < h; row++) {
          const offset = (h - row - 1) * stride;
          image.data.set(pixels.subarray(offset, offset + stride), row * stride);
        }
        ctx.putImageData(image, x, y);
        tiles++;
      }
    }
  } finally {
    renderer.setRenderTarget(oldTarget);
    target.dispose();
    camera.view = oldView;
    camera.aspect = oldAspect;
    camera.updateProjectionMatrix();
  }
  const blob = await output.convertToBlob({ type: "image/png" });
  return { width, height, blob, tiles, pixelBytes, elapsedMs: performance.now() - started };
}

export async function renderWithFallback(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  portrait: boolean,
  options: Options = {},
) {
  const landscape = portrait ? { width: 2160, height: 3840 } : { width: 3840, height: 2160 };
  const fallback = portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  try {
    return { ...(await renderTiles(renderer, scene, camera, landscape, options)), fallback: false };
  } catch (error) {
    if (renderer.getContext().isContextLost()) throw error;
    return { ...(await renderTiles(renderer, scene, camera, fallback, options)), fallback: true };
  }
}
