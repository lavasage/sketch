import { freeze } from "immer";
import { createStore } from "zustand/vanilla";

import type { Scene } from "@sketch/scene-schema";

import type { Command } from "./commands.js";

export { AddObject, RemoveObject, SetMaterial, TransformObjects } from "./commands.js";
export type { Command } from "./commands.js";

export interface EditorState {
  scene: Scene;
  canUndo: boolean;
  canRedo: boolean;
  execute(command: Command): boolean;
  undo(): boolean;
  redo(): boolean;
  reset(scene: Scene): void;
}

interface HistoryEntry {
  command: Command;
  before: Scene;
}

function copyScene(scene: Scene): Scene {
  return freeze(structuredClone(scene), true);
}

export function createEditorStore(initialScene: Scene) {
  const past: HistoryEntry[] = [];
  const future: HistoryEntry[] = [];

  return createStore<EditorState>((set, get) => {
    function publish(scene: Scene) {
      set({ scene, canUndo: past.length > 0, canRedo: future.length > 0 });
    }

    return {
      scene: copyScene(initialScene),
      canUndo: false,
      canRedo: false,
      execute(command) {
        const before = get().scene;
        const after = command.do(before);
        if (before === after) return false;

        const previous = past.at(-1);
        const merged = previous?.command.merge?.(command);
        if (previous && merged) {
          previous.command = merged;
        } else {
          past.push({ command, before });
        }
        future.length = 0;
        publish(after);
        return true;
      },
      undo() {
        const previous = past.at(-1);
        if (!previous) return false;

        const restored = previous.command.undo(get().scene, previous.before);
        past.pop();
        future.push(previous);
        publish(restored);
        return true;
      },
      redo() {
        const next = future.at(-1);
        if (!next) return false;

        const after = next.command.do(get().scene);
        future.pop();
        past.push(next);
        publish(after);
        return true;
      },
      reset(scene) {
        const copied = copyScene(scene);
        past.length = 0;
        future.length = 0;
        publish(copied);
      },
    };
  });
}
