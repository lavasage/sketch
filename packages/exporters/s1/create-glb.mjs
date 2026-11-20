import fs from "node:fs/promises";
import { Blob } from "node:buffer";
import { URL } from "node:url";
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  SphereGeometry,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

const fixture = JSON.parse(await fs.readFile(new URL("./case.json", import.meta.url), "utf8"));
const scene = new Scene();

for (const form of fixture.forms) {
  const [width, height, depth] = form.dimensions;
  const geometry =
    form.type === "box"
      ? new BoxGeometry(width, height, depth)
      : form.type === "sphere"
        ? new SphereGeometry(width / 2, 32, 16)
        : new CylinderGeometry(width / 2, width / 2, height, 32);
  const material = new MeshStandardMaterial({
    color: new Color(form.color),
    metalness: form.metalness,
    roughness: form.roughness,
  });
  material.name = form.name + "_mat";
  const object = new Mesh(geometry, material);
  object.name = form.name;
  object.position.fromArray(form.position);
  scene.add(object);
}
const light = new PointLight(0xffffff, fixture.light.intensity);
light.name = fixture.light.name;
light.position.fromArray(fixture.light.position);
scene.add(light);
const camera = new PerspectiveCamera(fixture.camera.fov, 16 / 9, 0.1, 100);
camera.name = fixture.camera.name;
camera.position.fromArray(fixture.camera.position);
camera.lookAt(...fixture.camera.target);
scene.add(camera);
scene.updateMatrixWorld(true);

// GLTFExporter uses FileReader for binary Blob reads in the browser.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    if (!(blob instanceof Blob)) throw new TypeError("Expected a Blob");
    void blob.arrayBuffer().then((bytes) => {
      this.result = bytes;
      this.onloadend();
    });
  }
};
const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
await fs.mkdir(new URL("./samples/", import.meta.url), { recursive: true });
await fs.writeFile(new URL("./samples/sketch-s1.glb", import.meta.url), new Uint8Array(glb));
