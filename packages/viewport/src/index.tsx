import { OrbitControls, PerspectiveCamera } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import type { Light, Material, PrimitiveType, Scene, SceneObject } from "@sketch/scene-schema";
import { useMemo } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";

export interface SceneViewportProps {
  scene: Scene;
  selectedId?: string | undefined;
  onSelect?: (id: string | undefined) => void;
}

const defaultPosition: [number, number, number] = [7, 5, 8];
const origin: [number, number, number] = [0, 0, 0];

const wedgeGeometry = (() => {
  // 三棱柱：底面在 y=-0.5，斜面朝 +x，对应「楔形」形体。
  const vertices = new Float32Array([
    -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, 0.5, -0.5,
    -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, -0.5,
  ]);
  const indices = [
    0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7, 0, 2, 4, 4, 2, 6, 0, 4, 1, 4, 5, 1, 1, 5, 3, 5, 7, 3, 2, 3,
    6, 6, 3, 7,
  ];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
})();

const geometryCache = new Map<PrimitiveType, BufferGeometry>();

function createGeometry(type: PrimitiveType): BufferGeometry {
  switch (type) {
    case "box":
      return new BoxGeometry(1, 1, 1);
    case "sphere":
      return new SphereGeometry(0.56, 32, 16);
    case "cylinder":
      return new CylinderGeometry(0.49, 0.49, 1, 32);
    case "cone":
      return new ConeGeometry(0.55, 1, 32);
    case "pyramid": {
      const geometry = new ConeGeometry(0.72, 1, 4);
      geometry.rotateY(Math.PI / 4);
      return geometry;
    }
    case "torus":
      return new TorusGeometry(0.4, 0.16, 16, 48);
    case "capsule":
      return new CapsuleGeometry(0.36, 0.5, 8, 24);
    case "hemisphere":
      return new SphereGeometry(0.58, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    case "wedge":
      return wedgeGeometry;
    case "plane": {
      const geometry = new PlaneGeometry(1, 1);
      geometry.rotateX(-Math.PI / 2);
      return geometry;
    }
  }
}

/** 同类型形体共用一份 geometry，避免 200 对象时重复上传显存。 */
export function primitiveGeometry(type: PrimitiveType): BufferGeometry {
  const cached = geometryCache.get(type);
  if (cached !== undefined) return cached;
  const created = createGeometry(type);
  geometryCache.set(type, created);
  return created;
}

export function PrimitiveGeometry({ type }: { type: PrimitiveType }) {
  const geometry = useMemo(() => primitiveGeometry(type), [type]);
  return <primitive object={geometry} attach="geometry" />;
}

function PrimitiveMaterial({
  material,
  selected,
}: {
  material: Material | undefined;
  selected: boolean;
}) {
  const full = material?.mode === "full" ? material : undefined;
  const color = material?.mode === "mono" ? material.color : (full?.baseColor ?? "#9da6ae");
  const opacity = full?.opacity ?? 1;
  return (
    <meshStandardMaterial
      color={color}
      roughness={full?.roughness ?? 0.78}
      metalness={full?.metalness ?? 0.02}
      emissive={selected ? "#2f6787" : (full?.emissive ?? "#000000")}
      emissiveIntensity={selected ? 0.55 : 1}
      opacity={opacity}
      transparent={opacity < 1}
    />
  );
}

function SceneLights({ lights }: { lights: Scene["lights"] }) {
  const configured = Object.values(lights);
  return (
    <>
      <ambientLight intensity={0.65} />
      {configured.length === 0 ? (
        <directionalLight position={[4, 7, 5]} intensity={2.3} castShadow />
      ) : (
        configured.map((light) => <ViewportLight key={light.id} light={light} />)
      )}
    </>
  );
}

function ViewportLight({ light }: { light: Light }) {
  const common = {
    position: light.position,
    intensity: light.intensity,
    castShadow: light.castShadow,
  };
  if (light.type === "point") return <pointLight {...common} />;
  if (light.type === "spot") return <spotLight {...common} angle={0.6} penumbra={0.35} />;
  return <directionalLight {...common} />;
}

function SceneContents({ scene, selectedId, onSelect }: SceneViewportProps) {
  const childrenByParent = useMemo(() => {
    const children = new Map<string, SceneObject[]>();
    for (const object of Object.values(scene.objects)) {
      if (object.parent === undefined) continue;
      const siblings = children.get(object.parent);
      if (siblings) siblings.push(object);
      else children.set(object.parent, [object]);
    }
    return children;
  }, [scene.objects]);

  const roots = new Set(scene.rootOrder);
  for (const object of Object.values(scene.objects)) {
    if (object.parent === undefined) roots.add(object.id);
  }

  function renderObject(id: string, ancestorIds: ReadonlySet<string>) {
    const object = scene.objects[id];
    if (!object?.visible || ancestorIds.has(id)) return null;
    const nextAncestorIds = new Set([...ancestorIds, id]);
    const { position, rotation, scale } = object.transform;
    const material =
      object.materialId === undefined ? undefined : scene.materials[object.materialId];
    return (
      <group key={id} position={position} rotation={rotation} scale={scale}>
        {object.kind === "primitive" && (
          <mesh
            castShadow
            receiveShadow
            onClick={(event) => {
              event.stopPropagation();
              onSelect?.(id);
            }}
          >
            <PrimitiveGeometry type={object.primitive.type} />
            <PrimitiveMaterial material={material} selected={id === selectedId} />
          </mesh>
        )}
        {childrenByParent.get(id)?.map((child) => renderObject(child.id, nextAncestorIds))}
      </group>
    );
  }

  const { bookmarks, activeCameraId } = scene.cameras.landscape;
  const pose = bookmarks.find((bookmark) => bookmark.id === activeCameraId) ?? bookmarks[0];
  const background = scene.environment.bg;
  const filmFov = pose ? (360 / Math.PI) * Math.atan(17.5 / pose.focalLengthMm) : 43;

  return (
    <>
      <color
        attach="background"
        args={[background.kind === "solid" ? background.color : background.topColor]}
      />
      <PerspectiveCamera makeDefault fov={filmFov} position={pose?.position ?? defaultPosition} />
      <OrbitControls target={pose?.target ?? origin} minDistance={1} maxDistance={45} />
      <SceneLights lights={scene.lights} />
      {scene.environment.ground.enabled && (
        <>
          <mesh position={[0, -0.57, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[200, 200]} />
            <meshStandardMaterial color="#828a90" roughness={1} />
          </mesh>
          <gridHelper args={[60, 60, "#687783", "#717b83"]} position={[0, -0.565, 0]} />
        </>
      )}
      {[...roots].map((id) => renderObject(id, new Set<string>()))}
    </>
  );
}

export function SceneViewport(props: SceneViewportProps) {
  return (
    <Canvas frameloop="demand" dpr={1} shadows onPointerMissed={() => props.onSelect?.(undefined)}>
      <SceneContents {...props} />
    </Canvas>
  );
}
