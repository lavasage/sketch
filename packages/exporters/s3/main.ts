import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from "three";
import { renderTiles, renderWithFallback } from "./tiles";

const scene = new Scene();
scene.background = new Color("#ddd5c7");
const camera = new PerspectiveCamera(42, 1, 0.1, 100);
camera.position.set(4, 3, 6);
camera.lookAt(0, 0.5, 0);
scene.add(new AmbientLight(0xffffff, 0.8));
const key = new DirectionalLight(0xffffff, 2.4);
key.position.set(3, 6, 4);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
scene.add(key);
const floor = new Mesh(new PlaneGeometry(25, 25), new MeshStandardMaterial({ color: "#a49d91" }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const block = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: "#b97755" }));
block.position.set(-0.65, 0.5, 0);
block.castShadow = true;
scene.add(block);
const ball = new Mesh(
  new SphereGeometry(0.58, 48, 32),
  new MeshStandardMaterial({ color: "#668b98" }),
);
ball.position.set(0.75, 0.58, 0);
ball.castShadow = true;
scene.add(ball);
const renderer = new WebGLRenderer({ antialias: false });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
const gl = renderer.getContext();
const debug = gl.getExtension("WEBGL_debug_renderer_info");

Object.assign(window, {
  s3Renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  exportS3: async (portrait: boolean, forceFallback = false) => {
    const result = await renderWithFallback(
      renderer,
      scene,
      camera,
      portrait,
      forceFallback ? { maxRawBytes: 20000000 } : {},
    );
    return {
      ...result,
      blob: undefined,
      bytes: result.blob.size,
      url: URL.createObjectURL(result.blob),
    };
  },
  checkSeams: async () => {
    const size = { width: 730, height: 410 };
    const [tile, direct] = [
      await renderTiles(renderer, scene, camera, size, { tileSize: 192 }),
      await renderTiles(renderer, scene, camera, size, { tileSize: 1024 }),
    ];
    async function decode(blob: Blob) {
      const bitmap = await createImageBitmap(blob);
      try {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("OffscreenCanvas 2D is unavailable.");
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      } finally {
        bitmap.close();
      }
    }
    const a = await decode(tile.blob);
    const b = await decode(direct.blob);
    let maxDelta = 0;
    let changedChannels = 0;
    for (let i = 0; i < a.length; i++) {
      const delta = Math.abs(a[i]! - b[i]!);
      if (delta !== 0) changedChannels++;
      if (delta > maxDelta) maxDelta = delta;
    }
    return { pixels: size.width * size.height, activeTiles: tile.tiles, maxDelta, changedChannels };
  },
});
