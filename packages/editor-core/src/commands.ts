import { produce } from "immer";

import type { Material, Scene, SceneObject, Transform } from "@sketch/scene-schema";

export interface Command {
  do(scene: Scene): Scene;
  undo(scene: Scene, before: Scene): Scene;
  merge?(next: Command): Command | undefined;
}

function restoreScene(_scene: Scene, before: Scene): Scene {
  return before;
}

export function AddObject(object: SceneObject): Command {
  const snapshot = structuredClone(object);

  return {
    do(scene) {
      const { id, parent, materialId } = snapshot;
      if (
        id === "__proto__" ||
        Object.hasOwn(scene.objects, id) ||
        (parent !== undefined && !Object.hasOwn(scene.objects, parent)) ||
        (materialId !== undefined && !Object.hasOwn(scene.materials, materialId))
      ) {
        return scene;
      }

      return produce(scene, (draft) => {
        draft.objects[id] = snapshot;
        if (parent === undefined) draft.rootOrder.push(id);
      });
    },
    undo: restoreScene,
  };
}

function sameTransform(first: Transform, second: Transform): boolean {
  return (
    first.position.every((value, index) => value === second.position[index]) &&
    first.rotation.every((value, index) => value === second.rotation[index]) &&
    first.scale.every((value, index) => value === second.scale[index])
  );
}

class TransformCommand implements Command {
  private readonly transforms: Readonly<Record<string, Transform>>;
  private readonly ids: string[];

  constructor(
    transforms: Readonly<Record<string, Transform>>,
    private readonly mergeKey?: string,
  ) {
    this.transforms = structuredClone(transforms);
    this.ids = Object.keys(this.transforms);
  }

  do(scene: Scene): Scene {
    if (this.ids.some((id) => !Object.hasOwn(scene.objects, id))) return scene;

    return produce(scene, (draft) => {
      for (const [id, transform] of Object.entries(this.transforms)) {
        const object = draft.objects[id];
        if (object && !sameTransform(object.transform, transform)) object.transform = transform;
      }
    });
  }

  undo = restoreScene;

  merge(next: Command): Command | undefined {
    if (
      next instanceof TransformCommand &&
      this.mergeKey &&
      this.mergeKey === next.mergeKey &&
      this.ids.length === next.ids.length &&
      this.ids.every((id) => Object.hasOwn(next.transforms, id))
    ) {
      return next;
    }
    return undefined;
  }
}

export function TransformObjects(
  transforms: Readonly<Record<string, Transform>>,
  mergeKey?: string,
): Command {
  return new TransformCommand(transforms, mergeKey);
}

export function SetMaterial(objectId: string, material: Material | string | null): Command {
  const snapshot =
    typeof material === "object" && material !== null ? structuredClone(material) : material;
  const materialId = typeof snapshot === "object" ? snapshot?.id : snapshot;

  return {
    do(scene) {
      if (
        !Object.hasOwn(scene.objects, objectId) ||
        materialId === "__proto__" ||
        (typeof snapshot === "string" && !Object.hasOwn(scene.materials, snapshot))
      ) {
        return scene;
      }

      return produce(scene, (draft) => {
        const object = draft.objects[objectId];
        if (!object) return;
        if (snapshot && typeof snapshot === "object") draft.materials[snapshot.id] = snapshot;
        if (materialId === undefined) delete object.materialId;
        else object.materialId = materialId;
      });
    },
    undo: restoreScene,
  };
}

export function RemoveObject(objectId: string): Command {
  return {
    do(scene) {
      if (!Object.hasOwn(scene.objects, objectId)) return scene;

      const childrenByParent = new Map<string, string[]>();
      for (const [id, { parent }] of Object.entries(scene.objects)) {
        if (parent === undefined) continue;
        const children = childrenByParent.get(parent);
        if (children) children.push(id);
        else childrenByParent.set(parent, [id]);
      }

      const removed = new Set([objectId]);
      for (const parent of removed) {
        for (const child of childrenByParent.get(parent) ?? []) removed.add(child);
      }

      return produce(scene, (draft) => {
        for (const id of removed) delete draft.objects[id];
        draft.rootOrder = draft.rootOrder.filter((id) => !removed.has(id));
      });
    },
    undo: restoreScene,
  };
}
