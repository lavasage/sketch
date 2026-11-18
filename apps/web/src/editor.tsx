import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { createApiClient } from "@sketch/api-client";
import { AddObject, createEditorStore, RemoveObject, TransformObjects } from "@sketch/editor-core";
import type { Scene, SceneObject, Transform } from "@sketch/scene-schema";
import { SceneViewport, type ViewportTransformMode } from "@sketch/viewport";
import { copy } from "./i18n/zh-CN";
import { useAutosave } from "./use-autosave";

type Api = ReturnType<typeof createApiClient>;
type Props = { api: Api; token: string; record: Awaited<ReturnType<Api["getScene"]>> };
type Store = ReturnType<typeof createEditorStore>;
type ReloadState = "idle" | "loading" | "failed";
type Shape = keyof typeof copy.shapes;
const shapes: Shape[] = ["box", "sphere", "cylinder"];
const transformFields = ["position", "rotation", "scale"] as const;
const axes = [0, 1, 2] as const;
const viewportModes = ["translate", "rotate", "scale"] as const;

export function Editor({ api, token, record }: Props) {
  const [store] = useState(() => createEditorStore(record.scene));
  const [session, setSession] = useState({ etag: record.etag, generation: 0 });
  const [reloadState, setReloadState] = useState<ReloadState>("idle");

  // 冲突时重新拉取服务端版本：store.reset 清空历史，revision 变化让自动保存重新起算。
  const reloadLatest = useCallback(async () => {
    setReloadState("loading");
    try {
      const latest = await api.getScene(token, record.id);
      store.getState().reset(latest.scene);
      setSession((current) => ({ etag: latest.etag, generation: current.generation + 1 }));
      setReloadState("idle");
    } catch {
      setReloadState("failed");
    }
  }, [api, token, record.id, store]);

  return (
    <Studio
      key={session.generation}
      api={api}
      token={token}
      sceneId={record.id}
      store={store}
      etag={session.etag}
      reloadState={reloadState}
      onReload={reloadLatest}
    />
  );
}

function Studio({
  api,
  token,
  sceneId,
  store,
  etag,
  reloadState,
  onReload,
}: {
  api: Api;
  token: string;
  sceneId: string;
  store: Store;
  etag: string;
  reloadState: ReloadState;
  onReload: () => Promise<void>;
}) {
  const [selection, setSelection] = useState<string>();
  const [transformMode, setTransformMode] = useState<ViewportTransformMode>("translate");
  const [cameraResetKey, setCameraResetKey] = useState(0);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const save = useCallback(
    (nextEtag: string, scene: Scene) => api.saveScene(token, sceneId, nextEtag, scene),
    [api, token, sceneId],
  );
  const { status, retry } = useAutosave(store, etag, save);
  const selected = selection ? state.scene.objects[selection] : undefined;
  const canTransform = !!selected && !selected.locked;

  function add(type: Shape) {
    const scene = store.getState().scene;
    const objects = Object.values(scene.objects);
    let index = scene.rootOrder.length;
    let x = spawnX(index);
    let name = copy.objectName(copy.shapes[type], index + 1);
    while (
      objects.some(
        (object) =>
          object.name === name ||
          (object.parent === undefined &&
            object.transform.position[0] === x &&
            object.transform.position[1] === 0.5 &&
            object.transform.position[2] === 0),
      )
    ) {
      index += 1;
      x = spawnX(index);
      name = copy.objectName(copy.shapes[type], index + 1);
    }
    const id = window.crypto.randomUUID();
    const object: SceneObject = {
      id,
      kind: "primitive",
      name,
      primitive: { type, params: {} },
      transform: {
        position: [x, 0.5, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      visible: true,
      locked: false,
    };
    store.getState().execute(AddObject(object));
    setSelection(id);
  }

  // 手柄只在拖拽结束时调用一次，一次拖拽 = 一条历史。
  function applyTransform(id: string, transform: Transform) {
    const current = store.getState();
    const object = current.scene.objects[id];
    if (!object || object.locked) return;
    current.execute(TransformObjects({ [id]: transform }));
  }

  const deleteSelected = useCallback(() => {
    const id = selection;
    if (!id) return;
    const object = store.getState().scene.objects[id];
    if (!object || object.locked) return;
    if (store.getState().execute(RemoveObject(id))) setSelection(undefined);
  }, [selection, store]);

  const resetView = useCallback(() => setCameraResetKey((key) => key + 1), []);

  useEffect(() => {
    function handleShortcuts(event: KeyboardEvent) {
      const target = event.target;
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.repeat ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input, textarea, select") !== null))
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key !== "z" && key !== "y") return;
        event.preventDefault();
        const editor = store.getState();
        if (key === "y" || event.shiftKey) editor.redo();
        else editor.undo();
        return;
      }
      switch (key) {
        case "w":
          setTransformMode("translate");
          break;
        case "e":
          setTransformMode("rotate");
          break;
        case "r":
          setTransformMode("scale");
          break;
        case "f":
          resetView();
          break;
        case "escape":
          setSelection(undefined);
          break;
        case "delete":
        case "backspace":
          deleteSelected();
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", handleShortcuts);
    return () => window.removeEventListener("keydown", handleShortcuts);
  }, [deleteSelected, resetView, store]);

  function change(id: string, field: keyof Transform, axis: 0 | 1 | 2, input: HTMLInputElement) {
    const object = store.getState().scene.objects[id];
    if (!object || object.locked) return;
    const previous = object.transform[field][axis];
    const value = input.valueAsNumber;
    if (!Number.isFinite(value) || (field === "scale" && value <= 0)) {
      input.value = String(displayValue(field, previous));
      return;
    }
    const next = field === "rotation" ? value * (Math.PI / 180) : value;
    if (Math.abs(next - previous) < 1e-9) return;
    const vector: Transform[typeof field] = [...object.transform[field]];
    vector[axis] = next;
    store.getState().execute(TransformObjects({ [id]: { ...object.transform, [field]: vector } }));
  }

  return (
    <main className="workspace">
      <header className="toolbar">
        <div className="brand">
          <strong>{copy.product}</strong>
          <span>{copy.practice}</span>
          <a
            className="blender-course-link"
            href={`/blender?scene=${encodeURIComponent(sceneId)}`}
            target="_blank"
            rel="noopener"
          >
            {copy.blenderLessons}
          </a>
        </div>
        <div className="history">
          <button disabled={!state.canUndo} onClick={state.undo}>
            {copy.undo}
          </button>
          <button disabled={!state.canRedo} onClick={state.redo}>
            {copy.redo}
          </button>
          <button
            className="delete-object"
            type="button"
            disabled={!canTransform}
            onClick={deleteSelected}
            data-testid="delete-object"
          >
            {copy.deleteObject}
          </button>
        </div>
        <div className="save-state">
          <span
            className="save-chip"
            data-testid="save-state"
            data-state={status}
            role="status"
            aria-live="polite"
          >
            <span className="save-dot" aria-hidden="true" />
            {copy.saveStates[status]}
          </span>
          {status === "failed" && <button onClick={retry}>{copy.retry}</button>}
          {status === "conflict" && (
            <button
              type="button"
              disabled={reloadState === "loading"}
              onClick={() => void onReload()}
              data-testid="reload-latest"
            >
              {reloadState === "loading" ? copy.reloading : copy.reloadLatest}
            </button>
          )}
          {reloadState === "failed" && (
            <span className="save-note" role="alert">
              {copy.reloadFailed}
            </span>
          )}
        </div>
      </header>
      <div className="workbench">
        <aside className="library">
          <section aria-label={copy.forms}>
            <h2>{copy.forms}</h2>
            <div className="shape-list">
              {shapes.map((shape) => (
                <button
                  key={shape}
                  onClick={() => add(shape)}
                  aria-label={copy.addShape(copy.shapes[shape])}
                >
                  <span className={`shape-icon ${shape}`} aria-hidden="true" />
                  {copy.shapes[shape]}
                </button>
              ))}
            </div>
          </section>
          <section aria-label={copy.composition}>
            <h2>{copy.composition}</h2>
            {state.scene.rootOrder.length === 0 && <p className="muted">{copy.noObjects}</p>}
            <ul className="object-list">
              {state.scene.rootOrder.map((id) => {
                const object = state.scene.objects[id];
                return (
                  object && (
                    <li key={id}>
                      <button onClick={() => setSelection(id)} aria-pressed={selected?.id === id}>
                        {object.name}
                      </button>
                    </li>
                  )
                );
              })}
            </ul>
          </section>
        </aside>
        <section className="stage" aria-label={copy.studio}>
          <div className="stage-tools">
            <span className="stage-label">{state.scene.meta.title}</span>
            <div className="stage-transform" role="group" aria-label={copy.transformMode}>
              {viewportModes.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={transformMode === mode}
                  disabled={!canTransform}
                  onClick={() => setTransformMode(mode)}
                  data-testid={`mode-${mode}`}
                >
                  {copy.transformModes[mode]}
                </button>
              ))}
              <button
                type="button"
                onClick={resetView}
                data-testid="reset-view"
                aria-label={copy.resetView}
              >
                {copy.resetView}
              </button>
            </div>
          </div>
          <div className="viewport" aria-label={copy.viewShortcuts} tabIndex={0}>
            <SceneViewport
              scene={state.scene}
              {...(selected ? { selectedId: selected.id } : {})}
              onSelect={setSelection}
              transformMode={transformMode}
              cameraResetKey={cameraResetKey}
              onTransform={applyTransform}
            />
          </div>
        </section>
        <aside className="inspector" aria-label={copy.transform}>
          <h2>{copy.transform}</h2>
          {selected ? (
            <>
              <p className="object-title">{selected.name}</p>
              <p className="muted">{canTransform ? copy.dragTransform : copy.locked}</p>
              {transformFields.map((field) => (
                <fieldset key={field}>
                  <legend>{copy.fields[field]}</legend>
                  {axes.map((axis) => {
                    const value = displayValue(field, selected.transform[field][axis]);
                    return (
                      <label key={axis}>
                        <span>{copy.axes[axis]}</span>
                        <input
                          key={`${selected.id}:${value}`}
                          aria-label={`${copy.fields[field]} ${copy.axes[axis]}`}
                          type="number"
                          step="any"
                          defaultValue={value}
                          disabled={selected.locked}
                          onBlur={(event) => change(selected.id, field, axis, event.currentTarget)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                          }}
                        />
                      </label>
                    );
                  })}
                </fieldset>
              ))}
            </>
          ) : (
            <p className="muted">{copy.select}</p>
          )}
        </aside>
      </div>
    </main>
  );
}

function displayValue(field: keyof Transform, value: number) {
  return Number((field === "rotation" ? value * (180 / Math.PI) : value).toFixed(4));
}

function spawnX(index: number) {
  return index % 2 ? -Math.ceil(index / 2) * 1.5 : Math.ceil(index / 2) * 1.5;
}
