import { Canvas, useFrame, useThree } from "@react-three/fiber";
import type { PrimitiveType } from "@sketch/scene-schema";
import { useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Object3D, PCFShadowMap, PCFSoftShadowMap } from "three";
import type { InstancedMesh } from "three";
import { PrimitiveGeometry } from "../src/index";

const params = new URLSearchParams(location.search);
const instanced = params.get("instanced") !== "0";
const idle = params.get("idle") === "1";
const onDemand = params.get("demand") !== "0";
const reduced = params.get("quality") === "low";
const shadowSize = reduced ? 512 : 1024;
const shapeTypes = ["box", "sphere", "cylinder"] as const;
const colors = ["#ad7861", "#6c99ab", "#b9aa80"];
const samples = Array.from({ length: 200 }, (_, index) => ({
  angle: (index % 11) * 0.17,
  group: index % shapeTypes.length,
  x: ((index % 20) - 9.5) * 1.38,
  z: (Math.floor(index / 20) - 4.5) * 1.47,
}));
type Sample = (typeof samples)[number];

function Batch({
  type,
  entries,
  color,
}: {
  type: PrimitiveType;
  entries: Sample[];
  color: string;
}) {
  const mesh = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const batch = mesh.current;
    if (!batch) return;
    const transform = new Object3D();
    entries.forEach((item, index) => {
      transform.position.set(item.x, 0.56, item.z);
      transform.rotation.y = item.angle;
      transform.updateMatrix();
      batch.setMatrixAt(index, transform.matrix);
    });
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
  }, [entries]);

  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, entries.length]}
      castShadow
      receiveShadow
    >
      <PrimitiveGeometry type={type} />
      <meshStandardMaterial color={color} roughness={0.8} />
    </instancedMesh>
  );
}

const buckets = shapeTypes.map((_, group) => samples.filter((item) => item.group === group));

function Objects() {
  return instanced
    ? shapeTypes.map((type, index) => (
        <Batch
          key={type}
          type={type}
          entries={buckets[index] ?? []}
          color={colors[index] ?? "#fff"}
        />
      ))
    : samples.map(({ x, z, angle, group }, index) => (
        <mesh key={index} position={[x, 0.56, z]} rotation={[0, angle, 0]} castShadow receiveShadow>
          <PrimitiveGeometry type={shapeTypes[group] ?? "box"} />
          <meshStandardMaterial color={colors[group] ?? "#fff"} roughness={0.8} />
        </mesh>
      ));
}

function Benchmark() {
  const { gl, camera, invalidate } = useThree();
  const frames = useRef<number[]>([]);
  const startedAt = useRef(0);
  const lastFrame = useRef(0);
  const drawCalls = useRef(0);
  const completed = useRef(false);

  useLayoutEffect(() => {
    gl.shadowMap.type = reduced ? PCFShadowMap : PCFSoftShadowMap;
    camera.position.set(16, 17, 25);
    camera.lookAt(0, 0, 0);
    startedAt.current = performance.now();
    const report = window.setTimeout(() => {
      const ordered = [...frames.current].sort((a, b) => a - b);
      const total = ordered.reduce((sum, duration) => sum + duration, 0);
      const context = gl.getContext();
      const rendererInfo = context.getExtension("WEBGL_debug_renderer_info");
      const result = {
        renderer: rendererInfo ? context.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL) : null,
        width: gl.domElement.width,
        height: gl.domElement.height,
        frames: ordered.length,
        meanFps: total ? (ordered.length * 1000) / total : 0,
        p95Ms: ordered[Math.ceil(ordered.length * 0.95) - 1] ?? 0,
        drawCalls: drawCalls.current,
      };
      completed.current = true;
      document.documentElement.dataset.result = JSON.stringify(result);
    }, 5500);
    invalidate();
    return () => window.clearTimeout(report);
  }, [camera, gl, invalidate]);

  useFrame((state) => {
    const now = performance.now();
    const elapsed = now - startedAt.current;
    if (!idle && !completed.current) {
      const angle = 0.45 + (elapsed / 5500) * 1.2;
      camera.position.set(Math.sin(angle) * 31, 17, Math.cos(angle) * 31);
      camera.lookAt(0, 0, 0);
      if (onDemand) state.invalidate();
    }
    state.gl.render(state.scene, state.camera);
    if (!completed.current && elapsed > 1500 && lastFrame.current > 0) {
      frames.current.push(now - lastFrame.current);
      drawCalls.current = state.gl.info.render.calls;
    }
    lastFrame.current = now;
  }, 1);

  return null;
}

function Stage() {
  return (
    <>
      <color attach="background" args={["#343e49"]} />
      <ambientLight intensity={0.8} />
      {(
        [
          [8, 12, 9],
          [-8, 9, 2],
          [1, 11, -8],
        ] as const
      ).map((position, index) => (
        <directionalLight
          key={index}
          position={[...position]}
          intensity={index === 0 ? 2.3 : 0.6}
          castShadow
          shadow-mapSize={[shadowSize, shadowSize]}
          shadow-camera-left={-20}
          shadow-camera-right={20}
          shadow-camera-top={20}
          shadow-camera-bottom={-20}
          shadow-bias={-0.0005}
        />
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[80, 80]} />
        <meshStandardMaterial color="#88929a" roughness={1} />
      </mesh>
      <Objects />
      <Benchmark />
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("S2 mount element missing");
createRoot(root).render(
  <Canvas dpr={1} frameloop={onDemand ? "demand" : "always"} camera={{ fov: 46 }} shadows>
    <Stage />
  </Canvas>,
);
