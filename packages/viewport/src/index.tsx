import { OrbitControls, PerspectiveCamera, TransformControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import type {
  Light,
  Material,
  PrimitiveType,
  Scene,
  SceneObject,
  Transform,
} from "@sketch/scene-schema";
import { Fragment, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  type PerspectiveCamera as ThreePerspectiveCamera,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";

export interface SceneViewportProps {
  scene: Scene;
  selectedId?: string | undefined;
  onSelect?: (id: string | undefined) => void;
  interactiveCamera?: boolean;
  cameraResetKey?: number;
  transformMode?: ViewportTransformMode;
  onTransform?: (id: string, transform: Transform) => void;
}

export type ViewportTransformMode = "translate" | "rotate" | "scale";

const defaultPosition: [number, number, number] = [7, 5, 8];
const origin: [number, number, number] = [0, 0, 0];

const wedgeGeometry = (() => {
  // 三棱柱：底面 1×1、高 1，斜面朝 +x，对应「楔形」形体。
  // 非索引三角面，让三个可见面各自保留硬边法线。
  const corners = {
    a: [-0.5, -0.5, -0.5],
    b: [0.5, -0.5, -0.5],
    c: [0.5, -0.5, 0.5],
    d: [-0.5, -0.5, 0.5],
    t0: [-0.5, 0.5, -0.5],
    t1: [-0.5, 0.5, 0.5],
  } as const;
  const triangles = [
    corners.a,
    corners.b,
    corners.c,
    corners.a,
    corners.c,
    corners.d,
    corners.a,
    corners.d,
    corners.t1,
    corners.a,
    corners.t1,
    corners.t0,
    corners.b,
    corners.t1,
    corners.c,
    corners.b,
    corners.t0,
    corners.t1,
    corners.a,
    corners.t0,
    corners.b,
    corners.d,
    corners.c,
    corners.t1,
  ];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(Float32Array.from(triangles.flat()), 3));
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

function FixedCamera({
  position,
  target,
  fov,
}: {
  position: Transform["position"];
  target: Transform["position"];
  fov: number;
}) {
  const camera = useRef<ThreePerspectiveCamera>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    camera.current?.lookAt(...target);
    invalidate();
  }, [invalidate, position, target]);
  return <PerspectiveCamera ref={camera} makeDefault fov={fov} position={position} />;
}

function TransformableGroup({
  object,
  mode,
  onTransform,
  claimPointer,
  children,
}: {
  object: SceneObject;
  mode: ViewportTransformMode | undefined;
  onTransform: SceneViewportProps["onTransform"];
  claimPointer: () => void;
  children: ReactNode;
}) {
  const group = useRef<Group>(null!);
  const invalidate = useThree((state) => state.invalidate);
  const { position, rotation, scale } = object.transform;

  function commit() {
    const node = group.current;
    const next: Transform = {
      position: node.position.toArray(),
      rotation: [node.rotation.x, node.rotation.y, node.rotation.z],
      scale: node.scale.toArray(),
    };
    if (
      !next.scale.every((value) => Number.isFinite(value) && value > 0) ||
      !next.position.every(Number.isFinite) ||
      !next.rotation.every(Number.isFinite)
    ) {
      node.position.fromArray(position);
      node.rotation.set(...rotation);
      node.scale.fromArray(scale);
      invalidate();
      return;
    }
    onTransform?.(object.id, next);
  }

  return (
    <>
      <group ref={group} position={position} rotation={rotation} scale={scale}>
        {children}
      </group>
      {mode && onTransform && (
        <TransformControls
          object={group}
          mode={mode}
          size={1}
          space="world"
          onMouseDown={claimPointer}
          onMouseUp={commit}
        />
      )}
    </>
  );
}

function SceneContents({
  scene,
  selectedId,
  onSelect,
  interactiveCamera = true,
  cameraResetKey,
  transformMode,
  onTransform,
  claimPointer,
}: SceneViewportProps & { claimPointer: () => void }) {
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
    const material =
      object.materialId === undefined ? undefined : scene.materials[object.materialId];
    return (
      <TransformableGroup
        key={id}
        object={object}
        mode={id === selectedId && !object.locked ? transformMode : undefined}
        onTransform={onTransform}
        claimPointer={claimPointer}
      >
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
      </TransformableGroup>
    );
  }

  const { bookmarks, activeCameraId } = scene.cameras.landscape;
  const pose = bookmarks.find((bookmark) => bookmark.id === activeCameraId) ?? bookmarks[0];
  const background = scene.environment.bg;
  const position = pose?.position ?? defaultPosition;
  const target = pose?.target ?? origin;
  const filmFov = pose ? (360 / Math.PI) * Math.atan(17.5 / pose.focalLengthMm) : 43;

  return (
    <>
      <color
        attach="background"
        args={[background.kind === "solid" ? background.color : background.topColor]}
      />
      {interactiveCamera ? (
        <Fragment key={cameraResetKey}>
          <PerspectiveCamera makeDefault fov={filmFov} position={position} />
          <OrbitControls makeDefault target={target} minDistance={1} maxDistance={45} />
        </Fragment>
      ) : (
        <FixedCamera position={position} target={target} fov={filmFov} />
      )}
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
  const gizmoPointer = useRef(false);

  function select(id: string | undefined) {
    if (!gizmoPointer.current) props.onSelect?.(id);
  }

  return (
    <Canvas
      frameloop="demand"
      dpr={1}
      shadows
      onPointerDownCapture={() => (gizmoPointer.current = false)}
      onPointerMissed={() => select(undefined)}
    >
      <SceneContents
        {...props}
        onSelect={select}
        claimPointer={() => (gizmoPointer.current = true)}
      />
    </Canvas>
  );
}
