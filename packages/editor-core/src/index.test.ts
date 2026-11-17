import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { migrateScene } from "@sketch/scene-schema";
import type { Material, SceneObject, Transform } from "@sketch/scene-schema";

import {
  AddObject,
  createEditorStore,
  RemoveObject,
  SetMaterial,
  TransformObjects,
} from "./index.js";

const example: unknown = JSON.parse(
  readFileSync(
    new URL("../../scene-schema/examples/dual-camera.scene.json", import.meta.url),
    "utf8",
  ),
);

const moved = (x: number): Transform => ({
  position: [x, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
});

const group: SceneObject = {
  id: "group",
  name: "组合",
  kind: "group",
  transform: moved(0),
  visible: true,
  locked: false,
};

const white: Material = {
  id: "white",
  mode: "mono",
  name: "浅色",
  color: "#ffffff",
  valueStep: 10,
};

describe("editor store", () => {
  it("adds an object after the existing root, with undo and redo", () => {
    const initial = migrateScene(example);
    const store = createEditorStore(initial);
    const state = store.getState;
    expect(state().execute(AddObject(group))).toBe(true);
    expect(state().scene.rootOrder).toEqual(["block", "group"]);
    expect(state().scene.objects.group).toEqual(group);
    expect(initial.objects.group).toBeUndefined();
    expect(state()).toMatchObject({ canUndo: true, canRedo: false });

    expect(state().undo()).toBe(true);
    expect(state().scene).toEqual(initial);
    expect(state()).toMatchObject({ canUndo: false, canRedo: true });
    expect(state().redo()).toBe(true);
    expect(state().scene.objects.group).toEqual(group);
  });

  it("merges only continuous transforms with the same target set and drag key", () => {
    const initial = migrateScene(example);
    const { getState: state } = createEditorStore(initial);
    state().execute(AddObject(group));
    state().execute(TransformObjects({ block: moved(1), group: moved(2) }, "drag-1"));
    state().execute(TransformObjects({ group: moved(4), block: moved(3) }, "drag-1"));
    state().execute(TransformObjects({ block: moved(9) }, "drag-1"));
    state().execute(TransformObjects({ block: moved(8) }, "drag-2"));

    state().undo();
    expect(state().scene.objects.block?.transform).toEqual(moved(9));
    state().undo();
    expect(state().scene.objects.block?.transform).toEqual(moved(3));
    expect(state().scene.objects.group?.transform).toEqual(moved(4));
    state().undo();
    expect(state().scene.objects.block?.transform).toEqual(initial.objects.block?.transform);
    expect(state().scene.objects.group?.transform).toEqual(moved(0));

    state().redo();
    expect(state().scene.objects.block?.transform).toEqual(moved(3));
    expect(state().scene.objects.group?.transform).toEqual(moved(4));
  });

  it("supports material upsert, reference and clearing with undo and redo", () => {
    const initial = migrateScene(example);
    const { getState: state } = createEditorStore(initial);
    expect(state().execute(SetMaterial("block", white))).toBe(true);
    expect(state().scene.materials.white).toEqual(white);
    expect(state().scene.objects.block?.materialId).toBe("white");
    expect(state().execute(SetMaterial("block", "gray"))).toBe(true);
    expect(state().execute(SetMaterial("block", null))).toBe(true);
    expect(state().scene.objects.block?.materialId).toBeUndefined();

    state().undo();
    expect(state().scene.objects.block?.materialId).toBe("gray");
    state().undo();
    expect(state().scene.objects.block?.materialId).toBe("white");
    state().undo();
    expect(state().scene).toEqual(initial);
    state().redo();
    expect(state().scene.materials.white).toEqual(white);
  });

  it("removes a subtree while preserving shared materials and restores exact ordering", () => {
    const initial = migrateScene(example);
    const { getState: state } = createEditorStore(initial);
    state().execute(AddObject(group));
    state().execute(AddObject({ ...group, id: "child", parent: "group" }));
    state().execute(AddObject({ ...group, id: "grandchild", parent: "child" }));
    const before = state().scene;
    expect(state().execute(RemoveObject("group"))).toBe(true);
    expect(state().scene).toEqual(initial);
    expect(state().undo()).toBe(true);
    expect(state().scene).toBe(before);
    expect(state().redo()).toBe(true);
    expect(state().scene).toEqual(initial);
  });

  it("keeps redo after invalid commands and discards it after a new edit", () => {
    const initial = migrateScene(example);
    const { getState: state } = createEditorStore(initial);
    state().execute(AddObject(group));
    state().undo();
    const before = state().scene;

    expect(state().execute(AddObject({ ...group, id: "block" }))).toBe(false);
    expect(state().execute(AddObject({ ...group, parent: "missing" }))).toBe(false);
    expect(state().execute(TransformObjects({ block: moved(2), missing: moved(3) }))).toBe(false);
    expect(state().execute(SetMaterial("block", "missing"))).toBe(false);
    expect(state().execute(RemoveObject("missing"))).toBe(false);
    expect(state().scene).toBe(before);
    expect(state().canRedo).toBe(true);

    expect(state().execute(TransformObjects({ block: moved(2) }))).toBe(true);
    expect(state().canRedo).toBe(false);
    expect(state().redo()).toBe(false);
  });

  it("publishes resets and clears history when a saved snapshot is loaded", () => {
    const initial = migrateScene(example);
    const next = { ...initial, meta: { ...initial.meta, title: "恢复场景" } };
    const store = createEditorStore(initial);
    const state = store.getState;
    state().execute(AddObject(group));
    state().undo();
    const captured: string[] = [];
    const unsubscribe = store.subscribe(({ scene }) => captured.push(scene.meta.title));

    state().reset(next);
    next.meta.title = "外部修改";
    expect(state().scene.meta.title).toBe("恢复场景");
    expect(captured).toEqual(["恢复场景"]);
    expect(state()).toMatchObject({ canUndo: false, canRedo: false });
    expect(state().undo()).toBe(false);
    expect(state().redo()).toBe(false);
    unsubscribe();
  });
});
